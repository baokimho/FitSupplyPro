// Owns only a loopback registry and fitsupply-release-rehearsal disposable volumes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { applications, owners, root, execute, atomicJson, newManifest, buildImages, validateManifest, writeReleaseManifest } from "./release.mjs";
import { deployRelease, rollbackRelease, deploymentContext } from "./deploy.mjs";

const { values } = parseArgs({ options: { manifest: { type: "string" } } });
const project = "fitsupply-release-rehearsal";
const registryName = "fitsupply-release-registry-rehearsal";
const registryImage = "registry:3@sha256:38907510915c3f1604c7e83d6ab602ab3020d092f73bdaed8696773693ff768c";
const session = randomUUID();
const reports = join(root, "reports", "release-rehearsal", session);
const stateRoot = join(root, ".release-state", "rehearsal", session);
const state = join(stateRoot, project);
const sessionLock = join(root, ".release-state", "rehearsal-session.lock");
const env = { ...process.env, POSTGRES_USER: "fitsupply_release_test", POSTGRES_PASSWORD: "disposable_release_password",
  RABBITMQ_USER: "fitsupply_release_test", RABBITMQ_PASSWORD: "disposable_release_password", GATEWAY_SECRET: "disposable_release_internal_secret",
  COMPOSE_RABBITMQ_URL: "amqp://fitsupply_release_test:disposable_release_password@rabbitmq:5672",
  GATEWAY_PORT: "3700", GATEWAY_BIND_ADDRESS: "127.0.0.1", CORS_ALLOWED_ORIGINS: "http://localhost:3700",
  EVENT_DRIVEN_CHECKOUT: "false", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "", COMPOSE_PARALLEL_LIMIT: "2" };
for (const owner of owners) {
  const name = owner.split("-")[0];
  env[`${name.toUpperCase()}_DATABASE_URL`] = `postgresql://fitsupply_release_test:disposable_release_password@postgres:5432/${name}_db`;
}
for (const kind of ["private", "public"]) env[`JWT_${kind.toUpperCase()}_KEY_BASE64`] = readFileSync(join(root, "tests", "fixtures", "auth-keys", `${kind}.json`)).toString("base64");
const options = { project, envFile: join(root, ".env.compose.example"), env, stateRoot, waitSeconds: 90 };
const summary = { mode: values.manifest ? "immutable-manifest-redeployment" : "local-fault-rehearsal", session, checks: {}, outcome: "running" };
let context;
let ownsRegistry = false;
let ownsProject = false;

const record = (name, value = "passed") => { summary.checks[name] = value; atomicJson(join(reports, "summary.json"), summary); console.log(`[rehearsal] ${name}: ${value}`); };
const writeManifest = manifest => { const file = join(reports, `${manifest.releaseId}.json`); writeReleaseManifest(file, manifest); return file; };
const deploy = (manifest, extra = {}) => deployRelease({ ...options, manifest: writeManifest(manifest), ...extra });
const current = () => JSON.parse(readFileSync(join(state, "releases.json"), "utf8")).current;
async function expectFailure(manifest, stage, rollback, extra = {}) {
  let failure;
  try { await deploy(manifest, extra); } catch (error) { failure = error; }
  assert(failure?.report, "Failed release must return a recorded non-success outcome");
  assert.equal(failure.report.outcome, "failed");
  assert.equal(failure.report.failedStage, stage);
  assert.equal(failure.report.rollback, rollback);
  return failure.report;
}

function faultyImage(base, name, releaseId, command) {
  const directory = join(reports, releaseId);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "Dockerfile"), `FROM ${base.images[name]}\nCMD ${JSON.stringify(command)}\n`);
  const tag = `${base.registry}-${name}:${releaseId}`;
  execute("docker", ["buildx", "build", "--platform", "linux/amd64", "--load", "--tag", tag, directory]);
  execute("docker", ["push", tag]);
  const image = JSON.parse(execute("docker", ["image", "inspect", tag]))[0];
  return image.RepoDigests.find(ref => ref.startsWith(`${base.registry}-${name}@sha256:`));
}

