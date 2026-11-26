// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "./api";
import { AttemptLedger } from "./attempts";
import type { User } from "./types";

const firstUser: User = { id: "user-first", name: "First customer", email: "first@example.com", role: "CUSTOMER" };
const secondUser: User = { id: "user-second", name: "Second customer", email: "second@example.com", role: "CUSTOMER" };
const firstTokens = { accessToken: "access-first", refreshToken: "refresh-first" };
const secondTokens = { accessToken: "access-second", refreshToken: "refresh-second" };
const renewedTokens = { accessToken: "access-renewed", refreshToken: "refresh-renewed" };
const checkout = { cartItemIds: ["item-1"], delivery: { recipientName: "Kim", contactPhone: "+358401234567", addressLine1: "Aurakatu 1", city: "Turku", postalCode: "20100", countryCode: "FI" } };

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

function bearer(init?: RequestInit) { return new Headers(init?.headers).get("Authorization"); }

function mockApi(handler: (path: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const path = String(input);
    if (path === "/api/auth/login" || path === "/api/auth/register") {
      const body = JSON.parse(String(init?.body)) as { email: string };
      const other = body.email === secondUser.email;
      return json({ ...(other ? secondTokens : firstTokens), user: other ? secondUser : firstUser });
    }
    if (path === "/api/auth/me") return json({ user: bearer(init) === `Bearer ${secondTokens.accessToken}` ? secondUser : firstUser });
    if (path === "/api/auth/logout") return json({ message: "Logout successful" });
    return handler(path, init);
  });
}

async function signIn(client: ApiClient, user = firstUser) {
  return client.authenticate("login", { email: user.email, password: "Password123!" });
}

beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); });

