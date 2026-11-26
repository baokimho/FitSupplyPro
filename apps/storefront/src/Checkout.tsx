import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiClient, ApiError } from "./api";
import { AttemptLedger } from "./attempts";
import type { Attempt } from "./attempts";
import { Link } from "./navigation";
import { errorMessage, formatMoney } from "./types";
import type { Cart, Delivery, Order, User } from "./types";
import { Empty, ErrorMessage, ResourceState } from "./ui";

type CheckoutPayload = { cartItemIds: string[]; delivery: Delivery };
function restore(userId: string) {
  try { const ledger = new AttemptLedger(window.sessionStorage); return { ledger, attempt: ledger.read<CheckoutPayload>(userId, "checkout"), error: "" }; }
  catch { return { ledger: null, attempt: null, error: "Checkout needs working session storage so retries remain safe after a page reload. Check your orders before trying again." }; }
}

export default function Checkout({ client, user, cart, loading, cartError, reload, created }: { client: ApiClient; user: User; cart: Cart | null; loading: boolean; cartError: string; reload: () => void; created: (order: Order) => void }) {
  const [initial] = useState(() => restore(user.id));
  const [attempt, setAttempt] = useState<Attempt<CheckoutPayload> | null>(initial.attempt);
  const [selected, setSelected] = useState<string[]>(initial.attempt?.state === "pending" ? initial.attempt.payload.cartItemIds : []);
  const initialized = useRef(initial.attempt?.state === "pending");
  const [error, setError] = useState(initial.error);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const locked = attempt?.state === "pending";
  useEffect(() => { if (cart && !initialized.current) { initialized.current = true; setSelected(cart.items.map((item) => item.id)); } }, [cart]);
  const delivery = initial.attempt?.payload.delivery;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (active.current || !initial.ledger) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? "").trim();
    const payload: CheckoutPayload = locked && attempt ? attempt.payload : { cartItemIds: [...selected].sort(), delivery: { recipientName: value("recipientName"), contactPhone: value("contactPhone"), addressLine1: value("addressLine1"), ...(value("addressLine2") ? { addressLine2: value("addressLine2") } : {}), city: value("city"), ...(value("region") ? { region: value("region") } : {}), postalCode: value("postalCode"), countryCode: value("countryCode").toUpperCase() } };
    if (!payload.cartItemIds.length) { setError("Select at least one item to place an order."); return; }
    active.current = true; setBusy(true); setError("");
    let current: Attempt<CheckoutPayload> | null = null;
    try {
      current = initial.ledger.prepare(user.id, "checkout", payload);
      current = { ...current, state: "pending" };
      initial.ledger.save(user.id, "checkout", current); setAttempt(current);
      const order = await client.request<Order>("/order/orders/checkout", { method: "POST", body: current.payload, idempotencyKey: current.key });
      if (!order || typeof order.id !== "string" || !order.id) throw new ApiError(200, "We could not read the order confirmation. Check your orders or retry this saved attempt.", "INVALID_RESPONSE");
      const complete: Attempt<CheckoutPayload> = { ...current, state: "complete", resultId: order.id };
      try { initial.ledger.save(user.id, "checkout", complete); } catch { /* The durable pending identity still recovers this same acknowledged order. */ }
      setAttempt(complete); created(order);
    } catch (failure) {
      const uncertain = failure instanceof ApiError && (failure.uncertain || failure.status === 409 && /in progress|different request|finaliz|compensat/i.test(failure.message));
      if (current && !uncertain) {
        const editable: Attempt<CheckoutPayload> = { ...current, state: "failed" };
        try { initial.ledger.save(user.id, "checkout", editable); setAttempt(editable); } catch { /* The pending identity is retained if storage fails. */ }
      }
      setError(`${errorMessage(failure)}${uncertain ? " Retry this same order attempt to recover its result; your delivery details are locked until it is resolved." : ""}`);
    } finally { active.current = false; setBusy(false); }
  }

  if (!loading && !cartError && !cart?.items.length && !locked) return <section className="container page-section"><Empty title={attempt?.state === "complete" ? "Your order is in." : "Your bag is empty."}>{attempt?.resultId && <Link className="button primary" href={`/orders/${encodeURIComponent(attempt.resultId)}`}>View your order</Link>}<Link className="text-link" href="/shop">Explore equipment</Link></Empty></section>;
  return <section className="container page-section"><div className="page-heading"><div><p className="eyebrow">ONE STEP CLOSER</p><h1>Make it yours.</h1></div><Link className="text-link" href="/bag">Back to bag</Link></div><ResourceState loading={loading && !locked} error={locked ? "" : cartError} retry={reload} />{(!loading && !cartError || locked) && <form className="checkout-layout" onSubmit={submit}><div className="stack"><div className="panel"><h2>Your equipment</h2>{locked && <p className="info-message" role="status">An order attempt is saved. Retry it to recover the result, even if its items have already left your bag.</p>}<fieldset disabled={busy || locked}>{cart?.items.map((item) => <label className="checkout-item" key={item.id}><input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /><span>{item.name}<small>Quantity {item.quantity}</small></span><strong>{formatMoney(item.subtotal)}</strong></label>)}</fieldset></div><div className="panel"><h2>Where should it go?</h2><fieldset disabled={busy || locked}><div className="form-grid"><label className="field">Recipient name<input name="recipientName" autoComplete="name" defaultValue={delivery?.recipientName ?? user.name} maxLength={120} required /></label><label className="field">Phone number<input name="contactPhone" type="tel" autoComplete="tel" defaultValue={delivery?.contactPhone} minLength={7} maxLength={40} pattern="[+0-9() .'-]{7,40}" required /></label><label className="field wide">Address line 1<input name="addressLine1" autoComplete="address-line1" defaultValue={delivery?.addressLine1} maxLength={160} required /></label><label className="field wide">Address line 2 (optional)<input name="addressLine2" autoComplete="address-line2" defaultValue={delivery?.addressLine2} maxLength={160} /></label><label className="field">City<input name="city" autoComplete="address-level2" defaultValue={delivery?.city} maxLength={100} required /></label><label className="field">Region (optional)<input name="region" autoComplete="address-level1" defaultValue={delivery?.region} maxLength={100} /></label><label className="field">Postal code<input name="postalCode" autoComplete="postal-code" defaultValue={delivery?.postalCode} minLength={2} maxLength={32} required /></label><label className="field">Country code<input name="countryCode" autoComplete="country" defaultValue={delivery?.countryCode ?? "US"} pattern="[A-Za-z]{2}" maxLength={2} required /><small>Two letters, for example US, FI or VN.</small></label></div></fieldset></div></div><aside className="panel order-summary"><p className="eyebrow">YOUR NEXT CHAPTER</p><h2>Ready when you are.</h2><p>{locked ? `${attempt.payload.cartItemIds.length} saved cart entries` : `${selected.length} selected cart entries`}</p><p className="muted">We check current prices and stock when you place the order. Your order page will show the confirmed total.</p><p className="info-message">This portfolio store uses simulated payments. No real money is collected.</p><ErrorMessage>{error}</ErrorMessage><button className="button primary full-width" disabled={busy || !initial.ledger || !locked && !selected.length} type="submit">{busy ? "Placing your order…" : locked ? "Retry saved order attempt" : attempt?.state === "failed" ? "Start a new order attempt" : "Place order"}</button><Link className="text-link" href="/orders">Check my orders</Link></aside></form>}</section>;
}
