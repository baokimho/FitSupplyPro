import { useRef, useState } from "react";
import { ApiClient, ApiError } from "./api";
import { AttemptLedger } from "./attempts";
import type { Attempt } from "./attempts";
import { Link } from "./navigation";
import { errorMessage, formatMoney } from "./types";
import type { Order, Payment, Shipment, User } from "./types";
import { Empty, ErrorMessage, ResourceState, Status, useResource } from "./ui";

export function Orders({ client }: { client: ApiClient }) {
  const resource = useResource(() => client.request<{ items: Order[] }>("/order/orders/me"), [client]);
  return <section className="container page-section"><div className="page-heading"><div><p className="eyebrow">YOUR PROGRESS, IN MOTION</p><h1>Your orders.</h1></div><button className="button secondary" onClick={resource.reload}>Refresh orders</button></div><ResourceState {...resource} retry={resource.reload} />{resource.data && (resource.data.items.length ? <div className="stack">{resource.data.items.map((order) => <Link href={`/orders/${encodeURIComponent(order.id)}`} className="panel order-row" key={order.id}><div><strong>Order {order.id.slice(0, 8)}</strong><p className="muted">{new Date(order.createdAt).toLocaleDateString()} · {order.items.length} product lines</p><small className="reference-id">{order.id}</small></div><Status value={order.status} /><strong>{formatMoney(order.totalAmount)}</strong><span aria-hidden="true">→</span></Link>)}</div> : <Empty title="Your first chapter is still ahead."><p>Once you place an order, you can follow it here.</p><Link href="/shop" className="button primary">Explore equipment</Link></Empty>)}</section>;
}

