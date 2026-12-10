# FitSupply Pro

A full-stack fitness e-commerce portfolio project with a React storefront, an
admin workspace, and a TypeScript microservice backend. Follow an order from
product selection and stock reservation to simulated payment and delivery.

[Run the demo](#browser-demo-with-sample-data) · [Engineering highlights](#engineering-highlights) · [Architecture](#architecture) · [Verification](#verification)

## Browser demo with sample data

Use Node.js [22.23.4](.nvmrc) and a running Docker engine with Compose v2.
Run these commands in the repository root. On Windows PowerShell, use
`npm.cmd` in place of `npm`.

```sh
git clone https://github.com/baokimho/FitSupplyPro.git
cd FitSupplyPro
npm ci --include=dev
npm run demo:setup
npm run demo:web
```

Open [the demo shop](http://127.0.0.1:5174/). Setup creates a separate
`fitsupply-demo` Compose project, applies migrations, and loads
**54 products with photos and stock** from the [sample catalog](scripts/fixtures/demo-catalog.json.gz).
It generates local credentials in `.env.demo` and exposes Gateway on
`127.0.0.1:3501`. Both demo accounts use the password `FitSupplyDemo!2026`.

| Role | Email | What to try |
| --- | --- | --- |
| Customer | `customer@fitsupply.test` | Browse products, add to the bag, check out, and create a demo payment. |
| Admin | `admin@fitsupply.test` | Open **Store admin → Orders → View order** to manage payment and fulfillment. |

### Walk through an order

1. As the customer, place an order and select **Create demo payment**.
2. In a second browser profile, sign in as admin and select **Fail pending simulated payment**.
3. Back on the customer order, select **Refresh status** and **Retry payment**. Confirm the new attempt in admin.
4. From that same admin order, create the shipment, process the order, and enter a sample tracking number such as `DEMO-001`. Mark the shipment and order shipped, then delivered. Refresh the customer order to see the updates.

Payments are simulated, and shipment milestones are recorded manually.
Run `npm run demo:stop` to stop the backend and keep its data. Setup can run again on the same volumes.

## Engineering highlights

- **Catalog and inventory.** Guests browse published products and choose size or color variants. Each SKU has its own price and stock. Admins manage drafts, upload product images to PostgreSQL, and adjust inventory.
- **Retry-safe checkout.** Checkout and payment creation use separate idempotency keys. A lost response can be retried with the same key, while an explicitly declined payment allows a new attempt. [Idempotency design](docs/phase10-idempotency.md)
- **Stock lifecycle.** Placing an order reserves stock. Processing the order consumes the reservation, while eligible cancellation releases it. Admins work from one order view with payment, tracking and shipment status. [Order recovery](docs/phase3-order-domain.md#failure-and-recovery)
- **Failure recovery.** The optional RabbitMQ checkout coordinates inventory, payment and compensation through a durable Saga. Transactional Outboxes and Inboxes protect business effects against duplicate delivery. [Checkout Saga](docs/phase8-checkout-saga.md) · [Transactional Outbox](docs/phase9-transactional-outbox.md)
- **Service boundaries.** Gateway verifies JWTs and enforces roles. Downstream services own their data and require internal authentication. One-shot migration jobs manage schema changes. [Gateway design](docs/phase13-api-gateway-hardening.md) · [Docker and migrations](docs/phase20-docker-hardening.md#8-migration-model)

## Architecture

```mermaid
flowchart LR
  Web[React storefront and admin] -->|same-origin /api| Gateway[API Gateway]
  Gateway --> Auth & Catalog & Cart & Order & Inventory & Payment & Shipping & Notification
  Order -->|read cart and product snapshots| Cart & Catalog
  Order -->|reserve, release, consume| Inventory
  Payment -->|confirm order| Order
  Shipping -->|read delivery snapshot| Order
  Order & Shipping -.->|lifecycle events| Broker[RabbitMQ]
  Broker -.-> Notification
```

The default demo runs synchronous checkout. Order reserves stock over HTTP, the
customer starts a payment, and an admin confirms it. Each domain service owns
its PostgreSQL database. The [event-driven checkout guide](docs/phase7-event-driven-checkout.md)
covers the separate RabbitMQ mode and its stock compensation after a decline.

**Stack** React · Vite · TypeScript · Node.js · Express 5 · Prisma · PostgreSQL · RabbitMQ · Docker Compose · GitHub Actions

## Verification

```sh
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration -- --seed 20020
npm run test:e2e -- --seed 20020
```

- The browser demo was verified from empty volumes. All 54 photos loaded through Vite, both accounts authenticated with their intended roles, and rerunning setup preserved the seeded records.
- The recorded storefront run passed **66 tests**, including customer retries, variant selection and admin fulfillment.
- The recorded Docker E2E run passed **20 tests** across synchronous checkout, async success and async decline. It covers order replay, stock changes, payment recovery, delivery and notification processing. The runner owns the disposable `fitsupply-e2e` stack. [Sync E2E](tests/e2e/purchase-lifecycle.e2e.test.ts) · [Async E2E](tests/e2e/event-checkout.e2e.test.ts) · [Verification history](TESTING.md)

## Development

For regular development, configure `.env.compose` using the
[local development guide](docs/local-development.md). Run Compose from the repo
root, then start Vite in a separate terminal.

```sh
docker compose --env-file .env.compose up -d --build --wait --wait-timeout 180
npm run dev --workspace storefront
```

The [development storefront](http://127.0.0.1:5173/) proxies `/api` to Gateway
on port 3000. The [storefront guide](apps/storefront/README.md) covers additional
configuration and admin workflows.

[Testing strategy](docs/phase16-testing-strategy.md) · [Observability](docs/phase15-observability.md) · [CI](docs/phase21-continuous-integration.md) · [Release and recovery](docs/phase22-continuous-delivery.md)
