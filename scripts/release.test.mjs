import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applications, owners, components, requiredJobs, newManifest, validateManifest, historiesExtend, canRollback, verifyCi } from "./release.mjs";
import { deployRelease } from "./deploy.mjs";

const repository = "baokimho/FitSupplyPro";
const revision = "a".repeat(40);
function fixture() {
  const manifest = newManifest({ kind: "rehearsal", repository, gitSha: revision, releaseId: "rehearsal-a", registry: "localhost:5001/fitsupply-release-rehearsal" });
  manifest.images = Object.fromEntries(components.map(name => [name, `${manifest.registry}-${name}@sha256:${"b".repeat(64)}`]));
  return manifest;
}

test("release includes exactly nine runtimes and eight owned executable migration images", () => {
  const manifest = validateManifest(fixture());
  assert.equal(applications.length, 9);
  assert.equal(owners.length, 8);
  assert.equal(Object.keys(manifest.images).length, 17);
  assert(Object.values(manifest.migrationHistory).every(history => history.length > 0));
});

for (const [name, mutate] of [
  ["mutable tag", m => { m.images["api-gateway"] = `${m.registry}-api-gateway:latest`; }],
  ["swapped service", m => { m.images["auth-service"] = m.images["cart-service"]; }],
  ["missing migration image", m => { delete m.images["migrate-auth"]; }],
  ["unexpected secret field", m => { m.env = { password: "synthetic" }; }],
  ["unowned registry", m => { m.registry = "ghcr.io/other/repository"; }],
  ["rewritten checksum", m => { m.migrationHistory["auth-service"][0].checksum = "invalid"; }],
]) test(`manifest rejects ${name}`, () => { const manifest = fixture(); mutate(manifest); assert.throws(() => validateManifest(manifest)); });

test("rollback requires completed migrations, exact reviewed prior release and append-only history", () => {
  const previous = fixture();
  const next = globalThis.structuredClone(previous);
  next.releaseId = "rehearsal-b";
  assert.equal(canRollback(next, previous, true), false);
  next.rollbackCompatibleWith = previous.releaseId;
  assert.equal(canRollback(next, previous, false), false);
  assert.equal(canRollback(next, previous, true), true);
  next.migrationHistory["auth-service"].push({ name: "20990101000000_expand", checksum: "c".repeat(64) });
  assert.equal(canRollback(next, previous, true), true);
  assert.equal(historiesExtend(previous.migrationHistory, next.migrationHistory), false);
  next.migrationHistory["auth-service"][0].checksum = "d".repeat(64);
  assert.equal(canRollback(next, previous, true), false);
});

function ciResponses() {
  return {
    "": { full_name: repository, default_branch: "main" },
    "/actions/runs/42": { workflow_id: 7, path: ".github/workflows/ci.yml", event: "push", repository: { full_name: repository }, head_repository: { full_name: repository }, head_branch: "main", status: "completed", conclusion: "success", head_sha: revision, run_attempt: 2 },
    "/actions/workflows/ci.yml": { id: 7 },
    "/actions/runs/42/attempts/2/jobs?per_page=100": { total_count: 5, jobs: requiredJobs.map(name => ({ name, status: "completed", conclusion: "success" })) },
    [`/compare/${revision}...main`]: { status: "identical" },
    "/branches/main": { commit: { sha: revision } },
  };
}

test("CI gate verifies exact workflow, latest attempt jobs, repository and commit ancestry", async () => {
  const responses = ciResponses();
  const proof = await verifyCi({ repository, runId: "42", automatic: true }, async (_repo, path) => globalThis.structuredClone(responses[path]));
  assert.equal(proof.headSha, revision);
  assert.equal(proof.runId, 42);
});
for (const [name, mutate] of [
  ["PR CI", r => { r["/actions/runs/42"].event = "pull_request"; }],
  ["fork source", r => { r["/actions/runs/42"].head_repository.full_name = "fork/FitSupplyPro"; }],
  ["failed security gate", r => { r["/actions/runs/42/attempts/2/jobs?per_page=100"].jobs.at(-1).conclusion = "failure"; }],
  ["skipped test gate", r => { r["/actions/runs/42/attempts/2/jobs?per_page=100"].jobs[1].conclusion = "skipped"; }],
  ["different workflow", r => { r["/actions/workflows/ci.yml"].id = 8; }],
  ["diverged commit", r => { r[`/compare/${revision}...main`].status = "diverged"; }],
  ["obsolete automatic release", r => { r["/branches/main"].commit.sha = "e".repeat(40); }],
]) test(`CI gate rejects ${name}`, async () => {
  const responses = ciResponses(); mutate(responses);
  await assert.rejects(verifyCi({ repository, runId: "42", automatic: true }, async (_repo, path) => globalThis.structuredClone(responses[path])));
});

test("concurrent deployment is rejected without touching existing lock or Docker", async () => {
  const directory = mkdtempSync(join(tmpdir(), "fitsupply-release-lock-"));
  const project = "fitsupply-release-rehearsal";
  const state = join(directory, project);
  const lock = join(state, "deployment.lock");
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, "owner.json"), "existing-owner");
  const manifest = join(directory, "manifest.json");
  writeFileSync(manifest, JSON.stringify(fixture()));
  try {
    await assert.rejects(deployRelease({ manifest, project, stateRoot: directory }), /EEXIST/);
    assert.equal(readFileSync(join(lock, "owner.json"), "utf8"), "existing-owner");
  } finally {
    unlinkSync(join(lock, "owner.json")); unlinkSync(manifest);
    rmdirSync(lock); rmdirSync(state); rmdirSync(directory);
  }
});
