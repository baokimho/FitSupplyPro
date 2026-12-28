# FitSupply Pro Agent Guide

Short repo rules for coding agents working in this monorepo.

## Architecture And Ownership

Microservices monorepo. Keep current service boundaries unless user explicitly asks to change them.

- `apps/api-gateway`
  - Ownership: edge routing, auth enforcement, rate limiting, proxying, user-context header forwarding
  - Must not absorb downstream business logic

- `apps/auth-service`
  - Ownership: register, login, refresh-token rotation, logout, `/me`, JWKS, auth token issuance/verification support

- `apps/catalog-service`
  - Ownership: categories, brands, products, publish/unpublish, product query/filter/sort

- `apps/inventory-service`
  - Ownership: inventory records, stock adjustment, reserve/release, availability checks

- `apps/cart-service`
  - Ownership: user cart state, item snapshots, cart item CRUD, internal cart access for checkout

- `apps/order-service`
  - Ownership: order creation, checkout from cart, inventory reservation/release orchestration, order cancel/confirm

- `apps/payment-service`
  - Ownership: payment records, payment state transitions, order confirmation trigger, payment notifications

- `apps/shipping-service`
  - Ownership: manual/admin shipment records, tracking identity, serialized transitions, durable fulfillment event publication

- `apps/notification-service`
  - Ownership: event-driven Inbox acceptance, notification/delivery persistence, email provider/worker, preserved legacy read-state/internal intake

- `packages/shared`
  - Ownership: shared middleware, auth helpers, header helpers, validation middleware, reusable HTTP error classes

## Stack And Reuse Rules

Current stack:

- Node.js
- TypeScript
- npm workspaces
- Express 5
- Prisma
- PostgreSQL
- Docker / Docker Compose
- Zod
- JOSE / JWT

Reuse existing shared code first.

Preferred shared imports from `@shared/utils`:

- middleware: `wrapAsync`, `validateRequest`, `errorHandler`, `requireGatewaySecret`
- auth/header: JWT helpers, user header helpers
- errors: `BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ServiceUnavailableError`

Do not introduce parallel error shapes when an existing shared error class fits.

## Conventions

- Preserve current service boundaries unless explicitly asked to change them.
- Do not use `any`.
- Do not use `// @ts-ignore` or `// @ts-expect-error` to hide type problems unless user explicitly asks and reason is documented.
- Do not weaken, skip, delete, or bypass tests to make pipeline pass.
- Do not edit unrelated code.
- Do not run destructive database commands against dev data.
  - Forbidden unless explicitly requested: reset/drop/recreate/force-style DB actions such as `prisma migrate reset`, dropping databases, deleting Docker volumes with live dev data intent.
- Do not commit, push, or deploy unless explicitly asked.
- Every new business behavior must include automated test coverage.

## Commands

Run commands from the repository root.

### Install

- `npm install`

### Lint

- `npm run lint`

### Typecheck

- `npm run typecheck`

### Test

- `npm run test`
- `npm run test:unit`
- `npm run test:integration`
- `npm run test:e2e`

Root and workspace test commands use the same discovery matrix. Fast tests require no database/broker; integration commands provision and remove only disposable test infrastructure. E2E runs the full disposable service stack. See `docs/phase16-testing-strategy.md` for guarantee ownership and isolation rules. New business behavior requires meaningful automated tests.

### Build

- `npm run build`

### Docker

- `docker compose --env-file .env.compose config`
- `docker compose --env-file .env.compose up -d --build --wait --wait-timeout 180`
- `docker compose --env-file .env.compose -f docker-compose.yml -f docker-compose.dev.yml up --build`
- `npm run test:docker` (owns only disposable `fitsupply-docker-check` resources)

Root Dockerfile owns all service builds. `runtime` has no migration/compiler tools;
one-shot `migration` jobs own `migrate deploy`. Never restore startup migrations
or seeds in application replicas. No host `node_modules` or generated clients
may enter builds. Production-like Compose has no internal host ports.

Use Docker-backed flow checks for cross-service changes.

## Definition Of Done

A task is done only when all relevant items below are satisfied:

1. Code implemented.
2. New tests added or existing tests updated for changed behavior.
3. Relevant tests pass.
4. Typecheck and lint pass.
5. Docker E2E passes if change affects cross-service behavior.
6. Git diff reviewed for unrelated changes.
7. Final report includes commands run and results.

## Graphify Navigation

- For codebase questions, start with a narrow Graphify query for the relevant feature or service. Trivial single-file edits do not need a graph query.
- Use `graphify query`, `explain`, `path`, or `affected` as appropriate, then inspect only identified source files and necessary surrounding code.
- Source code is authoritative for current behavior. Approved architecture documentation and roadmap decisions are authoritative for intended behavior.
- Treat inferred graph relationships as leads, not verified facts. If graph coverage is incomplete, inspect source directly.
- After a coherent code change, run `graphify update .` once. Avoid repeated full extraction, broad repository searches, and report dumps.
- Do not run paid extraction or semantic rebuilds without explicit authorization.
- Give subagents that explore code the same query-first guidance.
