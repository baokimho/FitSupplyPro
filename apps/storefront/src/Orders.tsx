import { useRef, useState } from "react";
import { ApiClient, ApiError } from "./api";
import { AttemptLedger } from "./attempts";
import type { Attempt } from "./attempts";
import Icon from "./Icon";
import { Link } from "./navigation";
import { errorMessage, formatMoney } from "./types";
import type { Order, Payment, Shipment, User } from "./types";
import { Empty, ErrorMessage, ResourceState, Status, useResource } from "./ui";

export function Orders({ client }: { client: ApiClient }) {
  const resource = useResource(() => client.request<{ items: Order[] }>("/order/orders/me"), [client]);
  return <section className="container page-section"><div className="page-heading"><div><p className="eyebrow">YOUR PROGRESS, IN MOTION</p><h1>Your orders.</h1></div><button className="button secondary" onClick={resource.reload}>Refresh orders</button></div><ResourceState {...resource} retry={resource.reload} />{resource.data && (resource.data.items.length ? <div className="stack">{resource.data.items.map((order) => <Link href={`/orders/${encodeURIComponent(order.id)}`} className="panel order-row" key={order.id}><div><strong>Order {order.id.slice(0, 8)}</strong><p className="muted">{new Date(order.createdAt).toLocaleDateString()} · {order.items.length} product lines</p><small className="reference-id">{order.id}</small></div><Status value={order.status} /><strong>{formatMoney(order.totalAmount)}</strong><span aria-hidden="true">→</span></Link>)}</div> : <Empty title="Your first chapter is still ahead."><p>Once you place an order, you can follow it here.</p><Link href="/shop" className="button primary">Explore equipment</Link></Empty>)}</section>;
}

const progressSteps = ["Placed", "Preparing", "Shipped", "Delivered"];
const orderStep = { PENDING: 0, CONFIRMED: 1, PROCESSING: 1, SHIPPED: 2, DELIVERED: 3 };

function OrderDate({ date }: { date: string }) {
  return <time dateTime={date}>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date(date))}</time>;
}

function ShipmentTracking({ shipment }: { shipment: Shipment }) {
  const [feedback, setFeedback] = useState("");
  const tracking = shipment.trackingNumber;
  async function copyTracking() {
    if (!tracking) return;
    try {
      await navigator.clipboard.writeText(tracking);
      setFeedback("Tracking number copied.");
    } catch {
      setFeedback("Could not copy. Select the tracking number to copy it manually.");
    }
  }
  return <div className="shipment-record">
    <Status value={shipment.status} />
    {tracking ? <div className="tracking-copy">
      <label className="field">Tracking number<input readOnly value={tracking} /></label>
      <button type="button" className="button secondary" onClick={() => void copyTracking()}>Copy tracking number</button>
      <p className="muted" role="status">{feedback}</p>
    </div> : <p className="muted">Tracking number has not been assigned yet.</p>}
    {shipment.createdAt && <p className="muted">Shipment created <OrderDate date={shipment.createdAt} /></p>}
    {shipment.updatedAt && shipment.updatedAt !== shipment.createdAt && <p className="muted">Shipment updated <OrderDate date={shipment.updatedAt} /></p>}
    <small className="reference-id">Shipment {shipment.id}</small>
  </div>;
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
  const current = order.data;
  const step = current && current.status !== "CANCELLED" ? orderStep[current.status] : null;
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
  return <section className="container page-section order-detail-section">
    <Link className="text-link back-link" href="/orders">← Your orders</Link>
    <ResourceState {...order} retry={order.reload} />
    {current && <>
      <div className="page-heading">
        <div>
          <h1>Order {current.id.slice(0, 8)}</h1>
          <p className="muted">Placed <OrderDate date={current.createdAt} /> · {formatMoney(current.totalAmount)}</p>
          <p className="reference-id">{current.id}</p>
        </div>
        <div className="inline-actions"><Status value={current.status} /><button className="button secondary" onClick={refresh} disabled={busy}>Refresh status</button></div>
      </div>
      <ErrorMessage>{error}</ErrorMessage>
      <div className="checkout-layout order-overview">
          <section className="panel order-progress-panel" aria-labelledby="order-progress-title">
            <h2 id="order-progress-title">Order progress</h2>
            {step === null ? <p className="info-message order-cancelled">This order was cancelled. It will not move to shipping.</p> :
              <ol className="order-progress">
                {progressSteps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined} className={index < step ? "complete" : undefined}>
                  <strong>{label}</strong>
                  {index < step && <span className="muted progress-marker"><Icon name="check" size={13} /> Complete</span>}
                  {index === step && <span className="progress-marker">Current step</span>}
                </li>)}
              </ol>}
          </section>
        <section className="panel order-summary order-payment">
          <h2>Payment</h2>
          <p className="muted">Simulated payments. No real money is collected.</p>
          <ResourceState {...payments} retry={payments.reload} />
          {payments.data?.length === 0 && <p className="muted">No payment attempts yet.</p>}
          {payments.data?.map((payment) => <div className="payment-record" key={payment.id}>
            <div className="payment-attempt"><Status value={payment.status} /><strong>{formatMoney(payment.amount)}</strong></div>
            <small className="reference-id">Payment {payment.id}</small>
            {payment.createdAt && <p className="muted">Attempted <OrderDate date={payment.createdAt} /></p>}
            {payment.orderConfirmedAt && <p className="muted">Order confirmed <OrderDate date={payment.orderConfirmedAt} /></p>}
            {payment.status === "PENDING" && <p>Awaiting demo administrator confirmation.</p>}
            {payment.status === "FAILED" && <p>This payment was declined.</p>}
            {payment.id === failedPayment?.id && <button className="button primary" disabled={busy} onClick={() => void createPayment()}>{busy ? "Creating payment…" : "Retry payment"}</button>}
          </div>)}
          {canCreatePayment && !failedPayment && <button className="button primary" disabled={busy} onClick={() => void createPayment()}>{busy ? "Creating payment…" : "Create demo payment"}</button>}
        </section>
        <section className="panel order-shipment">
          <h2>Shipment tracking</h2>
          <ResourceState {...shipments} retry={shipments.reload} />
          {shipments.data && (shipments.data.length ? shipments.data.map((shipment) =>
            <ShipmentTracking key={shipment.id} shipment={shipment} />
          ) : <p className="muted">{step === null ? "No shipment for this order." : "A shipment has not been created yet."}</p>)}
        </section>
      </div>
      <div className="checkout-layout order-details">
        <section className="panel">
          <h2>Your equipment</h2>
          {current.items.map((item) => <div className="summary-row" key={item.id}><span>{item.productName}<small>{item.quantity} × {formatMoney(item.unitPrice)}</small></span><strong>{formatMoney(item.subtotal)}</strong></div>)}
          <div className="summary-row total"><strong>Order total</strong><strong>{formatMoney(current.totalAmount)}</strong></div>
        </section>
        <section className="panel">
          <h2>Delivery details</h2>
          {current.delivery ? <address>
            {current.delivery.recipientName}<br />
            {current.delivery.addressLine1}<br />
            {current.delivery.addressLine2 && <>{current.delivery.addressLine2}<br /></>}
            {current.delivery.city}, {current.delivery.postalCode}<br />
            {current.delivery.countryCode}<br />
            {current.delivery.contactPhone}
          </address> : <p className="muted">Delivery details are not available for this order.</p>}
        </section>
      </div>
      {["PENDING", "CONFIRMED"].includes(current.status) && <button className="button secondary cancel-order" disabled={busy} onClick={() => void cancel()}>Cancel order</button>}
    </>}
  </section>;
}
