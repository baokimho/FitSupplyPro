import { vi } from "vitest";
import type { Cart, Notification, Order, Payment, Product, Shipment, User } from "./types";

export const customer: User = { id: "customer-1", name: "Kim Ho", email: "kim@example.com", role: "CUSTOMER" };
export const taxonomy = [{ id: "strength", name: "Strength", slug: "strength" }, { id: "mobility", name: "Yoga & mobility", slug: "mobility" }, { id: "functional", name: "Functional training", slug: "functional" }, { id: "accessories", name: "Accessories", slug: "accessories" }];
export const sampleProducts: Product[] = taxonomy.map((category, index) => ({ id: `product-${index + 1}`, name: ["Hex Dumbbell Pair", "Everyday Training Mat", "Resistance Band Set", "Pro Steel Water Bottle"][index], slug: `gear-${index + 1}`, sku: `SKU-${index + 1}`, description: "Purposeful equipment for your next training session.", price: ["69.95", "39.50", "24.25", "29.90"][index], images: [["/images/dumbbells.svg"], ["/images/mat.svg"], ["/images/bands.svg"], ["/images/bottle.svg"]][index], isPublished: true, categoryId: category.id, brandId: "brand-1", category, brand: { id: "brand-1", name: "Everyday Athletics", slug: "everyday" } }));
export function json(value: unknown, status = 200): Response { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } }); }
export function emptyCart(): Cart { return { id: "cart-1", userId: customer.id, items: [], totalAmount: 0, totalItems: 0 }; }

