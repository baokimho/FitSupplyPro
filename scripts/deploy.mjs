import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import { applications, owners, components, migrationJob, root, atomicJson, execute, validateManifest, composeContract, historiesExtend, canRollback } from "./release.mjs";
import { redactDiagnostics } from "./ci-reports.mjs";

const readJson = file => JSON.parse(readFileSync(file, "utf8"));
const readState = (directory, name) => existsSync(join(directory, name)) ? validateManifest(readJson(join(directory, name))) : null;
const releasesAt = directory => {
  if (!existsSync(join(directory, "releases.json"))) return { current: null, previous: null };
  const releases = readJson(join(directory, "releases.json"));
  validateManifest(releases.current);
  if (releases.previous) validateManifest(releases.previous);
  return releases;
};

export function deploymentContext(options, directory, manifest) {
  assert(/^fitsupply-[a-z0-9][a-z0-9-]{0,50}$/.test(options.project));
  assert(!["fitsupply-test", "fitsupply-test-db", "fitsupply-e2e", "fitsupply-docker-check"].includes(options.project), "Existing dev/test project cannot be a deployment target");
  const env = { ...process.env, ...parseEnv(readFileSync(resolve(options.envFile), "utf8")), ...options.env };
  if (manifest.kind === "rehearsal") {
    assert.equal(options.project, "fitsupply-release-rehearsal", "Uncertified rehearsal images cannot target another environment");
    assert.equal(env.GATEWAY_BIND_ADDRESS ?? "127.0.0.1", "127.0.0.1");
    const endpoint = env.DOCKER_HOST || JSON.parse(execute("docker", ["context", "inspect"], { env }))[0].Endpoints.docker.Host;
    assert(/^(unix|npipe):\/\//.test(endpoint), "Rehearsal requires local Docker, never a remote context");
  }
  assert.equal(manifest.composeContract, composeContract(), "Deployment infrastructure contract changed; review it separately");
  const override = join(directory, "compose.json");
  atomicJson(override, { services: Object.fromEntries(components.map(name => [name, { image: manifest.images[name], pull_policy: "never" }])) });
  const args = ["compose", "--env-file", resolve(options.envFile), "-p", options.project, "-f", join(root, "docker-compose.yml"), "-f", override];
  const log = output => appendFileSync(join(directory, "commands.log"), `${redactDiagnostics(output, env)}\n`, { mode: 0o600 });
  const docker = (command, settings = {}) => execute("docker", command, { env, log: settings.quiet ? undefined : log, ...settings });
  const compose = (command, settings) => docker([...args, ...command], settings);
  return { env, args, docker, compose, log };
}

function prepareImages(context, manifest) {
  const ids = {};
  for (const name of components) {
    const reference = manifest.images[name];
    // Retain cached immutable images for recovery even when registry is unavailable.
    try { context.docker(["image", "inspect", reference], { quiet: true }); }
    catch { context.docker(["pull", "--platform", "linux/amd64", reference]); }
    const info = JSON.parse(context.docker(["image", "inspect", reference], { quiet: true }))[0];
    assert.equal(info.Config.Labels["org.opencontainers.image.source"], `https://github.com/${manifest.repository}`, `${name}: wrong source repository`);
    assert.equal(info.Config.Labels["org.opencontainers.image.revision"], manifest.gitSha, `${name}: wrong source revision`);
    assert.equal(info.Config.Labels["com.fitsupply.service"], name, `${name}: wrong service artifact`);
    assert.equal(info.Config.Labels["com.fitsupply.target"], applications.includes(name) ? "runtime" : "migration");
    assert.equal(info.Config.User, "node");
    assert.equal(info.Os, "linux");
    assert.equal(info.Architecture, "amd64");
    ids[name] = info.Id;
  }
  return ids;
}

function startApplications(context, waitSeconds) {
  const up = ["up", "-d", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", "--wait", "--wait-timeout", String(waitSeconds)];
  context.compose([...up, ...owners]);
  context.compose([...up, "api-gateway"]);
}

export async function smoke(context, imageIds) {
  for (const service of applications) {
    const id = context.compose(["ps", "-q", service], { quiet: true });
    assert(id, `${service}: container missing`);
    const info = JSON.parse(context.docker(["inspect", id], { quiet: true }))[0];
    assert.equal(info.Image, imageIds[service], `${service}: wrong running image`);
    assert.equal(info.State.Running, true, service);
    assert.equal(info.State.Health.Status, "healthy", service);
    context.compose(["exec", "-T", service, "node", "--input-type=module", "-e", `
      for (const path of ['/health','/ready']) {
        const r=await fetch('http://127.0.0.1:'+process.env.PORT+path,{signal:AbortSignal.timeout(4000),headers:{connection:'close'}});
        if(r.status!==200)throw new Error(path+' failed: '+r.status);await r.text();
      }`], { timeout: 15000 });
  }
  context.compose(["exec", "-T", "api-gateway", "node", "--input-type=module", "-e", `
    for (const key of ['AUTH','CATALOG','INVENTORY','ORDER','CART','PAYMENT','SHIPPING','NOTIFICATION']) {
      const r=await fetch(process.env[key+'_SERVICE_URL']+'/ready',{signal:AbortSignal.timeout(4000),headers:{connection:'close'}});
      if(r.status!==200)throw new Error(key+' HTTP dependency unavailable');await r.text();
    }
    const r=await fetch(process.env.CATALOG_SERVICE_URL+'/products',{signal:AbortSignal.timeout(4000),headers:{'x-internal-secret':process.env.GATEWAY_SECRET,connection:'close'}});
    if(r.status!==200)throw new Error('Catalog persisted read failed: '+r.status);await r.json();`], { timeout: 45000 });
  const port = context.env.GATEWAY_PORT ?? "3000";
  assert(/^\d+$/.test(port));
  for (const path of ["/health", "/ready", "/auth/jwks"]) {
    const response = await globalThis.fetch(`http://127.0.0.1:${port}${path}`, { signal: globalThis.AbortSignal.timeout(10000), headers: { connection: "close" } });
    assert.equal(response.status, 200, `Gateway smoke ${path}`);
    if (path === "/auth/jwks") {
      const body = await response.json();
      assert(Array.isArray(body.keys) && body.keys.length > 0, "Gateway must proxy usable Auth JWKS");
      assert(body.keys.every(key => !key.d), "Private JWK cannot be public");
    } else await response.text();
  }
  // Unique routing key and exclusive auto-delete queue never touch business queues.
  context.compose(["exec", "-T", "notification-service", "node", "--input-type=module", "-e", `
    import amqp from 'amqplib';import {randomUUID} from 'node:crypto';
    const c=await amqp.connect(process.env.RABBITMQ_URL,{timeout:5000});
    try {
      const ch=await c.createConfirmChannel();await ch.checkExchange('domain.events');
      const {queue}=await ch.assertQueue('',{exclusive:true,autoDelete:true});const key='release-smoke.'+randomUUID();
      await ch.bindQueue(queue,'domain.events',key);ch.publish('domain.events',key,Buffer.from(key));await ch.waitForConfirms();
      const message=await ch.get(queue,{noAck:false});if(!message||message.content.toString()!==key)throw new Error('Broker round trip failed');
      ch.ack(message);await ch.close();
    } finally {await c.close();}`], { timeout: 20000 });
}

function diagnostics(context) {
  for (const command of [["ps", "--all"], ["logs", "--no-color", "--tail", "100"]]) {
    try { context.compose(command, { timeout: 15000 }); }
    catch (error) { context.log(`Diagnostic collection failed: ${error.message}`); }
  }
}

export async function deployRelease(options) {
  assert(Number.isInteger(options.waitSeconds ?? 180) && (options.waitSeconds ?? 180) >= 15 && (options.waitSeconds ?? 180) <= 600);
  const candidate = validateManifest(readJson(resolve(options.manifest)));
  const state = join(resolve(options.stateRoot ?? join(root, ".release-state")), options.project);
  assert(/^fitsupply-[a-z0-9][a-z0-9-]{0,50}$/.test(options.project));
  mkdirSync(state, { recursive: true });
  const lock = join(state, "deployment.lock");
  // ponytail: one controller/state root per environment; add distributed lease before multi-host deployment.
  mkdirSync(lock); // Atomic lock: stale lock requires operator investigation, never expiry guessing.
  const attempt = join(state, "attempts", randomUUID());
  mkdirSync(attempt, { recursive: true });
  const report = { releaseId: candidate.releaseId, gitSha: candidate.gitSha, workflowRun: candidate.workflowRun,
    environment: options.project, startedAt: new Date().toISOString(), stage: "preflight", outcome: "running",
    migrations: {}, smoke: "not-run", rollback: "not-run" };
  let context;
  let migrationsCompleted = false;
  let applicationsStopped = false;
  let previous;
  const save = stage => { report.stage = stage; atomicJson(join(attempt, "result.json"), report); console.log(`[deploy] ${candidate.releaseId}: ${stage}`); };
  try {
    atomicJson(join(lock, "owner.json"), { pid: process.pid, attempt, releaseId: candidate.releaseId });
    context = deploymentContext(options, attempt, candidate);
    save("preflight");
    const releases = releasesAt(state);
    previous = releases.current;
    const intent = readState(state, "schema-intent.json");
    if (intent) assert(historiesExtend(candidate.migrationHistory, intent.migrationHistory), "Forward deployment cannot remove/rewrite attempted migration history");
    if (previous) {
      assert.equal(candidate.repository, previous.repository);
      assert.equal(candidate.composeContract, previous.composeContract);
    }
    const config = JSON.parse(context.compose(["config", "--format", "json"], { quiet: true }));
    for (const service of applications) assert.equal((config.services[service].ports ?? []).length, service === "api-gateway" ? 1 : 0);
    for (const service of ["postgres", "rabbitmq"]) assert.equal((config.services[service].ports ?? []).length, 0);
    const imageIds = prepareImages(context, candidate);
    if (previous) prepareImages(context, previous);
    save("infrastructure");
    context.compose(["up", "-d", "--no-build", "--no-recreate", "--wait", "--wait-timeout", "120", "postgres", "rabbitmq"]);
    // Quiesce all old applications before any schema work; preserve infrastructure/volumes.
    save("quiesce");
    applicationsStopped = true;
    context.compose(["stop", "--timeout", "15", ...applications]);
    atomicJson(join(state, "schema-intent.json"), candidate);
    save("migrations");
    for (const owner of owners) {
      const job = migrationJob(owner);
      report.migrations[job] = "running";
      save("migrations");
      try {
        context.compose(["up", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", "--abort-on-container-exit", "--exit-code-from", job, job]);
        const id = context.compose(["ps", "--all", "-q", job], { quiet: true });
        const info = JSON.parse(context.docker(["inspect", id], { quiet: true }))[0];
        assert.equal(info.State.Status, "exited");
        assert.equal(info.State.ExitCode, 0);
        assert.equal(info.Image, imageIds[job]);
        report.migrations[job] = "passed";
      } catch (error) { report.migrations[job] = "failed"; throw error; }
    }
    migrationsCompleted = true;
    atomicJson(join(state, "schema-completed.json"), candidate);
    save("readiness");
    startApplications(context, options.waitSeconds ?? 180);
    save("smoke");
    report.smoke = "running";
    await smoke(context, imageIds);
    report.smoke = "passed";
    atomicJson(join(state, "releases.json"), { current: candidate,
      previous: previous?.releaseId !== candidate.releaseId ? previous : releases.previous });
    report.outcome = "success";
    save("verified");
    return report;
  } catch (error) {
    report.outcome = "failed";
    report.error = redactDiagnostics(error.message, context?.env ?? {});
    if (report.smoke === "running") report.smoke = "failed";
    report.failedStage = report.stage;
    if (context) {
      diagnostics(context);
      if (applicationsStopped && canRollback(candidate, previous, migrationsCompleted)) {
        try {
          report.rollback = "running";
          save("rollback");
          context.compose(["stop", "--timeout", "15", ...applications]);
          const recovery = deploymentContext(options, join(attempt, "recovery"), previous);
          const ids = prepareImages(recovery, previous);
          startApplications(recovery, options.waitSeconds ?? 180); // --no-deps: never reruns old migrations.
          await smoke(recovery, ids);
          report.rollback = "passed";
        } catch (recoveryError) {
          report.rollback = "failed";
          report.rollbackError = redactDiagnostics(recoveryError.message, context.env);
          try { context.compose(["stop", "--timeout", "15", ...applications]); } catch { /* Preserve original recovery failure. */ }
        }
      } else {
        report.rollback = applicationsStopped ? "manual-intervention-required" : "previous-release-unchanged";
        if (applicationsStopped) {
          try { context.compose(["stop", "--timeout", "15", ...applications]); }
          catch (stopError) { report.stopError = redactDiagnostics(stopError.message, context.env); }
        }
      }
    }
    save("failed");
    throw Object.assign(new Error(`Release ${candidate.releaseId} failed at ${report.failedStage}; rollback=${report.rollback}`), { report });
  } finally {
    report.finishedAt = new Date().toISOString();
    atomicJson(join(attempt, "result.json"), report);
    if (context) diagnostics(context);
    // Remove only this process's lock files; a killed process leaves its lock intact.
    if (existsSync(join(lock, "owner.json"))) unlinkSync(join(lock, "owner.json"));
    rmdirSync(lock);
  }
}

export async function rollbackRelease(options) {
  assert(Number.isInteger(options.waitSeconds ?? 180) && (options.waitSeconds ?? 180) >= 15 && (options.waitSeconds ?? 180) <= 600);
  assert(/^fitsupply-[a-z0-9][a-z0-9-]{0,50}$/.test(options.project));
  const state = join(resolve(options.stateRoot ?? join(root, ".release-state")), options.project);
  const lock = join(state, "deployment.lock");
  mkdirSync(lock);
  const attempt = join(state, "attempts", randomUUID());
  mkdirSync(attempt, { recursive: true });
  const report = { environment: options.project, operation: "rollback", startedAt: new Date().toISOString(), outcome: "running", migrations: "not-run" };
  let context;
  let stopped = false;
  try {
    atomicJson(join(lock, "owner.json"), { pid: process.pid, attempt });
    const releases = releasesAt(state);
    const schema = readState(state, "schema-completed.json");
    const intent = readState(state, "schema-intent.json");
    assert(releases.current && releases.previous && schema && intent, "Verified current/previous release and schema records required");
    assert.deepEqual(schema.migrationHistory, intent.migrationHistory, "Unfinished schema work requires manual recovery first");
    assert.deepEqual(schema.migrationHistory, releases.current.migrationHistory, "Additional schema changes require new compatibility review");
    assert(canRollback(releases.current, releases.previous, true), "Current release does not approve rollback to exact previous release");
    report.from = releases.current.releaseId;
    report.to = releases.previous.releaseId;
    context = deploymentContext(options, attempt, releases.previous);
    const ids = prepareImages(context, releases.previous);
    stopped = true;
    context.compose(["stop", "--timeout", "15", ...applications]);
    startApplications(context, options.waitSeconds ?? 180);
    await smoke(context, ids);
    atomicJson(join(state, "releases.json"), { current: releases.previous, previous: releases.current });
    report.outcome = "success";
    return report;
  } catch (error) {
    report.outcome = "failed";
    report.error = redactDiagnostics(error.message, context?.env ?? {});
    if (context && stopped) {
      try { context.compose(["stop", "--timeout", "15", ...applications]); } catch { /* Manual recovery required. */ }
    }
    throw Object.assign(new Error("Rollback failed; manual recovery required"), { report });
  } finally {
    report.finishedAt = new Date().toISOString();
    atomicJson(join(attempt, "result.json"), report);
    if (context) diagnostics(context);
    if (existsSync(join(lock, "owner.json"))) unlinkSync(join(lock, "owner.json"));
    rmdirSync(lock);
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    manifest: { type: "string" }, project: { type: "string" }, "env-file": { type: "string" },
    "state-root": { type: "string" }, "wait-seconds": { type: "string", default: "180" },
  } });
  assert(positionals.length === 1 && ["deploy", "rollback"].includes(positionals[0]));
  assert((positionals[0] === "rollback" || values.manifest) && values.project && values["env-file"]);
  const options = { manifest: values.manifest, project: values.project, envFile: values["env-file"], stateRoot: values["state-root"], waitSeconds: Number(values["wait-seconds"]) };
  await (positionals[0] === "rollback" ? rollbackRelease(options) : deployRelease(options));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
