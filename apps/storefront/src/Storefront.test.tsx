// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ApiClient } from "./api";
import { readGuestCart } from "./guestCart";
import { backend, customer, json, sampleProducts } from "./test-backend";

beforeEach(() => { window.sessionStorage.clear(); window.history.replaceState({}, "", "/"); vi.spyOn(window, "scrollTo").mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("live storefront journeys", () => {
  it.each(["signed in", "guest"])("adds only the selected variant SKU when %s", async (session) => {
    const server = backend();
    const variants = [{ id: "product-1", size: "M", color: "green", sku: "SKU-1" }, { id: "product-2", size: "L", color: "black", sku: "SKU-2" }];
    const fetcher: typeof fetch = (input, options) => {
      const product = sampleProducts.find(({ id }) => String(input) === `/api/catalog/storefront/products/${id}`);
      return product ? Promise.resolve(json({ data: { ...product, variants } })) : server.fetcher(input, options);
    };
    const client = new ApiClient(fetcher);
    if (session === "signed in") await client.authenticate("login", { email: customer.email, password: "password" });
    window.history.replaceState({}, "", "/products/product-1");
    const user = userEvent.setup();
    render(<App client={client} />);
    await user.click(await screen.findByRole("button", { name: "L" }));
    expect(await screen.findByText(/SKU-2/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "L" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "black" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "Everyday Training Mat" }).getAttribute("src")).toBe("/images/mat.svg");
    expect(screen.getByText("$39.50")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add to bag" }));
    if (session === "guest") {
      expect(readGuestCart()?.items.map((item) => item.productId)).toEqual(["product-2"]);
      expect(server.state.cart.items).toEqual([]);
      await user.click(screen.getByRole("link", { name: "Sign in" }));
      await user.type(await screen.findByLabelText("Email address"), customer.email);
      await user.type(screen.getByLabelText("Password"), "a-strong-password");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByRole("heading", { name: "Your bag." });
    }
    await waitFor(() => expect(server.state.cart.items.map((item) => item.productId)).toEqual(["product-2"]));
    const endpoint = session === "guest" ? "/cart/merge" : "/cart/items";
    expect(server.calls.filter((call) => call.method === "POST" && call.path === endpoint)).toHaveLength(1);
  });

  it("renders established homepage sections and actual catalog prices without a session", async () => {
    const server = backend(); render(<App client={new ApiClient(server.fetcher)} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("GET STRONGER.");
    expect(screen.getByRole("heading", { name: "Shop by category" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Big goals.*Everyday beginnings/ })).toBeTruthy();
    expect(await screen.findAllByRole("article")).toHaveLength(4);
    expect(screen.getByText("$69.95")).toBeTruthy();
    expect(server.calls.filter((call) => call.path.startsWith("/catalog/")).every((call) => call.authorization === null)).toBe(true);
  });

  it("sends category, brand, sort and search filters to the public catalog and clears filters", async () => {
    const server = backend(); const user = userEvent.setup(); render(<App client={new ApiClient(server.fetcher)} />);
    await screen.findAllByRole("article");
    await user.selectOptions(screen.getByLabelText("Category"), "strength");
    expect(await screen.findAllByRole("article")).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText("Brand"), "brand-1");
    await user.selectOptions(screen.getByLabelText("Sort by"), "price_asc");
    await user.type(screen.getByLabelText("Search gear"), "Dumbbell");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(window.location.search).toContain("sort=price_asc"));
    expect(window.location.search).toContain("search=Dumbbell");
    await user.click(screen.getByRole("button", { name: "Remove Search: Dumbbell" }));
    expect(new URLSearchParams(window.location.search).get("search")).toBeNull();
    expect(new URLSearchParams(window.location.search).get("sort")).toBe("price_asc");
    await user.click(screen.getByRole("link", { name: "Clear filters" }));
    expect(await screen.findAllByRole("article")).toHaveLength(4);
  });

  it("recovers from an empty search without inventing products", async () => {
    const user = userEvent.setup(); render(<App client={new ApiClient(backend().fetcher)} />);
    await screen.findAllByRole("article");
    await user.type(screen.getByLabelText("Search gear"), "nonexistent");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByRole("heading", { name: "No gear found this time." })).toBeTruthy();
    await user.click(screen.getByRole("link", { name: "Show all gear" }));
    expect(await screen.findAllByRole("article")).toHaveLength(4);
  });

  it("edits a guest bag across reload and merges both items with the account before checkout", async () => {
    const server = backend(); const user = userEvent.setup();
    const existing = sampleProducts[0];
    server.state.cart.items.push({ id: "item-product-1", productId: existing.id, name: existing.name, quantity: 2, unitPrice: existing.price, subtotal: 139.9, image: null });
    const app = render(<App client={new ApiClient(server.fetcher)} />);
    await user.click(await screen.findByRole("button", { name: "Add Hex Dumbbell Pair to bag" }));
    await user.click(screen.getByRole("button", { name: "Add Everyday Training Mat to bag" }));
    await user.click(screen.getByRole("button", { name: "Add Resistance Band Set to bag" }));
    await user.click(screen.getByRole("link", { name: "Open bag, 3 items" }));
    await user.click(await screen.findByRole("button", { name: "Increase Hex Dumbbell Pair quantity" }));
    await user.click(screen.getByRole("button", { name: "Remove Resistance Band Set" }));
    app.unmount();
    render(<App client={new ApiClient(server.fetcher)} />);
    expect((await screen.findByLabelText("Hex Dumbbell Pair quantity")).textContent).toBe("2");
    expect(screen.getByLabelText("Everyday Training Mat quantity").textContent).toBe("1");
    expect(screen.queryByLabelText("Resistance Band Set quantity")).toBeNull();
    expect(server.calls.some((call) => call.path.startsWith("/cart"))).toBe(false);
    await user.click(screen.getByRole("link", { name: /Continue to checkout/ }));
    await user.type(screen.getByLabelText("Email address"), customer.email);
    await user.type(screen.getByLabelText("Password"), "a-strong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("checkbox", { name: /Hex Dumbbell Pair/ })).closest("label")?.textContent).toContain("Quantity 4");
    expect(screen.getByRole("checkbox", { name: /Everyday Training Mat/ }).closest("label")?.textContent).toContain("Quantity 1");
    expect(readGuestCart()).toEqual({ items: [], pending: undefined });
  });

  it("retains a committed merge across response loss and reload, then retries the same request", async () => {
    const server = backend();
    let received = false;
    const fetcher: typeof fetch = async (input, options) => {
      const response = await server.fetcher(input, options);
      if (String(input) === "/api/cart/merge" && !received) {
        received = true;
        expect(readGuestCart()?.pending?.userId).toBe(customer.id);
        expect(readGuestCart()?.pending?.key).toBe(new Headers(options?.headers).get("Idempotency-Key"));
        throw new TypeError("Response lost after commit");
      }
      return response;
    };
    const user = userEvent.setup();
    const app = render(<App client={new ApiClient(fetcher)} />);
    await user.click(await screen.findByRole("button", { name: "Add Hex Dumbbell Pair to bag" }));
    await user.click(screen.getByRole("link", { name: "Open bag, 1 items" }));
    await user.click(screen.getByRole("link", { name: /Continue to checkout/ }));
    await user.type(screen.getByLabelText("Email address"), customer.email);
    await user.type(screen.getByLabelText("Password"), "a-strong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText(/Retry the saved bag merge to confirm/);
    expect(screen.queryByRole("button", { name: "Place order" })).toBeNull();
    expect(readGuestCart()?.items).toHaveLength(1);
    app.unmount();
    render(<App client={new ApiClient(fetcher)} />);
    await user.click(await screen.findByRole("button", { name: "Retry saved bag merge" }));
    expect((await screen.findByRole("checkbox", { name: /Hex Dumbbell Pair/ })).closest("label")?.textContent).toContain("Quantity 1");
    const merges = server.calls.filter((call) => call.path === "/cart/merge");
    expect(merges).toHaveLength(2);
    expect(merges[0].key).toBeTruthy();
    expect(merges[0].key).toBe(merges[1].key);
    expect(merges[0].body).toEqual(merges[1].body);
    expect(server.state.cart.items[0].quantity).toBe(1);
    expect(readGuestCart()?.items).toEqual([]);
  });

  it("unlocks a rejected saved merge, then checks out the corrected bag with a fresh key", async () => {
    const server = backend();
    const attempts: { key: string | null; body: unknown }[] = [];
    const fetcher: typeof fetch = async (input, options) => {
      if (String(input) !== "/api/cart/merge") return server.fetcher(input, options);
      const key = new Headers(options?.headers).get("Idempotency-Key");
      attempts.push({ key, body: JSON.parse(String(options?.body)) });
      if (attempts.length === 1) throw new TypeError("Connection lost before dispatch");
      if (attempts.length === 2) return json({ error: { code: "BAD_REQUEST", message: "Product is not published" } }, 400);
      if (attempts.length === 3) return json({ error: {
        code: "CART_MERGE_REJECTED", message: "Product is not published",
        details: { idempotencyKey: key, productId: "product-2" },
      } }, 400);
      return server.fetcher(input, options);
    };
    const user = userEvent.setup();
    const app = render(<App client={new ApiClient(fetcher)} />);
    await user.click(await screen.findByRole("button", { name: "Add Hex Dumbbell Pair to bag" }));
    await user.click(screen.getByRole("button", { name: "Add Everyday Training Mat to bag" }));
    await user.click(screen.getByRole("link", { name: "Open bag, 2 items" }));
    await user.click(screen.getByRole("link", { name: /Continue to checkout/ }));
    await user.type(screen.getByLabelText("Email address"), customer.email);
    await user.type(screen.getByLabelText("Password"), "a-strong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByText(/Retry the saved bag merge to confirm/);
    app.unmount();
    render(<App client={new ApiClient(fetcher)} />);
    await user.click(await screen.findByRole("button", { name: "Retry saved bag merge" }));
    await screen.findByText(/Product is not published.*Retry the saved bag merge/);
    expect((screen.getByRole("button", { name: "Remove Everyday Training Mat" }) as HTMLButtonElement).disabled).toBe(true);
    expect(readGuestCart()?.pending?.key).toBe(attempts[0].key);

    await user.click(screen.getByRole("button", { name: "Retry saved bag merge" }));
    await screen.findByText(/Product is not published \(Everyday Training Mat\)/);
    expect(readGuestCart()?.pending).toBeUndefined();
    expect(readGuestCart()?.items.map((item) => item.productId)).toEqual(["product-1", "product-2"]);
    expect(server.state.cart.items).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Remove Everyday Training Mat" }));
    await user.click(screen.getByRole("button", { name: "Merge guest bag" }));
    await screen.findByRole("checkbox", { name: /Hex Dumbbell Pair/ });
    expect(screen.queryByRole("checkbox", { name: /Everyday Training Mat/ })).toBeNull();
    expect(attempts.slice(0, 3)).toEqual([attempts[0], attempts[0], attempts[0]]);
    expect(attempts[0].key).toBeTruthy();
    expect(attempts[3].key).toBeTruthy();
    expect(attempts[3].key).not.toBe(attempts[0].key);
    expect(attempts[3].body).toEqual({ items: [{ productId: "product-1", quantity: 1 }] });
    expect(readGuestCart()?.items).toEqual([]);

    await user.type(screen.getByLabelText("Phone number"), "+123456789");
    await user.type(screen.getByLabelText("Address line 1"), "1 Training Way");
    await user.type(screen.getByLabelText("City"), "Turku");
    await user.type(screen.getByLabelText("Postal code"), "20100");
    await user.click(screen.getByRole("button", { name: "Place order" }));
    await screen.findByRole("heading", { name: "Order order-1" });
    expect(server.state.orders[0].items.map((item) => item.productId)).toEqual(["product-1"]);
  });

  it("refreshes cart quantity and removal from backend responses", async () => {
    const server = backend(); const client = new ApiClient(server.fetcher); await client.authenticate("login", { email: customer.email, password: "password" });
    const user = userEvent.setup(); render(<App client={client} />);
    const add = await screen.findByRole("button", { name: "Add Hex Dumbbell Pair to bag" });
    await user.click(add); await waitFor(() => expect(screen.getByRole("link", { name: "Open bag, 1 items" })).toBeTruthy());
    await user.click(add); await user.click(await screen.findByRole("link", { name: "Open bag, 2 items" }));
    expect(await screen.findAllByText("$139.90")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Increase Hex Dumbbell Pair quantity" }));
    await waitFor(() => expect(screen.getByLabelText("Hex Dumbbell Pair quantity").textContent).toBe("3"));
    await user.click(screen.getByRole("button", { name: "Decrease Hex Dumbbell Pair quantity" }));
    await waitFor(() => expect(screen.getByLabelText("Hex Dumbbell Pair quantity").textContent).toBe("2"));
    await user.click(screen.getByRole("button", { name: "Remove Hex Dumbbell Pair" }));
    expect(await screen.findByRole("heading", { name: "A fresh start." })).toBeTruthy();
  });

  it("restores a session on direct bag navigation and keeps real cart state after remount", async () => {
    const server = backend(); const first = new ApiClient(server.fetcher); await first.authenticate("login", { email: customer.email, password: "password" }); await first.request("/cart/items", { method: "POST", body: { productId: "product-1", quantity: 2 } });
    server.state.cart.items[0].image = "/images/catalog/strength-01.jpg";
    window.history.replaceState({}, "", "/bag");
    render(<App client={new ApiClient(server.fetcher)} />);
    expect(await screen.findByRole("heading", { name: "Hex Dumbbell Pair" })).toBeTruthy();
    expect(screen.getByLabelText("Hex Dumbbell Pair quantity").textContent).toBe("2");
    expect(screen.getByAltText("").getAttribute("src")).toBe("/api/catalog/storefront/images/strength-01.jpg");
    expect(server.calls.filter((call) => call.path === "/auth/refresh-token")).toHaveLength(1);
  });

  it("gates protected navigation and prevents customer access to admin components", async () => {
    const server = backend(); const client = new ApiClient(server.fetcher);
    window.history.replaceState({}, "", "/admin"); const mounted = render(<App client={client} />);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    mounted.unmount(); await client.authenticate("login", { email: customer.email, password: "password" });
    render(<App client={client} />);
    expect(await screen.findByRole("heading", { name: "This space is for store administrators." })).toBeTruthy();
    expect(server.calls.some((call) => call.path === "/catalog/products")).toBe(false);
  });

  it("opens mobile navigation and closes it after choosing a page", async () => {
    const user = userEvent.setup(); render(<App client={new ApiClient(backend().fetcher)} />);
    await user.click(screen.getByRole("button", { name: "Open menu" }));
    const menu = screen.getByRole("navigation", { name: "Mobile navigation" });
    expect(screen.getByRole("button", { name: "Close menu" }).getAttribute("aria-expanded")).toBe("true");
    await user.click(within(menu).getByRole("link", { name: "Shop equipment" }));
    expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).toBeNull();
  });

  it("shows a recoverable catalog outage", async () => {
    const server = backend(); server.state.catalogFailure = true; const user = userEvent.setup(); render(<App client={new ApiClient(server.fetcher)} />);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The catalog is temporarily unavailable.");
    server.state.catalogFailure = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByRole("article")).toHaveLength(4);
  });

  it("places a selected-item order, displays authoritative totals and creates a pending demo payment", async () => {
    const server = backend(); const client = new ApiClient(server.fetcher); await client.authenticate("login", { email: customer.email, password: "password" }); await client.request("/cart/items", { method: "POST", body: { productId: "product-1", quantity: 1 } });
    window.history.replaceState({}, "", "/checkout"); const user = userEvent.setup(); render(<App client={client} />);
    await user.type(await screen.findByLabelText("Phone number"), "+123456789");
    await user.type(screen.getByLabelText("Address line 1"), "1 Training Way");
    await user.type(screen.getByLabelText("City"), "Turku");
    await user.type(screen.getByLabelText("Postal code"), "20100");
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("heading", { name: "Order order-1" })).toBeTruthy();
    expect(screen.getByText("PENDING")).toBeTruthy();
    const checkout = server.calls.find((call) => call.path === "/order/orders/checkout")!;
    expect(checkout.key).toMatch(/^[A-Za-z0-9._:-]+$/);
    expect(checkout.body).toMatchObject({ cartItemIds: ["item-product-1"], delivery: { recipientName: "Kim Ho", city: "Turku" } });
    await user.click(await screen.findByRole("button", { name: "Create demo payment" }));
    expect(await screen.findByText("Payment payment-1")).toBeTruthy();
    expect(screen.getByText(/awaiting demo administrator confirmation/i)).toBeTruthy();
    expect(server.calls.some((call) => call.path.endsWith("/confirm"))).toBe(false);
  });

  it("shows notifications and marks them as read", async () => {
    const server = backend(); server.state.notifications = [{ id: "note-1", title: "Your equipment is on the way", message: "Order shipped.", isRead: false, createdAt: "2026-11-25T12:00:00Z" }];
    const client = new ApiClient(server.fetcher); await client.authenticate("login", { email: customer.email, password: "password" });
    window.history.replaceState({}, "", "/account"); const user = userEvent.setup(); render(<App client={client} />);
    await screen.findByRole("heading", { name: "Your equipment is on the way" });
    await user.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Mark as read" })).toBeNull());
    expect(server.state.notifications[0].isRead).toBe(true);
  });
});
