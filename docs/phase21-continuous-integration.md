# Phase 21 — Continuous Integration

Status: **PARTIAL** — CI implementation and local functional verification complete;
existing dependency/image findings block security gates. Hosted run remains
unverified because this change has not been pushed.

Scope: GitHub Actions CI only. No registry publishing, release promotion,
deployment, AWS, Kubernetes or Phase 22 implementation. No application behavior,
event contracts, state machines, database ownership or test assertions changed.

## P21.1 — Audit

Audit preceded edits. Baseline: `2104f35`. Starting branch: `main`; remote default: `origin/main`;
working tree clean. Existing repository had no `.github` workflows, formatter,
Node version file or package-boundary command. Root/workspace scripts, root and
workspace lockfiles, four Compose files, root Dockerfile, environment examples,
Prisma configs and testing/Phase 20 documentation were inspected. Root lockfile
is authoritative; workspace legacy lockfiles are not independent CI installs.
The `.codegraph` directory had no usable index; source was inspected directly.

- Nine applications and `@shared/utils` use npm workspaces. Shared public exports
  must be built before workspace typechecking and application builds.
- Eight services own Prisma schemas/migrations. A fresh checkout needs all eight
  clients regenerated for its platform, including services with tracked generated
  clients. Generation requires no running database or production credentials.
- Docker uses Node 22. Locked ESLint requires Node >=22.13 on that line; Prisma
  requires >=22.12. `.nvmrc` pins compatible Node 22.23.4 for host CI jobs.
- Existing root `lint`, `typecheck`, `build` and complete test commands are reused.
  No formatter was present, so no formatting gate/tool was invented. Existing
  Gateway/shared boundary tests and TypeScript package resolution remain active.
- Test matrix runs workspaces sequentially because broker suites share queues;
  normal Vitest file isolation/concurrency stays enabled. Unit needs no DB/broker.
- Integration already owns disposable PostgreSQL/RabbitMQ, eight migration drift
  checks/deployments, safety-checked cleanup and teardown in `finally`.
- E2E already owns three clean stacks: sync, async success, async decline. It
  waits for migrations and health before seeding its synthetic admin fixture.
- Phase 20 already builds/verifies nine runtime images and eight migration jobs,
  including lock mismatch, pruning, non-root/read-only runtime, readiness,
  dependency recovery, persistence and graceful shutdown checks.
- No production secrets are required. Integration/E2E use existing
  `fitsupply_test` credentials, internal test secret and fixture Auth keys.
  Docker verifier supplies its own disposable credentials and base64 fixture keys.
  No new application environment variables were added.

Historical counts in older phase documents are baselines, not this run's results.

## P21.2–P21.9 — Pipeline

Workflow: [ci.yml](../.github/workflows/ci.yml). Runs on pull requests and pushes
to audited default branch `main`. No path filters can leave a required check
permanently pending. One concurrency group per PR/ref cancels obsolete runs.
All jobs use GitHub-hosted `ubuntu-24.04` runners with explicit timeouts.

```text
pull_request / push main
  |
  +-- Repository and static checks (20m)
  |     +-- Unit tests (15m)
  |     +-- Integration tests (25m)
  |     +-- Docker, E2E and image security (60m)
  |           Phase 20 runtime verification
  |           three E2E modes
  |           nine local application image vulnerability scans
  |
  +-- Dependency and secret security (15m)
```

`validate` checks GitHub Actions YAML/expressions/dependencies with checksum-pinned
actionlint 1.7.12, performs `npm ci`, generates clients, runs ESLint, builds shared
exports, typechecks every workspace, then builds shared/apps and checks diff
whitespace. Actionlint runs with hosted ShellCheck available. Composite actions
keep locked installation/client generation and scanner installation in one place.

Unit and integration jobs call existing complete matrices with fixed shuffle seed
`21021`. All ten workspace unit suites remain included, alongside service
integration and E2E coverage. Existing infrastructure tests cover owned
persistence, Outbox/Inbox, retries, idempotency, Saga compensation, Cart races,
Shipping and Notification. No suites are replaced, filtered out or weakened.

Docker runtime verification and E2E share one runner so seventeen build targets
reuse local BuildKit layers. E2E tests the production runtime target in all nine
services. Docker builds stay owned by existing harnesses; host `dist`, generated
clients and `node_modules` never enter image builds. `COMPOSE_PARALLEL_LIMIT=2`
bounds simultaneous builds on standard hosted memory/disk. Tests remain separate
steps with distinct failure logs. Image scans still run after an E2E failure.