export function backend() {
  const state: { user: User; cart: Cart; orders: Order[]; payments: Payment[]; shipments: Shipment[]; notifications: Notification[]; catalogFailure: boolean } = { user: customer, cart: emptyCart(), orders: [], payments: [], shipments: [], notifications: [], catalogFailure: false };
  const calls: { path: string; method: string; body: unknown; key: string | null; authorization: string | null }[] = [];
  const merges = new Map<string, string>();
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input), "http://localhost");
    const path = url.pathname.replace(/^\/api/, "");
    const method = options?.method ?? "GET";
    const headers = new Headers(options?.headers);
    const body: unknown = options?.body ? JSON.parse(String(options.body)) : undefined;
    calls.push({ path, method, body, key: headers.get("Idempotency-Key"), authorization: headers.get("Authorization") });
    if (path === "/auth/login" || path === "/auth/register") return json({ accessToken: "access-1", refreshToken: "refresh-1", user: state.user });
    if (path === "/auth/refresh-token") return json({ accessToken: "access-2", refreshToken: "refresh-2" });
    if (path === "/auth/me") return json({ user: state.user });
    if (path === "/auth/logout") return json({ message: "Logged out" });
    if (path === "/catalog/storefront/categories") return json({ data: taxonomy });
    if (path === "/catalog/storefront/brands") return json({ data: [sampleProducts[0].brand] });
    if (path === "/catalog/storefront/products") {
      if (state.catalogFailure) return json({ error: { code: "SERVICE_UNAVAILABLE", message: "The catalog is temporarily unavailable." } }, 503);
      const products = sampleProducts.filter((product) => (!url.searchParams.get("categoryId") || product.categoryId === url.searchParams.get("categoryId")) && (!url.searchParams.get("search") || product.name.toLowerCase().includes(url.searchParams.get("search")!.toLowerCase())));
      return json({ data: products, pagination: { page: Number(url.searchParams.get("page")) || 1, limit: 12, totals: products.length, totalPages: products.length ? 1 : 0 } });
    }
    if (path.startsWith("/catalog/storefront/products/")) { const product = sampleProducts.find((item) => item.id === path.split("/").pop()); return product ? json({ data: product }) : json({ error: { code: "NOT_FOUND", message: "Product not found" } }, 404); }
    if (path === "/cart" && method === "DELETE") state.cart = emptyCart();
    if ((path === "/cart/items" || path === "/cart/merge") && method === "POST") {
      type Line = { productId: string; quantity: number };
      const merge = path === "/cart/merge";
      const lines = merge ? (body as { items: Line[] }).items : [body as Line];
      const mergeKey = `${state.user.id}:${headers.get("Idempotency-Key")}`;
      const saved = merge ? merges.get(mergeKey) : undefined;
      if (saved && saved !== JSON.stringify(body)) return json({ error: { code: "CONFLICT", message: "Different merge request" } }, 409);
      if (!saved) {
        for (const line of lines) {
          const product = sampleProducts.find((item) => item.id === line.productId)!;
          const item = state.cart.items.find((entry) => entry.productId === product.id);
          if (item) item.quantity += line.quantity;
          else state.cart.items.push({ id: `item-${product.id}`, productId: product.id, name: product.name, quantity: line.quantity, unitPrice: product.price, subtotal: Number(product.price) * line.quantity, image: product.images[0] });
        }
        if (merge) merges.set(mergeKey, JSON.stringify(body));
      }
    }
    if (path.startsWith("/cart/items/") && method === "PATCH") { const item = state.cart.items.find((entry) => entry.id === path.split("/").pop())!; item.quantity = (body as { quantity: number }).quantity; }
    if (path.startsWith("/cart/items/") && method === "DELETE") state.cart.items = state.cart.items.filter((entry) => entry.id !== path.split("/").pop());
    if (path === "/cart" || path === "/cart/merge" || path.startsWith("/cart/items")) {
      state.cart.items.forEach((item) => item.subtotal = Number(item.unitPrice) * item.quantity);
      state.cart.totalItems = state.cart.items.reduce((sum, item) => sum + item.quantity, 0);
      state.cart.totalAmount = state.cart.items.reduce((sum, item) => sum + Number(item.subtotal), 0);
      return json(state.cart);
    }
    if (path === "/order/orders/me") return json({ items: state.orders });
    if (path === "/order/orders/checkout") {
      const payload = body as { cartItemIds: string[]; delivery: Order["delivery"] };
      const items = state.cart.items.filter((item) => payload.cartItemIds.includes(item.id));
      const order: Order = { id: "order-1", userId: customer.id, status: "PENDING", totalAmount: "69.95", delivery: payload.delivery, items: items.map((item) => ({ id: item.id, productId: item.productId, productName: item.name, quantity: item.quantity, unitPrice: item.unitPrice, subtotal: item.subtotal })), createdAt: "2026-11-25T12:00:00.000Z" };
      state.orders.push(order); state.cart.items = state.cart.items.filter((item) => !payload.cartItemIds.includes(item.id));
      return json(order, 201);
    }
    if (path.startsWith("/order/orders/")) {
      const order = state.orders.find((item) => item.id === path.split("/")[3]);
      if (order && path.endsWith("/cancel")) order.status = "CANCELLED";
      return order ? json(order) : json({ error: { code: "NOT_FOUND", message: "Order not found" } }, 404);
    }
    if (path === "/payment/payments/me") return json({ items: state.payments });
    if (path === "/payment/payments") { const payment: Payment = { id: "payment-1", orderId: (body as { orderId: string }).orderId, amount: "69.95", currency: "USD", status: "PENDING" }; state.payments.push(payment); return json(payment, 201); }
    if (path === "/shipping/shipments/me") return json({ items: state.shipments });
    if (path === "/notification/notifications/me") return json({ items: state.notifications });
    if (path.endsWith("/read-all")) { state.notifications.forEach((item) => item.isRead = true); return json({ items: state.notifications }); }
    if (path.endsWith("/read")) { const notification = state.notifications.find((item) => item.id === path.split("/")[3])!; notification.isRead = true; return json(notification); }
    return json({ error: { code: "NOT_FOUND", message: `Unexpected test request: ${method} ${path}` } }, 404);
  });
  return { state, calls, fetcher };
}
