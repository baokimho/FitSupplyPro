// Destructive only to this disposable project. Never targets development volumes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { composeDiagnostics } from "../scripts/ci-reports.mjs";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const services = ["api-gateway", "auth-service", "catalog-service", "order-service", "inventory-service", "cart-service", "payment-service", "shipping-service", "notification-service"];
const project = "fitsupply-docker-check";
if (process.argv[2] === "--images") {
  console.log(services.map(service => `${project}-${service}:latest`).join("\n"));
  process.exit(0);
}
const env = { ...process.env, POSTGRES_USER: "fitsupply_check", POSTGRES_PASSWORD: "disposable_check_password",
  RABBITMQ_USER: "fitsupply_check", RABBITMQ_PASSWORD: "disposable_check_password", GATEWAY_SECRET: "disposable_internal_check",
  COMPOSE_RABBITMQ_URL: "amqp://fitsupply_check:disposable_check_password@rabbitmq:5672", GATEWAY_PORT: "3600",
  GATEWAY_BIND_ADDRESS: "127.0.0.1", CORS_ALLOWED_ORIGINS: "http://localhost:3600", EVENT_DRIVEN_CHECKOUT: "false",
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://127.0.0.1:4318/v1/traces", OTEL_TRACES_SAMPLER_ARG: "1" };
for (const service of services.slice(1)) {
  const name = service.split("-")[0];
  env[`${name.toUpperCase()}_DATABASE_URL`] = `postgresql://fitsupply_check:disposable_check_password@postgres:5432/${name}_db`;
}
for (const kind of ["private", "public"]) env[`JWT_${kind.toUpperCase()}_KEY_BASE64`] = readFileSync(`tests/fixtures/auth-keys/${kind}.json`).toString("base64");
const compose = ["compose", "--env-file", ".env.compose.example", "-p", project, "-f", "docker-compose.yml"];
function docker(args, input) {
  const result = spawnSync("docker", args, { env, encoding: "utf8", input, timeout: 600000, maxBuffer: 20_000_000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr?.slice(-4000));
  return result.stdout.trim();
}
const run = (...args) => docker([...compose, ...args]);
const sql = (database, query) => run("exec", "-T", "postgres", "psql", "-U", env.POSTGRES_USER, "-d", database, "-At", "-v", "ON_ERROR_STOP=1", "-c", query);
async function until(check) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch { /* Retry only within verification deadline. */ }
    await delay(500);
  }
  throw new Error("Docker verification condition did not converge within 120 seconds");
}
const probe = (service, path) => Number(run("exec", "-T", service, "node", "--input-type=module", "-e",
  `const r=await fetch('http://127.0.0.1:'+process.env.PORT+'${path}',{signal:AbortSignal.timeout(5000)});console.log(r.status)`));
