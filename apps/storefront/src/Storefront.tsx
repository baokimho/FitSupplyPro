import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { api, ApiClient, ApiError } from "./api";
import Admin from "./Admin";
import Account from "./Account";
import Auth from "./Auth";
import Cart from "./Cart";
import Checkout from "./Checkout";
import { guestAdd, guestCartView, readGuestCart, saveGuestCart } from "./guestCart";
import type { GuestCart } from "./guestCart";
import Icon from "./Icon";
import { Link, navigate, useLocation } from "./navigation";
import { OrderDetail, Orders } from "./Orders";
import { ProductDetail, Shop } from "./Shop";
import { errorMessage } from "./types";
import type { Cart as CartData, Product } from "./types";
import { Empty, ErrorMessage, Loading, useResource } from "./ui";

function Brand() { return <span className="brand"><span className="brand-mark"><Icon name="dumbbell" size={29} /></span><span>FitSupply<span className="brand-pro">PRO</span></span></span>; }
function safeNext(value: string | null): string { return value?.startsWith("/") && !value.startsWith("//") && !/^\/(login|register)(\?|$)/.test(value) ? value : "/bag"; }
function decodedId(path: string, prefix: string): string { try { return decodeURIComponent(path.slice(prefix.length)); } catch { return ""; } }
const guestStorageError = "This tab could not save or read your guest bag. Keep this tab open and check that session storage is available.";

