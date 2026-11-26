// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Checkout from "./Checkout";
import { ApiClient, ApiError } from "./api";
import { customer } from "./test-backend";
import type { Cart, Order } from "./types";

const cart: Cart = { id: "cart-1", userId: customer.id, items: [{ id: "item-1", productId: "product-1", name: "Training mat", quantity: 1, unitPrice: 12.50, subtotal: 12.50, image: null }], totalAmount: 12.50, totalItems: 1 };
const order: Order = { id: "order-1", userId: customer.id, status: "PENDING", totalAmount: 12.50, delivery: null, items: [], createdAt: "2026-11-25T00:00:00Z" };
beforeEach(() => { window.sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function fill() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Phone number"), "+123456789");
  await user.type(screen.getByLabelText("Address line 1"), "1 Training Way");
  await user.type(screen.getByLabelText("City"), "Turku");
  await user.type(screen.getByLabelText("Postal code"), "20100");
  return user;
}
function setup() {
  const client = new ApiClient(); const request = vi.spyOn(client, "request");
  const created = vi.fn();
  const props = { client, user: customer, cart, loading: false, cartError: "", reload: vi.fn(), created };
  return { client, request, created, props };
}

describe("retry-safe checkout", () => {
  it("retains the same key and exact payload after an unknown outcome, including remount with an empty cart", async () => {
    const test = setup(); test.request.mockRejectedValueOnce(new ApiError(0, "Connection lost.", "NETWORK_ERROR")).mockResolvedValueOnce(order);
    const mounted = render(<Checkout {...test.props} />); const user = await fill();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("button", { name: "Retry saved order attempt" })).toBeTruthy();
    expect(screen.getByLabelText("City").matches(":disabled")).toBe(true);
    const first = test.request.mock.calls[0][1];
    mounted.unmount();
    render(<Checkout {...test.props} cart={{ ...cart, items: [], totalAmount: 0, totalItems: 0 }} />);
    await user.click(screen.getByRole("button", { name: "Retry saved order attempt" }));
    await waitFor(() => expect(test.created).toHaveBeenCalledWith(order));
    expect(test.request.mock.calls[1][1]).toEqual(first);
  });

  it("creates a fresh key when explicitly starting again after a definitive stock failure", async () => {
    const test = setup(); test.request.mockRejectedValueOnce(new ApiError(400, "Insufficient stock.", "BAD_REQUEST")).mockResolvedValueOnce(order);
    render(<Checkout {...test.props} />); const user = await fill();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    const retry = await screen.findByRole("button", { name: "Start a new order attempt" });
    expect(screen.getByLabelText("City").matches(":disabled")).toBe(false);
    await user.click(retry); await waitFor(() => expect(test.created).toHaveBeenCalledWith(order));
    expect(test.request.mock.calls[0][1]?.body).toEqual(test.request.mock.calls[1][1]?.body);
    expect(test.request.mock.calls[0][1]?.idempotencyKey).not.toBe(test.request.mock.calls[1][1]?.idempotencyKey);
  });

  it("locks a processing conflict to the saved attempt rather than creating a second order", async () => {
    const test = setup(); test.request.mockRejectedValueOnce(new ApiError(409, "Checkout already in progress", "CONFLICT"));
    render(<Checkout {...test.props} />); const user = await fill();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("button", { name: "Retry saved order attempt" })).toBeTruthy();
    expect(screen.getByLabelText("Recipient name").matches(":disabled")).toBe(true);
    expect(test.created).not.toHaveBeenCalled();
  });

  it("preserves an unresolved write when the session changes while its response is in flight", async () => {
    const test = setup(); test.request.mockRejectedValueOnce(new ApiError(401, "Your session changed. Please sign in again.", "SESSION_CHANGED")).mockResolvedValueOnce(order);
    const mounted = render(<Checkout {...test.props} />); const user = await fill();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    await screen.findByRole("button", { name: "Retry saved order attempt" });
    const originalKey = test.request.mock.calls[0][1]?.idempotencyKey;
    mounted.unmount(); render(<Checkout {...test.props} />);
    await user.click(screen.getByRole("button", { name: "Retry saved order attempt" }));
    await waitFor(() => expect(test.created).toHaveBeenCalledWith(order));
    expect(test.request.mock.calls[1][1]?.idempotencyKey).toBe(originalKey);
  });

  it("treats an unreadable success body as uncertain and keeps the original identity", async () => {
    const test = setup(); test.request.mockResolvedValueOnce({ unexpected: true });
    render(<Checkout {...test.props} />); const user = await fill();
    await user.click(screen.getByRole("button", { name: "Place order" }));
    expect(await screen.findByRole("button", { name: "Retry saved order attempt" })).toBeTruthy();
    expect(test.created).not.toHaveBeenCalled();
  });

  it("prevents overlapping submits before React updates the disabled state", async () => {
    const test = setup(); let finish!: (value: Order) => void;
    test.request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    render(<Checkout {...test.props} />); await fill();
    const form = screen.getByRole("button", { name: "Place order" }).closest("form")!;
    fireEvent.submit(form); fireEvent.submit(form);
    expect(test.request).toHaveBeenCalledTimes(1);
    finish(order); await waitFor(() => expect(test.created).toHaveBeenCalledWith(order));
  });

  it("handles malformed saved delivery details without crashing or submitting a new attempt", async () => {
    window.sessionStorage.setItem(`fitsupply.attempt.${customer.id}.checkout`, JSON.stringify({ key: "saved-key", state: "pending", payload: { cartItemIds: ["item-1"] } }));
    const test = setup(); render(<Checkout {...test.props} />);
    expect(screen.getByRole("alert").textContent).toContain("Check your orders");
    expect((screen.getByRole("button", { name: "Place order" }) as HTMLButtonElement).disabled).toBe(true);
    expect(test.request).not.toHaveBeenCalled();
  });
});
