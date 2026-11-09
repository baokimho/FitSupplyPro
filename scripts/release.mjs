import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { redactDiagnostics } from "./ci-reports.mjs";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const applications = ["api-gateway", "auth-service", "catalog-service", "inventory-service", "order-service", "cart-service", "payment-service", "shipping-service", "notification-service"];
export const owners = applications.filter(name => name !== "api-gateway");
export const migrationJob = owner => `migrate-${owner.split("-")[0]}`;
export const components = [...applications, ...owners.map(migrationJob)];
export const requiredJobs = ["Repository and static checks", "Unit tests", "Integration tests", "Docker, E2E and image security", "Dependency and secret security"];
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const identifier = /^[a-z0-9][a-z0-9.-]{0,119}$/;
const repositoryName = /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/;
const hash = text => createHash("sha256").update(text.replaceAll("\r\n", "\n")).digest("hex");
const exactKeys = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());

export function atomicJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

export function execute(command, args, options = {}) {
  const env = options.env ?? process.env;
  const result = spawnSync(command, args, {
    cwd: root, env, encoding: "utf8", timeout: options.timeout ?? 600000,
    maxBuffer: 20_000_000, input: options.input, windowsHide: true,
  });
  const output = redactDiagnostics(`${result.stdout ?? ""}\n${result.stderr ?? ""}`, env);
  options.log?.(`${command} ${args[0]}: exit=${result.status}\n${output}`);
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed (${result.status}): ${result.error?.message ?? output.slice(-6000)}`);
  return (result.stdout ?? "").trim();
}

export function composeContract(directory = root) {
  return hash(["docker-compose.yml", "docker/postgres/init-databases.sh"].map(file => `${file}\0${readFileSync(join(directory, file), "utf8")}`).join("\0"));
}

export function migrationHistory(directory = root) {
  return Object.fromEntries(owners.map(owner => {
    const base = join(directory, "apps", owner, "prisma", "migrations");
    return [owner, readdirSync(base).sort().filter(name => existsSync(join(base, name, "migration.sql")))
      .map(name => ({ name, checksum: hash(readFileSync(join(base, name, "migration.sql"), "utf8")) }))];
  }));
}

export function historiesExtend(next, previous) {
  return owners.every(owner => previous[owner].every((entry, i) => next[owner][i]?.name === entry.name && next[owner][i]?.checksum === entry.checksum));
}

export function canRollback(candidate, previous, migrationsCompleted) {
  return Boolean(previous && migrationsCompleted && candidate.rollbackCompatibleWith === previous.releaseId &&
    candidate.composeContract === previous.composeContract && historiesExtend(candidate.migrationHistory, previous.migrationHistory));
}

export function validateManifest(manifest) {
  exactKeys(manifest, ["schemaVersion", "kind", "releaseId", "repository", "gitSha", "createdAt", "ci", "workflowRun", "registry", "images", "migrationHistory", "composeContract", "rollbackCompatibleWith"]);
  assert.equal(manifest.schemaVersion, 1);
  assert(["published", "rehearsal"].includes(manifest.kind));
  assert(identifier.test(manifest.releaseId) && sha.test(manifest.gitSha) && repositoryName.test(manifest.repository));
  assert.equal(new Date(manifest.createdAt).toISOString(), manifest.createdAt);
  assert(digest.test(manifest.composeContract));
  assert(manifest.rollbackCompatibleWith === null || identifier.test(manifest.rollbackCompatibleWith));
  if (manifest.kind === "published") {
    assert.equal(manifest.registry, `ghcr.io/${manifest.repository.toLowerCase()}`);
    exactKeys(manifest.ci, ["runId", "headSha", "workflowId", "path", "event", "conclusion"]);
    assert(Number.isSafeInteger(manifest.ci.runId) && manifest.ci.runId > 0);
    assert(Number.isSafeInteger(manifest.ci.workflowId) && manifest.ci.workflowId > 0);
    assert.equal(manifest.ci.headSha, manifest.gitSha);
    assert.equal(manifest.ci.path, ".github/workflows/ci.yml");
    assert.equal(manifest.ci.event, "push");
    assert.equal(manifest.ci.conclusion, "success");
    const runPrefix = `https://github.com/${manifest.repository}/actions/runs/`;
    assert(typeof manifest.workflowRun === "string" && manifest.workflowRun.startsWith(runPrefix) && /^\d+$/.test(manifest.workflowRun.slice(runPrefix.length)));
  } else {
    assert(/^localhost:\d{1,5}\/fitsupply-release-rehearsal$/.test(manifest.registry));
    assert.equal(manifest.ci, null);
    assert.equal(manifest.workflowRun, null);
  }
  exactKeys(manifest.images, components);
  for (const name of components) {
    const prefix = `${manifest.registry}-${name}@sha256:`;
    assert(typeof manifest.images[name] === "string" && manifest.images[name].startsWith(prefix) && digest.test(manifest.images[name].slice(prefix.length)), `${name}: immutable owned image required`);
  }
  exactKeys(manifest.migrationHistory, owners);
  for (const owner of owners) {
    const history = manifest.migrationHistory[owner];
    assert(Array.isArray(history) && history.length > 0);
    assert.deepEqual(history.map(entry => entry.name), [...new Set(history.map(entry => entry.name))].sort());
    for (const entry of history) {
      exactKeys(entry, ["name", "checksum"]);
      assert(/^[A-Za-z0-9_-]+$/.test(entry.name) && digest.test(entry.checksum));
    }
  }
  return manifest;
}

