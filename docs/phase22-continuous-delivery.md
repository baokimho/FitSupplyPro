# Phase 22 — Continuous delivery and controlled Compose deployment

Status: **PARTIAL** — implementation and local release/deployment/failure rehearsals
verified. Existing Phase 21 security findings and unpublished CI prevent trusted
GHCR/hosted release verification. No live environment was deployed.

Scope: release mechanism and isolated deployment rehearsal. No AWS, Terraform,
CloudFormation, Kubernetes, SSH deployment, live staging/production changes or
GitHub Release publication. Phase 20 Dockerfile/Compose and Phase 21 CI security
policy remain authoritative. No application code, event contract or migration
history is changed.

## P22.1 — Audit and prerequisites

Baseline `cd8ebea`, clean `main`. Remote default branch was still `2104f35` on
2026-11-09; GitHub API returned zero workflow runs for local Phase 21 commit.
There are no existing version tags, registry publishing/deployment scripts,
release manifests, deployment-state records or configured staging-host details.
Branch API reported protection disabled; this change does not alter settings.

Phase 21 local evidence: 888 unit cases + 10 native checks, 349 integration,
19 E2E and Phase 20 Docker verifier passed. Security remains blocking: runtime
audit 1 critical/5 high/1 moderate packages, full audit 35 findings, all nine
runtime images with fixable HIGH/CRITICAL entries. Those are historical local
results, not a successful hosted CI run. **No release may bypass these gates.**

Root Dockerfile builds `runtime` for all nine applications, and `migration` for
eight persistence owners. Both use the existing locked Node/Alpine build inputs.
Production-only runtime pruning, UID 1000, required compiled/generated artifacts,
health checks and graceful shutdown remain unchanged. Migration images contain
locked Prisma tooling and only their owner's schema/history/config.

All four existing Compose configurations and startup dependencies were inspected.
Main Compose gates infrastructure, eight migration jobs, eight domain apps and
Gateway; preserves PostgreSQL/RabbitMQ volumes; publishes Gateway only. All
applications retain read-only filesystems, dropped capabilities and bounded stop.

Existing 43 migration files include destructive historical changes: legacy table
removal and Payment enum replacement/renaming. A green CI run cannot establish
backward compatibility for a new production schema/data migration. Expand-contract
and application/data/config compatibility need explicit human review.

## P22.2–P22.4 — Trusted publication

[release.yml](../.github/workflows/release.yml) has three jobs:

```text
CI completed successfully on main, or manual CI run selection
  Verify trusted CI
    Publish immutable release [GitHub Environment: release]
      Verify isolated deployment [GitHub Environment: rehearsal]
```

Repository variable `RELEASE_ENABLED=true` is explicit publication opt-in. Without
it, publication jobs do not run. Configure `release` Environment required
reviewers/branch restrictions and `rehearsal` Environment as desired. Workflow
concurrency serializes publication/rehearsal without cancelling active work.
No workflow targets an external Docker daemon or live host.

Automatic trigger is `workflow_run` for successful `CI` completion. Trigger
metadata alone is insufficient. `scripts/release.mjs verify-ci` reads GitHub REST
API and requires all of:

1. Exact `ci.yml` workflow ID/path, completed `success`, event `push`.
2. Same repository/head repository and `main` branch, never fork/PR CI.
3. All five named Phase 21 jobs successful in the run's latest attempt; skipped,
   stale, missing or newly changed job sets fail closed.
4. Commit belongs to current default-branch history. Automatic release also
   requires current branch head to equal that exact SHA, rejecting obsolete runs.

Manual `workflow_dispatch` must run on `main`, names explicit `ci_run_id`, and
allows an older validated default-branch ancestor. `rollback_compatible_with` is
optional exact prior **release ID**, reviewed against the selected commit. Blank
means no approved automatic application rollback. Automatic releases default to
blank; use controlled manual release when compatibility approval is required.
No semantic-version convention existed, so version tags/labels are not invented.

Gate code checks out `main`; publisher checks out exact verified SHA. Publisher
requires clean source and repeats CI verification before and after building.
No PR artifacts or PR code are used with package-write credentials. Five CI job
names are an explicit contract; review gate if CI architecture changes.

