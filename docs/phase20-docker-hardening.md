# Phase 20 — Docker hardening

Scope: production-like Docker/Compose for existing nine services. No CI/CD,
cloud infrastructure, Kubernetes, business/event contract changes or new secrets
platform. Sync checkout remains default; async checkout remains opt-in.

## 1. Audit findings

Audit completed before implementation. Existing shared readiness, bounded HTTP/
broker retries, transactional persistence, structured logging, telemetry shutdown
and 8-second drain were already correct and are reused.

| Area | Existing behavior | Risk | Required change |
| --- | --- | --- | --- |
| Lockfile | npm workspaces and root lock; only Auth used `npm ci` | Other builds could resolve new dependencies | `npm ci` for tooling and selected production workspaces |
| Context | No `.dockerignore`; broad source copies | Host modules/clients, secrets and test output enter build | Exclude local artifacts; explicit copies |
| Base images | Floating Node 20/Alpine, PostgreSQL 16/Alpine; versioned RabbitMQ | Tag contents change | Immutable multi-platform digests; supported Node 22 line |
| Images | Mostly single stage; Cart/Shipping/Notification run TS | Compilers/source/tests shipped | Common Dockerfile with separate targets |
| User/files | All apps root | App compromise can alter files | UID/GID 1000; root-owned runtime; read-only rootfs |
| Config | Ignored service env files and dev defaults | Missing deployment inputs unnoticed | Required Compose inputs; existing app validation |
| Auth dependency | Runtime imports `dotenv`, declared dev-only | Production install can omit required module | Move existing dependency into production; no version change |
| Health | All nine apps already expose `/health` and `/ready` | Main Compose did not probe readiness | Bounded image readiness probe |
| Startup | `service_started` and shared watcher; some health gates | Listener may start before DB/migrations | Healthy dependencies and successful migration gates |
| Signals | Shared drain correct; npm/watch wrappers vary | Signal interception | Production Node PID 1; 15-second Docker grace |
| Init | No production child-process workload | No evidence requiring init | No production init; dev watcher children use init |
| Resources | No sizing evidence; unbounded Docker logs | Disk growth | 10 MB × 3 JSON logs; defer workload sizing |
| Restart | No automatic policy | Silent operational assumptions | Explicit `restart: "no"`; operator handles failures |
| Network | Gateway, DB, broker ports; DB on all interfaces | Unnecessary host reachability | Gateway only; debug ports loopback in dev/tests |
| State | Dev DB/broker named volumes; test broker disposable | Correct dev persistence; no recreation evidence | Preserve named volumes; verify stored rows/queued messages |
| Prisma | Generation inconsistent; host generated clients copied | Platform/artifact drift | Generate inside build; preserve JS/WASM runtime artifacts |
| Migrations | Every app startup; Catalog/Inventory startup seed | Replica/deployment work mixed with runtime | Eight separate one-shot deployment jobs; no automatic seeds |
| PostgreSQL | SQL assumes owner `fitsupply` | Configured owner may disagree | Initialization quotes configured owner/database identifiers |
| RabbitMQ | Versioned image, diagnostics, durable topology | Dev defaults/exposure | Required injected credentials, stable hostname/volume, no host port |
| Observability | JSON stdout, protected metrics, runtime OTLP | Image cleanup could omit dependencies | Retain production telemetry dependencies; verify HTTP/logs |
| Security | No socket/privileged mounts | Root and writable app files remain | Non-root, read-only files, drop capabilities, no privilege escalation |
| Development | Bind mounts plus shared watcher | Watcher depended on host modules | Explicit development target, source-only mounts, image-seeded generated clients |
| E2E | Disposable full stack | Three services bypassed compiled builds | All nine use same runtime target as production-like Compose |

## 2. Final container architecture