export function writeReleaseManifest(file, manifest) {
  atomicJson(file, validateManifest(manifest));
  writeFileSync(`${file}.sha256`, `${hash(readFileSync(file, "utf8"))}  ${basename(file)}\n`);
}

async function githubRequest(repository, endpoint) {
  const response = await globalThis.fetch(`https://api.github.com/repos/${repository}${endpoint}`, {
    headers: { accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", connection: "close",
      ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
    signal: globalThis.AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`GitHub CI verification API failed: HTTP ${response.status}`);
  return response.json();
}

export async function verifyCi({ repository, runId, automatic = false }, request = githubRequest) {
  assert(repositoryName.test(repository) && /^[1-9]\d*$/.test(String(runId)) && Number.isSafeInteger(Number(runId)), "Explicit repository and CI run ID required");
  const repo = await request(repository, "");
  assert.equal(repo.full_name, repository);
  assert.equal(repo.default_branch, "main", "Update release/CI branch policy explicitly if default branch changes");
  const run = await request(repository, `/actions/runs/${runId}`);
  const workflow = await request(repository, "/actions/workflows/ci.yml");
  assert.equal(run.workflow_id, workflow.id);
  assert.equal(run.path, ".github/workflows/ci.yml");
  assert.equal(run.event, "push", "PR-triggered CI cannot authorize publication");
  assert.equal(run.repository.full_name, repository);
  assert.equal(run.head_repository.full_name, repository);
  assert.equal(run.head_branch, repo.default_branch);
  assert.equal(run.status, "completed");
  assert.equal(run.conclusion, "success", "All Phase 21 security and functional gates must pass");
  assert(sha.test(run.head_sha));
  const jobs = await request(repository, `/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`);
  assert.equal(jobs.total_count, requiredJobs.length, "CI job set changed; review release gate");
  assert.deepEqual(jobs.jobs.map(job => job.name).sort(), [...requiredJobs].sort());
  assert(jobs.jobs.every(job => job.status === "completed" && job.conclusion === "success"), "Skipped, stale or failed CI jobs cannot authorize publication");
  const comparison = await request(repository, `/compare/${run.head_sha}...${repo.default_branch}`);
  assert(["ahead", "identical"].includes(comparison.status), "Release commit must belong to default-branch history");
  if (automatic) {
    const branch = await request(repository, `/branches/${repo.default_branch}`);
    assert.equal(branch.commit.sha, run.head_sha, "Obsolete CI completion cannot publish automatically");
  }
  return { runId: Number(runId), headSha: run.head_sha, workflowId: workflow.id, path: run.path, event: run.event, conclusion: run.conclusion };
}

export function newManifest({ kind, repository, gitSha, releaseId, registry, ci = null, workflowRun = null, rollbackCompatibleWith = null }) {
  return { schemaVersion: 1, kind, releaseId, repository, gitSha, createdAt: new Date().toISOString(), ci, workflowRun, registry,
    images: {}, migrationHistory: migrationHistory(), composeContract: composeContract(), rollbackCompatibleWith };
}

export function buildImages(manifest, env = process.env) {
  for (const name of components) {
    const owner = owners.find(service => migrationJob(service) === name);
    const service = owner ?? name;
    const target = owner ? "migration" : "runtime";
    const image = `${manifest.registry}-${name}`;
    const tag = `${image}:${manifest.releaseId}`;
    console.log(`[release] build/push ${name} (${target})`);
    execute("docker", ["buildx", "build", "--platform", "linux/amd64", "--load", "--target", target, "--build-arg", `SERVICE=${service}`, "--tag", tag,
      "--label", `org.opencontainers.image.source=https://github.com/${manifest.repository}`,
      "--label", `org.opencontainers.image.revision=${manifest.gitSha}`, "--label", `org.opencontainers.image.version=${manifest.releaseId}`,
      "--label", `org.opencontainers.image.created=${manifest.createdAt}`, "--label", `com.fitsupply.service=${name}`, "--label", `com.fitsupply.target=${target}`, "."], { env });
    execute("docker", ["push", tag], { env });
    const info = JSON.parse(execute("docker", ["image", "inspect", tag], { env }))[0];
    const reference = info.RepoDigests.find(value => value.startsWith(`${image}@sha256:`));
    assert(reference, `${name}: registry did not supply immutable digest`);
    manifest.images[name] = reference;
  }
  return validateManifest(manifest);
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    "ci-run": { type: "string" }, automatic: { type: "boolean", default: false }, output: { type: "string" },
    "rollback-compatible-with": { type: "string" },
  } });
  const repository = process.env.GITHUB_REPOSITORY;
  const ci = await verifyCi({ repository, runId: values["ci-run"], automatic: values.automatic });
  if (positionals[0] === "verify-ci" && positionals.length === 1) {
    console.log(JSON.stringify(ci));
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `sha=${ci.headSha}\nci_run=${ci.runId}\n`, { flag: "a" });
    return;
  }
  assert.deepEqual(positionals, ["publish"]);
  assert.equal(process.env.GITHUB_ACTIONS, "true", "Publication runs only through configured trusted workflow");
  assert.equal(process.env.RELEASE_ENABLED, "true", "Configure explicit release opt-in first");
  assert.equal(execute("git", ["rev-parse", "HEAD"]), ci.headSha);
  assert.equal(execute("git", ["status", "--porcelain"]), "", "Published source must be clean");
  assert(values.output && /^\d+$/.test(process.env.GITHUB_RUN_ID) && /^\d+$/.test(process.env.GITHUB_RUN_ATTEMPT));
  const manifest = newManifest({ kind: "published", repository, gitSha: ci.headSha, ci,
    releaseId: `sha-${ci.headSha}-run-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`,
    registry: `ghcr.io/${repository.toLowerCase()}`, workflowRun: `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    rollbackCompatibleWith: values["rollback-compatible-with"] || null });
  assert(manifest.rollbackCompatibleWith === null || identifier.test(manifest.rollbackCompatibleWith));
  buildImages(manifest);
  await verifyCi({ repository, runId: values["ci-run"], automatic: values.automatic });
  writeReleaseManifest(resolve(values.output), manifest);
  console.log(`[release] complete ${manifest.releaseId}: 9 runtimes + 8 migration images`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(redactDiagnostics(error.message, process.env)); process.exitCode = 1; });
}
