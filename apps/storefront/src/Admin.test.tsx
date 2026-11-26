// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ApiClient } from "./api";
import Admin from "./Admin";

type RequestOptions = NonNullable<Parameters<ApiClient["request"]>[1]>;
type Call = { path: string; options: RequestOptions };

const product = {
  id: "product-1", name: "Training mat", slug: "training-mat", description: "Comfortable training mat",
  sku: "MAT-1", price: "19.95", images: ["/images/mat.svg"], categoryId: "category-1", brandId: "brand-1", isPublished: false,
};

function makeClient(handler?: (path: string, options: RequestOptions) => Promise<unknown>) {
  const calls: Call[] = [];
  const client = {
    request: async <T,>(path: string, options: RequestOptions = {}): Promise<T> => {
      calls.push({ path, options });
      if (handler) return await handler(path, options) as T;
      if (path.startsWith("/catalog/products?")) return { data: [product], pagination: { totalPages: 1 } } as T;
      if (path === "/catalog/categories") return { data: [{ id: "category-1", name: "Mobility", slug: "mobility" }] } as T;
      if (path === "/catalog/brands") return { data: [{ id: "brand-1", name: "FitSupply", slug: "fitsupply" }] } as T;
      return product as T;
    },
  };
  return { client, calls };
}

afterEach(cleanup);