const healthy = (service) => JSON.parse(docker(["inspect", run("ps", "-q", service)]))[0].State.Health.Status === "healthy" && probe(service, "/ready") === 200;
let stopped = false;
let owned = false;
try {
  const context = mkdtempSync(join(tmpdir(), "fitsupply-lock-check-"));
  try {
    for (const file of ["Dockerfile", "package.json", "package-lock.json", "packages/shared/package.json", ...services.map(s => `apps/${s}/package.json`)]) {
      const target = join(context, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file, target);
    }
    const manifest = JSON.parse(readFileSync(join(context, "package.json"), "utf8"));
    manifest.dependencies["http-status-codes"] = "1.0.0";
    writeFileSync(join(context, "package.json"), JSON.stringify(manifest));
    const mismatch = spawnSync("docker", ["build", "--target", "dependencies", "--progress", "plain", context], { env, encoding: "utf8", timeout: 180000, maxBuffer: 2_000_000 });
    assert.notEqual(mismatch.status, 0);
    assert.match(`${mismatch.stdout}${mismatch.stderr}`, /npm ci can only install packages when|Invalid: lock file/);
    console.log("PASS manifest/lock mismatch rejected by Docker npm ci");
  } finally {
    const child = relative(resolve(tmpdir()), resolve(context));
    assert(child.startsWith("fitsupply-lock-check-") && !child.includes(".."));
    rmSync(context, { recursive: true, force: true });
  }
  const missingSecret = spawnSync("docker", [...compose, "config", "--quiet"], { env: { ...env, GATEWAY_SECRET: "" }, encoding: "utf8", timeout: 10000 });
  assert.notEqual(missingSecret.status, 0);
  assert(missingSecret.stderr.includes("GATEWAY_SECRET"));
  const config = JSON.parse(run("config", "--format", "json"));
  assert.deepEqual(Object.keys(config.services).filter(service => config.services[service].build?.target === "runtime").sort(), [...services].sort());
  for (const service of services) {
    assert.equal(config.services[service].read_only, true);
    assert.equal((config.services[service].ports ?? []).length, service === "api-gateway" ? 1 : 0);
  }
  assert.equal((config.services.postgres.ports ?? []).length, 0);
  assert.equal((config.services.rabbitmq.ports ?? []).length, 0);
  console.log("PASS production Compose configuration and private ports");
  owned = true;
  run("down", "-v", "--remove-orphans");
  run("up", "-d", "--build", "--wait", "--wait-timeout", "180");
  for (const service of services) {
    assert(healthy(service));
    const info = JSON.parse(docker(["inspect", run("ps", "-q", service)]))[0];
    assert.equal(info.Config.User, "node");
    assert.equal(info.RestartCount, 0);
    run("exec", "-T", service, "node", "--input-type=module", "-e", `
      import assert from 'node:assert/strict';import fs from 'node:fs';
      assert.equal(process.getuid(),1000);
      assert.match(fs.readFileSync('/proc/1/comm','utf8'),/^node/);
      assert(!fs.existsSync('/app/apps/'+process.env.SERVICE+'/src'));
      for(const name of ['typescript','tsx','vitest','prisma','eslint'])assert(!fs.existsSync('/app/node_modules/'+name),name);
      for(const path of ['/usr/local/lib/node_modules/npm','/usr/local/bin/npm','/usr/local/bin/npx'])assert(!fs.existsSync(path),path);
      assert.throws(()=>fs.writeFileSync('/app/runtime-write-check','x'));
      fs.writeFileSync('/tmp/runtime-check','ok');fs.unlinkSync('/tmp/runtime-check');`);
  }
  console.log("PASS cold startup: eight migration jobs, nine healthy non-root compiled runtimes, no restarts/dev tools");
  const requestId = randomUUID();
  const response = await fetch("http://localhost:3600/auth/register", { method: "POST", signal: AbortSignal.timeout(10000),
    headers: { "content-type": "application/json", "x-request-id": requestId },
    body: JSON.stringify({ email: `${randomUUID()}@fitsupply.test`, password: "DockerCheck!12345", name: "Docker check" }) });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("x-request-id"), requestId);
  const session = await response.json();
  const cart = await fetch("http://localhost:3600/cart", { headers: { authorization: `Bearer ${session.accessToken}` }, signal: AbortSignal.timeout(10000) });
  assert.equal(cart.status, 200);
  assert.equal(probe("cart-service", "/metrics"), 403);
  assert(run("logs", "--no-color", "api-gateway").includes(requestId));
  console.log("PASS Gateway registration/JWKS/owner Cart flow, correlated stdout, private metrics");

  run("restart", "cart-service", "api-gateway");
  await until(() => healthy("cart-service") && healthy("api-gateway"));
  run("stop", "postgres");
  assert.equal(probe("cart-service", "/health"), 200);
  assert.equal(probe("cart-service", "/ready"), 503);
  run("start", "postgres");
  await until(() => services.every(healthy));
  run("stop", "rabbitmq");
  await until(() => probe("notification-service", "/ready") === 503);
  assert.equal(probe("shipping-service", "/ready"), 200);
  run("start", "rabbitmq");
  await until(() => services.every(healthy));
  console.log("PASS application/Gateway/PostgreSQL/RabbitMQ restart and readiness recovery");

  run("stop", "notification-service");
  const orderId = randomUUID();
  const eventId = randomUUID();
  const event = { eventId, eventType: "order.confirmed", eventVersion: 1, occurredAt: new Date().toISOString(),
    correlationId: randomUUID(), causationId: null, producer: { service: "order-service" }, data: { orderId, userId: session.user.id } };
  // Use the already installed production amqplib; no host broker port needed.
  run("exec", "-T", "order-service", "node", "--input-type=module", "-e", `
    import amqp from 'amqplib';const c=await amqp.connect(process.env.RABBITMQ_URL);const ch=await c.createConfirmChannel();
    for(let i=0;i<2;i++)ch.publish('domain.events','order.confirmed',Buffer.from(${JSON.stringify(JSON.stringify(event))}),{persistent:true,contentType:'application/json',messageId:'${eventId}'});
    await ch.waitForConfirms();await ch.close();await c.close();`);
  run("up", "-d", "--no-deps", "--force-recreate", "--wait", "--wait-timeout", "120", "postgres", "rabbitmq");
  assert.equal(sql("auth_db", `SELECT count(*) FROM "User" WHERE id='${session.user.id}'`), "1");
  run("start", "notification-service");
  await until(() => sql("notification_db", `SELECT count(*) FROM "NotificationDelivery" d JOIN "Notification" n ON n.id=d."notificationId" WHERE n."sourceEventId"='${eventId}' AND d.status='SENT'`) === "1");
  assert.equal(sql("notification_db", `SELECT count(*) FROM "FakeEmailReceipt"`), "1");
  console.log("PASS PostgreSQL and queued RabbitMQ data survive container recreation; duplicate event yields one sent delivery");

  let requestCount = 0;
  let stopping = false;
  const activity = (async () => {
    while (!stopping) {
      try { if ((await fetch("http://localhost:3600/health", { signal: AbortSignal.timeout(5000) })).ok) requestCount++; }
      catch { /* Connections may close after Gateway has drained. */ }
    }
  })();
  await until(() => requestCount > 0);
  const stop = spawn("docker", [...compose, "stop"], { env, stdio: "ignore", timeout: 60000 });
  try { await new Promise((resolve, reject) => { stop.once("error", reject); stop.once("exit", code => code === 0 ? resolve() : reject(new Error(`compose stop: ${code}`))); }); }
  finally { stopping = true; await activity; }
  stopped = true;
  for (const service of services) {
    const info = JSON.parse(docker(["inspect", run("ps", "-a", "-q", service)]))[0];
    assert.equal(info.State.ExitCode, 0, service);
    assert.equal(info.State.OOMKilled, false);
    const logs = run("logs", "--no-color", service);
    assert(logs.includes('"signal":"SIGTERM"'), service);
    assert(logs.includes("shutdown completed"), service);
    assert(!logs.includes("shutdown timed out"), service);
  }
  console.log("PASS compose stop during HTTP activity: nine SIGTERM drains, exit 0, no SIGKILL/OOM/timeout");
} finally {
  if (owned) {
    composeDiagnostics(compose, "docker-runtime", env);
    if (!stopped) console.error(run("logs", "--tail", "20", "--no-color"));
    run("down", "-v", "--remove-orphans");
  }
}