export default function Storefront({ client = api }: { client?: ApiClient }) {
  const location = useLocation();
  const path = new URL(location, "http://store.local").pathname;
  const session = useSyncExternalStore(client.subscribe, client.snapshot, client.snapshot);
  const [menu, setMenu] = useState(false);
  const [revision, setRevision] = useState(0);
  const [cartBusy, setCartBusy] = useState(false);
  const cartRunning = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [headerQuery, setHeaderQuery] = useState("");
  const [guest, setGuest] = useState(readGuestCart);
  const guestRef = useRef(guest);
  const [mergeError, setMergeError] = useState<{ userId: string; message: string } | null>(null);
  const cart = useResource(async () => session.user ? client.request<CartData>("/cart") : null, [client, session.user?.id, revision]);
  const reloadCart = () => setRevision((value) => value + 1);
  useEffect(() => { void client.initialize(); }, [client]);
  useEffect(() => { setMenu(false); setError(""); }, [location]);
  useEffect(() => { document.querySelector("main")?.focus({ preventScroll: true }); }, [path]);
  useEffect(() => { setNotice(""); setError(""); }, [session.user?.id]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(""), 5000); return () => window.clearTimeout(timer); }, [notice]);
  async function mutateCart(method: string, route: string, body?: unknown) {
    if (cartRunning.current) return;
    cartRunning.current = true; setCartBusy(true); setError("");
    try { await client.request<CartData>(route, { method, body }); reloadCart(); setNotice(method === "POST" ? "Equipment added to your bag." : "Your bag is updated."); }
    catch (failure) { setError(`${errorMessage(failure)} Review the refreshed bag before making another change.`); reloadCart(); }
    finally { cartRunning.current = false; setCartBusy(false); }
  }
  function persistGuest(bag: GuestCart) {
    saveGuestCart(bag);
    guestRef.current = bag;
    setGuest(bag);
  }
  function editGuest(edit: (bag: GuestCart) => GuestCart, message = "Your bag is updated.") {
    const bag = guestRef.current;
    if (!bag || bag.pending) {
      setError(bag ? "Resume the saved bag merge before changing these items." : guestStorageError);
      return;
    }
    setError("");
    try {
      const updated = edit(bag);
      try { persistGuest(updated); }
      catch { throw new Error(guestStorageError); }
      setMergeError(null);
      setNotice(message);
    } catch (failure) { setError(errorMessage(failure)); }
  }
  function add(product: Product) {
    if (!session.ready) return;
    if (!session.user) {
      editGuest((bag) => guestAdd(bag, product), "Equipment added to your bag.");
      return;
    }
    void mutateCart("POST", "/cart/items", { productId: product.id, quantity: 1 });
  }
  async function mergeGuestCart() {
    const user = client.snapshot().user;
    const bag = guestRef.current;
    if (!user || !bag?.items.length || cartRunning.current || bag.pending && bag.pending.userId !== user.id) return;
    cartRunning.current = true;
    setCartBusy(true);
    setMergeError(null);
    setError("");
    let message = guestStorageError;
    try {
      const pending = bag.pending ?? { userId: user.id, key: crypto.randomUUID() };
      if (!bag.pending) persistGuest({ ...bag, pending });
      try {
        const items = bag.items.map(({ productId, quantity }) => ({ productId, quantity }));
        const merged = await client.request<CartData>("/cart/merge", { method: "POST", body: { items }, idempotencyKey: pending.key });
        if (!merged || merged.userId !== user.id || !Array.isArray(merged.items)) {
          throw new ApiError(200, "The store returned an unreadable bag response.", "INVALID_RESPONSE");
        }
      } catch (failure) {
        message = errorMessage(failure);
        const details = failure instanceof ApiError && failure.code === "CART_MERGE_REJECTED" &&
          [400, 404].includes(failure.status) ? failure.details : null;
        const rejected = typeof details === "object" && details !== null &&
          "idempotencyKey" in details && details.idempotencyKey === pending.key && "productId" in details
          ? bag.items.find((item) => item.productId === details.productId) : undefined;
        if (rejected && client.snapshot().user?.id === user.id) {
          message = guestStorageError;
          persistGuest({ items: bag.items });
          message = `${errorMessage(failure)} (${rejected.name}). Update your guest bag and merge again.`;
        } else {
          message += " Retry the saved bag merge to confirm the result.";
        }
        throw failure;
      }
      // Clear the acknowledged items and their request identity in one storage write.
      persistGuest({ items: [] });
      reloadCart();
      setNotice("Guest items added to your account bag.");
    } catch {
      setMergeError({ userId: user.id, message });
    } finally {
      cartRunning.current = false;
      setCartBusy(false);
    }
  }
  async function signedIn(next: string | null) {
    if (next !== null) navigate(safeNext(next), true);
    if (!guestRef.current?.pending) await mergeGuestCart();
  }
  async function logout() {
    try { await client.logout(); navigate("/"); }
    catch { navigate("/"); setError("You are signed out on this device. We could not confirm server sign-out; close this tab when you finish."); }
  }
  function search(event: FormEvent) { event.preventDefault(); navigate(`/shop${headerQuery.trim() ? `?search=${encodeURIComponent(headerQuery.trim())}` : ""}`); }
  const publicPage = path === "/" || path === "/shop" || path.startsWith("/products/") || path === "/bag" || path === "/login" || path === "/register";
  const otherAccountMerge = Boolean(guest?.pending && session.user && guest.pending.userId !== session.user.id);
  const needsMerge = Boolean(session.user && guest?.items.length && !otherAccountMerge);
  const localBag = !session.user || needsMerge;
  const visibleCart = localBag ? guest && guestCartView(guest) : cart.data;
  let content;
  if ((!publicPage || path === "/bag") && !session.ready) content = <div className="container page-section"><Loading /></div>;
  else if (!publicPage && !session.user) content = <Auth client={client} mode="login" next={location} signedIn={signedIn} />;
  else if (path === "/" || path === "/shop") content = <Shop client={client} location={location} add={add} busy={cartBusy || !session.ready} />;
  else if (path.startsWith("/products/")) content = <ProductDetail client={client} id={decodedId(path, "/products/")} add={add} busy={cartBusy || !session.ready} />;
  else if (path === "/login" || path === "/register") content = <Auth key={path} client={client} mode={path === "/register" ? "register" : "login"} next={safeNext(new URL(location, "http://store.local").searchParams.get("next"))} signedIn={signedIn} currentUserId={session.user?.id} />;
  else if (!guest && (path === "/bag" || path === "/checkout")) content = <section className="container page-section"><h1>Your bag.</h1><ErrorMessage>{guestStorageError}</ErrorMessage></section>;
  else if (path === "/bag" || (path === "/checkout" && needsMerge)) {
    content = <>
      {(needsMerge || otherAccountMerge || localBag && guest?.pending) && <section className="container global-message" aria-label="Guest bag merge">
        {otherAccountMerge || !session.user ? <p className="info-message">Sign in to the account that started this bag merge to resume it.</p> : <>
          <p className="info-message">{guest?.pending ? "Your guest items stay here until the store confirms the merge." : "Merge these guest items into your account bag to continue."}</p>
          <ErrorMessage>{mergeError?.userId === session.user.id ? mergeError.message : ""}</ErrorMessage>
          <button className="button primary" disabled={cartBusy} onClick={() => void mergeGuestCart()}>
            {cartBusy ? "Merging bag…" : guest?.pending ? "Retry saved bag merge" : "Merge guest bag"}
          </button>
        </>}
      </section>}
      <Cart cart={visibleCart} loading={!localBag && cart.loading} error={localBag ? "" : cart.error} reload={reloadCart}
        guest={localBag} checkout={!needsMerge} busy={cartBusy || localBag && Boolean(guest?.pending)}
        changeQuantity={(id, quantity) => localBag
          ? editGuest((bag) => ({ items: bag.items.map((item) => item.productId === id ? { ...item, quantity } : item) }))
          : void mutateCart("PATCH", `/cart/items/${encodeURIComponent(id)}`, { quantity })}
        remove={(id) => localBag
          ? editGuest((bag) => ({ items: bag.items.filter((item) => item.productId !== id) }))
          : void mutateCart("DELETE", `/cart/items/${encodeURIComponent(id)}`)}
        clear={() => localBag ? editGuest(() => ({ items: [] })) : void mutateCart("DELETE", "/cart")} />
    </>;
  }
  else if (path === "/checkout" && session.user) content = <Checkout key={session.user.id} client={client} user={session.user} cart={cart.data} loading={cart.loading} cartError={cart.error} reload={reloadCart} created={(order) => { reloadCart(); navigate(`/orders/${encodeURIComponent(order.id)}?placed=1`); setNotice("Your order is placed. View its payment and delivery status below."); }} />;
  else if (path === "/orders") content = <Orders key={session.user?.id} client={client} />;
  else if (path.startsWith("/orders/") && session.user) content = <OrderDetail key={`${session.user.id}:${path}`} client={client} id={decodedId(path, "/orders/")} user={session.user} />;
  else if (path === "/account" && session.user) content = <Account key={session.user.id} client={client} user={session.user} />;
  else if (path === "/admin" && session.user?.role === "ADMIN") content = <section className="container page-section"><Admin key={session.user.id} client={client} /></section>;
  else if (path === "/admin") content = <section className="container page-section"><Empty title="This space is for store administrators."><p>Your customer account can browse equipment and manage its own orders.</p><Link href="/shop" className="button primary">Back to the shop</Link></Empty></section>;
  else content = <section className="container page-section"><Empty title="This page took a different path."><p>Let’s get you back to your next move.</p><Link className="button primary" href="/">Back home</Link></Empty></section>;
  return <>
    <a className="skip-link" href="#main">Skip to content</a><div className="announcement"><span>GOOD GEAR. GREAT STARTS.</span><span className="announcement-divider">/</span><span>Make the next rep yours.</span></div>
    <header className="site-header"><div className="container header-inner"><Link href="/" className="brand-link" aria-label="FitSupply Pro home"><Brand /></Link><nav className="desktop-nav" aria-label="Main navigation"><Link href="/shop">Shop equipment</Link><Link href="/orders">Your orders</Link><Link href="/account">Your account</Link>{session.user?.role === "ADMIN" && <Link href="/admin">Store admin</Link>}</nav><div className="header-actions"><form className="search" role="search" onSubmit={search}><button type="submit" aria-label="Search products"><Icon name="search" size={19} /></button><input aria-label="Find gear" placeholder="Find your next essential" value={headerQuery} onChange={(event) => setHeaderQuery(event.target.value)} maxLength={200} /></form><Link className="bag-button" href="/bag" aria-label={`Open bag${visibleCart?.totalItems ? `, ${visibleCart.totalItems} items` : ""}`}><Icon name="bag" /><span className="bag-text">Bag</span>{Boolean(visibleCart?.totalItems) && <span className="bag-count">{visibleCart?.totalItems}</span>}</Link>{session.ready && (session.user ? <button className="header-auth text-link" onClick={() => void logout()}>Sign out</button> : <Link className="header-auth text-link" href="/login">Sign in</Link>)}<button className="icon-button menu-button" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} aria-controls="mobile-menu" onClick={() => setMenu(!menu)}><Icon name={menu ? "close" : "menu"} /></button></div></div>{menu && <nav id="mobile-menu" className="mobile-nav container" aria-label="Mobile navigation"><Link href="/shop">Shop equipment</Link><Link href="/orders">Your orders</Link><Link href="/account">Your account</Link>{session.user?.role === "ADMIN" && <Link href="/admin">Store admin</Link>}{session.user ? <button className="text-link" onClick={() => void logout()}>Sign out</button> : <Link href="/login">Sign in</Link>}</nav>}</header>
    {error && <div className="container global-message"><ErrorMessage>{error}</ErrorMessage></div>}<main id="main" tabIndex={-1}>{content}</main>
    <footer className="site-footer"><div className="container footer-main"><div className="footer-brand"><Link href="/" className="brand-link" aria-label="FitSupply Pro home"><Brand /></Link><p>Good gear for the work you put in.<br />Your next rep starts here.</p><span className="footer-location">MADE FOR EVERYDAY ATHLETES</span></div><div><h3>Explore</h3><Link href="/shop">All equipment</Link></div><div><h3>Your FitSupply</h3><Link href="/bag">Your bag</Link><Link href="/orders">Your orders</Link><Link href="/account">Account & updates</Link></div><div><h3>A considered start</h3><p>Purposeful training essentials.<br />One rep at a time.</p><span className="currency-label">Prices in USD</span></div></div><div className="container footer-bottom"><span>© {new Date().getFullYear()} FitSupply Pro</span><span>Portfolio store · Simulated payments</span><a href="#main">Back to top ↑</a></div></footer>
    <div role="status" className={`toast ${notice ? "visible" : ""}`}>{notice && <><Icon name="check" size={19} />{notice}</>}</div>
  </>;
}