### Cache and resource policy

Setup-node caches npm's content-addressed download cache using runner platform
and root `package-lock.json`. Every job still runs `npm ci`; no installed modules,
generated clients, compiled applications, DB volumes or test state are cached or
passed between jobs. Each runner generates its own platform-local clients.

Only validation builds every application on host; test harnesses rebuild their
small shared dependency as before. Docker builds share local layers across
runtime verification and all E2E modes. No image tar artifacts, remote build
cache, cross-run Docker cache or registry credentials are needed. Scanner DB
cache is local to each fresh job and refreshes from upstream; no stale advisory
cache is restored. Rebuilding isolated dependencies on separate runners is
intentional; heavyweight repository builds are not duplicated between jobs.

### PostgreSQL, RabbitMQ and migrations

Integration uses existing `docker-compose.test-db.yml` and `fitsupply-test-db`
project: pinned PostgreSQL 16 on loopback 55433, pinned RabbitMQ 4.3.5 on 5673.
Health checks gate setup. Existing initializer creates eight `*_test_db` DBs.
`test:db:prepare` verifies migration history/schema drift using disposable shadow
DB, then `migrate deploy` for each owner. It never resets a development DB.
Matrix supplies existing `*_DATABASE_URL`, `RABBITMQ_URL`, `API_GATEWAY_URL` and
`GATEWAY_SECRET` fixture values to tests; global seeds are unnecessary.

E2E uses `fitsupply-e2e` with its own volumes, loopback Gateway 3500 and broker
5674. Each mode starts from empty disposable volumes. PostgreSQL health precedes
eight separate `migrate-*` jobs; successful jobs gate owned apps; app readiness
gates Gateway. Admin seeding follows full readiness. No arbitrary startup sleeps,
startup migrations, `db push` or production secrets are introduced.

Production-like verification uses only `fitsupply-docker-check`, loopback Gateway
3600, its own eight DBs and injected disposable inputs. Existing runtime and
migration targets remain unchanged. All harnesses retain `finally` teardown.
Workflow `always()` cleanup additionally removes only exact test project labels
or runs existing `test:db:down`. Cancellation/timeouts cannot guarantee a process
gets to execute its finalizer; hosted VMs provide final resource isolation and
are discarded. Never run multiple integration runners against the same fixed
test project on a developer machine.

### Reports and diagnosis

GitHub's existing `CI=true` enables Vitest default console plus JUnit reports,
named per layer/workspace or E2E mode. Local behavior stays unchanged unless
developers set `CI=true`. Native Node runner checks remain in console output.
`scripts/ci-reports.mjs` captures bounded Compose `ps --all` and last 100 log
lines per container **before** resources disappear, including successful
iterations useful for later failures. Collection errors do not replace test
failure or prevent cleanup. Credential-bearing URLs, JWTs and known sensitive
environment values are redacted. Its runnable native test verifies redaction
preserves actionable failure context.

Artifacts upload with `always()`, seven-day retention: `unit-reports`,
`integration-reports`, `docker-e2e-security-reports`, `dependency-secret-reports`.
Docker's assert-based verifier also has its complete console log. No `inspect`,
full environment dump, `.env`, keys, modules, DB data or Docker context is uploaded.
JUnit can contain synthetic test values on assertion failures; CI supplies no
production credentials. Reports are Git-ignored and excluded from Docker context.

Example: `Integration tests` fails with an Inbox uniqueness assertion. Open that
workspace's JUnit/console failure, then `integration-ps.txt` for DB/broker health
and `integration-logs.txt` for initialization/connection errors. Reproduce with
Node from `.nvmrc`, fresh locked dependencies and
`npm run test:integration -- --seed 21021`. Narrow with existing
`--workspace inventory-service` selection only after reproducing the full run.
Do not delete developer volumes, weaken uniqueness assertions or add sleeps.
If failure preceded test execution, inspect install/migration logs first.

### Security guarantees and failure policy

- Workflow token has only `contents: read`. Checkout never persists credentials.
  Uses `pull_request`, never privileged `pull_request_target`; no production
  secrets, environments, OIDC, package writes or deploy credentials are referenced.
  Fork code runs only on disposable GitHub-hosted runners. Repository settings may
  still require maintainer approval before a fork's first workflow execution.
