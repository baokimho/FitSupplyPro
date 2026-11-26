// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { AttemptLedger } from "./attempts";

const checkout = {
  cartItemIds: ["cart-item-1"],
  delivery: { recipientName: "Kim", contactPhone: "+358401234567", addressLine1: "Aurakatu 1", city: "Turku", postalCode: "20100", countryCode: "FI" },
};

beforeEach(() => { sessionStorage.clear(); });

describe("checkout and payment attempt identity", () => {
  it("keeps a pending key and full delivery payload across a new ledger instance", () => {
    const ledger = new AttemptLedger(sessionStorage);
    const initial = ledger.prepare("customer-1", "checkout", checkout);
    ledger.save("customer-1", "checkout", { ...initial, state: "pending" });
    const restored = new AttemptLedger(sessionStorage);
    expect(restored.read("customer-1", "checkout")).toEqual({ ...initial, state: "pending" });
    expect(restored.prepare("customer-1", "checkout", structuredClone(checkout)).key).toBe(initial.key);
  });

  it("rejects changing an unresolved payload without overwriting the original attempt", () => {
    const ledger = new AttemptLedger(sessionStorage);
    const initial = ledger.prepare("customer-1", "checkout", checkout);
    ledger.save("customer-1", "checkout", { ...initial, state: "pending" });
    expect(() => ledger.prepare("customer-1", "checkout", { ...checkout, delivery: { ...checkout.delivery, city: "Helsinki" } })).toThrow(/unresolved/);
    expect(ledger.read("customer-1", "checkout")).toEqual({ ...initial, state: "pending" });
  });

  it("creates a new key when editing a request that has never been submitted", () => {
    const ledger = new AttemptLedger(sessionStorage);
    const initial = ledger.prepare("customer-1", "checkout", checkout);
    const changed = ledger.prepare("customer-1", "checkout", { ...checkout, cartItemIds: ["cart-item-2"] });
    expect(changed.key).not.toBe(initial.key);
    expect(changed.state).toBe("ready");
  });

  it("preserves completed replay identity but gives a terminal failed attempt a new key even for the same payload", () => {
    const ledger = new AttemptLedger(sessionStorage);
    const first = ledger.prepare("customer-1", "checkout", checkout);
    ledger.save("customer-1", "checkout", { ...first, state: "complete", resultId: "order-1" });
    expect(ledger.prepare("customer-1", "checkout", checkout)).toMatchObject({ key: first.key, resultId: "order-1" });
    ledger.save("customer-1", "checkout", { ...first, state: "failed" });
    const next = ledger.prepare("customer-1", "checkout", checkout);
    expect(next.key).not.toBe(first.key);
    expect(next.state).toBe("ready");
  });

  it("scopes pending identities by verified user and by payment order", () => {
    const ledger = new AttemptLedger(sessionStorage);
    const first = ledger.prepare("customer-1", "payment.order-1", { orderId: "order-1" });
    ledger.save("customer-1", "payment.order-1", { ...first, state: "pending" });
    expect(new AttemptLedger(sessionStorage).prepare("customer-1", "payment.order-1", { orderId: "order-1" }).key).toBe(first.key);
    expect(ledger.prepare("customer-2", "payment.order-1", { orderId: "order-1" }).key).not.toBe(first.key);
    expect(ledger.prepare("customer-1", "payment.order-2", { orderId: "order-2" }).key).not.toBe(first.key);
  });

  it.each([
    "{broken-json",
    JSON.stringify({ key: "valid-key", state: "pending", payload: { cartItemIds: ["cart-item-1"] } }),
    JSON.stringify({ key: "valid-key", state: "pending", payload: { ...checkout, delivery: { ...checkout.delivery, city: 42 } } }),
    JSON.stringify({ key: "bad key", state: "pending", payload: checkout }),
    JSON.stringify({ key: "valid-key", state: "mystery", payload: checkout }),
  ])("blocks a corrupted persisted checkout instead of silently replacing it (%#)", (text) => {
    sessionStorage.setItem("fitsupply.attempt.customer-1.checkout", text);
    const ledger = new AttemptLedger(sessionStorage);
    expect(() => ledger.read("customer-1", "checkout")).toThrow(/unreadable/);
    expect(() => ledger.prepare("customer-1", "checkout", checkout)).toThrow(/unreadable/);
    expect(sessionStorage.getItem("fitsupply.attempt.customer-1.checkout")).toBe(text);
  });

  it("rejects malformed persisted payment payloads", () => {
    const text = JSON.stringify({ key: "valid-key", state: "pending", payload: { orderId: 42 } });
    sessionStorage.setItem("fitsupply.attempt.customer-1.payment.order-1", text);
    expect(() => new AttemptLedger(sessionStorage).read("customer-1", "payment.order-1")).toThrow(/unreadable/);
  });

  it("rejects an incomplete new checkout before persisting unusable recovery information", () => {
    const ledger = new AttemptLedger(sessionStorage);
    expect(() => ledger.prepare("customer-1", "checkout", { cartItemIds: ["cart-item-1"] })).toThrow();
    expect(sessionStorage.getItem("fitsupply.attempt.customer-1.checkout")).toBeNull();
  });
});
