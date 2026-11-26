# Frontend conversation handoff to Codex

## User's current goal

Continue developing FitSupplyPro directly in Codex, discussing ideas in Vietnamese
and applying changes to the actual repository. The user wants an iterative
conversation: they suggest a change, Codex clarifies only material ambiguity,
implements the agreed change and verifies it. Keep instructions short and concrete;
the previous setup/testing instructions became confusing.

The current unresolved issue is opening the frontend reliably in the user's own
browser. Do not start another large rewrite before establishing what currently
runs and hearing the user's next idea.

## Repository and boundaries

- Workspace: `D:\Fitsupply\FitSupplyPro`.
- Read `AGENTS.md` and inspect `git status` before editing. There are substantial
  existing uncommitted changes, including the entire untracked storefront.
  Preserve them; do not reset, overwrite, stage, commit, push or deploy without
  the user's instruction.
- The user approved a real customer storefront plus minimal admin, and safe
  anonymous published-product browsing. Preserve microservice ownership.
- No destructive actions against developer databases or Docker volumes. Existing
  test runners own only their documented disposable test resources.

## Implemented work

The frontend is in `apps/storefront`, using existing React, TypeScript and Vite,
English UI, green/mint design from `DESIGN.md`, Mulish and local assets.
`src/App.tsx` exports `Storefront.tsx`.

Implemented: guest catalog search/filter/sort/pagination and product details;
register/login/logout and session restore; backend cart; selected-item checkout
and delivery; customer order/payment status, cancellation, tracking and account
notifications; minimal admin catalog, inventory and ID-based fulfillment commands.

Access tokens stay in memory, refresh tokens in tab session storage. Refresh is
single-flight within a tab. Private responses are guarded against account-change
races. Checkout/payment identities survive uncertain outcomes and same-user
reauthentication. A definitive failed checkout can explicitly start a new attempt.
Do not weaken these guarantees while changing UI.

Public catalog uses `/catalog/storefront/products`, `/categories`, `/brands` and
their detail routes, through Gateway. Product lists/counts always force published
visibility and draft detail returns `404`. Existing protected catalog routes remain
available for admin/internal callers. The string `isPublished=false` now parses
correctly for protected admin filtering.

Payments are simulated. Customer payment creation and admin confirmation are
separate. Some existing admin reads remain owner-only; the UI uses explicit IDs
for commands rather than inventing global cross-customer list APIs.

## Current startup issue and fixes

From the repository root, the intended user command is:

```powershell
npm.cmd run dev --workspace storefront
```

Browser URL: `http://127.0.0.1:5173/`. Keep the user's terminal open. The port is
strict. The same-origin `/api` proxy targets Gateway at `http://127.0.0.1:3000`
unless server-side `FITSUPPLY_GATEWAY_URL` is set before starting Vite.

Two Windows cache/output issues were addressed in `apps/storefront/vite.config.ts`:

- Build output is `dist/client`, avoiding the earlier locked `dist/assets`.
- Vite dependency cache is now under `os.tmpdir()`, scoped by a hash of the
  checkout path. This isolates the user's normal terminal cache from the prior
  agent's Windows sandbox cache. Previously the user hit EPERM trying to remove
  `apps/storefront/node_modules/.vite/deps` after a config change.

After that fix, both normal Vite startup and forced dependency reoptimization
reported ready. However, HTTP probes from the prior agent environment timed out,
and the user also reported `ERR_CONNECTION_TIMED_OUT`. The previous assistant
incorrectly treated the ready log as proof the user could access the page.
The agent-started Vite session was then stopped to free the port. The user was
asked to start Vite in their own normal PowerShell/VS Code terminal, but has not
yet confirmed the result. Verify actual browser/HTTP access; do not claim success
based solely on Vite's ready log. Do not indiscriminately kill Node processes or
disable firewalls/security settings.

Earlier, an actual browser preview showed the implemented homepage but public
catalog returned `404`. The running persistent backend may still need rebuilding
to contain the new public routes. Main Compose does not seed accounts/products.
Keep the user's existing secrets intact. Explicit `.env.compose` CORS settings
may need the exact browser origin; the example includes localhost and 127.0.0.1
on ports 5173/4173. Vite `changeOrigin` changes Host, not browser Origin.

## Verification evidence and remaining work

- Root unit matrix passed, including 60 frontend tests and 28 native checks.
- Focused public catalog HTTP-fixture tests passed 14; Gateway boundary/security
  suites passed 62. Database-backed catalog and cross-service tests were added.
- Root lint, typecheck and build passed. Lint/typecheck passed again after the
  latest Vite cache fix. Full build/unit results precede that configuration fix.
- Docker integration and E2E were attempted but blocked by permission denied on
  `npipe:////./pipe/dockerDesktopLinuxEngine` in the prior agent's sandbox.
  The user already started Docker Desktop; do not assume it is still stopped.
  Check this Codex session's actual access and distinguish stopped from denied.
- Real-backend browser purchase verification remains outstanding. Do not claim
  the frontend is fully signed off end to end.

Relevant commands, when Docker access is available:

```powershell
npm.cmd run test:integration -- --workspace catalog-service --seed 20020
npm.cmd run test:e2e -- --seed 20020
```

See `apps/storefront/README.md` for run commands/customer/admin flows and
`docs/frontend-completion.md` for implementation details and verification limits.

## Collaboration preference

Respond casually and clearly in Vietnamese. When the user asks for an opinion,
discuss it; when they request an edit, make the edit directly within the agreed
scope. Keep iterations focused, report what changed and the relevant check, and
avoid overwhelming the user with unrelated test/setup commands. Ask for user
terminal actions only for a concrete limitation of the current environment.