- External actions pin full verified commit SHAs; version comments identify
  releases. actionlint and Trivy binaries pin both release and SHA256. Update
  pins deliberately against upstream release metadata; no `curl | sh` installer.
- `npm audit --omit=dev --omit=optional --audit-level=high` matches Phase 20
  runtime omission policy. A second full-lock audit also blocks HIGH/CRITICAL
  tooling/migration advisories. Lower-severity findings remain visible in JSON.
  No automatic audit fix, forced version upgrade, ignore baseline or exemption.
- Trivy 0.76.2 secret scan checks checkout, excluding only Git internals,
  installed modules and reports. Existing synthetic JWK fixtures remain scanned;
  no broad fixture allowlist. Findings fail with exit 10. JSON reports redact
  secret match values using Trivy's built-in masking.
- Nine locally built runtime images are scanned using Docker only, without
  registry publishing or fallback pulls. Fixable HIGH/CRITICAL OS/library CVEs
  fail with explicit exit 10. Unfixed and lower-severity image advisories do not
  block this portfolio CI; they are not claims of exploitability or absence.
  All nine scans are attempted even if one reports findings.
- Scanner download/DB/engine errors fail separately from vulnerability exit 10;
  they cannot yield a green scan. npm audit endpoint errors also fail and have
  an error object/message rather than a valid advisory report. Diagnose registry
  availability before calling these vulnerabilities. No `continue-on-error` gates.
- No paid scanning service or security-event write permission. Secret scanning
  covers current checkout, not all Git history or a proof no secret ever existed.
  Trivy/npm findings depend on current advisory databases and do not prove
  reachability. Migration tooling is audited at dependency level; only nine
  application runtime images receive container scans.

Recommend all five stable job names above as required branch-protection checks.
Set rules through repository administration after first actual hosted run; this
change does not alter remote branch protection or upload security alerts.

## P21.10 — Local reproduction and evidence

Use Node from `.nvmrc`, npm bundled with it, Docker Compose v2+ and enough free
disk/memory for nine apps plus eight migration targets. Never reuse production
secrets. In PowerShell use `npm.cmd` when execution policy blocks `npm.ps1`.

```sh
npm ci --no-audit --no-fund
for config in apps/*/prisma.config.ts; do
  node node_modules/prisma/build/index.js generate --config "$config"
done
actionlint
npm run lint
npm run build --workspace @shared/utils
npm run typecheck
npm run build
CI=true npm run test:unit -- --seed 21021
CI=true npm run test:integration -- --seed 21021
CI=true COMPOSE_PARALLEL_LIMIT=2 npm run test:docker
CI=true COMPOSE_PARALLEL_LIMIT=2 npm run test:e2e -- --seed 21021
npm audit --omit=dev --omit=optional --audit-level=high
npm audit --audit-level=high
trivy fs --scanners secret --exit-code 10 --skip-dirs .git --skip-dirs node_modules --skip-dirs reports .
trivy image --image-src docker --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 10 fitsupply-docker-check-api-gateway:latest
```

Repeat image command for each application, or use workflow loop. Inspect JUnit
under `reports/`. The commands above use POSIX environment syntax; PowerShell
sets `$env:CI='true'` and `$env:COMPOSE_PARALLEL_LIMIT='2'` before npm commands.

Initial 2026-11-09 audit of unchanged root lockfile found seven runtime-policy
packages: one CRITICAL (`proxy-addr`), five HIGH (`body-parser`,
`follow-redirects`, `http-proxy-middleware`, `ip-address`, `zod`), one MODERATE
(`qs`). Full lockfile audit also includes tooling advisories. These are existing
findings, not suppressed to make CI green; dependency remediation remains
separate from this CI-only change. Security gates are expected to fail until
those dependencies are deliberately updated and reverified.

CI implementation also exposed two test-fixture defects with seed `21021`:

- Order's fetch mock retained prior cases' call history. An unchanged assertion
  expected one insufficient-stock reserve attempt and saw five. Reinstalling the
  existing fetch double in `beforeEach` gives every case a fresh mock.