```text
Host loopback:3000 -> Gateway:3000
                         |
                   Compose network
                         |
     Auth:3001  Catalog:3002  Order:3003  Inventory:3004
     Cart:3005  Payment:3006 Shipping:3007 Notification:3008
                         |
     PostgreSQL:5432 (8 owned DBs)     RabbitMQ:5672
          postgres_data                rabbitmq_data

PostgreSQL healthy -> eight migrate-* jobs -> owned applications
RabbitMQ healthy -> messaging applications
Eight domain applications healthy -> Gateway
```

One default network: no unnecessary segmentation. Only Gateway is published by
main Compose. Host administrators with Docker access remain trusted. Internal
secret and ownership checks remain application responsibilities.

## 3. Build model

Root `Dockerfile` replaces nine divergent service Dockerfiles. Select `SERVICE`
(default `api-gateway`) and target:

- `manifests`: root lock plus every workspace manifest, no source or secrets.
- `dependencies`: locked tooling install with `npm ci`.
- `build`: shared build, Linux Prisma generation for eight services, service
  compilation, generated client copy. Excludes tests, source maps and host output.
- `production-dependencies`: `npm ci --omit=dev --omit=optional` for selected service, shared
  workspace and small root runtime dependency. Preserves nested workspace modules
  and workspace links. Does not copy tooling installation into runtime.
  Runtime inspection exposed locked `devOptional` CLI/compiler tools surviving
  `--omit=dev` and peer omission. Omitting both dev and optional installs removes
  these tools while preserving required runtime dependencies and locked resolution.
  The only declared optional production dependency is `pg-cloudflare`; runtime
  uses PostgreSQL TCP from Node, not Cloudflare Workers.
- `runtime`: immutable Node/Alpine base, compiled service/shared output and required
  dependencies, readiness/start scripts. No application TS, schema/migrations,
  Prisma CLI, TSX, TypeScript, Vitest, ESLint, `.env`, keys or Git metadata.
- `migration`: separate locked CLI/tooling image with owned schema/history/config.
  Development dependencies here are deployment tooling, never application runtime.
- `development`: source and installed tools; writable shared compiler output.

Node 22, PostgreSQL 16 and RabbitMQ 4.3.5 references include immutable index
digests. Build and runtime use identical Node/Alpine base. Version/digest updates
are deliberate dependency maintenance; digests do not supply future patches
automatically. Linux/amd64 is exercised here; other platform variants need their
own deployment verification. This is reproducible input resolution, not a claim
that build timestamps or image digests are bit-for-bit identical.

Prisma 7 adapter-based clients use generated JS/WASM plus PostgreSQL adapter.
Generation occurs in-container; no host client/binary enters context. Shared
package publicly re-exports pure testing helpers, so their compiled modules remain
required imports; test cases/frameworks do not ship. OpenTelemetry runtime packages
remain installed. No OS package installation or added application dependency.

```sh
docker build --build-arg SERVICE=cart-service --target runtime -t fitsupply-cart .
docker compose -p fitsupply-e2e -f docker-compose.test.yml --progress plain build --no-cache
```

## 4. Startup/readiness model

`docker/healthcheck.mjs` probes `/ready` with a 4-second AbortSignal and Docker's
5-second whole-command timeout. Interval 10 seconds, start period 20 seconds,
six failed checks required. No shell/curl package or process-exists check.

| Component | Readiness dependency |
| --- | --- |
| Gateway | Initialized local HTTP runtime, not stopping; Compose initially gates all domain services |
| Auth | Usable signing keys and bounded DB query, not stopping |
| Catalog/Cart/Shipping | Owned DB, not stopping |
| Inventory/Order/Payment | Owned DB; broker only when async checkout requires it |
| Notification | Owned DB and active broker consumer session |

Order/Shipping publisher-only readiness does not depend on RabbitMQ: outgoing
intent persists in Outbox during outages. Notification always needs broker
readiness. `/health` remains process liveness during dependency outage. Gateway's
application readiness does not become a cascading downstream availability probe.
Compose health gates are initial ordering, not continuous traffic management or
automatic restarts. Existing bounded reconnect/session recovery handles later
broker outages; PostgreSQL pools reconnect when server returns.

