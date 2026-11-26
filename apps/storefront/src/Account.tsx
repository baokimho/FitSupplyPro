import { useRef, useState } from "react";
import { ApiClient } from "./api";
import { Link } from "./navigation";
import { errorMessage } from "./types";
import type { Notification, User } from "./types";
import { Empty, ErrorMessage, ResourceState, useResource } from "./ui";

export default function Account({ client, user }: { client: ApiClient; user: User }) {
  const notifications = useResource(() => client.request<{ items: Notification[] }>("/notification/notifications/me"), [client, user.id]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState("");
  async function mark(id?: string) {
    if (running.current) return; running.current = true; setBusy(true); setError("");
    try { await client.request(id ? `/notification/notifications/${encodeURIComponent(id)}/read` : "/notification/notifications/read-all", { method: "PATCH" }); notifications.reload(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { running.current = false; setBusy(false); }
  }
  return <section className="container page-section"><div className="page-heading"><div><p className="eyebrow">YOUR CORNER OF THE GYM</p><h1>Hello, {user.name.split(" ")[0]}.</h1></div><Link href="/orders" className="button primary">Your orders →</Link></div><div className="checkout-layout"><div className="panel"><div className="section-heading"><h2>Your updates</h2><button className="text-link" disabled={busy || !notifications.data?.items.some((item) => !item.isRead)} onClick={() => void mark()}>Mark all as read</button></div><ErrorMessage>{error}</ErrorMessage><ResourceState {...notifications} retry={notifications.reload} />{notifications.data && (notifications.data.items.length ? <div className="stack">{notifications.data.items.map((item) => <article key={item.id} className={`notification-card ${item.isRead ? "" : "unread"}`}><h3>{item.title}</h3><p>{item.message}</p><div className="inline-actions"><small className="muted">{new Date(item.createdAt).toLocaleString()}</small>{!item.isRead && <button className="text-link" disabled={busy} onClick={() => void mark(item.id)}>Mark as read</button>}</div></article>)}</div> : <Empty title="All quiet for now."><p>Order and delivery updates will appear here.</p></Empty>)}</div><aside className="panel order-summary"><h2>Your account</h2><dl className="account-details"><dt>Name</dt><dd>{user.name}</dd><dt>Email</dt><dd>{user.email}</dd><dt>Account</dt><dd>{user.role === "ADMIN" ? "Administrator" : "Customer"}</dd></dl>{user.role === "ADMIN" && <Link className="button secondary full-width" href="/admin">Open store admin</Link>}<p className="muted">Keep your account secure by signing out when you finish on a shared device.</p></aside></div></section>;
}
