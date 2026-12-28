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
