# FitSupply Pro storefront

React, TypeScript and Vite customer storefront with a minimal admin area. Shopping uses the real backend through API Gateway; there is no sample-data fallback. Payments use the backend's simulated provider, so no real money is collected.

## Run locally

For a populated shop with customer and admin accounts, use the
[isolated browser demo](../../README.md#browser-demo-with-sample-data).

Run commands from the repository root. On Windows PowerShell use `npm.cmd` instead of `npm`.

1. Install dependencies with `npm ci --include=dev`.
2. Configure and start the persistent backend using [local development](../../docs/local-development.md), including Auth keys. Normal Compose exposes Gateway at `http://127.0.0.1:3000` and applies migrations; it does not seed accounts or products.
3. Ensure Gateway's `CORS_ALLOWED_ORIGINS` includes the browser origin you use. For the supplied dev and preview commands these are `http://127.0.0.1:5173` and `http://127.0.0.1:4173`; the equivalent `localhost` origins can be allowed as well. Existing local `.env.compose` files may need their origin list updated and Gateway recreated. Do not reset databases or replace existing credentials.
4. Start the storefront:

```sh
npm run dev --workspace storefront
```

Open `http://127.0.0.1:5173`. The port is strict: a conflict is reported rather than silently choosing a different URL. Vite proxies `/api/*` to Gateway and removes the `/api` prefix. Deep links such as `/products/<id>`, `/bag`, `/checkout`, `/orders/<id>` and `/admin` work in dev and preview.

On Windows, start this command in your own PowerShell or VS Code terminal and keep it open. A server started inside an isolated agent environment may report ready while remaining unreachable from your browser; start it in your terminal to verify browser access.

Vite stores dependency optimization cache in the current environment's temporary directory, scoped to this checkout. This keeps a normal Windows terminal and an isolated agent session from trying to remove each other's `node_modules/.vite` cache. If an older run reported `EPERM` while removing that cache, stop that run and use the same dev command again with the updated configuration; no administrator terminal or dependency reinstall is required for that cache change.

For a Gateway on another local port, set the **server-side** `FITSUPPLY_GATEWAY_URL` before starting Vite, for example in PowerShell:

```powershell
$env:FITSUPPLY_GATEWAY_URL = 'http://127.0.0.1:3500'
npm.cmd run dev --workspace storefront
```

Do not put internal service secrets, signing keys, database URLs or admin credentials into frontend environment variables. The proxy does not strip browser Origin headers or bypass Gateway authorization.

```sh
npm run build --workspace storefront
npm run preview --workspace storefront
```

Preview uses `http://127.0.0.1:4173` and the same Gateway proxy. Build output is `apps/storefront/dist/client`; this separates current assets from the previous homepage preview's output. Serving the static build elsewhere requires an SPA history fallback and a same-origin `/api` reverse proxy to Gateway; deployment is not performed by these commands.

## Customer flow

- Browse published equipment anonymously. Search, category/brand filters, sort and pagination use `/catalog/storefront/*`. Catalog photos imported into PostgreSQL are served by `/api/catalog/storefront/images/*`. Product records can also reference remote image URLs. Local equipment artwork is used when an image is unavailable.
- Guests can add multiple SKUs, change quantities and remove items from **Your bag**. The guest bag and estimated total survive reloads in the same tab.
- Sign in or register to check out. Sign-in merges guest quantities into the account bag and refreshes product snapshots through Cart service. Registration requires a password of at least 12 characters. Signed-in bag changes use server state.
- Choose bag entries and enter delivery details at checkout. The order service checks prices and availability and returns the authoritative order total. No unsupported shipping, tax, discount or returns policy is advertised as an actual charge or guarantee.
- Open the resulting order and choose **Create demo payment**. A demo administrator can confirm it from **Store admin → Orders → View order**. Use **Refresh status** to see the payment and order updates. If the payment was declined and the order is still pending, choose **Retry payment** to start a new attempt.
- Follow your order's shipment/tracking, cancel an eligible order and read account notifications. Backend transition and ownership checks remain authoritative.

## Minimal admin

Use an existing account whose backend role is `ADMIN`; public registration always creates a customer. The UI does not grant roles or embed an admin account. Only a verified `/auth/me` administrator sees the admin area.

- Products: create, edit, publish, and remove SKUs. Upload a JPEG, PNG, or WebP cover photo up to 700 KB and reorder or remove existing references in the image URL field. Use the same **Variant group** for related SKUs with different size or color options. Each SKU keeps its own price and inventory. The customer-facing detail page links only to published options.
- Inventory: find inventory by product ID, create a record and apply a signed stock adjustment. Product IDs are shown in catalog/admin results.
- **Orders** lists customer order summaries. Filter by order ID prefix or status. **View order** shows items, delivery details, payment and shipment. Confirm, fail or refund eligible simulated payments and run fulfillment actions from that order. Enter tracking when dispatching the shipment.
- **Payments & fulfillment** accepts explicit IDs for payment, order and shipment commands. **Look up shipment** uses the admin shipment endpoint. Manual order and payment lookups still use owner-only endpoints.
- Fulfillment follows the existing backend sequence and validation. Confirm simulated payment first. Create the shipment while the order is `CONFIRMED`, then process the order to consume its reservation. Use the next valid order/shipment transitions and a tracking number when dispatching. The admin panels explain the required state; impossible transitions are disabled when a record's state is known, and all commands remain validated by the backend.

## Retry and session behavior

Access tokens stay in memory. The rotated refresh token is stored in this tab's `sessionStorage`; initialization refreshes it and verifies `/auth/me`. Concurrent expired reads share one refresh operation. Protected reads can be retried once after a successful refresh; writes are never automatically replayed. After a write receives a gateway 401 and the session refreshes, the UI asks the user to submit again.

Checkout and payment requests persist their payload and `Idempotency-Key` before sending. An unknown network/server outcome retains that same identity across reload and same-user reauthentication. An uncertain checkout locks its saved details and offers **Retry saved order attempt**, including when a completed backend checkout already emptied the bag. A definitive failed checkout offers **Start a new order attempt**, which uses a fresh key. An unreadable saved attempt blocks implicit creation and directs the customer to check existing orders.

The guest merge saves the verified account, request key and fixed SKU quantities before sending. If the result is unknown, **Retry saved bag merge** sends the same request. A server-confirmed merge clears the guest lines. If Cart Service confirms a terminal rejection for the saved key, the lines stay editable so the shopper can correct them and merge with a fresh key.

Signing out or losing the session immediately clears visible private state and tokens. Unresolved request identities remain scoped by the verified user ID so signing back in as the same user can recover them; another user does not read that ledger. Session storage also contains delivery details for pending checkout recovery. Closing the tab ends that local recovery state, so check existing orders before starting another attempt after losing it. If session storage cannot be used, checkout is blocked rather than sending a request without a durable retry identity. The refresh single-flight guarantee is within this browser tab; it does not claim cross-device session coordination.

## Verification

```sh
npm run test:unit --workspace storefront
npm run lint
npm run typecheck
npm run build
```

The existing root test matrix discovers all storefront `src/*.test.ts(x)` files. Meaningful UI/API tests use Vitest, Testing Library and jsdom with HTTP fixtures; they cover customer journeys, refresh/session races, cart persistence, checkout/payment uncertain-outcome recovery, terminal retry keys, malformed storage, admin transitions, authorization and error states. These are not a claim of a browser run against the real backend.

For actual backend verification, use `npm run test:e2e` from root with Docker running; that runner owns only disposable test resources. Then perform this browser pass against a configured local stack:

1. As admin, create a category, brand, product and its inventory; publish the product.
2. Browse without signing in and add two SKUs. Change a quantity, reload the bag and verify both entries remain.
3. Continue to checkout, sign in and verify the merged quantities. Check out selected items with delivery details and retain the order/payment IDs.
4. Create the simulated payment, process it from an admin session, and refresh the customer order to verify its status and authoritative total.
5. Complete shipment/order transitions and verify customer tracking/notifications. Check mobile width, keyboard navigation, direct-link reload, an unavailable Gateway and logout.

Record actual browser/backend results separately; a stopped Docker engine prevents real service integration verification even when frontend unit/static checks pass.

## Design and assets

Design follows root `DESIGN.md`: green/mint actions, cool-gray canvas, white cards with 8px corners, pill controls, and Mulish at weights 500/700. Assets are served locally. Mulish is installed via `@fontsource/mulish` (SIL Open Font License). Equipment SVG artwork is original. Gym photography: [Danielle Cerullo on Unsplash](https://unsplash.com/photos/people-inside-gym-CQfNt66ttZM), downloaded from https://images.unsplash.com/photo-1534438327276-14e5300c3a48 under the [Unsplash License](https://unsplash.com/license).