PostgreSQL health probes TCP, preventing success against its temporary init-only
socket server. Initialization must finish before TCP is available. Migration jobs
then verify their own database access and migration histories.

Missing required inputs fail Compose interpolation before creation. Invalid
application values continue to fail existing config loaders. `restart: "no"`
does not hide deterministic config/migration failures, create endless crash loops,
or fight operator stops. Inspect exit/log/health, repair cause, explicitly start
again. Future orchestration owns bounded restarts and rollout policy.

## 5. Shutdown model

`CMD ["node", "docker/start.mjs"]` imports selected compiled entry point in the
same process. Node is PID 1, runs as `node` (UID/GID 1000), and receives SIGTERM
directly. No npm/shell/watcher between Docker and production application.

Existing handler marks stopping, stops new worker/publisher claims, cancels bounded
dependency work, closes HTTP accepting/drains active requests, closes broker/workers,
closes Prisma/pool, flushes bounded telemetry and exits naturally with code 0.
Repeated signals share one shutdown. Existing 8-second deadline exits nonzero on
failure/timeout. Compose gives 15 seconds before SIGKILL. Unsettled messages requeue;
committed Outbox/Inbox/delivery state survives restart. No shutdown sleeps added.

Production has no child-process workload needing an init. Development Node/TSX
and compiler watchers do spawn children, so only dev services set `init: true`.

## 6. Persistence/security/resource model

PostgreSQL and RabbitMQ use project-scoped named volumes. RabbitMQ hostname stays
stable so persistent node directory remains discoverable after recreation.
Normal `restart`, `stop/start`, `up --force-recreate` and `down` preserve volumes.
`down -v` explicitly destroys them: use only for disposable tests or deliberate
backed-up resets. Existing development volumes were not deleted for this phase.

Applications remain disposable; all durable business state and fake-provider
receipts are in owned DBs, transport state in RabbitMQ. No important runtime data
is stored in an application container filesystem. Rootfs is read-only; `/tmp` is
ephemeral and writable. Runtime code/dependencies are root-owned and readable by
UID 1000. No chmod 777, Docker socket, privileged mode or host source mount in
production-like Compose. Drop all capabilities and deny new privileges because
applications need neither privileged ports nor elevated syscalls.

No invented CPU/memory/Node heap limits: workload sizing belongs to measured
deployment capacity. Log rotation prevents unbounded local Docker log growth;
external retention/collection remains a deployment concern. Node's base-image
shell/npm remain available; switching to distroless solely for convention is not
required to remove development dependencies.

## 7. Configuration/secrets model

Copy `.env.compose.example` to ignored `.env.compose`; fill all blank inputs and
replace URL placeholders. Do not overwrite existing files. Never commit real
values. Use `docker compose --env-file .env.compose ...` for both Compose modes.
No service `.env` is copied or automatically consumed by Compose anymore. Direct
host development continues to use per-service examples and existing config loaders.