- E2E synchronous Docker outage/restart commands blocked the client event loop
  while idle HTTP sockets expired. Node 22 subsequently reused a stale socket
  (`UND_ERR_SOCKET`) despite all nine applications being healthy. E2E request
  helpers now send `Connection: close`; no retry masks a failed mutation. All
  existing outage, restart, deduplication and API assertions remain intact.

### Actual local verification (2026-11-09)

Verified using checksum-checked Node 22.23.4/npm 10.9.9, actionlint 1.7.12,
Trivy 0.76.2 and Docker Engine 29.8.0/Compose 5.5.1. Windows workspace install
encountered filesystem deletion permissions; a disposable archive of baseline
plus exact Phase 21 changes supplied the clean installation. The attempted
original installation removed tracked workspace manifests before failing; all
were restored from the originally clean baseline. No unrelated tracked edits
remain. Generation/static/unit checks ran under the workspace sandbox; Docker
checks ran with access to the local daemon. Linux Bash checked extracted scripts
using LF line endings, matching hosted runners.

| Verification | Actual result |
| --- | --- |
| Clean `npm ci --no-audit --no-fund` | Passed; lockfile unchanged |
| Eight Prisma client generations | Passed; no DB/production secret required |
| `npm run lint`, shared build, `npm run typecheck`, `npm run build` | Passed |
| Changed Order fixture lint/typecheck and standalone strict E2E lint/typecheck | Passed |
| actionlint, all three workflow/composite YAML parses, Linux `bash -n` | Passed; 19 Bash steps |
| `npm run test:unit -- --seed 21021` with CI reports | 888 Vitest cases + 10 native checks passed; no skips |
| `npm run test:integration -- --seed 21021` after fixture reset | 349 passed, no skips; all eight migration drift/deployment checks passed |
| `npm run test:docker` with CI diagnostics and build parallelism 2 | Passed all Phase 20 assertions; nine app runtimes/eight migration jobs |
| `npm run test:e2e -- --seed 21021` after fresh-socket fixture fix | 19 passed: 11 sync, 5 async success, 3 async decline; no skips |
| JUnit output | 23 valid XML reports: 10 unit, 10 integration, 3 E2E; zero final failures |
| Trivy checkout secret scan | Passed, zero findings; synthetic-token self-check exited 10 and masked raw token |
| Runtime-policy npm audit | Expected blocking exit 1: 1 critical, 5 high, 1 moderate packages |
| Full-lock npm audit | Blocking exit 1: 1 critical, 15 high, 18 moderate, 1 low packages |
| Nine runtime image scans | All produced valid reports and finding exit 10; Gateway 17 fixable HIGH/CRITICAL entries, each other image 12; counts include repeated package/CVE entries, not unique CVEs |
| Disposable cleanup | All three projects: zero containers, volumes and networks |
| `git diff --check` | Passed |

Image reports classify findings as Node.js dependencies; no HIGH/CRITICAL Alpine
entries passed the selected policy filter. Common entries include bundled npm
tooling (`brace-expansion`, `pacote`, `picomatch`, `sigstore`, `ip-address`) and
`proxy-addr`; Gateway additionally includes proxy/body-parser/redirect entries.
Report package paths distinguish base-image npm tooling from application modules.
These are advisory matches, not proof every path is remotely exploitable. No
image scanner/tooling failure was counted as a vulnerability or passing scan.
Pinned-image and dependency updates need deliberate follow-up and full regression
verification; no application dependency/base-image changes were made for CI.

Final JUnit, sanitized Compose diagnostics and security JSON are available in
ignored root `reports/`; Docker verification console in `reports-docker.log`.
Raw local command evidence remains outside Git under
`D:\Fitsupply\.phase21-tmp`, including failed attempts before fixture fixes.

P21.1–P21.9 implementation is present; P21.10 local functional verification and
local commit are complete. Security acceptance remains blocked by documented
existing findings. No hosted GitHub run is claimed: changes remain local and
were not pushed. Hosted action execution, cache behavior, artifact upload and
remote branch protection remain unverified. Phase 22 remains untouched.

Upstream references: [GitHub secure use](https://docs.github.com/en/actions/reference/security/secure-use),
[setup-node caching](https://github.com/actions/setup-node#caching-global-packages-data),
[actionlint](https://github.com/rhysd/actionlint),
[npm audit](https://docs.npmjs.com/cli/v10/commands/npm-audit/),
[Trivy scanner exit codes](https://trivy.dev/docs/latest/configuration/others/#exit-code).