mkdirSync(join(root, ".release-state"), { recursive: true });
mkdirSync(sessionLock);
mkdirSync(reports, { recursive: true });
try {
  const endpoint = env.DOCKER_HOST || JSON.parse(execute("docker", ["context", "inspect"]))[0].Endpoints.docker.Host;
  assert(/^(unix|npipe):\/\//.test(endpoint), "Rehearsal must use local Docker");
  assert.equal(execute("docker", ["ps", "--all", "--quiet", "--filter", `label=com.docker.compose.project=${project}`]), "", "Previous rehearsal resources require manual inspection/cleanup");
  let baseline;
  if (values.manifest) {
    baseline = validateManifest(JSON.parse(readFileSync(resolve(values.manifest), "utf8")));
    assert(baseline.kind === "published" || (process.env.GITHUB_ACTIONS !== "true" && baseline.kind === "rehearsal"), "Hosted rehearsal requires published artifact; local manifest reuse stays uncertified");
    assert.equal(baseline.gitSha, execute("git", ["rev-parse", "HEAD"]));
  } else {
    assert.equal(execute("docker", ["ps", "--all", "--quiet", "--filter", `name=^${registryName}$`]), "", "Registry rehearsal already running");
    execute("docker", ["run", "--detach", "--rm", "--name", registryName, "--publish", "127.0.0.1:5001:5000", registryImage]);
    ownsRegistry = true;
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      try { const response = await globalThis.fetch("http://localhost:5001/v2/", { signal: globalThis.AbortSignal.timeout(1000), headers: { connection: "close" } }); ready = response.status === 200; await response.text(); if (ready) break; }
      catch { /* Bounded loopback registry startup. */ }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(ready, "Local registry readiness timed out");
    const repository = process.env.GITHUB_REPOSITORY ?? execute("git", ["remote", "get-url", "origin"]).match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)[1];
    baseline = newManifest({ kind: "rehearsal", repository, gitSha: execute("git", ["rev-parse", "HEAD"]),
      releaseId: `rehearsal-a-${session}`, registry: "localhost:5001/fitsupply-release-rehearsal" });
    buildImages(baseline, env);
    record("seventeen-production-targets-built-and-pushed-locally");
  }
  context = deploymentContext(options, join(reports, "cleanup"), baseline);
  ownsProject = true;
  assert.equal((await deploy(baseline)).outcome, "success");
  record("eight-migrations-nine-ready-apps-http-jwks-catalog-and-broker-smoke");
  assert.equal(current().releaseId, baseline.releaseId);

  if (!values.manifest) {
    const response = await globalThis.fetch("http://localhost:3700/auth/register", { method: "POST", signal: globalThis.AbortSignal.timeout(10000),
      headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ email: `${session}@fitsupply.test`, password: "RehearsalFixture!12345", name: "Release rehearsal" }) });
    assert.equal(response.status, 201);
    const user = await response.json();
    const cart = await globalThis.fetch("http://localhost:3700/cart", { signal: globalThis.AbortSignal.timeout(10000), headers: { authorization: `Bearer ${user.accessToken}`, connection: "close" } });
    assert.equal(cart.status, 200); await cart.text();
    assert(/^[a-z0-9-]+$/i.test(user.user.id));
    const retained = () => assert.equal(context.compose(["exec", "-T", "postgres", "psql", "-U", env.POSTGRES_USER, "-d", "auth_db", "-At", "-c", `SELECT count(*) FROM "User" WHERE id='${user.user.id}'`]), "1");
    record("isolated-registration-jwks-owner-cart-business-flow");

    const approved = { ...globalThis.structuredClone(baseline), releaseId: `rehearsal-b-${session}`, rollbackCompatibleWith: baseline.releaseId };
    await deploy(approved);
    assert.equal((await rollbackRelease(options)).outcome, "success");
    assert.equal(current().releaseId, baseline.releaseId); retained();
    record("explicit-application-rollback-without-migration-rerun");

    const badGateway = status => ["node", "--input-type=module", "-e", `import http from 'node:http';http.createServer((q,s)=>{s.statusCode=q.url==='/health'||(q.url==='/ready'&&${status}===200)?200:503;s.end('{}')}).listen(Number(process.env.PORT),'0.0.0.0')`];
    const broken = { ...globalThis.structuredClone(baseline), releaseId: `rehearsal-smoke-${session}`, rollbackCompatibleWith: baseline.releaseId };
    broken.images["api-gateway"] = faultyImage(baseline, "api-gateway", broken.releaseId, badGateway(200));
    await expectFailure(broken, "smoke", "passed");
    assert.equal(current().releaseId, baseline.releaseId); retained();
    for (const service of applications) {
      const id = context.compose(["ps", "-q", service], { quiet: true });
      const running = JSON.parse(context.docker(["inspect", id], { quiet: true }))[0];
      const expected = JSON.parse(context.docker(["image", "inspect", baseline.images[service]], { quiet: true }))[0];
      assert.equal(running.Image, expected.Id);
    }
    record("healthy-but-broken-http-smoke-rejected-and-exact-nine-image-rollback");

    const failedMigration = { ...globalThis.structuredClone(baseline), releaseId: `rehearsal-migration-${session}`, rollbackCompatibleWith: baseline.releaseId };
    failedMigration.images["migrate-notification"] = faultyImage(baseline, "migrate-notification", failedMigration.releaseId, ["node", "-e", "process.exit(42)"]);
    const migrationFailure = await expectFailure(failedMigration, "migrations", "manual-intervention-required");
    assert.equal(migrationFailure.migrations["migrate-notification"], "failed");
    assert.equal(current().releaseId, baseline.releaseId); retained();
    await deploy(baseline);
    record("migration-job-failure-blocks-startup-preserves-data-forward-recovery");

    const unapproved = { ...globalThis.structuredClone(baseline), releaseId: `rehearsal-unready-${session}` };
    unapproved.images["api-gateway"] = faultyImage(baseline, "api-gateway", unapproved.releaseId, badGateway(503));
    await expectFailure(unapproved, "readiness", "manual-intervention-required", { waitSeconds: 15 });
    assert.equal(current().releaseId, baseline.releaseId); retained();
    await deploy(baseline);
    record("unready-release-without-compatibility-review-never-auto-rolls-back");

    const invalidConfig = { ...globalThis.structuredClone(baseline), releaseId: `rehearsal-recovery-failure-${session}`, rollbackCompatibleWith: baseline.releaseId };
    await expectFailure(invalidConfig, "readiness", "failed", { waitSeconds: 15, env: { ...env, JWT_PRIVATE_KEY_BASE64: "invalid-rehearsal-key" } });
    assert.equal(current().releaseId, baseline.releaseId); retained();
    await deploy(baseline);
    record("rollback-failure-reported-apps-stopped-config-repair-recovers");
  }
  summary.outcome = "success";
} catch (error) {
  summary.outcome = "failed";
  summary.error = error.message;
  process.exitCode = 1;
} finally {
  try {
    if (ownsProject) context.compose(["down", "--volumes", "--remove-orphans"]);
    if (ownsRegistry) execute("docker", ["rm", "--force", registryName]);
    if (ownsProject) {
      for (const command of [["ps", "--all", "--quiet"], ["volume", "ls", "--quiet"], ["network", "ls", "--quiet"]]) {
        assert.equal(execute("docker", [...command, "--filter", `label=com.docker.compose.project=${project}`]), "");
      }
    }
    record("disposable-resource-cleanup");
  } catch (error) { summary.cleanupError = error.message; summary.outcome = "failed"; process.exitCode = 1; }
  if (existsSync(state)) cpSync(state, join(reports, "state"), { recursive: true });
  const credentials = [env.POSTGRES_PASSWORD, env.RABBITMQ_PASSWORD, env.GATEWAY_SECRET, env.JWT_PRIVATE_KEY_BASE64, "invalid-rehearsal-key"];
  try {
    for (const file of readdirSync(reports, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())) {
      const text = readFileSync(join(file.parentPath, file.name), "utf8");
      assert(credentials.every(value => !text.includes(value)), "Credential value leaked into rehearsal artifact");
    }
    record("artifact-credential-redaction");
  } catch (error) { summary.secretsError = error.message; summary.outcome = "failed"; process.exitCode = 1; }
  summary.finishedAt = new Date().toISOString();
  atomicJson(join(reports, "summary.json"), summary);
  atomicJson(join(root, "reports", "release-rehearsal", "latest.json"), { session, outcome: summary.outcome, report: join(reports, "summary.json") });
  rmdirSync(sessionLock);
  console.log(`[rehearsal] ${summary.outcome}: ${join(reports, "summary.json")}`);
  // Credential values remain in memory only; never copy env/config/inspect to artifacts.
  for (const file of readdirSync(reports)) assert(!file.endsWith(".env"));
}