Publication builds sequentially with the **same root Dockerfile**, selecting
`SERVICE` and `runtime`/`migration`, Linux/amd64. Standard local BuildKit layers
are reused between targets; no untrusted remote cache, host modules or generated
clients enter images. Sequential builds limit peak memory. Build timeout is ten
minutes per Docker command; publication job is bounded at 90 minutes.

GHCR names use lowercased repository prefix:

```text
ghcr.io/baokimho/fitsupplypro-api-gateway
ghcr.io/baokimho/fitsupplypro-auth-service
... all nine application names ...
ghcr.io/baokimho/fitsupplypro-migrate-auth
... all eight migrate-<owner> names ...
tag: sha-<full-40-character-commit>-run-<workflow-run-id>-<attempt>
deployment: <image-name>@sha256:<registry-content-digest>
```

Unique tags identify candidates; tags are not relied on for immutability. No
`latest`, mutable version promotion or registry release aliases. OCI labels record
source repository, revision, version/release ID and creation time; custom labels
identify exact service and target. Image digests are obtained after actual pushes;
no manifest is produced until all seventeen succeed and CI remains valid. A
partial push can leave unpromoted candidate images, never a complete release.

Publisher alone gets `packages: write`, alongside contents/actions read. Gate has
contents/actions read; rehearsal has package/actions/contents read. All actions
pin verified full SHAs. `GITHUB_TOKEN` authenticates through password-stdin into
temporary runner Docker config and logs out afterward. No PAT/production secret
is needed in publisher. Environment files, Docker auth and raw inspect/config
output are never uploaded.

GHCR packages belong to repository owner namespace. Configure repository/package
Actions access, visibility and retention deliberately; do not assume a new package
is public. Private host pulls need separately authorized `read:packages` credentials
or granted workflow access. Retain prior digests/images through rollback window.

## P22.5 — Immutable manifest

Artifact `release-manifest-<attempt>` contains `manifest.json` plus a standard
SHA256 checksum file, retained 90 days. Artifact is a candidate record; successful
publication alone does not certify deployment. Require all three release jobs to
succeed, including isolated deployment; skipped jobs do not certify a release.
Preserve approved artifacts externally
before retention expires; no registry cleanup policy is installed here.

Manifest version 1 contains:

- `kind: published`, unique release ID, repository, Git SHA, creation time.
- Verified CI run/head/workflow ID/path/event/conclusion and release workflow URL.
- Seventeen exact image references: nine apps plus eight migration jobs.
- Eight owners' ordered migration names and SHA256 checksums, normalized to LF.
- Hash of existing main Compose and DB initializer as deployment contract.
- `rollbackCompatibleWith`: reviewed exact previous release ID or `null`.

Validator rejects missing/extra images, mutable references, swapped/unowned image
names, malformed histories, mismatched CI SHA and extra fields including secrets.
Only `kind: rehearsal` permits loopback registry refs; such manifests require
exact disposable project `fitsupply-release-rehearsal` and local Docker context.
They carry `ci: null` and cannot authorize GHCR publishing or a different target.

The rehearsal manifest is not evidence CI passed. All production publication
requires real GitHub API verification. Digest/checksum integrity is not a digital
signature: obtain manifests through trusted Actions artifacts/access controls,
check expected repository/run, checksum and workflow outcome before live use.

## P22.6–P22.8 — Controlled host deployment

Host prerequisites: local trusted Docker administrator, Node from `.nvmrc`,
Compose supporting current Phase 20 options, Linux/amd64 images, registry pull
access, backed-up DBs, stable deployment state directory and reviewed environment
configuration. Run controller on one designated host/controller per environment;
do not use separate state roots/controllers for the same DB/application set.
Future distributed deployment locking/infrastructure belongs to Phase 23.

Existing `.env.compose.example` defines runtime variables. Store filled values in
restricted host file outside artifacts (0600 on Linux). Never commit real values.
Use fully resolved dotenv values; controller never sources a shell or expands
variable expressions inside secret values.
Required values include DB/broker identities/passwords/URLs, internal secret,
Auth private/public JWK, CORS and Gateway binding. Application URLs/ports, private
network and readiness remain owned by existing Compose. Secret/config changes
need old/new compatibility review; image rollback cannot repair bad credentials.

