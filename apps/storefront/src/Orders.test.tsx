// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ApiClient } from "./api";
import { OrderDetail } from "./Orders";
import { backend, customer, json } from "./test-backend";

beforeEach(() => { window.sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function fixture() {
  const server = backend();
  server.state.orders = [{ id: "order-1", userId: customer.id, status: "PENDING", totalAmount: 69.95, items: [], delivery: null, createdAt: "2026-11-25T00:00:00Z" }];
  return server;
}

describe("customer order recovery", () => {
  it("retries a declined payment with a new identity and keeps it after a lost response", async () => {
    const server = fixture();
    const keys: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input) === "/api/payment/payments" && options?.method === "POST") {
        keys.push(new Headers(options.headers).get("Idempotency-Key")!);
        if (keys.length === 1) {
          const declined = { id: "pay-declined", orderId: "order-1", status: "FAILED" as const, amount: "69.95", currency: "USD" };
          server.state.payments.push(declined);
          return json(declined, 201);
        }
        if (keys.length === 2) throw new TypeError("Network failed");
      }
      return server.fetcher(input, options);
    });
    const client = new ApiClient(fetcher);
    await client.authenticate("login", { email: customer.email, password: "password" });
    const user = userEvent.setup();
    render(<OrderDetail client={client} id="order-1" user={customer} />);
    await user.click(await screen.findByRole("button", { name: "Create demo payment" }));
    await user.click(await screen.findByRole("button", { name: "Retry payment" }));
    await screen.findByRole("alert");
    await user.click(await screen.findByRole("button", { name: "Retry payment" }));
    expect(await screen.findByText("Payment payment-1")).toBeTruthy();
    expect(keys).toHaveLength(3);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
    expect(screen.queryByRole("button", { name: "Retry payment" })).toBeNull();
  });

  it("reuses a payment creation identity after an unknown network result", async () => {
    const server = fixture(); let fail = true;
    const attempts: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input) === "/api/payment/payments" && options?.method === "POST") {
        attempts.push(new Headers(options.headers).get("Idempotency-Key")!);
        if (fail) { fail = false; throw new TypeError("Network failed"); }
      }
      return server.fetcher(input, options);
    });
    const client = new ApiClient(fetcher); await client.authenticate("login", { email: customer.email, password: "password" });
    const user = userEvent.setup(); render(<OrderDetail client={client} id="order-1" user={customer} />);
    await user.click(await screen.findByRole("button", { name: "Create demo payment" }));
    await screen.findByRole("alert");
    await user.click(await screen.findByRole("button", { name: "Create demo payment" }));
    expect(await screen.findByText("Payment payment-1")).toBeTruthy();
    expect(attempts).toHaveLength(2); expect(attempts[0]).toBe(attempts[1]);
    expect(screen.queryByRole("button", { name: /Confirm payment/ })).toBeNull();
  });

  it("recovers an already-created payment by rereading the order's payments after a lost response", async () => {
    const server = fixture(); let fail = true;
    const fetcher = vi.fn<typeof fetch>(async (input, options) => {
      const result = await server.fetcher(input, options);
      if (String(input) === "/api/payment/payments" && options?.method === "POST" && fail) { fail = false; throw new TypeError("Response lost"); }
      return result;
    });
    const client = new ApiClient(fetcher); await client.authenticate("login", { email: customer.email, password: "password" });
    const user = userEvent.setup(); render(<OrderDetail client={client} id="order-1" user={customer} />);
    await user.click(await screen.findByRole("button", { name: "Create demo payment" }));
    expect(await screen.findByText("Payment payment-1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create demo payment" })).toBeNull();
    expect(server.state.payments).toHaveLength(1);
  });

  it("shows shipment tracking and accepts explicit order cancellation", async () => {
    const server = fixture(); server.state.shipments = [{ id: "shipment-1", orderId: "order-1", status: "PROCESSING", trackingNumber: "TRACK-123", recipientName: "Kim Ho", addressLine1: "1 Gym Street", city: "Turku", postalCode: "20100", country: "FI" }];
    const client = new ApiClient(server.fetcher); await client.authenticate("login", { email: customer.email, password: "password" });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup(); render(<OrderDetail client={client} id="order-1" user={customer} />);
    expect(await screen.findByText("TRACK-123")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(screen.getByText("CANCELLED")).toBeTruthy());
    expect(server.calls.filter((call) => call.path === "/order/orders/order-1/cancel")).toHaveLength(1);
  });

  it("starts a fresh payment identity after an authoritative failure", async () => {
    const server = fixture(); let fail = true; const attempts: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input) === "/api/payment/payments" && options?.method === "POST") {
        attempts.push(new Headers(options.headers).get("Idempotency-Key")!);
        if (fail) { fail = false; return json({ error: { code: "BAD_REQUEST", message: "Order cannot be paid yet." } }, 400); }
      }
      return server.fetcher(input, options);
    });
    const client = new ApiClient(fetcher); await client.authenticate("login", { email: customer.email, password: "password" });
    const user = userEvent.setup(); render(<OrderDetail client={client} id="order-1" user={customer} />);
    await user.click(await screen.findByRole("button", { name: "Create demo payment" })); await screen.findByRole("alert");
    await user.click(await screen.findByRole("button", { name: "Create demo payment" }));
    expect(await screen.findByText("Payment payment-1")).toBeTruthy();
    expect(attempts).toHaveLength(2); expect(attempts[0]).not.toBe(attempts[1]);
  });
});