describe("API transport", () => {
  it("returns raw values and catalog envelopes unchanged through a same-origin destination", async () => {
    const envelope = { success: true, data: [{ id: "product-1", price: "12.50" }], pagination: { totals: 1 } };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(envelope)).mockResolvedValueOnce(json({ items: [] }));
    const client = new ApiClient(fetcher);
    expect(await client.request("/catalog/products?page=1", { auth: false })).toEqual(envelope);
    expect(await client.request("/catalog/categories", { auth: false })).toEqual({ items: [] });
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual(["/api/catalog/products?page=1", "/api/catalog/categories"]);
    expect(bearer(fetcher.mock.calls[0][1])).toBeNull();
  });

  it("preserves structured server errors, codes and details without treating a conflict as an unknown result", async () => {
    const client = new ApiClient(vi.fn<typeof fetch>().mockResolvedValue(json({ error: { code: "INSUFFICIENT_STOCK", message: "Only two remain", details: { available: 2 } } }, 409)));
    const request = client.request("/catalog/products", { auth: false });
    await expect(request).rejects.toMatchObject({ status: 409, code: "INSUFFICIENT_STOCK", message: "Only two remain", details: { available: 2 }, uncertain: false });
  });

  it("classifies malformed JSON and a server outage as uncertain results", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("<html>Bad response</html>", { status: 200 }))
      .mockResolvedValueOnce(json({ error: { code: "SERVICE_UNAVAILABLE", message: "Unavailable" } }, 503));
    const client = new ApiClient(fetcher);
    await expect(client.request("/catalog/products", { auth: false })).rejects.toMatchObject({ code: "INVALID_RESPONSE", uncertain: true });
    await expect(client.request("/catalog/products", { auth: false })).rejects.toMatchObject({ status: 503, uncertain: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects absolute URL destinations before sending a request", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const client = new ApiClient(fetcher);
    await expect(client.request("https://attacker.example/catalog/products", { auth: false })).rejects.toMatchObject({ code: "INVALID_PATH" });
    await expect(client.request("//attacker.example/catalog/products", { auth: false })).rejects.toMatchObject({ code: "INVALID_PATH" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never repeats a write after an unknown network outcome", async () => {
    const fetcher = mockApi(async () => { throw new TypeError("Connection lost after send"); });
    const client = new ApiClient(fetcher);
    await signIn(client);
    await expect(client.request("/order/orders/checkout", { method: "POST", body: checkout, idempotencyKey: "checkout-key-1" }))
      .rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR", uncertain: true });
    const writes = fetcher.mock.calls.filter(([path]) => path === "/api/order/orders/checkout");
    expect(writes).toHaveLength(1);
    expect(new Headers(writes[0][1]?.headers).get("Idempotency-Key")).toBe("checkout-key-1");
    expect(JSON.parse(String(writes[0][1]?.body))).toEqual(checkout);
  });
});

describe("session restoration and refresh", () => {
  it("reads stored refresh state when the client is instantiated and verifies the restored user with /me", async () => {
    sessionStorage.setItem("fitsupply.refresh", "saved-refresh");
    const fetcher = mockApi(async (path, init) => {
      expect(path).toBe("/api/auth/refresh-token");
      expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: "saved-refresh" });
      expect(bearer(init)).toBeNull();
      return json(renewedTokens);
    });
    vi.stubGlobal("fetch", fetcher);
    const client = new ApiClient();
    sessionStorage.setItem("fitsupply.refresh", "later-storage-change");
    await client.initialize();
    expect(client.snapshot()).toEqual({ user: firstUser, ready: true });
    expect(sessionStorage.getItem("fitsupply.refresh")).toBe(renewedTokens.refreshToken);
    expect(Object.keys(sessionStorage)).toEqual(["fitsupply.refresh"]);
    const me = fetcher.mock.calls.find(([path]) => path === "/api/auth/me");
    expect(bearer(me?.[1])).toBe(`Bearer ${renewedTokens.accessToken}`);
  });

  it("deduplicates concurrent initialization and performs no network calls for a guest", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const client = new ApiClient(fetcher);
    const first = client.initialize();
    expect(client.initialize()).toBe(first);
    await first;
    expect(client.snapshot()).toEqual({ user: null, ready: true });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses one refresh-token rotation for concurrent unauthorized reads", async () => {
    const rotation = deferred<Response>();
    const fetcher = mockApi(async (path, init) => {
      if (path === "/api/auth/refresh-token") return rotation.promise;
      if (bearer(init) === `Bearer ${firstTokens.accessToken}`) return json({ error: { message: "Expired" } }, 401);
      return json({ path });
    });
    const client = new ApiClient(fetcher);
    await signIn(client);
    const cart = client.request("/cart");
    const orders = client.request("/order/orders/me");
    await vi.waitFor(() => expect(fetcher.mock.calls.filter(([path]) => path === "/api/auth/refresh-token")).toHaveLength(1));
    rotation.resolve(json(renewedTokens));
    expect(await Promise.all([cart, orders])).toEqual([{ path: "/api/cart" }, { path: "/api/order/orders/me" }]);
    const rotations = fetcher.mock.calls.filter(([path]) => path === "/api/auth/refresh-token");
    expect(rotations).toHaveLength(1);
    expect(JSON.parse(String(rotations[0][1]?.body))).toEqual({ refreshToken: firstTokens.refreshToken });
    expect(sessionStorage.getItem("fitsupply.refresh")).toBe(renewedTokens.refreshToken);
  });

  it("refreshes after a mutation 401 but requires an explicit resubmission instead of replaying the write", async () => {
    let writes = 0;
    const fetcher = mockApi(async (path) => {
      if (path === "/api/auth/refresh-token") return json(renewedTokens);
      writes += 1;
      return writes === 1 ? json({ error: { message: "Expired" } }, 401) : json({ id: "cart-1" });
    });
    const client = new ApiClient(fetcher);
    await signIn(client);
    const options = { method: "POST", body: { productId: "product-1", quantity: 1 } };
    await expect(client.request("/cart/items", options)).rejects.toMatchObject({ code: "SESSION_RENEWED", status: 401 });
    expect(writes).toBe(1);
    expect(await client.request("/cart/items", options)).toEqual({ id: "cart-1" });
    expect(writes).toBe(2);
    expect(bearer(fetcher.mock.calls.at(-1)?.[1])).toBe(`Bearer ${renewedTokens.accessToken}`);
  });

  it("clears a failed refresh but preserves an unresolved user request across reauthentication", async () => {
    const fetcher = mockApi(async (path) => json({ error: { message: path.endsWith("refresh-token") ? "Revoked" : "Expired" } }, 401));
    const client = new ApiClient(fetcher);
    await signIn(client);
    const ledger = new AttemptLedger(sessionStorage);
    const attempt = ledger.prepare(firstUser.id, "checkout", checkout);
    ledger.save(firstUser.id, "checkout", { ...attempt, state: "pending" });
    await expect(client.request("/cart")).rejects.toBeInstanceOf(ApiError);
    expect(client.snapshot()).toEqual({ user: null, ready: true });
    expect(sessionStorage.getItem("fitsupply.refresh")).toBeNull();
    expect(ledger.read(firstUser.id, "checkout")).toMatchObject({ key: attempt.key, state: "pending" });
    await signIn(client);
    expect(client.snapshot().user?.id).toBe(firstUser.id);
    expect(ledger.prepare(firstUser.id, "checkout", checkout).key).toBe(attempt.key);
    await client.logout();
    await signIn(client, secondUser);
    expect(ledger.prepare(secondUser.id, "checkout", checkout).key).not.toBe(attempt.key);
    expect(ledger.read(firstUser.id, "checkout")).toMatchObject({ key: attempt.key, state: "pending" });
  });

  it("clears authentication if a refreshed safe read is rejected again", async () => {
    const fetcher = mockApi(async (path) => path.endsWith("refresh-token") ? json(renewedTokens) : json({ error: { message: "Unauthorized" } }, 401));
    const client = new ApiClient(fetcher);
    await signIn(client);
    await expect(client.request("/cart")).rejects.toMatchObject({ status: 401 });
    expect(client.snapshot().user).toBeNull();
    expect(sessionStorage.getItem("fitsupply.refresh")).toBeNull();
    expect(fetcher.mock.calls.filter(([path]) => path === "/api/cart")).toHaveLength(2);
  });
});