```sh
# After downloading trusted artifact and reviewing exact release/config/schema:
(cd /opt/fitsupply/artifacts && sha256sum --check manifest.json.sha256)
node scripts/deploy.mjs deploy \
  --manifest /opt/fitsupply/artifacts/manifest.json \
  --project fitsupply-staging --env-file /etc/fitsupply/staging.env \
  --state-root /var/lib/fitsupply/releases

# Explicit restore of recorded previous application image set, without migrations:
node scripts/deploy.mjs rollback \
  --project fitsupply-staging --env-file /etc/fitsupply/staging.env \
  --state-root /var/lib/fitsupply/releases
```

These are operator examples, not a claim such host/config exists. `deploy` is an
explicit action; no external-host workflow is installed. Existing dev/test
projects are rejected. Generated Compose override contains image references only;
all commands use `--no-build`, and app/migration starts use `--pull never`.
There is no alternative production Dockerfile or duplicated deployment topology.

Deployment order:

1. Acquire atomic environment filesystem lock; retain stale lock after process
   death for investigation. GitHub concurrency adds publication/rehearsal locking.
2. Validate source/deployment contract and append-only attempted migration history.
   Resolve/pull all candidate and prior immutable images; verify revision, service,
   target, Linux/amd64 and non-root user before stopping applications.
3. Start/wait PostgreSQL and RabbitMQ without recreating existing infrastructure.
4. Quiesce all applications with existing bounded graceful stop; keep DB/broker
   and persistent volumes. Write schema-intent checkpoint before migration work.
5. Force-run eight owned migration services sequentially. Locked Prisma `migrate
   deploy` keeps its native per-database advisory lock. Assert exact migration image,
   exit status 0 and completed container state for every owner. No replica migrates.
6. Record schema completion only when all eight pass. Start domain apps without
   dependencies/builds; wait healthy; then start Gateway and wait healthy.
7. Verify actual running image IDs, `/health` and `/ready` for all nine; Gateway
   reaches eight internal HTTP readiness endpoints; Catalog persisted read works;
   host Gateway health/readiness and proxied `/auth/jwks` work; JWKS exposes no
   private key. Broker confirms/routing/settlement work through exclusive auto-delete
   queue and unique unbound business routing key. No production account/order writes.
8. Atomically update combined `releases.json` current/previous pair only after
   smoke passes. Store schema completion separately from application release.

Every Docker command/poll is bounded. Default app readiness gate 180 seconds;
operator can select 15–600 seconds with `--wait-seconds`. This is deployment
synchronization, not changed application retry/deadline behavior. Compose build
fields remain inherited for development; deployment never executes them.

State under `<state-root>/<project>` is persistent operator data, not cache:
`releases.json`, `schema-intent.json`, `schema-completed.json`, lock owner and
per-attempt reports/overrides/sanitized command logs. Keep it across source checkouts.
Attempt reports include SHA, workflow, release ID, target, stages, migration,
smoke, deployment and rollback results. Overrides retain exact image references.
No resolved Compose config, runtime env or container inspect output is logged.
Diagnostics collect bounded Compose status/logs before resources change/disappear.

### Rollback/recovery decisions

| Failure | Controller behavior / required action |
| --- | --- |
| Before quiesce/migrations: invalid manifest, unavailable image, preflight/infrastructure failure | Fail; prior release record/images unchanged. Diagnose dependency health; no schema work. |
| Quiesce failure, or during migrations | Fail; hold applications, preserve volumes and last verified release. Partial schema cannot be assumed compatible. Manual intervention; never automatically reverse DB work. |
| After all migrations, before readiness | Auto app rollback only with exact prior release compatibility approval and append-only history; otherwise hold apps for manual recovery. |
| Smoke failure despite running/healthy containers | Same compatibility gate; candidate is never marked successful. |
| Rollback itself fails | Fail, stop applications where possible, preserve last verified record/diagnostics, require manual config/dependency/schema repair. |

Compatibility attestation must cover schema, persisted data/event formats and
runtime config for old code. It is a human decision, not inferred from SQL names,
green CI or merely unchanged schema. Use additive expansion first, deploy compatible
readers/writers, migrate/backfill separately, contract only after rollback window.
Existing destructive history is not blanket approval for future destructive work.