| Variables in main Compose | Classification / supply |
| --- | --- |
| `POSTGRES_PASSWORD`, `RABBITMQ_PASSWORD`, `GATEWAY_SECRET` | Required secrets, injected at runtime |
| Eight `*_DATABASE_URL` inputs → owned `DATABASE_URL`; `COMPOSE_RABBITMQ_URL` → `RABBITMQ_URL` | Required secret-bearing endpoints; URL-encode credential components |
| `JWT_PRIVATE_KEY_BASE64` | Required Auth-only secret; never sent to Gateway |
| `JWT_PUBLIC_KEY_BASE64` | Required Auth public verification config; match private JWK |
| `POSTGRES_USER`, `RABBITMQ_USER` | Required identity config; same values as URL credentials |
| `NODE_ENV`, `PORT`, eight fixed `*_SERVICE_URL`, `POSTGRES_DB` | Safe explicit per-component configuration |
| `CORS_ALLOWED_ORIGINS` | Required Gateway browser-origin config; no production wildcard default |
| `EVENT_DRIVEN_CHECKOUT` | Safe opt-in flag; default false for Order/Inventory/Payment |
| `LOG_LEVEL`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_TRACES_SAMPLER_ARG` | Safe observability config; endpoint may require external protection |
| `GATEWAY_BIND_ADDRESS`, `GATEWAY_PORT` | Safe host binding config; default loopback:3000 |
| Test credentials, fixture keys, `NODE_ENV=test`, `TEST_CHECKOUT_PAYMENT_OUTCOME` | Disposable tests only; never production Compose defaults |
| Test timeout/retry variables | Safe bounded test overrides, same application validation |

Environment is not a secret store: Docker administrators can inspect injected
values. Future AWS must externally supply secret values, private JWK/keyring,
service endpoints, database/broker credentials, CORS and collector settings.
Existing keyring rotation support is unchanged; deployments can mount its
directory read-only and inject `JWT_KEYRING_FILE` instead of base64 inputs through
an appropriate override. A keyring-mode override must also remove required base64
interpolations in its configuration source; do not set blank optional key values.

PostgreSQL initialization grants configured owner eight DBs. This retains existing
local ownership model, not separate production least-privilege DB identities.
External DB provisioning/credential rotation is deployment work. Environment edits
do not change credentials already persisted in PostgreSQL/RabbitMQ volumes.

JSON logs go to stdout/stderr, with request/trace correlation and existing
redaction. `/metrics` still requires internal secret; Gateway blocks downstream
metrics routes. OTLP endpoint/ratio inject into every app; exporter is optional
and failure cannot exceed established telemetry/shutdown bounds. Use a collector
address reachable from container network, not host `localhost`.

## 8. Migration model

Eight `migrate-*` one-shot jobs each own one schema/database. Command is installed
locked Prisma CLI `migrate deploy --config prisma.config.ts`, never `db push` or
unversioned `npx`. Jobs run non-root with readonly image plus writable `/tmp`.
No application startup runs migrations/generation/seeding.

- Cold deployment: PostgreSQL initializes eight DBs once, jobs deploy histories,
  application starts only after owned job exits 0.
- Normal application restart: direct Node only; no migration rerun.
- Multiple application replicas: same successful deployment job gate; replicas do
  not migrate. No fixed container names prevent scaling.
- Failed job: dependent service does not start; logs/nonzero job stay visible.
  Repair migration through established Prisma recovery procedure; rerun intended
  job explicitly, inspect success, then start application. Never reset dev data.
- Subsequent release: deploy each migration image/job explicitly once before new
  application replicas. Compose is not a cross-release distributed deployment
  lock. Future CD must serialize deployment jobs; do not reuse a successful old
  job as proof that new migrations ran. Destructive/rolling compatibility needs
  a separate rollout plan.

Catalog/Inventory seed commands remain explicit host/development operations; no
production startup automatically inserts demo data. Old SQL initialization file
is a historical reference; current Compose uses configured-owner shell script.

## 9. Exposed ports and development workflow

| Component | Container port | Main Compose host | Dev/test host | Reason |
| --- | ---: | --- | --- | --- |
| Gateway | 3000 | 127.0.0.1:3000 configurable | Dev same; E2E 127.0.0.1:3500; Docker check :3600 | External application entry |
| Auth | 3001 | No | No | Internal |
| Catalog | 3002 | No | No | Internal |
| Order | 3003 | No | No | Internal |
| Inventory | 3004 | No | No | Internal |
| Cart | 3005 | No | No | Internal |
| Payment | 3006 | No | No | Internal |
| Shipping | 3007 | No | No | Internal |
| Notification | 3008 | No | No | Internal |
| PostgreSQL | 5432 | No | Dev 127.0.0.1:5433; DB integration 127.0.0.1:55433; E2E private | Local DB tooling |
| RabbitMQ | 5672 | No | Dev 127.0.0.1:5672; integration :5673; E2E :5674, all loopback | Local clients/tests |
| RabbitMQ management | 15672 | No | Dev 127.0.0.1:15672 only | Debug UI |

```sh
# Production-like, after filling ignored .env.compose:
docker compose --env-file .env.compose config --quiet
docker compose --env-file .env.compose up -d --build --wait --wait-timeout 180
docker compose --env-file .env.compose stop