describe("in-flight requests across session changes", () => {
  it.each([
    { stage: "initial", change: "logout", oldStatus: 200 },
    { stage: "initial", change: "account change", oldStatus: 200 },
    { stage: "retried", change: "logout", oldStatus: 200 },
    { stage: "retried", change: "account change", oldStatus: 200 },
    { stage: "retried", change: "account change", oldStatus: 401 },
  ])("rejects an $stage read returning $oldStatus after $change without publishing stale data", async ({ stage, change, oldStatus }) => {
    const late = deferred<Response>();
    let reads = 0;
    const fetcher = mockApi(async (path) => {
      if (path === "/api/auth/refresh-token") return json(renewedTokens);
      if (path === "/api/cart") {
        reads += 1;
        if (stage === "retried" && reads === 1) return json({ error: { message: "Expired" } }, 401);
        return late.promise;
      }
      throw new Error(`Unexpected path ${path}`);
    });
    const client = new ApiClient(fetcher);
    await signIn(client);
    const request = client.request("/cart");
    const rejection = expect(request).rejects.toMatchObject({ status: 401 });
    await vi.waitFor(() => expect(reads).toBe(stage === "retried" ? 2 : 1));
    if (change === "logout") await client.logout(); else await signIn(client, secondUser);
    late.resolve(oldStatus === 401 ? json({ error: { message: "Expired old account" } }, 401) : json({ id: "old-private-cart" }));
    await rejection;
    expect(client.snapshot()).toEqual({ user: change === "logout" ? null : secondUser, ready: true });
    expect(sessionStorage.getItem("fitsupply.refresh")).toBe(change === "logout" ? null : secondTokens.refreshToken);
  });
});
