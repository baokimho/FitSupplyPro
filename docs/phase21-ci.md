# Phase 21 — Continuous Integration

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`. It uses read-only repository permission, pinned actions, a per-ref concurrency group, and job timeouts. Jobs run on separate Ubuntu 24.04 runners:

```text
validate ─┬─> unit
          ├─> integration
          └─> docker (runtime verification, E2E, image scan)
security (independent dependency and secret scans)
```

`validate` checks workflow syntax with actionlint, installs locked npm dependencies with cache, generates eight Prisma clients, then runs lint, shared build, typecheck, and full build. `unit` runs the workspace test matrix and Node script tests. `integration` uses disposable PostgreSQL and RabbitMQ from `docker-compose.test-db.yml`, prepares test databases, then tears the project down. `docker` builds Phase 20 images and verifies runtime behavior before running all three E2E modes and scanning nine application images. `security` runs Trivy secret scanning and both runtime-only and full-lockfile npm audits. JUnit XML, Compose diagnostics, scanner JSON, and Docker log are uploaded as job artifacts.

## Reproduce locally

Use Node version in `.nvmrc` and a running Docker daemon. From repository root:

```sh
npm ci --no-audit --no-fund
for config in apps/*/prisma.config.ts; do node node_modules/prisma/build/index.js generate --config "$config"; done
npm run lint
npm run build --workspace @shared/utils
npm run typecheck
npm run build
npm run test:unit -- --seed 21021
npm run test:integration -- --seed 21021
npm run test:docker
npm run test:e2e -- --seed 21021
npm audit --omit=dev --omit=optional --audit-level=high
npm audit --audit-level=high
```

Integration runner owns project `fitsupply-test-db` on loopback ports 55433 and 5673. E2E and Docker checks own separate disposable Compose projects. For test database cleanup, run `npm run test:db:down`. Runners normally clean up in `finally`; these commands affect only their named test projects. `npm audit` sends dependency metadata to `registry.npmjs.org`; run it only where that transfer is approved.

## Failures

Download failed job's artifact: `reports/*.xml` contains JUnit results, `reports/*-ps.txt` and `reports/*-logs.txt` contain redacted Compose diagnostics, `reports/images/*.json` and `reports/*audit*.json` contain security findings, and `reports-docker.log` contains runtime verifier output. If integration startup fails, check Docker daemon and loopback port conflicts. If image scan fails, inspect its JSON report before changing dependencies or base images. GitHub-hosted checks must run on GitHub after push; local checks cannot establish their status.

## Local verification — 2026-12-28

Windows host used Node 22.23.4, Docker Engine 29.8.0, Trivy 0.76.2, and vulnerability DB updated 2026-12-28. WSL2 worked; a stalled Docker Desktop UI process prevented engine startup. Stopping that process and running `docker desktop start` restored it without resetting data.

- `npm run test:integration -- --seed 21021`: passed, 19 files / 365 tests.
- `npm run test:docker` after runtime package fix: all seven Phase 20 checks passed.
- `npm run test:e2e -- --seed 21021` after fix: passed, 13 synchronous + 5 asynchronous success + 3 asynchronous failure tests.
- Trivy image scan with CI severity and `--ignore-unfixed` policy: nine runtime images, zero findings after refreshing the public DB. The pinned Node base still lagged Alpine security fixes, so runtime stage applies `apk upgrade --no-cache` during build. Revisit that step when a clean pinned base is available.
- Disposable integration, Docker-check, and E2E projects ended with zero containers and volumes. Earlier actionlint, lint, typecheck, build, unit, Compose config, and secret-scan checks passed; unchanged by the Dockerfile edit.
- Supplementary offline Trivy lockfile scan found 51 fixable high/critical advisories across five lockfiles, including 23 in root lockfile. This does not establish `npm audit` results. Local `npm audit` remains blocked by automatic approval review because it sends private dependency metadata to `registry.npmjs.org`. No GitHub-hosted CI run executed for this commit.

## Offline dependency advisory review

Baseline before lockfile cleanup: the saved 2026-12-28 Trivy report at `D:\Fitsupply\.phase21-tmp\dependency-offline.json` contains 51 findings (45 high, 6 critical; 27 distinct advisory IDs). Counts below include repeated advisories in separate lockfiles. Lockfile `dev` and `devOptional` flags classify 13 findings as runtime (9 high, 4 critical) and 38 as development/optional (36 high, 2 critical).

| Package | Findings | Scope and remediation |
| --- | ---: | --- |
| `body-parser` | 4 high | Runtime, four service locks. Update `2.2.2` to `2.4.0` or newer through Express lock resolution. |
| `follow-redirects` | 3 high | Runtime, API gateway lock. Update `1.16.0` to `1.16.2` or newer through `http-proxy`. |
| `http-proxy-middleware` | 2 high | Runtime, API gateway lock. Update `3.0.5` to `3.0.11` or newer. |
| `proxy-addr` | 4 critical | Runtime, four service locks. Update `2.0.7` to `2.0.8` or newer through Express lock resolution. |
| `brace-expansion` | 8 high | Development, root lock. Update `1.1.15` to `1.1.20` and nested `5.0.8` to `5.0.11` or newer through `minimatch`. |
| `cross-spawn` | 4 high, 2 critical | Development/optional, root and auth locks. Update `7.0.6` to `7.1.1` or newer through ESLint/`foreground-child`. |
| `deepmerge-ts` | 2 high | Development/optional Prisma tooling, root and auth locks. Fixed release starts at `8.0.0`; seek a compatible Prisma update or test an override. |
| `effect` | 2 high | Development/optional Prisma tooling, root and auth locks. Fixed release starts at `3.22.1`; Prisma config pins `3.20.0`, so seek a compatible Prisma update or test an override. |
| `fast-uri` | 14 high | Development/optional, root and auth locks. Update `3.1.2` to `3.1.7` or newer through `ajv`. |
| `hono` | 2 high | Development/optional Prisma tooling, root and auth locks. Update to `4.12.25` or newer through `@prisma/dev`. |
| `mysql2` | 4 high | Development/optional Prisma tooling, root and auth locks. Update `3.15.3` to `3.25.0` or newer; Prisma pins it, so seek a compatible Prisma update or test an override. |

The root lock resolves fixed runtime versions: `body-parser@2.4.0`, `follow-redirects@1.16.3`, `http-proxy-middleware@3.0.11`, and `proxy-addr@2.0.8`. Docker and root `npm ci` use this lock. Each of the four service locks disagreed with its current manifest (4–8 dependency entries), including missing `@shared/utils` workspace dependencies; standalone service `npm ci` was not reproducible. Removed these redundant locks rather than maintaining two conflicting dependency trees. All 11 workspace manifest entries match the root lock, and offline root `npm ci` and `npm ls --all --json --offline` pass.

The final offline Trivy scan with the 2026-12-28 DB finds **zero runtime** and **23 development/optional** fixable findings in the root lock (22 high, 1 critical; seven packages). The 28 removed findings came solely from obsolete service locks. No package version or runtime image changed. Fixed development releases are absent from both local npm caches, so a reproducible root lock update cannot be completed without approved package retrieval. Residual exposure is limited as follows:

| Package | Remaining | Exposure and interim mitigation |
| --- | ---: | --- |
| `brace-expansion` | 8 high | ESLint/`minimatch` development tooling. Do not feed untrusted glob patterns to local tooling. |
| `cross-spawn` | 2 high, 1 critical | ESLint/`foreground-child` development tooling. Critical command injection affects Windows batch spawning; CI and migration jobs run on Linux. Use trusted scripts and arguments on Windows. |
| `deepmerge-ts` | 1 high | Prisma config tooling. Merge only checked-in configuration; fixed `8.0.0` requires compatibility review. |
| `effect` | 1 high | Prisma config tooling. Do not compile untrusted template literal schemas; Prisma pins affected version. |
| `fast-uri` | 7 high | `ajv` development/optional tree. Do not validate untrusted URLs through this tooling path. |
| `hono` | 1 high | `@prisma/dev` tooling. Do not expose its development server; it is absent from runtime images. |
| `mysql2` | 2 high | Prisma CLI tooling. Project uses PostgreSQL; do not configure MySQL connections or credentials. Prisma pins affected version. |

These mitigations bounded exposure at commit `8eae7b0`; they did not resolve the advisories. Compatible updates and the full-lockfile audit are verified below.

## Final local verification — 2026-12-28

- `npm ci --offline --no-audit --no-fund`: passed, 544 packages. Offline Prisma generation initially lacked the Windows schema engine; restored the matching cached `7.8.0` binary under ignored `node_modules`, then generated eight clients successfully. No tracked generated code changed.
- `npm run lint`, `npm run build --workspace @shared/utils`, `npm run typecheck`, `npm run build`: passed.
- `npm run test:unit -- --seed 21021`: passed, 72 files across 11 workspaces.
- `npm run test:integration -- --seed 21021`: passed, 19 files / 365 tests; disposable database and broker removed.
- `npm run test:docker`: passed, seven checks. `npm run test:e2e -- --seed 21021`: passed, 21 tests in three modes.
- `actionlint -color`: passed. Offline Trivy secret scan: zero secrets. Offline Trivy scan of nine verified runtime images: zero fixable high/critical findings. Offline lockfile scan: 23 development/optional findings; runtime-only scan: zero. All three disposable Compose projects ended with zero containers and volumes.
- Root lock/manifest comparison: zero mismatches across 11 workspaces. `npm ls --all --json --offline`: zero problems. `git diff --check`: passed.

Offline scan commands used `TRIVY_CACHE_DIR=D:\Fitsupply\.phase21-tmp\trivy-cache` and the saved DB:

```sh
trivy fs --scanners secret --offline-scan --skip-db-update --skip-dirs .git --skip-dirs node_modules --skip-dirs graphify-out --exit-code 10 --format json --output phase21-final-secrets.json .
trivy fs --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --offline-scan --skip-db-update --skip-dirs .git --skip-dirs node_modules --skip-dirs graphify-out --format json --output phase21-final-dependency.json .
trivy fs --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --include-dev-deps --offline-scan --skip-db-update --skip-dirs .git --skip-dirs node_modules --skip-dirs graphify-out --format json --output phase21-final-dependency.json .
trivy image --image-src docker --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 10 --offline-scan --skip-db-update --format json --output "$service.json" "$image" # repeated for nine images
```

Local verification used Node `22.23.4`, Trivy `0.76.2`, and its saved 2026-12-28 DB. At commit `8eae7b0`, npm registry access and push were not authorized. Final results follow.

## Final dependency remediation and local checks — 2026-12-28

Official-registry `npm audit` found zero runtime findings and 26 full-tree package entries (8 high, 1 critical) before remediation. Non-force `npm audit fix` updated compatible locked packages, including Prisma `7.8.0` to `7.10.1`, `cross-spawn` to `7.1.2`, `fast-uri` to `3.1.9`, and `deepmerge-ts` to `8.0.2`. A targeted update resolved `brace-expansion` to `1.1.22` and nested `5.1.6`. Prisma 7 pins vulnerable versions of `effect` and `mysql2`; root overrides resolve them to compatible `3.22.1` and `3.25.0`. No direct dependency major version changed, no `--force` was used, and security gates were unchanged.

- `npm audit --registry=https://registry.npmjs.org/ --omit=dev --omit=optional --audit-level=high --json`: pass; zero findings.
- `npm audit --registry=https://registry.npmjs.org/ --audit-level=high --json`: pass; zero high/critical, three moderate development entries (`vitest`, `@vitest/coverage-v8`, `@vitest/mocker`).
- Offline Trivy lockfile scan with saved 2026-12-28 DB, `--include-dev-deps --severity HIGH,CRITICAL --ignore-unfixed`: zero findings.
- Fresh temporary worktree: `npm ci --no-audit --no-fund` passed (593 packages). Windows left one empty unused Linux optional-binding directory after install; removing that directory made `npm ls --all --json` pass with zero problems. Eight Prisma clients generated. `npm run lint`, shared build, `npm run typecheck`, `npm run build`, `npm run test:unit -- --seed 21021`, and `npm run test:integration -- --seed 21021` passed (19 integration files / 365 tests).
- `npm run test:docker`: seven checks passed. `npm run test:e2e -- --seed 21021`: 21 tests passed. Nine rebuilt runtime images scanned with Trivy's saved DB and CI's High/Critical, `--ignore-unfixed` policy: zero findings. Prior actionlint and secret-scan results remain valid; those files did not change.

The three Moderate entries arise from two Vitest mock registration/redirect advisories. They affect development test tooling, not production images or migration jobs. CI runs tests locally without exposing Vitest's mock server to untrusted clients. Keep local Vitest servers private; update Vitest and coverage packages to patched compatible versions in a later dependency refresh. These findings remain below the existing `--audit-level=high` CI gate and do not violate its policy.

GitHub-hosted CI run [#8](https://github.com/baokimho/FitSupplyPro/actions/runs/52339088579) for `bcf0a12` passed static, dependency/secret security, unit, integration, Docker runtime, and image security checks. E2E failed because the Ubuntu runner's Compose rejects `docker compose start --wait`; follow-on requests timed out after services stayed stopped.

## Hosted Compose compatibility fix — 2026-12-29

Three E2E fixture restarts now use `docker compose up -d --no-recreate --no-deps --wait --wait-timeout` to restart existing containers and wait for health. The hosted runner already supports `up --wait` for initial stack startup. In a clean temporary worktree, `npm ci --no-audit --no-fund`, `npm run lint`, and `npm run test:e2e -- --seed 21021` passed; E2E totals were 13 synchronous, 5 asynchronous success, and 3 asynchronous failure tests. Dependency files and security gates did not change. Phase 21 completion requires the follow-up hosted CI run for this fix to pass.

Hosted run [#9](https://github.com/baokimho/FitSupplyPro/actions/runs/52343502985) for `18e7a93` passed static, security, unit, integration, Docker runtime, image scans, and synchronous E2E (13/13). Asynchronous success E2E failed: one request exceeded its 5-second timeout, and two remaining `start --wait` fixture calls in `event-checkout.e2e.test.ts` hit the same unsupported Compose flag. Those two calls now use the verified `up -d --no-recreate --no-deps --wait` form. A narrow search found no remaining `start --wait` calls in E2E scripts. In a fresh temporary worktree, `npm ci --no-audit --no-fund`, `npm run lint`, and the full E2E matrix passed (13 + 5 + 3). The follow-up hosted run must pass before Phase 21 is complete.