Application rollback reuses prior digests, never rebuilds old images or runs old
migration jobs. It verifies health/readiness/HTTP/broker again. Failed candidate
still exits nonzero even when recovery succeeds. Current/previous record changes
only for verified deployments or explicit successful rollback. Schema-intent and
completion remain at forward migration state after app rollback, preventing later
deployment from silently deleting or rewriting attempted history.

Explicit rollback also requires completed schema matching current release and no
unfinished schema intent. More recent schema work needs new manual review, not an
automatic second step backward. No database reset/drop/rollback/volume deletion
exists in production controller.

Failed migration procedure: freeze promotion, inspect owning job/log and its
`_prisma_migrations` state, back up DB, assess partial DDL/data effects, and apply
reviewed forward repair/Prisma resolution using correct owner's tooling. Never
edit already-applied migration files or blindly mark failed work applied. Retry
approved forward artifact only after repair; Prisma failures continue to block.
If a never-applied failed migration must change, manually reconcile intent record
only after verifying every affected DB and documenting review. Stale lock removal
likewise requires checking recorded PID/attempt and actual Docker/migration state;
there is no automatic lock expiry or force-unlock switch.

## P22.9 — Isolated rehearsal and examples

```sh
node --test scripts/release.test.mjs
node scripts/release-rehearsal.mjs
```

Default rehearsal uses pinned official Registry 3 bound only to 127.0.0.1:5001,
Gateway 127.0.0.1:3700, fixture keys/credentials in memory, dedicated project/volumes
and local Docker only. It builds/pushes 17 real targets, captures actual registry
digests and exercises controller. Generated faulty images are local fixtures from
those runtime/migration images, never a separate production build strategy.

Successful example: A deploys all migrations, nine apps, HTTP/JWKS/Catalog and
broker smoke. Isolated registration/owner Cart adds persistence sentinel. B with
reviewed A compatibility deploys; explicit app rollback restores A without rerunning
migrations and sentinel survives.

Failed example: C has healthy Gateway container/readiness but broken JWKS proxy.
Smoke rejects it. Reviewed rollback restores exact A images and reruns smoke;
C remains failed. Additional drills cover migration job exit 42 (no app start or
automatic DB rollback), unready candidate without approval (manual intervention),
and invalid Auth config breaking both candidate and rollback (reported failure,
then deliberate config repair/forward deployment). Sentinel survives each.

Migration fault injects a failing job executable, not partial production DDL. Tests
do not prove every arbitrary SQL failure is recoverable. Full integration/E2E
business guarantees remain owned by Phase 21. Release security/manifest/locking
native checks are added to existing unit runner without weakening prior checks.

Hosted release rehearsal uses `--manifest <published-artifact>` to pull/deploy exact
GHCR digests into fresh disposable environment, without local fault-image builds.
Outside GitHub Actions, the same option can redeploy an existing local rehearsal
manifest from cached immutable images, without rebuilding or requiring its removed
loopback registry. It remains uncertified and constrained to local rehearsal.
State is not carried across hosted VMs; real host state must be persistent. Cleanup
deletes only explicitly owned disposable rehearsal volumes/registry; production
controller never does. Seven logical release stages remain observable separately.

Local evidence belongs under ignored `reports/release-rehearsal/`; workflow uploads
sanitized rehearsal evidence for 14 days. Known fixture credentials/private key
values are checked absent from generated artifacts. Build/verification failures,
ownership mismatch, API permission errors and registry access failures are explicit
failures, not successful releases.

## P22.10 — Verification status and external gaps

Executed locally on 2026-11-09 with Node 22.23.4, Docker 29.8.0/Compose 5.5.1,
actionlint 1.7.12 and Trivy 0.76.2. Local application image source was `cd8ebea`;
Phase 22 controller/scripts were working-tree changes, not a fabricated hosted CI
certificate. No application/Dockerfile/Compose/Prisma source changed from baseline.

