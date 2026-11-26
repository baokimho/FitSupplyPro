# Storefront implementation

The customer frontend lives in `apps/storefront` and keeps the existing React,
TypeScript, Vite and green/mint design. The agreed scope is guest product browsing,
registration/login, a persistent authenticated cart, checkout, simulated payments,
customer order and shipment views, notifications, and a minimal admin interface.
There is no commit, push, deployment or real payment-provider integration in this task.

## Access and API boundaries

Browser requests use the storefront's same-origin `/api` proxy to API Gateway.
Internal secrets never belong in the browser. Services retain their existing domain
ownership and migration model.

Anonymous reads use the dedicated API below. Product lists always constrain
`isPublished=true`, including counts and pagination, regardless of a caller's query
or headers. Draft and missing product detail return the same `404` response. These
routes remain protected by the gateway secret on the Catalog service itself.

| Purpose | Public Gateway route |
| --- | --- |
| Products and supported query/filter/sort/pagination | `GET /catalog/storefront/products` |
| Published product detail | `GET /catalog/storefront/products/:id` |
| Categories and category detail | `GET /catalog/storefront/categories`, `GET /catalog/storefront/categories/:id` |
| Brands and brand detail | `GET /catalog/storefront/brands`, `GET /catalog/storefront/brands/:id` |

`HEAD` is also supported. Public routes do not consume an admin identity or forward
client credentials. Existing `/catalog/products`, `/catalog/categories` and
`/catalog/brands` retain authentication and their existing admin/internal behavior.
Anonymous access does not include writes, metrics, internal commands, cart or orders.

The existing synchronous checkout flow creates a pending order and reserves stock.
Customers may create a payment; confirmation/failure of the simulated payment is an
admin action. The UI must report persisted server status and use stable, separate
idempotency keys for uncertain checkout and payment retries. Real shipping rates,
discounts, taxes and carrier integration are outside the current backend contracts.

The minimal admin uses existing product/category/brand and inventory APIs, plus
order/payment/shipment commands. Some existing order/payment/shipment reads are
owner-only, including for admins. Admin commands that need an existing ID therefore
use explicit ID input; a global cross-customer backoffice list is outside this scope.

## Local browser origins

The Vite dev server uses port 5173 and preview uses port 4173. Both `localhost` and
`127.0.0.1` are included in nonproduction Gateway defaults and the Compose example.
An existing `.env.compose` keeps its explicit origin list: add the exact browser
origin to `CORS_ALLOWED_ORIGINS` when needed, then restart Gateway. Vite's
`changeOrigin` option changes the upstream Host header, not the browser Origin.
Production continues to require an explicit origin allowlist.

See `apps/storefront/README.md` for the completed UI's run commands and behavior.

## Verification

The implementation and review covered public catalog isolation, credential/header
spoofing, session refresh/logout races, backend cart behavior, stable idempotency
on uncertain writes, terminal-failure recovery and customer/admin access.

| Command or check | Observed result |
| --- | --- |
| `npm.cmd run test:unit` | Passed across all workspaces, including 60 storefront tests and 28 native runner/release checks. |
| `npm.cmd exec --workspace catalog-service -- vitest run src/storefront.test.ts` | 14 passed, including the added protected draft-filter regression. |
| `npm.cmd exec --workspace api-gateway -- vitest run src/boundary.integration.test.ts src/security.integration.test.ts` | 62 passed using real HTTP boundaries and fixture upstreams. |
| `npm.cmd run lint` | Passed. |
| `npm.cmd run typecheck` | Passed across all workspaces. |
| `npm.cmd run build` | Passed across all workspaces, including the storefront production build. |
| `git diff --check` | Passed. |
| `npm.cmd run test:integration -- --workspace catalog-service --seed 20020` | Blocked before database startup: the agent cannot access the running Docker Desktop named pipe (`permission denied`). No DB-backed test result is claimed. |
| `npm.cmd run test:e2e -- --seed 20020` | Blocked at disposable-stack setup/teardown by the same Docker pipe permission. No Docker E2E result is claimed. |

The original Windows `EPERM` during cleanup of legacy `dist/assets` was resolved
by using `dist/client` as the storefront's output directory; repeated normal
builds passed without deleting the old output.

The running browser preview was opened and showed the implemented storefront and
its catalog error state. Its backend returned `404` for the new public catalog
API; the persistent stack must be rebuilt from this source before that flow can
be verified. This observation is not a real purchase-flow verification.

Docker was initially stopped. After the user started it, the error changed to
permission denied for `npipe:////./pipe/dockerDesktopLinuxEngine`. The environment
does not permit elevating the agent's shell. The two blocked commands above must
run in a user terminal with Docker access. Then rebuild the configured persistent
backend (`docker compose --env-file .env.compose up -d --build --wait
--wait-timeout 180`) and complete the browser pass in `apps/storefront/README.md`.
Final integration and real-backend browser sign-off remain outstanding.
