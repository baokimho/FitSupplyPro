// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ApiClient } from "./api";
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
      expect(window.sessionStorage.getItem("fitsupply.pendingProduct")).toBe("product-2");
      await user.type(await screen.findByLabelText("Email address"), customer.email);
      await user.type(screen.getByLabelText("Password"), "a-strong-password");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByRole("heading", { name: "Your bag." });
    }
    await waitFor(() => expect(server.state.cart.items.map((item) => item.productId)).toEqual(["product-2"]));
    expect(server.calls.filter((call) => call.method === "POST" && call.path === "/cart/items")).toHaveLength(1);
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

  it("preserves a guest's chosen equipment through sign-in then reads the server bag", async () => {
    const server = backend(); const user = userEvent.setup(); render(<App client={new ApiClient(server.fetcher)} />);
    await user.click(await screen.findByRole("link", { name: "View Hex Dumbbell Pair" }));
    expect(await screen.findByRole("heading", { name: "Hex Dumbbell Pair" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add to bag" }));
    await user.type(screen.getByLabelText("Email address"), customer.email);
    await user.type(screen.getByLabelText("Password"), "a-strong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Your bag." })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Hex Dumbbell Pair" })).toBeTruthy();
    expect(server.calls.filter((call) => call.method === "POST" && call.path === "/cart/items")).toHaveLength(1);
    expect(window.sessionStorage.getItem("fitsupply.pendingProduct")).toBeNull();
    expect(screen.getByRole("link", { name: "Open bag, 1 items" })).toBeTruthy();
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