| Check | Actual result |
| --- | --- |
| Root lint; all workspace typechecks; new MJS syntax | Passed |
| Native policy/manifest/CI-gate/lock checks | 27 passed, including 17 new release checks; no skips |
| Complete unit suite, seed 22022 | 888 passed plus 27 native checks; no skips |
| Complete E2E suite, seed 21021 | 19 passed: 11 sync, 5 async success, 3 async decline; no skips |
| Workflow validation | actionlint passed; four YAML files parsed; all 26 Bash steps passed Linux `bash -n` |
| Production build/push rehearsal | All nine runtime/eight migration targets built with original Dockerfile, pushed only to loopback registry, actual digests captured |
| Baseline deployment | Eight exact migration images exited 0 before nine app readiness/smoke checks; Gateway/JWKS, eight HTTP dependencies, Catalog read and AMQP round trip passed |
| Isolated business fixture | Registration, authenticated owner Cart and persisted user sentinel passed |
| Explicit application rollback | Prior exact image set restored; no migration execution in rollback operation; sentinel survived |
| Healthy-but-broken Gateway | Smoke rejected candidate; all nine exact prior image IDs restored and recovery smoke passed; failed candidate remained failed |
| Migration job exit 42 | Deployment failed; startup/promotion blocked; no auto app/DB rollback; sentinel retained; corrected-artifact forward deployment recovered |
| Readiness failure without compatibility approval | Automatic rollback refused; apps held; explicit forward recovery passed |
| Invalid Auth config also breaking rollback | Rollback failure recorded; last verified release retained; config repair and forward recovery passed |
| Final immutable-manifest redeployment | Passed with loopback registry absent, cached digest images and no rebuild; final controller source/revision/target checks passed |
| Manifest SHA256 | Linux `sha256sum --check` passed on actual generated manifest |
| Invalid mutable-manifest CLI | Rejected with exit 1 before Docker/state mutation |
| Artifact credentials | 61 generated files checked: zero matches for fixture credentials, private JWK/base64/components; Trivy source and artifact scans both zero findings |
| Cleanup | Both release/E2E projects had zero containers/volumes/networks; loopback registry removed |
| Baseline preservation | Git comparison confirmed Phase 20 Dockerfile/four Compose files, Phase 21 workflow and all apps/shared source unchanged |
| `git diff --check` | Passed |

Fault rehearsal evidence:
`reports/release-rehearsal/5a6a15f1-f17f-4942-a72e-e684189d35b5/summary.json`.
Latest digest-only redeployment:
`reports/release-rehearsal/1035df92-9eed-4a3c-b095-24ec6b3b03a1/summary.json`.
Both include sanitized attempt state/logs and actual image manifests. Command
evidence also remains outside Git in `D:\Fitsupply\.phase22-tmp`. Existing
integration suite was not rerun: no service/persistence/test-logic changes;
prior Phase 21 349-pass result is historical, while this phase's migration,
deployment, smoke, rollback and E2E checks above were actually executed.

Troubleshooting:

- CI gate rejection: inspect selected run/attempt, default-branch ancestry and all
  five job conclusions. Do not disable security or use a PR CI run as replacement.
- GHCR denied/missing digest: inspect package owner/visibility, repository Actions
  access and token role. Partial candidate pushes do not constitute a release.
- Migration failure: inspect exact owned job and migration table, preserve DB and
  state, follow forward-repair procedure above. Never delete production volumes.
- Readiness/smoke failure: inspect attempt `result.json`, actual image labels,
  redacted logs and dependency health; running/healthy alone is insufficient.
- Rollback refusal/failure: inspect exact approval ID, schema checkpoints and
  runtime configuration. Repair config/dependencies or deliver reviewed forward
  fix; never edit state merely to force a green result.

No GHCR publication, hosted release, remote branch protection/environment changes
or external deployment is claimed. To enable real release: push reviewed CI/CD
commits, remediate existing
security findings, get all five CI jobs green, configure branch protection,
release opt-in/Environments/package permissions and retention. A real deployment
additionally needs explicit authorization, trusted host/config/secret delivery,
backups, compatibility approval and persistent controller state.

Phase 23 can provision AWS host/orchestration, networking, managed persistence,
secret injection and durable artifact/state storage around these immutable images
and migration/smoke contracts. No AWS resources or Phase 23 implementation are added.

References: [GitHub workflow_run security](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run),
[GHCR authentication and visibility](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry),
[Compose startup ordering](https://docs.docker.com/compose/how-tos/startup-order/),
[Compose production updates](https://docs.docker.com/compose/how-tos/production/).