# Development, same config, explicit override:
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Development mounts service/shared source only; image dependencies remain isolated
from host `node_modules`. Shared compiler watches into named `shared_dist`, Node
watches source/imports, generated clients are image-seeded volumes hiding host
generated output. Code edits need no production rebuild. Manifest/schema changes
require rebuilding and refreshing only relevant disposable generated/shared dev
volumes after stopping their services; never remove DB/broker volumes to refresh
code. Production Compose never mounts these development volumes.

## 10. Verification

Verification uses only `fitsupply-test-db`, `fitsupply-e2e` and
`fitsupply-docker-check` disposable projects. Docker Desktop was started hidden.
Continuation on 2026-11-02 confirmed Docker 29.8.0 responsive and approximately
72 GiB free on Windows C:. No `ENOSPC` or Docker API 500 errors recurred. The
interrupted integration matrix was rerun in full before production cold startup.

| Command | Result |
| --- | --- |
| `npm run test:integration -- --seed 20020` | 349 passed: Gateway 56, Auth 15, Catalog 4, Inventory 44, Order 68, Cart 13, Payment 59, Shipping 14, Notification 22, shared 54; eight migration drift/deployment checks passed; disposable teardown succeeded |
| `docker build --target production-dependencies --build-arg SERVICE=api-gateway -t fitsupply-docker-check-dependencies --progress plain .` | Focused locked production install passed; container inspection confirmed no TypeScript, Prisma CLI, TSX, Vitest or ESLint |
| `npm run test:docker` | Passed after runtime dependency fix, then passed again with live `/ready` checks added alongside Docker health |
| `npm run test:e2e -- --seed 20020` | 19 passed after container-ID fixture fix: 11 synchronous, 5 async success, 3 async decline; complete disposable teardown succeeded |
| `npm exec -- tsc --noEmit --strict --skipLibCheck --target ES2023 --module NodeNext --moduleResolution NodeNext --esModuleInterop --types node tests/e2e/purchase-lifecycle.e2e.test.ts tests/e2e/event-checkout.e2e.test.ts` | Passed after fixture edits |
| `npm exec -- eslint tests/e2e/purchase-lifecycle.e2e.test.ts tests/e2e/event-checkout.e2e.test.ts` | Passed after fixture edits |
| `git diff --check` / `node --check docker/verify.mjs` | Passed |

Previously completed Phase 20 checks were retained rather than rerun without a
code-related reason: `npm run test:unit -- --seed 20020` passed 888 Vitest cases
plus 9 native runner checks; `npm run typecheck`, `npm run lint` and
`npm run build` passed. Uncached application/migration image builds and all four
Compose configurations passed. The final dependency-layer fix was rebuilt and
tested in every runtime by the Docker verifier and subsequent E2E matrix.

Runtime verification found an image defect: `npm ci --omit=dev` retained locked
`devOptional` compiler/CLI packages. Peer omission alone reproduced the same
failure. Final production install uses `--omit=dev --omit=optional`; tooling
installs remain complete in build/development/migration stages. No application
code, event contract, retry budget, timeout or checkout behavior changed.

The first E2E run also exposed fixed Docker container names in Shipping/Order
crash fixtures after Compose switched to generated names. Both now resolve
their current container ID with `docker compose ps -q <service>`, then retain
the same SIGKILL, restart-time, durable Outbox and single-effect assertions.
No fixed names were restored to production Compose and no assertion was weakened.

The verifier supplies disposable environment inputs, then runs these actual main
Compose operations (not the developer project):