describe("admin workspace", () => {
  it("applies order ID prefix and status filters on the server", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient(async (path) => path.startsWith("/order/admin/orders")
      ? { items: [], hasNextPage: false } : { data: [] });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Orders" }));
    await user.type(screen.getByLabelText("Order ID or prefix"), "1ce973d6");
    await user.selectOptions(screen.getByLabelText("Order status"), "CONFIRMED");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(calls.some(({ path }) => path === "/order/admin/orders?page=1&search=1ce973d6&status=CONFIRMED")).toBe(true));
  });

  it.each([
    { action: "confirm", button: "Confirm simulated payment", orderStatus: "CONFIRMED", paymentStatus: "SUCCEEDED" },
    { action: "fail", button: "Fail pending simulated payment", orderStatus: "PENDING", paymentStatus: "FAILED" },
  ])("can $action a simulated payment from the order list", async ({ action, button, orderStatus, paymentStatus }) => {
    const user = userEvent.setup();
    let updated = false;
    const commandPath = `/payment/payments/pay-1/${action}`;
    const { client, calls } = makeClient(async (path) => {
      if (path === "/order/admin/orders?page=1") return {
        items: [{ id: "order-1", status: updated ? orderStatus : "PENDING", totalAmount: "37.50", createdAt: "2026-11-25T12:00:00Z" }],
        hasNextPage: false,
      };
      if (path === "/order/admin/orders/order-1") return {
        id: "order-1", status: updated ? orderStatus : "PENDING", totalAmount: "37.50", items: [], delivery: null,
      };
      if (path === "/shipping/admin/orders/order-1/shipment") return { shipment: null };
      if (path === "/payment/admin/orders/order-1/payment") return {
        payment: { id: "pay-1", orderId: "order-1", amount: "37.50", status: updated ? paymentStatus : "PENDING" },
      };
      if (path === commandPath) { updated = true; return {}; }
      return { data: [] };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Orders" }));
    const details = await screen.findByRole("button", { name: "View order order-1" });
    expect(screen.queryByRole("button", { name: button })).toBeNull();
    await user.click(details);
    await user.click(await screen.findByRole("button", { name: button }));
    expect(await screen.findByText(paymentStatus)).toBeTruthy();
    expect(screen.getByText("pay-1")).toBeTruthy();
    expect(screen.getByText(orderStatus)).toBeTruthy();
    expect(screen.queryByRole("button", { name: button })).toBeNull();
    expect(calls.filter((call) => call.path === commandPath)).toEqual([
      { path: commandPath, options: { method: "PATCH" } },
    ]);
  });

  it("fulfills and refunds the selected order without manual ID inputs", async () => {
    const user = userEvent.setup();
    let orderStatus = "CONFIRMED";
    let shipmentStatus: string | null = null;
    let trackingNumber: string | null = null;
    let paymentStatus = "SUCCEEDED";
    const { client, calls } = makeClient(async (path, options) => {
      const order = { id: "order-1", status: orderStatus, totalAmount: "37.50", createdAt: "2026-11-25T12:00:00Z" };
      if (path === "/order/admin/orders?page=1") return { items: [order], hasNextPage: false };
      if (path === "/order/admin/orders/order-1") return {
        ...order, items: [{ id: "line-1", productName: "Training mat", quantity: 1, unitPrice: 37.5, subtotal: 37.5 }],
        delivery: { recipientName: "Kim Ho", contactPhone: "+123456789", addressLine1: "1 Main St", city: "Austin", postalCode: "73301", countryCode: "US" },
      };
      if (path === "/payment/admin/orders/order-1/payment") return {
        payment: { id: "pay-1", orderId: "order-1", amount: "37.50", status: paymentStatus },
      };
      if (path === "/shipping/admin/orders/order-1/shipment") return {
        shipment: shipmentStatus ? { id: "ship-1", orderId: "order-1", status: shipmentStatus, trackingNumber } : null,
      };
      if (path === "/shipping/shipments") shipmentStatus = "PROCESSING";
      if (path === "/order/orders/order-1/process") orderStatus = "PROCESSING";
      if (path === "/shipping/shipments/ship-1/status") {
        const body = options.body as { status: string; trackingNumber?: string };
        shipmentStatus = body.status;
        trackingNumber = body.trackingNumber ?? trackingNumber;
      }
      if (path === "/order/orders/order-1/ship") orderStatus = "SHIPPED";
      if (path === "/order/orders/order-1/deliver") orderStatus = "DELIVERED";
      if (path === "/payment/payments/pay-1/refund") paymentStatus = "REFUNDED";
      return { data: [] };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Orders" }));
    await user.click(await screen.findByRole("button", { name: "View order order-1" }));
    expect(await screen.findByText("Kim Ho", { exact: false })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Process order" })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Create shipment" }));
    await user.click(await screen.findByRole("button", { name: "Process order" }));
    await user.type(await screen.findByLabelText("Tracking number"), "TRACK-1");
    await user.click(screen.getByRole("button", { name: "Dispatch shipment" }));
    await user.click(await screen.findByRole("button", { name: "Mark order shipped" }));
    await user.click(await screen.findByRole("button", { name: "Mark shipment delivered" }));
    await user.click(await screen.findByRole("button", { name: "Mark order delivered" }));
    await waitFor(() => expect(screen.getAllByText("DELIVERED")).toHaveLength(2));
    await user.click(await screen.findByRole("button", { name: "Refund simulated payment" }));
    expect(await screen.findByText("REFUNDED")).toBeTruthy();
    expect(calls.filter((call) => call.options.method)).toEqual([
      { path: "/shipping/shipments", options: { method: "POST", body: { orderId: "order-1" } } },
      { path: "/order/orders/order-1/process", options: { method: "PATCH" } },
      { path: "/shipping/shipments/ship-1/status", options: { method: "PATCH", body: { status: "SHIPPED", trackingNumber: "TRACK-1" } } },
      { path: "/order/orders/order-1/ship", options: { method: "PATCH" } },
      { path: "/shipping/shipments/ship-1/status", options: { method: "PATCH", body: { status: "DELIVERED" } } },
      { path: "/order/orders/order-1/deliver", options: { method: "PATCH" } },
      { path: "/payment/payments/pay-1/refund", options: { method: "PATCH" } },
    ]);
  });

  it("saves a product SKU with a photo upload and its size and color", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient();
    render(<Admin client={client} />);
    expect(await screen.findByText("Training mat")).toBeTruthy();
    expect(screen.getByText("$19.95")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Edit Training mat" }));
    const price = screen.getByLabelText("Price (USD)");
    await user.clear(price); await user.type(price, "21.75");
    const images = screen.getByLabelText("Image URLs (one per line)");
    await user.clear(images); await user.type(images, "/images/mat.svg\nhttps://example.com/mat.jpg");
    await user.upload(screen.getByLabelText("Upload cover photo"), new window.File(["photo"], "cover.png", { type: "image/png" }));
    await user.type(screen.getByLabelText("Variant group"), "training-mat");
    await user.type(screen.getByLabelText("Size"), "L");
    await user.type(screen.getByLabelText("Color"), "green");
    await user.click(screen.getByRole("button", { name: "Save product" }));
    expect(await screen.findByText("Product updated.")).toBeTruthy();
    const saved = calls.find((call) => call.path === "/catalog/products/product-1" && call.options.method === "PUT");
    expect(saved?.options.body).toEqual({
      name: product.name, slug: product.slug, description: product.description, sku: product.sku,
      price: 21.75, images: ["/images/mat.svg", "https://example.com/mat.jpg"], categoryId: "category-1", brandId: "brand-1",
      imageUpload: "cGhvdG8=", variantGroup: "training-mat", size: "L", color: "green",
    });
  });

  it("publishes through the actual command route and requires confirmation before deletion", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient();
    render(<Admin client={client} />);
    await user.click(await screen.findByRole("button", { name: "Publish Training mat" }));
    expect(await screen.findByText("Product published.")).toBeTruthy();
    expect(calls.some((call) => call.path === "/catalog/products/product-1/publish" && call.options.method === "PATCH")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Delete Training mat" }));
    expect(calls.some((call) => call.options.method === "DELETE")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Keep product" }));
    expect(screen.queryByRole("button", { name: "Confirm deletion" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Delete Training mat" }));
    await user.click(screen.getByRole("button", { name: "Confirm deletion" }));
    expect(await screen.findByText("Product deleted.")).toBeTruthy();
    expect(calls.some((call) => call.path === "/catalog/products/product-1" && call.options.method === "DELETE")).toBe(true);
  });

  it("creates a named category using its existing service schema", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient();
    render(<Admin client={client} />);
    await screen.findByText("Training mat");
    await user.type(screen.getByLabelText("Category name"), "Strength");
    await user.type(screen.getByLabelText("Category slug"), "strength");
    await user.type(screen.getByLabelText("Category description"), "Strength equipment");
    await user.click(screen.getByRole("button", { name: "Create category" }));
    expect(await screen.findByText("Category created.")).toBeTruthy();
    expect(calls.find((call) => call.path === "/catalog/categories" && call.options.method === "POST")?.options.body)
      .toEqual({ name: "Strength", slug: "strength", description: "Strength equipment" });
  });

  it("supports signed inventory adjustment and shows reserved stock separately", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient(async (path) => {
      if (path.endsWith("/adjust")) return { productId: "product-1", stock: 8, reservedStock: 3, lowStockThreshold: 5 };
      return { data: [], pagination: { totalPages: 1 } };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Inventory" }));
    await user.type(screen.getByLabelText("Inventory product ID"), "product-1");
    await user.type(screen.getByLabelText("Stock adjustment (+ or −)"), "-2");
    await user.type(screen.getByLabelText("Adjustment reason"), " Damaged items ");
    await user.click(screen.getByRole("button", { name: "Apply adjustment" }));
    expect(await screen.findByText("Stock adjusted.")).toBeTruthy();
    expect(calls.find((call) => call.path === "/inventory/products/product-1/adjust")?.options)
      .toMatchObject({ method: "POST", body: { quantity: -2, reason: "Damaged items" } });
    expect(screen.getByText("Reserved")).toBeTruthy();
    expect(screen.getByText("Available")).toBeTruthy();
    expect(screen.getByText("8")).toBeTruthy();
    await user.type(screen.getByLabelText("Stock adjustment (+ or −)"), "0");
    await user.type(screen.getByLabelText("Adjustment reason"), "No change");
    await user.click(screen.getByRole("button", { name: "Apply adjustment" }));
    expect(await screen.findByText("Enter a non-zero whole-number adjustment.")).toBeTruthy();
    expect(calls.filter((call) => call.path.endsWith("/adjust"))).toHaveLength(1);
  });

  it("keeps admin payment commands usable after an ownership-protected lookup returns Forbidden", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient(async (path, options) => {
      if (path === "/payment/payments/pay-1" && !options.method) throw new Error("Forbidden");
      if (path.endsWith("/confirm")) return { id: "pay-1", orderId: "order-1", status: "SUCCEEDED", amount: "37.50", orderConfirmedAt: "2026-11-25T12:00:00Z" };
      return { data: [], pagination: { totalPages: 1 } };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Payments & fulfillment" }));
    await user.type(screen.getByLabelText("Payment ID"), "pay-1");
    await user.click(screen.getByRole("button", { name: "Look up payment" }));
    expect(await screen.findByText("Forbidden")).toBeTruthy();
    expect(screen.getAllByText(/Customer records have private read access/).length).toBe(2);
    await user.click(screen.getByRole("button", { name: "Run payment action" }));
    expect(await screen.findByText("SUCCEEDED")).toBeTruthy();
    expect(screen.queryByText("Forbidden")).toBeNull();
    expect(calls.filter((call) => call.path === "/payment/payments/pay-1/confirm")).toHaveLength(1);
    expect(screen.getByText(/Amount:/).textContent).toContain("$37.50");
  });

  it("creates and reloads shipments as admin, then dispatches with tracking", async () => {
    const user = userEvent.setup();
    const { client, calls } = makeClient(async (path) => {
      if (path === "/shipping/shipments") return { id: "shipment-1", orderId: "order-1", status: "PROCESSING", trackingNumber: null };
      if (path === "/shipping/admin/shipments/shipment-1") return { id: "shipment-1", orderId: "order-1", status: "PROCESSING", trackingNumber: null };
      if (path === "/shipping/shipments/shipment-1/status") return { id: "shipment-1", orderId: "order-1", status: "SHIPPED", trackingNumber: "TRACK-1" };
      return { data: [], pagination: { totalPages: 1 } };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Payments & fulfillment" }));
    await user.type(screen.getByLabelText("Confirmed order ID"), "order-1");
    await user.click(screen.getByRole("button", { name: "Create shipment" }));
    expect(await screen.findByText("PROCESSING")).toBeTruthy();
    expect((screen.getByLabelText("Shipment ID") as HTMLInputElement).value).toBe("shipment-1");
    await user.click(screen.getByRole("button", { name: "Look up shipment" }));
    expect(await screen.findByText("Shipment loaded.")).toBeTruthy();
    expect(calls.find((call) => call.path === "/shipping/shipments")?.options.body).toEqual({ orderId: "order-1" });
    await user.type(screen.getByLabelText("Tracking number"), "TRACK-1");
    await user.click(screen.getByRole("button", { name: "Update shipment" }));
    expect(await screen.findByText("SHIPPED")).toBeTruthy();
    expect(calls.find((call) => call.path === "/shipping/shipments/shipment-1/status")?.options.body)
      .toEqual({ status: "SHIPPED", trackingNumber: "TRACK-1" });
    expect((screen.getByLabelText("Shipment status") as HTMLSelectElement).value).toBe("DELIVERED");
    expect((screen.getByRole("option", { name: "Cancel undispatched shipment" }) as HTMLOptionElement).disabled).toBe(true);
  });

  it("does not dispatch duplicate order commands while a command is in flight", async () => {
    const user = userEvent.setup();
    let complete: ((value: unknown) => void) | undefined;
    const pending = new Promise<unknown>((resolve) => { complete = resolve; });
    const { client, calls } = makeClient(async (path) => {
      if (path.endsWith("/process")) return pending;
      return { data: [], pagination: { totalPages: 1 } };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Payments & fulfillment" }));
    await user.type(screen.getByLabelText("Order ID"), "order-1");
    const button = screen.getByRole("button", { name: "Update order" });
    const form = button.closest("form");
    expect(form).toBeTruthy();
    fireEvent.submit(form!); fireEvent.submit(form!);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(calls.filter((call) => call.path.endsWith("/process"))).toHaveLength(1);
    complete?.({ id: "order-1", status: "PROCESSING", totalAmount: "37.50" });
    await waitFor(() => expect(screen.getByText("Order updated.")).toBeTruthy());
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText("Order action") as HTMLSelectElement).value).toBe("ship");
    expect((screen.getByRole("option", { name: "Process confirmed order" }) as HTMLOptionElement).disabled).toBe(true);
  });

  it("disables incompatible payment commands after reading a definitive failed status", async () => {
    const user = userEvent.setup();
    const { client } = makeClient(async (path) => {
      if (path === "/payment/payments/pay-failed") return { id: "pay-failed", orderId: "order-1", status: "FAILED", amount: "37.50" };
      return { data: [], pagination: { totalPages: 1 } };
    });
    render(<Admin client={client} />);
    await user.click(screen.getByRole("button", { name: "Payments & fulfillment" }));
    await user.type(screen.getByLabelText("Payment ID"), "pay-failed");
    await user.click(screen.getByRole("button", { name: "Look up payment" }));
    expect(await screen.findByText("FAILED")).toBeTruthy();
    expect((screen.getByLabelText("Payment action") as HTMLSelectElement).value).toBe("fail");
    expect((screen.getByRole("option", { name: "Confirm simulated payment" }) as HTMLOptionElement).disabled).toBe(true);
    expect((screen.getByRole("option", { name: "Refund successful simulated payment" }) as HTMLOptionElement).disabled).toBe(true);
  });
});