export function OrderDetail({ client, id, user }: { client: ApiClient; id: string; user: User }) {
  const order = useResource(() => client.request<Order>(`/order/orders/${encodeURIComponent(id)}`), [client, id]);
  const payments = useResource(async () => (await client.request<{ items: Payment[] }>("/payment/payments/me")).items.filter((item) => item.orderId === id), [client, id]);
  const shipments = useResource(async () => (await client.request<{ items: Shipment[] }>("/shipping/shipments/me")).items.filter((item) => item.orderId === id), [client, id]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState("");
  const canCreatePayment = order.data?.status === "PENDING" &&
    payments.data?.every((payment) => payment.status === "FAILED");
  const failedPayment = canCreatePayment ? payments.data?.[0] : undefined;
  function refresh() { order.reload(); payments.reload(); shipments.reload(); }
  async function createPayment() {
    if (running.current) return; running.current = true; setBusy(true); setError("");
    let ledger: AttemptLedger | null = null;
    let attempt: Attempt<{ orderId: string }> | null = null;
    const operation = failedPayment ? `payment.${id}.${failedPayment.id}` : `payment.${id}`;
    try {
      ledger = new AttemptLedger(window.sessionStorage);
      attempt = { ...ledger.prepare(user.id, operation, { orderId: id }), state: "pending" as const };
      ledger.save(user.id, operation, attempt);
      const payment = await client.request<Payment>("/payment/payments", { method: "POST", body: attempt.payload, idempotencyKey: attempt.key });
      if (!payment || typeof payment.id !== "string" || !payment.id) throw new ApiError(200, "We could not read the payment confirmation. Retry this saved payment request to check its result.", "INVALID_RESPONSE");
      try { ledger.save(user.id, operation, { ...attempt, state: "complete", resultId: payment.id }); } catch { /* The saved pending identity remains safe to retry. */ }
      refresh();
    } catch (failure) {
      const uncertain = failure instanceof ApiError && (failure.uncertain || failure.status === 409 && /in progress|different request|finaliz/i.test(failure.message));
      if (ledger && attempt && !uncertain) {
        try { ledger.save(user.id, operation, { ...attempt, state: "failed" }); } catch { /* Keep the pending request identity when storage cannot be updated. */ }
      }
      setError(`${errorMessage(failure)}${uncertain ? " Retry the same payment request here to recover its result. No new request identity will be created." : ""}`); payments.reload();
    }
    finally { running.current = false; setBusy(false); }
  }
  async function cancel() {
    if (running.current || !window.confirm("Cancel this order and release its reserved stock?")) return;
    running.current = true; setBusy(true); setError("");
    try { await client.request(`/order/orders/${encodeURIComponent(id)}/cancel`, { method: "PATCH" }); refresh(); }
    catch (failure) { setError(errorMessage(failure)); order.reload(); }
    finally { running.current = false; setBusy(false); }
  }
  return <section className="container page-section"><Link className="text-link back-link" href="/orders">← Your orders</Link><ResourceState {...order} retry={order.reload} />{order.data && <><div className="page-heading"><div><p className="eyebrow">YOUR NEXT MOVE IS ON ITS WAY</p><h1>Order {order.data.id.slice(0, 8)}.</h1><p className="reference-id">{order.data.id}</p></div><div className="inline-actions"><Status value={order.data.status} /><button className="button secondary" onClick={refresh} disabled={busy}>Refresh status</button></div></div><ErrorMessage>{error}</ErrorMessage><div className="checkout-layout"><div className="stack"><div className="panel"><h2>Your equipment</h2>{order.data.items.map((item) => <div className="summary-row" key={item.id}><span>{item.productName}<small>{item.quantity} × {formatMoney(item.unitPrice)}</small></span><strong>{formatMoney(item.subtotal)}</strong></div>)}<div className="summary-row total"><strong>Order total</strong><strong>{formatMoney(order.data.totalAmount)}</strong></div></div><div className="panel"><h2>Delivery details</h2>{order.data.delivery ? <address>{order.data.delivery.recipientName}<br />{order.data.delivery.addressLine1}<br />{order.data.delivery.addressLine2 && <>{order.data.delivery.addressLine2}<br /></>}{order.data.delivery.city}, {order.data.delivery.postalCode}<br />{order.data.delivery.countryCode}<br />{order.data.delivery.contactPhone}</address> : <p className="muted">Delivery details are not available for this order.</p>}</div><div className="panel"><h2>Shipment tracking</h2><ResourceState {...shipments} retry={shipments.reload} />{shipments.data && (shipments.data.length ? shipments.data.map((shipment) => <div key={shipment.id} className="stack"><Status value={shipment.status} /><p>Tracking: <strong>{shipment.trackingNumber ?? "Not assigned yet"}</strong></p><small className="reference-id">Shipment {shipment.id}</small></div>) : <p className="muted">Your shipment has not been created yet. Refresh after your order is processed.</p>)}</div></div><aside className="panel order-summary"><h2>Payment</h2><p className="info-message">Simulated payment only. No real money is collected. An administrator confirms or declines the payment.</p><ResourceState {...payments} retry={payments.reload} />{payments.data?.map((payment) => <div className="payment-record" key={payment.id}><Status value={payment.status} /><p>{formatMoney(payment.amount)}</p><small className="reference-id">Payment {payment.id}</small>{payment.failureCode && <p className="muted">{payment.failureCode}</p>}{payment.status === "PENDING" && <p>Payment is awaiting admin confirmation. Share the payment ID with your demo administrator.</p>}{payment.status === "FAILED" && <p>This payment was declined.</p>}</div>)}{canCreatePayment && <button className="button primary full-width" disabled={busy} onClick={() => void createPayment()}>{busy ? "Creating payment…" : failedPayment ? "Retry payment" : "Create demo payment"}</button>}{order.data.status === "CANCELLED" && <p>This order is cancelled.</p>}{["PENDING", "CONFIRMED"].includes(order.data.status) && <button className="button secondary full-width" disabled={busy} onClick={() => void cancel()}>Cancel order</button>}<p className="muted">Order and payment states can take a moment to update. Use Refresh status to check again.</p></aside></div></>}</section>;
}