```sh
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml down -v --remove-orphans
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml up -d --build --wait --wait-timeout 180
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml restart cart-service api-gateway
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml stop postgres
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml start --wait --wait-timeout 120 postgres
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml stop rabbitmq
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml start --wait --wait-timeout 120 rabbitmq
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml stop notification-service
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml up -d --no-deps --force-recreate --wait --wait-timeout 120 postgres rabbitmq
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml start --wait --wait-timeout 120 notification-service
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml stop
docker compose --env-file .env.compose.example -p fitsupply-docker-check -f docker-compose.yml down -v --remove-orphans
```

Cold start: both infrastructure services healthy; all eight migration jobs exited
0; all nine applications converged healthy without restart. Every runtime proved
UID 1000, Node PID 1, compiled app without source/dev tooling, read-only `/app`
and writable `/tmp`. Gateway registration, JWKS-backed owner Cart access,
correlated stdout and denied unauthenticated metrics succeeded.

Recovery: Cart/Gateway restarted intentionally; PostgreSQL outage kept Cart
`/health` at 200 while `/ready` returned 503. RabbitMQ outage made Notification
unready while Shipping remained ready using durable Outbox semantics. Each
dependency restart recovered all nine live readiness endpoints within the bounded
poll deadline; no additional application restart was needed.

Persistence: with Notification stopped, two identical persistent facts received
publisher confirms. PostgreSQL and RabbitMQ were force-recreated without deleting
volumes. Registered user survived; queued fact recovered into exactly one SENT
delivery and one fake-provider receipt after Notification resumed.

Shutdown: continuous real Gateway HTTP activity overlapped `compose stop`.
All nine applications logged SIGTERM and completed shutdown, exited 0, and showed
no OOM/SIGKILL/timeout. Resource-close logs cover their existing DB/broker cleanup.
OTLP export was deliberately pointed at an unavailable container-local endpoint;
export failure did not defeat the existing shutdown bound. The integration matrix
also passed real accepted-response drain and unsettled-consumer redelivery tests.

`npm run test:docker` is a runnable assert-based check of main production Compose:
required secrets fail configuration, private ports, cold initialization/migrations,
nine healthy UID 1000 Node PID 1 runtimes without dev tools/application source,
read-only code and writable temp, Gateway registration/JWKS/owner Cart flow,
correlated stdout/protected metrics, app/Gateway/DB/broker restart/readiness,
volume recreation with persisted user and duplicate queued notification delivery,
and full-stack SIGTERM stop during HTTP activity with normal exit logs.

Existing suites retain concurrency, Outbox/Inbox, Saga compensation, budget/DLQ,
JWKS/ownership, metrics/tracing and shutdown assertions. E2E uses production
runtime target for all nine services, plus separate migration jobs; only injected
test config and fixture-key mount differ from main Compose. No tests weakened,
business deadlines increased or global serialization added.

Final E2E passed complete purchase/fulfillment and owner isolation, synchronous
Notification outage recovery, Shipping Outbox broker outage/SIGKILL recovery,
async Saga success/decline/compensation, real Order process-crash recovery,
duplicate/replay idempotency and protected per-service metrics. No Phase 21 work
was started. Application code remained unchanged during this continuation.

References: [Docker startup/completion gates](https://docs.docker.com/compose/how-tos/startup-order/),
[Compose service semantics](https://docs.docker.com/reference/compose-file/services/),
[official Node images](https://github.com/nodejs/docker-node),
[npm locked install/omit behavior](https://docs.npmjs.com/cli/v10/commands/npm-ci/#omit),
[Prisma requirements](https://www.prisma.io/docs/orm/v7/reference/system-requirements).

Deferred: Phase 21 CI automation; Phase 22 CD/release-job serialization and rollout;
Phase 23 AWS secret injection, managed DB/broker provisioning, backups, workload
sizing, image maintenance and external telemetry; Phase 24 Kubernetes only if
deployment needs justify it. None begun here.
