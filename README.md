# FitSupply Pro

## Overview

FitSupply Pro is an e-commerce backend for a fitness store, built with Node.js, TypeScript, Express and Prisma as a microservices portfolio project. It covers cart → order placement → simulated payment → delivery, with stock reservations and retry-safe checkout.

[Try it](#quick-start-and-demo) · [Storefront](#local-storefront) · [Testing](#testing-and-limits)

## Architecture

```mermaid
flowchart LR
  Gateway[API Gateway] --> CartCatalog & Order & Payment & Shipping
  subgraph Services[Checkout services: HTTP]
    Order -->|cart and product snapshots| CartCatalog[Cart / Catalog]
    Order -->|reserve / release / consume| Inventory
    Payment -->|confirm order| Order
    Shipping -->|order snapshot| Order
  end
  Services --> DB[(PostgreSQL: service-owned databases)]
  Order & Inventory & Payment <-.->|opt-in checkout events| RabbitMQ
  Order & Shipping -.->|lifecycle events| RabbitMQ
  RabbitMQ -.-> Notification
  Notification --> DB
```

**Synchronous checkout is the default.** Order reads Cart/Catalog and reserves Inventory over HTTP; creating and confirming a Payment is a separate client/admin workflow. Shipping is admin-driven. Gateway verifies JWTs and enforces roles; internal commands also require a shared secret.

**RabbitMQ checkout is opt-in:** set `EVENT_DRIVEN_CHECKOUT=true` together on Order, Inventory and Payment, with a valid `RABBITMQ_URL`. Order's durable Saga coordinates reservation, payment and compensation; service-local Outboxes/Inboxes support retries and deduplication. RabbitMQ also carries lifecycle events to Notification when synchronous checkout is used. See [async checkout setup](docs/phase7-event-driven-checkout.md), [Saga](docs/phase8-checkout-saga.md) and [Outbox](docs/phase9-transactional-outbox.md).

## Checkout behavior

| Scenario | Observable behavior | Test evidence |
| --- | --- | --- |
| Same authenticated customer resends a successful checkout with the same `Idempotency-Key` and body | `POST /order/orders/checkout` returns `201` with the same order ID. In the async fixture, replay retains the original `PENDING` response; `GET /order/orders/:id` shows eventual status. | [Sync checkout helper](tests/e2e/purchase-lifecycle.e2e.test.ts#L128); [async setup/replay](tests/e2e/event-checkout.e2e.test.ts#L66) |
| Simulated payment declines in RabbitMQ checkout; events are delivered again | With `EVENT_DRIVEN_CHECKOUT=true` and test-only `TEST_CHECKOUT_PAYMENT_OUTCOME=FAILED`, 3 units are reserved from stock 10. Order eventually becomes `CANCELLED`, stock stays 10, reserved stock returns to 0, and Saga reaches `COMPENSATED`. Replaying events including `payment.failed` and `order.cancelled` leaves exactly one reserve operation, one release operation and one Payment. | [`provider decline cancels Order and releases stock once under duplicate delivery`](tests/e2e/event-checkout.e2e.test.ts#L112) |

The decline harness requires `NODE_ENV=test`. In the default synchronous flow, payment failure leaves Order `PENDING` and stock reserved until explicit customer cancellation; [E2E covers that separate behavior](tests/e2e/purchase-lifecycle.e2e.test.ts#L483).

## Quick start and demo

Prerequisites: Git, Node.js **22.23.4** (see [`.nvmrc`](.nvmrc)), npm and a running Docker engine with Compose v2. Run commands from repository root. The automated E2E is the shortest complete checkout demo: no manual product setup, local secrets or `.env.compose` required. With nvm, install and activate this version using `nvm install 22.23.4` and `nvm use 22.23.4`. On Windows PowerShell, use `npm.cmd` for the npm commands below.

1. Clone and install host dependencies:

   ```sh
   git clone https://github.com/baokimho/FitSupplyPro.git
   cd FitSupplyPro
   node -v # expected: v22.23.4
   npm ci --include=dev
   ```

2. Check Docker, then run the demo:

   ```sh
   docker info --format '{{.ServerVersion}}'
   npm run test:e2e -- --seed 20020
   ```

   Start Docker Desktop first if needed; wait until the Docker check returns a server version. [`scripts/e2e.mjs`](scripts/e2e.mjs) builds shared code and runs three disposable stacks: synchronous checkout, async success and async decline. For each mode it runs the equivalent of:

   ```sh
   docker compose -p fitsupply-e2e -f docker-compose.test.yml up -d --build --wait --wait-timeout 180
   ```

   The runner selects each mode automatically, applies migrations through Compose jobs, seeds a test admin, and runs requests through Gateway at `http://localhost:3500`. Tests register customers and create categories, brands, published products, inventory and carts. The runner removes its `fitsupply-e2e` containers and volumes between modes and on exit; do not use that project for persistent data.

3. Observe the result:

   The [synchronous happy-path test](tests/e2e/purchase-lifecycle.e2e.test.ts#L303) buys **3 units at 12.50 each (37.50 total)**. Checkout returns `PENDING`, with stock 10 / reserved 3. An admin confirms simulated payment (`SUCCEEDED`), Order becomes `CONFIRMED`, and admin processing consumes the reservation (stock 7 / reserved 0). Shipment and Order are then advanced to `DELIVERED`, with customer shipping notifications verified. The async modes also exercise success, decline and duplicate event delivery. Successful completion prints passing Vitest summaries and exits 0; the recorded Phase 20 run passed 19 E2E tests.

   To inspect Gateway while a demo stack is running, use a second terminal:

   ```sh
   curl http://localhost:3500/health
   curl http://localhost:3500/ready
   ```

   Expected HTTP `200` bodies: `{"status":"ok","service":"api-gateway"}` and `{"status":"ready","service":"api-gateway"}`. Gateway readiness is local process readiness, not an end-to-end dependency check. The URL stops responding after runner cleanup.

For request shape reference, the E2E sends this authenticated checkout after adding a product with `POST /cart/items` and body `{"productId":"<product-id>","quantity":3}`:

```http
POST /order/orders/checkout
Authorization: Bearer <customer-access-token>
Content-Type: application/json
Idempotency-Key: checkout-demo-1

{
  "cartItemIds": ["<cart-item-id>"],
  "delivery": {
    "recipientName": "Kim",
    "contactPhone": "+358 40 1234567",
    "addressLine1": "Aurakatu 1",
    "city": "Turku",
    "postalCode": "20100",
    "countryCode": "FI"
  }
}
```

IDs and tokens come from earlier API responses; this is a payload reference, while the E2E prepares everything for the runnable demo. Default-flow payment creation is `POST /payment/payments` with customer JWT, its own `Idempotency-Key` and `{"orderId":"<order-id>"}`; simulated success is admin-only `PATCH /payment/payments/:id/confirm` with no body.

For a persistent local stack, fill `.env.compose` using [local configuration and Auth key generation](docs/local-development.md#configuration), then run Docker separately:

```sh
docker compose --env-file .env.compose config --quiet
docker compose --env-file .env.compose up -d --build --wait --wait-timeout 180
curl http://localhost:3000/health
```

Main Compose exposes Gateway at `127.0.0.1:3000` by default, applies migrations and does not seed demo data. See [development/watch mode and ports](docs/phase20-docker-hardening.md#9-exposed-ports-and-development-workflow).

## Local storefront

The React/TypeScript frontend in [`apps/storefront`](apps/storefront/README.md)
provides guest browsing of published products, login/register, a backend cart,
checkout, customer orders/payment status, shipment tracking and notifications.
A minimal admin area supports catalog/inventory management and the existing
payment/order/shipment commands. It retains the backend's simulated payment model.

After configuring and rebuilding the local backend above, run from the repository root:

```sh
npm run dev --workspace storefront
```

Open `http://127.0.0.1:5173`. Its same-origin `/api` proxy targets Gateway at
`http://127.0.0.1:3000` by default. Include the browser origin in Gateway's
`CORS_ALLOWED_ORIGINS`; existing `.env.compose` files keep their explicit values.
See the [storefront guide](apps/storefront/README.md) for other Gateway ports,
production build/preview, account setup limits, admin workflows and retry recovery.
The backend needs rebuilding to include the new `/catalog/storefront/*` read API.

Frontend HTTP-fixture tests and static checks pass. Real-backend browser and Docker
verification for this frontend change remain pending; see the
[implementation verification record](docs/frontend-completion.md).

## Testing and limits

[Phase 20 verification in TESTING.md](TESTING.md#phase-20-verification-2026-11-02) records **349 integration tests and 19 E2E tests passed on 2 November 2026 (2026-11-02)**: 11 synchronous, 5 async-success and 3 async-decline E2E cases. These are results of that recorded run, not a claim that every checkout of the repository has been reverified.

```sh
npm run test:unit                       # no database or broker
npm run test:integration -- --seed 20020 # disposable PostgreSQL / RabbitMQ
npm run test:e2e -- --seed 20020         # full disposable service stacks
```

This is a **local portfolio project with a simulated payment provider**. The local storefront is implemented; live payment processing and external deployment are not provided. RabbitMQ delivery is at least once; deduplication protects business effects, and exhausted/invalid messages can require operator recovery. Shipping uses manual/admin commands, not a carrier integration.

Detailed references:

- [Local development, configuration and Auth keys](docs/local-development.md), [Compose inputs](.env.compose.example), [migration and persistence model](docs/phase20-docker-hardening.md#8-migration-model).
- [Order failure/recovery](docs/phase3-order-domain.md#failure-and-recovery), [payment guarantees and limits](docs/phase4-payment-domain.md), [DLQ inspection/replay](docs/phase12-dlq-recovery.md), [observability](docs/phase15-observability.md).
- [Testing strategy and guarantee ownership](docs/phase16-testing-strategy.md), [verification history](TESTING.md), [phase-by-phase design history](docs/).
- [CI architecture and findings](docs/phase21-continuous-integration.md), [release/deployment recovery runbook and limits](docs/phase22-continuous-delivery.md).
