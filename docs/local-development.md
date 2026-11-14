# Local development and configuration

Run commands from repository root. Return to [README quick start](../README.md#quick-start-and-demo).

Main Compose inputs are listed in [`.env.compose.example`](../.env.compose.example).
See [Docker configuration](phase20-docker-hardening.md#7-configurationsecrets-model)
for all nine services, [migration model](phase20-docker-hardening.md#8-migration-model)
for one-shot jobs, and [Auth improvements](phase14-auth-improvements.md) for keyring rotation.
The tables below retain details for the original five typed configuration boundaries;
service-local config loaders and Compose remain the source of truth.


Activate Node.js `22.23.4` from [`.nvmrc`](../.nvmrc), then install locked dependencies, including development tools. On Windows PowerShell, use `npm.cmd` for npm commands:

```bash
npm ci --include=dev
```

Copy `.env.compose.example` to `.env.compose`, fill credentials and Auth key values,
then run production-like Compose (compiled images, no source mounts):

```bash
docker compose --env-file .env.compose up -d --build --wait --wait-timeout 180
```

For source watching, add the explicit development override. Same runtime
configuration; Node/TSX and shared compiler watch inside containers:

```bash
docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Container builds need no host install. The development override publishes only
loopback DB/broker debug ports; production-like Compose publishes Gateway only.

Or run a service workspace directly after its database and dependencies are available:

```bash
npm run dev --workspace api-gateway
npm run dev --workspace auth-service
npm run dev --workspace catalog-service
npm run dev --workspace inventory-service
npm run dev --workspace cart-service
npm run dev --workspace order-service
npm run dev --workspace payment-service
npm run dev --workspace shipping-service
npm run dev --workspace notification-service
```

Environment is service-specific. Keep real secrets out of git. `GATEWAY_SECRET` must match between gateway and internal services for service-to-service calls.

## Configuration

For api-gateway, auth-service, catalog-service, inventory-service, and order-service,
`src/config/env.ts` is the source of truth. Environment values pass through the
service-local loader, shared validation primitives, typed service config, then
application runtime. `src/config/index.ts` loads `dotenv/config` and validates once;
application code should use typed config rather than arbitrary `process.env` reads.
Prisma CLI configuration remains separate from application runtime.

Defaults apply only when a variable is absent. Empty or whitespace-only strings
fail validation, including optional key variables. Strings retain their original
content; do not add surrounding whitespace to secrets or URLs.

### Minimum local setup

Compose uses `.env.compose`, not per-service `.env` files. Copy only when the
destination does not exist; never overwrite existing credentials:

```powershell
if (-not (Test-Path .env.compose)) { Copy-Item .env.compose.example .env.compose }
```

Fill every required value, including eight database URLs and matching broker URL.
URL-encode credential components. Supply your own RSA JWK pair as base64 in Auth's
two variables, as described below. No fixture keys or local env files enter images.
Initialization creates eight owned databases using configured `POSTGRES_USER` on
a new volume. Existing credentials/data are not changed by editing environment.
Do not delete development volumes to apply configuration changes; reconcile or
back up existing data explicitly. See [migration and persistence model](phase20-docker-hardening.md).

Per-service `.env.example` files remain references for direct host processes.

For `npm run dev --workspace <service>` or `npm run start --workspace <service>`,
npm runs inside the workspace. Its `.env` is loaded there. Change database host/port
from `postgres:5432` to `localhost:5433` when using development Compose Postgres.
Change downstream URLs to `http://localhost:<port>` only when those services run
on the host (or have explicitly published ports). Set gateway `AUTH_SERVICE_URL`
explicitly for host development, including JWKS retrieval. Order's URL defaults
use container DNS and must be overridden for host dependencies. Database schema
migrations and downstream services must be available before starting a workspace;
development Compose uses the same one-shot migration jobs as main Compose.
Build shared code with `npm run build --workspace @shared/utils` before host runs.

### Per-service variable inventory

All rows below describe runtime variables. Required means no default unless a
key-file fallback is stated. Formats and sensitivity are shared across services:

| Variable type | Expected format | Sensitive? |
| --- | --- | --- |
| `NODE_ENV` | Exactly `development`, `test`, or `production` | No |
| `LOG_LEVEL` | Exactly `fatal`, `error`, `warn`, `info`, `debug`, `trace`, or `silent`; default `info` | No |
| `PORT` | Decimal integer TCP port, 1–65535 | No |
| `GATEWAY_SECRET` | Nonblank string; exact matching content | Yes |
| `DATABASE_URL` | PostgreSQL connection URL (`postgresql://` or `postgres://`); URL-encode credentials | Yes |
| `*_SERVICE_URL` | Complete HTTP(S) URL with hostname, no whitespace/backslashes | No; omit embedded credentials |
| `JWT_PRIVATE_KEY_BASE64` | Single-line base64 of UTF-8 private RSA JWK JSON | Yes |
| `JWT_PUBLIC_KEY_BASE64` | Single-line base64 of UTF-8 public RSA JWK JSON | No; public verification material |

`DATABASE_URL` is checked for nonblank content by the typed loader; PostgreSQL
connection validity is handled by the database client, not the URL primitive.

#### api-gateway

| Name | Required/default | Used for | Development Compose example |
| --- | --- | --- | --- |
| `NODE_ENV` | Optional; `development` | Runtime environment | `development` |
| `LOG_LEVEL` | Optional; `info` | Structured log threshold | `info` |
| `PORT` | Optional; `3000` | HTTP listener | `3000` |
| `GATEWAY_SECRET` | Required | Trusted proxy headers and JWKS request authentication | `change-me-for-local-development` |
| `AUTH_SERVICE_URL` | Optional; proxy `http://localhost:3001`, JWKS `http://auth-service:3001` | Auth proxy and `/jwks` public-key loader | `http://auth-service:3001` |
| `CATALOG_SERVICE_URL` | Optional; `http://localhost:3002` | Catalog proxy | `http://catalog-service:3002` |
| `INVENTORY_SERVICE_URL` | Optional; `http://localhost:3004` | Inventory proxy | `http://inventory-service:3004` |
| `ORDER_SERVICE_URL` | Optional; `http://localhost:3003` | Order proxy | `http://order-service:3003` |
| `CART_SERVICE_URL` | Optional; `http://localhost:3005` | Cart proxy | `http://cart-service:3005` |
| `PAYMENT_SERVICE_URL` | Optional; `http://localhost:3006` | Payment proxy | `http://payment-service:3006` |
| `SHIPPING_SERVICE_URL` | Optional; `http://localhost:3007` | Shipping proxy | `http://shipping-service:3007` |
| `NOTIFICATION_SERVICE_URL` | Optional; `http://localhost:3008` | Notification proxy | `http://notification-service:3008` |

The distinct auth proxy/JWKS defaults are current behavior. An explicit
`AUTH_SERVICE_URL` sets both to the same base URL. There is no separate JWKS URL env variable.

#### auth-service

| Name | Required/default | Used for | Development Compose example |
| --- | --- | --- | --- |
| `NODE_ENV` | Optional; `development` | Runtime environment and Prisma client reuse | `development` |
| `LOG_LEVEL` | Optional; `info` | Structured log threshold | `info` |
| `PORT` | Optional; `3001` | HTTP listener | `3001` |
| `GATEWAY_SECRET` | Required | Incoming internal-secret middleware, including `/jwks` | `change-me-for-local-development` |
| `DATABASE_URL` | Required | Prisma PostgreSQL pool | `postgresql://fitsupply:change-me-for-local-development@postgres:5432/auth_db` |
| `JWT_PRIVATE_KEY_BASE64` | Optional env; otherwise `keys/private.json`; key source required | RS256 signing and startup key import | `<base64-encoded-private-JWK>` |
| `JWT_PUBLIC_KEY_BASE64` | Optional env; otherwise `keys/public.json`; key source required | Verification, startup key import, and `/jwks` | `<base64-encoded-public-JWK>` |

#### catalog-service

| Name | Required/default | Used for | Development Compose example |
| --- | --- | --- | --- |
| `NODE_ENV` | Optional; `development` | Runtime environment and Prisma client reuse | `development` |
| `LOG_LEVEL` | Optional; `info` | Structured log threshold | `info` |
| `PORT` | Optional; `3002` | HTTP listener | `3002` |
| `GATEWAY_SECRET` | Required | Incoming internal-secret middleware | `change-me-for-local-development` |
| `DATABASE_URL` | Required | Prisma PostgreSQL pool | `postgresql://fitsupply:change-me-for-local-development@postgres:5432/catalog_db` |

#### inventory-service

| Name | Required/default | Used for | Development Compose example |
| --- | --- | --- | --- |
| `NODE_ENV` | Optional; `development` | Runtime environment and Prisma client reuse | `development` |
| `LOG_LEVEL` | Optional; `info` | Structured log threshold | `info` |
| `PORT` | Optional; `3004` | HTTP listener | `3004` |
| `GATEWAY_SECRET` | Required | Incoming internal-secret middleware | `change-me-for-local-development` |
| `DATABASE_URL` | Required | Prisma PostgreSQL pool | `postgresql://fitsupply:change-me-for-local-development@postgres:5432/inventory_db` |

#### order-service

| Name | Required/default | Used for | Development Compose example |
| --- | --- | --- | --- |
| `NODE_ENV` | Optional; `development` | Runtime environment and Prisma client reuse | `development` |
| `LOG_LEVEL` | Optional; `info` | Structured log threshold | `info` |
| `PORT` | Optional; `3003` | HTTP listener | `3003` |
| `GATEWAY_SECRET` | Required | Incoming middleware and outgoing internal HTTP calls | `change-me-for-local-development` |
| `DATABASE_URL` | Required | Prisma PostgreSQL pool | `postgresql://fitsupply:change-me-for-local-development@postgres:5432/order_db` |
| `CATALOG_SERVICE_URL` | Optional; `http://catalog-service:3002` | Product snapshots/validation | `http://catalog-service:3002` |
| `INVENTORY_SERVICE_URL` | Optional; `http://inventory-service:3004` | Reserve/release/consume orchestration | `http://inventory-service:3004` |
| `CART_SERVICE_URL` | Optional; `http://cart-service:3005` | Internal checkout cart access | `http://cart-service:3005` |
| `RABBITMQ_URL` | Required for outbound lifecycle publication; async checkout also requires it | Durable Order Outbox publisher | `amqp://fitsupply:change-me-for-local-development@rabbitmq:5672` |

### Auth keys and JWKS

Provide a matching private/public **RSA JWK JSON** pair usable with JOSE `RS256`.
Private JWK contains signing material; public JWK contains public `kty`, `n`, and
`e`, with no private parameters. If supplying `kid`, use the same identifier on
both keys: signing copies the private JWK's `kid`, and `/jwks` publishes the public
JWK. JWT issuer `fitsupply-auth-service` and audience `fitsupply-api` are fixed in
code, not configurable environment variables. Both keys are imported before auth
listens; missing or malformed key sources fail startup. Supply a matching pair;
startup imports alone do not prove that independently supplied keys match.

For each key, its env variable takes precedence over file fallback. Encode the
whole UTF-8 JWK JSON as base64 and put the resulting single line in the variable.
Literal multiline PEM, escaped `\n` PEM, base64 PEM, and a JWKS wrapper containing
`keys` are not supported key representations. Placeholder key lines stay commented
in the example; uncomment only after supplying actual local keys.

To generate local values without writing private key files, run this from the
repository root and store the output only in ignored `.env.compose` (or the auth workspace `.env` for host runs):

```powershell
@'
import { generateKeyPair, exportJWK } from "jose";
const pair = await generateKeyPair("RS256", { extractable: true });
for (const [name, key] of [["JWT_PRIVATE_KEY_BASE64", pair.privateKey], ["JWT_PUBLIC_KEY_BASE64", pair.publicKey]]) {
  console.log(name + "=" + Buffer.from(JSON.stringify(await exportJWK(key))).toString("base64"));
}
'@ | node --input-type=module
```

File fallback uses `keys/private.json` and `keys/public.json` relative to
`process.cwd()`, with no env path override. Host npm workspace runs therefore use
`apps/auth-service/keys/`; Docker's working directory is `/app`, so its fallback
paths are `/app/keys/private.json` and `/app/keys/public.json`. Development Compose
does not mount keys and the auth image does not copy them; environment-based keys
are the simplest supported setup there. If using host fallback, keep private files
outside tracked paths or explicitly locally ignore them before creating them;
the repository's `.gitignore` does not ignore `keys/`.

Test Compose mounts `tests/fixtures/auth-keys` read-only at `/app/keys`; these are
public **test-only credentials**, never development/production keys. See
[test stack documentation](../docker/postgres-test/compose-test-environment.md).

### Internal authentication and sensitive values

The exact variable is `GATEWAY_SECRET`, not `INTERNAL_SERVICE_SECRET`. All services
require it. Gateway sends `x-internal-secret` to downstream services and
JWKS; order sends it to catalog/inventory/cart. Receivers validate
the same header. Match the secret across every communicating service, including
the other implemented services in full Compose. This does not replace user JWT,
role, or ownership checks. Scoped `/health` and `/ready` probes are safe and public;
other domain routes still require the secret.

Real database passwords, internal secrets, and private keys belong in ignored
local env files or deployment secret management, never committed files. Base64
is encoding, not encryption. Examples contain public placeholders only; public
keys are not confidential, but must correspond to the configured private key.

### Prisma tooling and test configuration

Auth/catalog/inventory/order `prisma.config.ts` also reads `DATABASE_URL` and
optional `SHADOW_DATABASE_URL`. The latter is tooling-only, has no configured
default, and is not a typed runtime variable. It is a sensitive PostgreSQL URL,
for example `postgresql://fitsupply:change-me-for-local-development@localhost:5433/auth_shadow_db`
(replace the database name per service). Use a separate disposable shadow database
when needed by Prisma migration tooling; do not point it at development data.
`migrate deploy` does not require it. Example lines remain commented.

`docker/postgres/.env.example` documents development `POSTGRES_USER=fitsupply`,
`POSTGRES_DB=fitsupply`, and sensitive `POSTGRES_PASSWORD` placeholder. These are
Postgres container inputs, not service runtime variables. Compose's existing
healthcheck/init SQL determines the user/database names, not service defaults.

Test Compose supplies `NODE_ENV=test`, the same internal service ports, container
URLs, `GATEWAY_SECRET=fitsupply_test_internal_secret`, and
`postgresql://fitsupply_test:fitsupply_test@postgres-test:5432/<service>_test_db`
for each database service. It publishes gateway `localhost:3500`; the DB-only
test Compose publishes Postgres `localhost:55433`. Test values are public local
fixtures. Test stacks do not load development `.env` files.

| Tool/test variable | Default or runner value | Purpose/format | Sensitive? |
| --- | --- | --- | --- |
| `TEST_DATABASE_HOST` | `localhost` | DB preparation host | No |
| `TEST_DATABASE_PORT` | `55433` | DB preparation TCP port | No |
| `AUTH_DATABASE_URL`, `CATALOG_DATABASE_URL`, `INVENTORY_DATABASE_URL`, `ORDER_DATABASE_URL` | Matrix sets `postgresql://fitsupply_test:fitsupply_test@localhost:55433/<service>_test_db` | Integration helpers' service-specific PostgreSQL URLs | Yes; public test credentials here |
| `API_GATEWAY_URL` | `http://localhost:3500` | E2E HTTP base URL | No |
| `E2E_ADMIN_EMAIL` | `admin.e2e@fitsupply.test` | E2E seeded admin email | No; test identity |
| `E2E_ADMIN_PASSWORD` | `AdminE2E!12345` | E2E seeded admin password | Yes; public test credential here |

`scripts/prepare-test-dbs.mjs` supplies runtime `DATABASE_URL` and tooling
`SHADOW_DATABASE_URL` for each Prisma CLI invocation; the test shadow database is
`fitsupply_test`. `TEST_DATABASE_HOST/PORT` only change preparation targeting, not
the matrix's fixed integration URLs. `npm run test:integration` prepares test DBs
and injects the matrix URLs and test secret. `npm run test:e2e` fixes the gateway
URL and admin values shown above, seeds that identity, and uses the isolated test
Compose keys. E2E env overrides apply when invoking the test directly, not the
wrapper's seeded identity. No test variables belong in production service env files.
