export type Attempt<T> = { key: string; payload: T; state: "ready" | "pending" | "complete" | "failed"; resultId?: string };

function validPayload(operation: string, payload: unknown): boolean {
  if (typeof payload !== "object" || payload === null) return false;
  if (operation.startsWith("payment.")) return "orderId" in payload && typeof payload.orderId === "string" && payload.orderId.length > 0;
  if (operation !== "checkout") return true;
  if (!("cartItemIds" in payload) || !Array.isArray(payload.cartItemIds) || !payload.cartItemIds.length || !payload.cartItemIds.every((id: unknown) => typeof id === "string" && id.length > 0)) return false;
  if (!("delivery" in payload) || typeof payload.delivery !== "object" || payload.delivery === null) return false;
  const delivery = payload.delivery as Record<string, unknown>;
  return ["recipientName", "contactPhone", "addressLine1", "city", "postalCode", "countryCode"].every((key) => typeof delivery[key] === "string" && delivery[key].length > 0) && ["addressLine2", "region"].every((key) => delivery[key] === undefined || typeof delivery[key] === "string");
}

export class AttemptLedger {
  constructor(private readonly storage: Storage) {}
  private name(userId: string, operation: string): string { return `fitsupply.attempt.${userId}.${operation}`; }
  read<T>(userId: string, operation: string): Attempt<T> | null {
    const text = this.storage.getItem(this.name(userId, operation));
    if (!text) return null;
    try { const value: unknown = JSON.parse(text); if (typeof value === "object" && value !== null && "key" in value && "payload" in value && "state" in value && typeof value.key === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value.key) && validPayload(operation, value.payload) && ["ready", "pending", "complete", "failed"].includes(String(value.state)) && (!("resultId" in value) || typeof value.resultId === "string")) return value as Attempt<T>; }
    catch { /* Corrupt state cannot become a new checkout implicitly. */ }
    throw new Error("Saved request information is unreadable. Check your orders before starting another checkout.");
  }
  prepare<T>(userId: string, operation: string, payload: T): Attempt<T> {
    if (!validPayload(operation, payload)) throw new Error("Request details are invalid. Review them before trying again.");
    const saved = this.read<T>(userId, operation);
    if (saved && saved.state !== "failed" && JSON.stringify(saved.payload) === JSON.stringify(payload)) return saved;
    if (saved?.state === "pending") throw new Error("A previous request is still unresolved. Retry that request or check your orders before changing it.");
    const value: Attempt<T> = { key: crypto.randomUUID(), payload, state: "ready" };
    this.save(userId, operation, value);
    return value;
  }
  save<T>(userId: string, operation: string, value: Attempt<T>): void { this.storage.setItem(this.name(userId, operation), JSON.stringify(value)); }
}
