import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { ApiClient } from "./api";
import { dataOf, formatMoney } from "./types";
import type { Order } from "./types";
import { ResourceState, useResource } from "./ui";

type Client = Pick<ApiClient, "request">;
type NamedRecord = { id: string; name: string; slug: string };
type ProductRecord = NamedRecord & {
  description: string; sku: string; price: number | string; images: string[];
  categoryId: string; brandId: string; isPublished: boolean;
  variantGroup?: string | null; size?: string; color?: string;
};
type InventoryRecord = {
  productId: string; stock: number; reservedStock: number; lowStockThreshold: number;
};
type OrderRecord = { id: string; status: string; totalAmount: number | string; userId?: string };
type AdminOrderPage = { items: (OrderRecord & { createdAt: string })[]; hasNextPage: boolean };
type AdminOrder = Order & { pendingStatus: Order["status"] | null; eventDriven: boolean };
type PaymentRecord = {
  id: string; orderId: string; status: string; amount: number | string;
  progressState?: string; pendingOperation?: string | null; orderConfirmedAt?: string | null;
};
type ShipmentRecord = {
  id: string; orderId: string; status: string; trackingNumber: string | null;
  recipientName?: string; city?: string; country?: string;
};

const orderActionStates: Record<string, string> = { process: "CONFIRMED", ship: "PROCESSING", deliver: "SHIPPED" };
const paymentActionStates: Record<string, string> = { confirm: "SUCCEEDED", fail: "FAILED", refund: "REFUNDED" };

function canRunPayment(action: string, payment: PaymentRecord | null) {
  if (!payment) return true;
  const target = paymentActionStates[action];
  if (payment.pendingOperation && payment.pendingOperation !== target) return false;
  return action === "refund" ? ["SUCCEEDED", "REFUNDED"].includes(payment.status) : ["PENDING", target].includes(payment.status);
}

function canRunShipment(status: string, shipment: ShipmentRecord | null) {
  if (!shipment) return true;
  if (status === "CANCELLED") return ["PENDING", "PROCESSING"].includes(shipment.status);
  if (status === "DELIVERED") return ["SHIPPED", "DELIVERED"].includes(shipment.status);
  return ["PENDING", "PROCESSING", "SHIPPED"].includes(shipment.status);
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function useCommand() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  async function run(task: () => Promise<void>, message: string) {
    if (running.current) return false;
    running.current = true;
    setBusy(true); setError(""); setSuccess("");
    try { await task(); setSuccess(message); return true; }
    catch (reason) { setError(messageOf(reason)); return false; }
    finally { running.current = false; setBusy(false); }
  }
  return { busy, error, success, run };
}

function Feedback({ command }: { command: ReturnType<typeof useCommand> }) {
  return <>{command.error && <div className="error-message" role="alert"><p>{command.error}</p><p>If the connection was interrupted, the action may have completed. Check the record before repeating a command.</p></div>}{command.success && <p className="success-message" role="status">{command.success}</p>}</>;
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="field"><label htmlFor={id}>{label}</label>{children}</div>;
}

function RecordStatus({ status }: { status: string }) {
  return <span className={`status-pill status-${status.toLowerCase()}`}>{status.replaceAll("_", " ")}</span>;
}

const blankProduct = {
  name: "", slug: "", description: "", sku: "", price: "", images: "", categoryId: "", brandId: "",
  variantGroup: "", size: "", color: "",
};

function encodeProductPhoto(photo: File) {
  if (photo.size > 700 * 1024) throw new Error("Product photos must be 700 KB or smaller.");
  return new Promise<string>((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => {
      const encoded = typeof reader.result === "string" ? reader.result.split(",")[1] : undefined;
      if (encoded) resolve(encoded);
      else reject(new Error("Could not read the product photo."));
    };
    reader.onerror = () => reject(new Error("Could not read the product photo."));
    reader.readAsDataURL(photo);
  });
}

function CatalogAdmin({ client }: { client: Client }) {
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [categories, setCategories] = useState<NamedRecord[]>([]);
  const [brands, setBrands] = useState<NamedRecord[]>([]);
  const [form, setForm] = useState(blankProduct);
  const photoInput = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ProductRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const command = useCommand();

  useEffect(() => {
    let active = true;
    setLoading(true); setLoadError("");
    void Promise.all([
      client.request<{ data: ProductRecord[]; pagination?: { totalPages: number } }>(`/catalog/products?page=${page}&limit=20`),
      client.request<NamedRecord[] | { data: NamedRecord[] }>("/catalog/categories"),
      client.request<NamedRecord[] | { data: NamedRecord[] }>("/catalog/brands"),
    ]).then(([result, categoryResult, brandResult]) => {
      if (!active) return;
      setProducts(dataOf<ProductRecord[]>(result));
      setCategories(dataOf<NamedRecord[]>(categoryResult));
      setBrands(dataOf<NamedRecord[]>(brandResult));
      setTotalPages(Math.max(1, result.pagination?.totalPages ?? 1));
    }).catch((error: unknown) => { if (active) setLoadError(messageOf(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [client, page, revision]);

  function edit(product: ProductRecord) {
    setEditing(product.id);
    if (photoInput.current) photoInput.current.value = "";
    setForm({ name: product.name, slug: product.slug, description: product.description, sku: product.sku,
      price: String(product.price), images: product.images.join("\n"), categoryId: product.categoryId, brandId: product.brandId,
      variantGroup: product.variantGroup ?? "", size: product.size ?? "", color: product.color ?? "" });
    document.getElementById("admin-product-name")?.focus();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const photo = photoInput.current?.files?.[0];
    void command.run(async () => {
      const body = {
        ...form,
        variantGroup: form.variantGroup.trim() || null,
        price: Number(form.price),
        images: form.images.split("\n").map((image) => image.trim()).filter(Boolean),
        ...(photo ? { imageUpload: await encodeProductPhoto(photo) } : {}),
      };
      await client.request(editing ? `/catalog/products/${encodeURIComponent(editing)}` : "/catalog/products", {
        method: editing ? "PUT" : "POST", body,
      });
      if (photoInput.current) photoInput.current.value = "";
      setForm(blankProduct); setEditing(null); setRevision((current) => current + 1);
    }, editing ? "Product updated." : "Product created as a draft. Add inventory before publishing.");
  }

  function publish(product: ProductRecord) {
    void command.run(async () => {
      await client.request(`/catalog/products/${encodeURIComponent(product.id)}/${product.isPublished ? "unpublish" : "publish"}`, { method: "PATCH" });
      setRevision((current) => current + 1);
    }, product.isPublished ? "Product unpublished." : "Product published.");
  }

  return <div className="stack">
    <section className="panel stack" aria-labelledby="admin-products-heading">
      <div className="inline-actions"><h2 id="admin-products-heading">Products</h2><button className="button secondary" disabled={loading || command.busy} onClick={() => setRevision((current) => current + 1)}>Refresh catalog</button></div>
      <p className="muted">Create a draft, set its inventory, then publish it. Product IDs are shown for inventory and fulfillment lookups.</p>
      {loading && <p role="status">Loading catalog…</p>}
      {loadError && <p className="error-message" role="alert">{loadError}</p>}
      {!loading && !loadError && products.length === 0 && <p>No products yet. Create your first draft below.</p>}
      {products.length > 0 && <div className="table-wrap"><table className="data-table"><caption className="sr-only">Product catalog administration</caption><thead><tr><th scope="col">Product</th><th scope="col">Price</th><th scope="col">Visibility</th><th scope="col">Actions</th></tr></thead><tbody>{products.map((product) => <tr key={product.id}><td><strong>{product.name}</strong><p className="muted">{product.sku}</p><code>{product.id}</code></td><td>{formatMoney(product.price)}</td><td><RecordStatus status={product.isPublished ? "PUBLISHED" : "DRAFT"} /></td><td><div className="inline-actions"><button className="button secondary" disabled={command.busy} onClick={() => edit(product)} aria-label={`Edit ${product.name}`}>Edit</button><button className="button secondary" disabled={command.busy} onClick={() => publish(product)} aria-label={`${product.isPublished ? "Unpublish" : "Publish"} ${product.name}`}>{product.isPublished ? "Unpublish" : "Publish"}</button><button className="button danger" disabled={command.busy} onClick={() => setDeleting(product)} aria-label={`Delete ${product.name}`}>Delete</button></div></td></tr>)}</tbody></table></div>}
      {totalPages > 1 && <nav className="inline-actions" aria-label="Admin product pagination"><button className="button secondary" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button className="button secondary" disabled={page >= totalPages || loading} onClick={() => setPage((current) => current + 1)}>Next</button></nav>}
      {deleting && <div className="panel stack" role="group" aria-label="Confirm product deletion"><p>Delete <strong>{deleting.name}</strong>? Existing orders keep their own product snapshot. This removes the catalog product.</p><div className="inline-actions"><button className="button danger" disabled={command.busy} onClick={() => { void command.run(async () => { await client.request(`/catalog/products/${encodeURIComponent(deleting.id)}`, { method: "DELETE" }); setDeleting(null); setRevision((current) => current + 1); }, "Product deleted."); }}>Confirm deletion</button><button className="button secondary" disabled={command.busy} onClick={() => setDeleting(null)}>Keep product</button></div></div>}
      <Feedback command={command} />
    </section>
    <section className="panel stack" aria-labelledby="product-form-heading">
      <h2 id="product-form-heading">{editing ? "Edit product" : "Create product"}</h2>
      <form className="form-grid" onSubmit={save}>
        <Field id="admin-product-name" label="Product name"><input disabled={command.busy} id="admin-product-name" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <Field id="admin-product-slug" label="Product slug"><input disabled={command.busy} id="admin-product-slug" required value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value })} /></Field>
        <Field id="admin-product-sku" label="SKU"><input disabled={command.busy} id="admin-product-sku" required value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} /></Field>
        <Field id="admin-product-price" label="Price (USD)"><input disabled={command.busy} id="admin-product-price" type="number" min="0.01" step="0.01" required value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></Field>
        <Field id="admin-product-category" label="Category"><select disabled={command.busy} id="admin-product-category" required value={form.categoryId} onChange={(event) => setForm({ ...form, categoryId: event.target.value })}><option value="">Choose a category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></Field>
        <Field id="admin-product-brand" label="Brand"><select disabled={command.busy} id="admin-product-brand" required value={form.brandId} onChange={(event) => setForm({ ...form, brandId: event.target.value })}><option value="">Choose a brand</option>{brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></Field>
        <Field id="admin-product-description" label="Description"><textarea disabled={command.busy} id="admin-product-description" required rows={4} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
        <Field id="admin-product-photo" label="Upload cover photo">
          <input ref={photoInput} id="admin-product-photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={command.busy} aria-describedby="product-photo-help" />
          <small className="muted" id="product-photo-help">JPEG, PNG, or WebP up to 700 KB. The upload goes before the listed images.</small>
        </Field>
        <Field id="admin-product-images" label="Image URLs (one per line)"><textarea disabled={command.busy} id="admin-product-images" rows={4} value={form.images} onChange={(event) => setForm({ ...form, images: event.target.value })} /></Field>
        <Field id="admin-variant-group" label="Variant group">
          <input id="admin-variant-group" value={form.variantGroup} maxLength={100} disabled={command.busy} aria-describedby="variant-group-help"
            onChange={(event) => setForm({ ...form, variantGroup: event.target.value })} />
          <small className="muted" id="variant-group-help">Use the same group, such as training-tee, on related SKUs. Set inventory per SKU.</small>
        </Field>
        <Field id="admin-variant-size" label="Size"><input id="admin-variant-size" maxLength={60} disabled={command.busy} value={form.size} onChange={(event) => setForm({ ...form, size: event.target.value })} /></Field>
        <Field id="admin-variant-color" label="Color"><input id="admin-variant-color" maxLength={60} disabled={command.busy} value={form.color} onChange={(event) => setForm({ ...form, color: event.target.value })} /></Field>
        <div className="inline-actions"><button className="button primary" disabled={command.busy || loading}>{command.busy ? "Saving…" : editing ? "Save product" : "Create draft"}</button>{editing && <button className="button secondary" type="button" disabled={command.busy} onClick={() => { setEditing(null); setForm(blankProduct); if (photoInput.current) photoInput.current.value = ""; }}>Cancel editing</button>}</div>
      </form>
    </section>
    <div className="form-grid"><TaxonomyForm client={client} kind="category" onSaved={() => setRevision((current) => current + 1)} /><TaxonomyForm client={client} kind="brand" onSaved={() => setRevision((current) => current + 1)} /></div>
  </div>;
}

function TaxonomyForm({ client, kind, onSaved }: { client: Client; kind: "category" | "brand"; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const command = useCommand();
  const title = kind === "category" ? "category" : "brand";
  return <section className="panel stack"><h2>Create {title}</h2><form className="stack" onSubmit={(event) => {
    event.preventDefault();
    void command.run(async () => { await client.request(`/catalog/${kind === "category" ? "categories" : "brands"}`, { method: "POST", body: { name, slug, description } }); setName(""); setSlug(""); setDescription(""); onSaved(); }, `${kind === "category" ? "Category" : "Brand"} created.`);
  }}>
    <Field id={`admin-${kind}-name`} label={`${kind === "category" ? "Category" : "Brand"} name`}><input disabled={command.busy} id={`admin-${kind}-name`} required value={name} onChange={(event) => setName(event.target.value)} /></Field>
    <Field id={`admin-${kind}-slug`} label={`${kind === "category" ? "Category" : "Brand"} slug`}><input disabled={command.busy} id={`admin-${kind}-slug`} required value={slug} onChange={(event) => setSlug(event.target.value)} /></Field>
    <Field id={`admin-${kind}-description`} label={`${kind === "category" ? "Category" : "Brand"} description`}><textarea disabled={command.busy} id={`admin-${kind}-description`} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
    <button className="button secondary" disabled={command.busy}>{command.busy ? "Creating…" : `Create ${title}`}</button>
  </form><Feedback command={command} /></section>;
}

function InventoryAdmin({ client }: { client: Client }) {
  const [productId, setProductId] = useState("");
  const [inventory, setInventory] = useState<InventoryRecord | null>(null);
  const [stock, setStock] = useState("0");
  const [threshold, setThreshold] = useState("5");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const command = useCommand();
  const id = productId.trim();
  return <div className="stack">
    <section className="panel stack"><h2>Inventory</h2><p className="muted">Use a product ID from the catalog. Stock adjustments are signed whole numbers; reserved stock remains protected by the server.</p>
      <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); void command.run(async () => setInventory(await client.request<InventoryRecord>(`/inventory/products/${encodeURIComponent(id)}`)), "Inventory loaded."); }}>
        <Field id="inventory-product-id" label="Inventory product ID"><input disabled={command.busy} id="inventory-product-id" required value={productId} onChange={(event) => { setProductId(event.target.value); setInventory(null); }} /></Field><button className="button secondary" disabled={command.busy || !id}>Look up inventory</button>
      </form>
      {inventory && <dl className="summary-list"><div><dt>Stock</dt><dd>{inventory.stock}</dd></div><div><dt>Reserved</dt><dd>{inventory.reservedStock}</dd></div><div><dt>Available</dt><dd>{inventory.stock - inventory.reservedStock}</dd></div><div><dt>Low stock threshold</dt><dd>{inventory.lowStockThreshold}</dd></div></dl>}
      <Feedback command={command} />
    </section>
    <div className="form-grid">
      <section className="panel stack"><h2>Create inventory</h2><p className="muted">For a product without an inventory record.</p><form className="stack" onSubmit={(event) => { event.preventDefault(); void command.run(async () => setInventory(await client.request<InventoryRecord>("/inventory", { method: "POST", body: { productId: id, stock: Number(stock), lowStockThreshold: Number(threshold) } })), "Inventory created."); }}>
        <Field id="inventory-initial-stock" label="Initial stock"><input disabled={command.busy} id="inventory-initial-stock" type="number" step="1" min="0" required value={stock} onChange={(event) => setStock(event.target.value)} /></Field>
        <Field id="inventory-threshold" label="Low stock threshold"><input disabled={command.busy} id="inventory-threshold" type="number" step="1" min="0" required value={threshold} onChange={(event) => setThreshold(event.target.value)} /></Field>
        <button className="button primary" disabled={command.busy || !id}>Create inventory</button>
      </form></section>
      <section className="panel stack"><h2>Adjust stock</h2><form className="stack" onSubmit={(event) => { event.preventDefault(); void command.run(async () => { if (!Number.isInteger(Number(quantity)) || Number(quantity) === 0) throw new Error("Enter a non-zero whole-number adjustment."); setInventory(await client.request<InventoryRecord>(`/inventory/products/${encodeURIComponent(id)}/adjust`, { method: "POST", body: { quantity: Number(quantity), reason: reason.trim() } })); setQuantity(""); setReason(""); }, "Stock adjusted."); }}>
        <Field id="inventory-adjustment" label="Stock adjustment (+ or −)"><input disabled={command.busy} id="inventory-adjustment" type="number" step="1" required placeholder="For example, 10 or -2" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></Field>
        <Field id="inventory-reason" label="Adjustment reason"><input disabled={command.busy} id="inventory-reason" required value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        <button className="button primary" disabled={command.busy || !id}>Apply adjustment</button>
      </form></section>
    </div>
  </div>;
}

function OwnershipNote() {
  return <p className="muted">Use the ID shared by the customer. Customer records have private read access, so a lookup can return Forbidden even for an admin. You can still run an authorized admin action below; its response shows the updated record.</p>;
}

function AdminOrders({ client }: { client: Client }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [filters, setFilters] = useState({ search: "", status: "" });
  const query = new URLSearchParams({ page: String(page) });
  if (filters.search) query.set("search", filters.search);
  if (filters.status) query.set("status", filters.status);
  const orders = useResource(() => client.request<AdminOrderPage>(`/order/admin/orders?${query}`), [client, query.toString()]);
  if (selected) return <AdminOrderDetail key={selected} client={client} id={selected} back={() => {
    setSelected(null);
    orders.reload();
  }} />;

  return <section className="panel stack" aria-labelledby="admin-orders-heading">
    <div className="inline-actions"><h2 id="admin-orders-heading">Orders</h2><button className="button secondary" disabled={orders.loading} onClick={orders.reload}>Refresh orders</button></div>
    <form className="inline-actions" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setPage(1);
      setFilters({ search: String(data.get("search")).trim(), status: String(data.get("status")) });
    }}>
      <Field id="admin-order-search" label="Order ID or prefix">
        <input id="admin-order-search" name="search" type="search" maxLength={128} pattern="[a-zA-Z0-9\-]+" defaultValue={filters.search} />
      </Field>
      <Field id="admin-order-status-filter" label="Order status">
        <select id="admin-order-status-filter" name="status" defaultValue={filters.status}>
          <option value="">All statuses</option>
          <option value="PENDING">Pending</option><option value="CONFIRMED">Confirmed</option>
          <option value="PROCESSING">Processing</option><option value="SHIPPED">Shipped</option>
          <option value="DELIVERED">Delivered</option><option value="CANCELLED">Cancelled</option>
        </select>
      </Field>
      <button className="button secondary" type="submit">Apply filters</button>
    </form>
    <ResourceState {...orders} retry={orders.reload} />
    {orders.data && <>
      {!orders.data.items.length && <p>No orders match these filters.</p>}
      {orders.data.items.map((order) => (
        <article className="panel" key={order.id}>
          <div className="order-row">
            <div><strong>Order {order.id.slice(0, 8)}</strong><p className="muted">{new Date(order.createdAt).toLocaleDateString()}</p><small className="reference-id">{order.id}</small></div>
            <RecordStatus status={order.status} />
            <strong>{formatMoney(order.totalAmount)}</strong>
            <button className="button secondary" aria-label={`View order ${order.id}`} onClick={() => setSelected(order.id)}>View order</button>
          </div>
        </article>
      ))}
      {(page > 1 || orders.data.hasNextPage) && <nav className="pagination" aria-label="Admin order pages">
        <button className="button secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span>
        <button className="button secondary" disabled={!orders.data.hasNextPage} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
    </>}
  </section>;
}

function AdminOrderDetail({ client, id, back }: { client: Client; id: string; back: () => void }) {
  const orderPath = `/order/admin/orders/${encodeURIComponent(id)}`;
  const order = useResource(() => client.request<AdminOrder>(orderPath), [client, id]);
  const payment = useResource(() => client.request<{ payment: PaymentRecord | null }>(`/payment/admin/orders/${encodeURIComponent(id)}/payment`), [client, id]);
  const shipping = useResource(() => client.request<{ shipment: ShipmentRecord | null }>(`/shipping/admin/orders/${encodeURIComponent(id)}/shipment`), [client, id]);
  const command = useCommand();
  const [tracking, setTracking] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const detail = order.data;
  const record = payment.data?.payment;
  const shipment = shipping.data?.shipment;
  const status = detail?.status;
  const loading = order.loading || payment.loading || shipping.loading;
  const busy = command.busy || loading;

  function refresh() { order.reload(); payment.reload(); shipping.reload(); }

  async function run(path: string, message: string, options: Parameters<Client["request"]>[1] = { method: "PATCH" }) {
    await command.run(async () => { await client.request(path, options); }, message);
    refresh();
  }

  function paymentAction(record: PaymentRecord, action: "confirm" | "fail" | "refund") {
    void run(`/payment/payments/${encodeURIComponent(record.id)}/${action}`, "Payment command completed. Check the updated status.");
  }

  function orderAction(action: "process" | "ship" | "deliver") {
    void run(`/order/orders/${encodeURIComponent(id)}/${action}`, "Order updated.");
  }

  function shipmentAction(record: ShipmentRecord, status: "SHIPPED" | "DELIVERED" | "CANCELLED", trackingNumber?: string) {
    void run(`/shipping/shipments/${encodeURIComponent(record.id)}/status`, "Shipment updated.", {
      method: "PATCH", body: { status, ...(trackingNumber ? { trackingNumber } : {}) },
    });
  }

  const createShipment = status === "CONFIRMED" && !detail?.pendingStatus && shipping.data?.shipment === null;
  const processOrder = status === "CONFIRMED" && (
    detail?.pendingStatus === "PROCESSING" || (!detail?.pendingStatus && shipment && shipment.status !== "CANCELLED")
  );
  const markShipped = status === "PROCESSING" && (shipment?.status === "SHIPPED" || shipment?.status === "DELIVERED");
  const markDelivered = status === "SHIPPED" && shipment?.status === "DELIVERED";
  const dispatch = (status === "PROCESSING" || status === "SHIPPED" || status === "DELIVERED") &&
    (shipment?.status === "PENDING" || shipment?.status === "PROCESSING");
  const manualPayment = status === "PENDING" && !detail?.eventDriven && !detail?.pendingStatus;

  return <section className="stack" aria-labelledby="admin-order-detail-heading">
    <div className="inline-actions">
      <button className="button secondary" onClick={back} disabled={command.busy}>Back to orders</button>
      <button className="button secondary" onClick={refresh} disabled={busy}>Refresh details</button>
    </div>
    <div className="page-heading">
      <div><h2 id="admin-order-detail-heading" ref={heading} tabIndex={-1}>Order {id.slice(0, 8)}</h2><p className="reference-id">Order ID <code>{id}</code></p></div>
      {detail && <div className="inline-actions"><RecordStatus status={detail.status} /><strong>{formatMoney(detail.totalAmount)}</strong></div>}
    </div>
    <Feedback command={command} />
    <ResourceState {...order} retry={order.reload} />
    {detail && <>
      <div className="form-grid">
        <section className="panel stack"><h3>Items</h3>
          {detail.items.map((item) => <div className="summary-row" key={item.id}>
            <span>{item.productName} · {item.quantity} × {formatMoney(item.unitPrice)}</span><strong>{formatMoney(item.subtotal)}</strong>
          </div>)}
        </section>
        <section className="panel stack"><h3>Delivery details</h3>
          {detail.delivery ? <address>
            {detail.delivery.recipientName}<br />{detail.delivery.addressLine1}<br />
            {detail.delivery.addressLine2 && <>{detail.delivery.addressLine2}<br /></>}
            {[detail.delivery.city, detail.delivery.region, detail.delivery.postalCode].filter(Boolean).join(", ")}<br />
            {detail.delivery.countryCode}<br />{detail.delivery.contactPhone}
          </address> : <p>Delivery details are unavailable.</p>}
        </section>
      </div>

      <section className="panel stack"><h3>Payment</h3>
        <ResourceState {...payment} retry={payment.reload} />
        {payment.data && !record && <p>No simulated payment has been created for this order.</p>}
        {record && <>
          <div className="inline-actions"><RecordStatus status={record.status} /><strong>{formatMoney(record.amount)}</strong>
            <span className="reference-id">Payment ID <code>{record.id}</code></span>
          </div>
          <div className="inline-actions">
            {manualPayment && !record.orderConfirmedAt && canRunPayment("confirm", record) &&
              <button className="button primary" disabled={busy} onClick={() => paymentAction(record, "confirm")}>Confirm simulated payment</button>}
            {manualPayment && record.status === "PENDING" && canRunPayment("fail", record) &&
              <button className="button secondary" disabled={busy} onClick={() => paymentAction(record, "fail")}>Fail pending simulated payment</button>}
            {record.status === "SUCCEEDED" && canRunPayment("refund", record) &&
              <button className="button secondary" disabled={busy} onClick={() => paymentAction(record, "refund")}>Refund simulated payment</button>}
          </div>
        </>}
      </section>

      <section className="panel stack"><h3>Order fulfillment</h3>
        {detail.pendingStatus && <p>Order update in progress: {detail.pendingStatus}.</p>}
        {status === "PENDING" && !detail.pendingStatus && <p>Fulfillment starts after the order is confirmed.</p>}
        {createShipment && <p>Create the shipment before processing the order.</p>}
        {processOrder && <button className="button primary" disabled={busy} onClick={() => orderAction("process")}>Process order</button>}
        {markShipped && <button className="button primary" disabled={busy} onClick={() => orderAction("ship")}>Mark order shipped</button>}
        {markDelivered && <button className="button primary" disabled={busy} onClick={() => orderAction("deliver")}>Mark order delivered</button>}
        {dispatch && <p>Dispatch the shipment before marking the order shipped.</p>}
      </section>

      <section className="panel stack"><h3>Shipment</h3>
        <ResourceState {...shipping} retry={shipping.reload} />
        {shipping.data?.shipment === null && <p>No shipment has been created.</p>}
        {createShipment && <button className="button primary" disabled={busy} onClick={() => void run("/shipping/shipments", "Shipment created.", { method: "POST", body: { orderId: id } })}>Create shipment</button>}
        {shipment && <>
          <div className="inline-actions"><RecordStatus status={shipment.status} /><span className="reference-id">Shipment ID <code>{shipment.id}</code></span></div>
          {shipment.trackingNumber && <p>Tracking number <strong>{shipment.trackingNumber}</strong></p>}
          {dispatch && <form className="inline-actions" onSubmit={(event) => {
            event.preventDefault();
            const number = shipment.trackingNumber ?? tracking.trim();
            if (number) shipmentAction(shipment, "SHIPPED", number);
          }}>
            {!shipment.trackingNumber && <Field id="order-shipment-tracking" label="Tracking number">
              <input id="order-shipment-tracking" value={tracking} maxLength={128} required disabled={busy} onChange={(event) => setTracking(event.target.value)} />
            </Field>}
            <button className="button primary" disabled={busy || !(shipment.trackingNumber ?? tracking.trim())}>Dispatch shipment</button>
          </form>}
          {(status === "SHIPPED" || status === "DELIVERED") && shipment.status === "SHIPPED" &&
            <button className="button primary" disabled={busy} onClick={() => shipmentAction(shipment, "DELIVERED")}>Mark shipment delivered</button>}
          {status === "CANCELLED" && canRunShipment("CANCELLED", shipment) &&
            <button className="button secondary" disabled={busy} onClick={() => shipmentAction(shipment, "CANCELLED")}>Cancel shipment</button>}
        </>}
      </section>
    </>}
  </section>;
}

function OrderAdmin({ client }: { client: Client }) {
  const [id, setId] = useState("");
  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [action, setAction] = useState("process");
  const command = useCommand();
  function acceptOrder(result: OrderRecord) {
    setOrder(result);
    setAction(result.status === "PROCESSING" ? "ship" : result.status === "SHIPPED" ? "deliver" : "process");
  }
  return <section className="panel stack"><h2>Orders</h2><OwnershipNote />
    <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); void command.run(async () => acceptOrder(await client.request<OrderRecord>(`/order/orders/${encodeURIComponent(id.trim())}`)), "Order loaded."); }}>
      <Field id="admin-order-id" label="Order ID"><input disabled={command.busy} id="admin-order-id" required value={id} onChange={(event) => { setId(event.target.value); setOrder(null); setAction("process"); }} /></Field><button className="button secondary" disabled={command.busy || !id.trim()}>Look up order</button>
    </form>
    {order && <div className="stack"><p><strong>Order {order.id}</strong> <RecordStatus status={order.status} /></p><p>Total: {formatMoney(order.totalAmount)}</p></div>}
    <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); if (order && order.status !== orderActionStates[action]) return; void command.run(async () => acceptOrder(await client.request<OrderRecord>(`/order/orders/${encodeURIComponent(id.trim())}/${action}`, { method: "PATCH" })), "Order updated."); }}>
      <Field id="admin-order-action" label="Order action"><select disabled={command.busy} id="admin-order-action" value={action} onChange={(event) => setAction(event.target.value)}><option value="process" disabled={Boolean(order && order.status !== "CONFIRMED")}>Process confirmed order</option><option value="ship" disabled={Boolean(order && order.status !== "PROCESSING")}>Mark processing order shipped</option><option value="deliver" disabled={Boolean(order && order.status !== "SHIPPED")}>Mark shipped order delivered</option></select></Field><button className="button primary" disabled={command.busy || !id.trim() || Boolean(order && order.status !== orderActionStates[action])}>Update order</button>
    </form><Feedback command={command} />
  </section>;
}

function PaymentAdmin({ client }: { client: Client }) {
  const [id, setId] = useState("");
  const [payment, setPayment] = useState<PaymentRecord | null>(null);
  const [action, setAction] = useState("confirm");
  const command = useCommand();
  function acceptPayment(result: PaymentRecord) {
    setPayment(result);
    setAction(result.pendingOperation === "REFUNDED" ? "refund" : result.pendingOperation === "FAILED" ? "fail" : result.pendingOperation === "SUCCEEDED" ? "confirm" : result.status === "REFUNDED" ? "refund" : result.status === "FAILED" ? "fail" : result.status === "SUCCEEDED" && result.orderConfirmedAt ? "refund" : "confirm");
  }
  return <section className="panel stack"><h2>Simulated payments</h2><p>No real money is charged. Confirming a successful simulated payment also requests order confirmation.</p><OwnershipNote />
    <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); void command.run(async () => acceptPayment(await client.request<PaymentRecord>(`/payment/payments/${encodeURIComponent(id.trim())}`)), "Payment loaded."); }}>
      <Field id="admin-payment-id" label="Payment ID"><input disabled={command.busy} id="admin-payment-id" required value={id} onChange={(event) => { setId(event.target.value); setPayment(null); setAction("confirm"); }} /></Field><button className="button secondary" disabled={command.busy || !id.trim()}>Look up payment</button>
    </form>
    {payment && <div className="stack"><p><strong>Payment {payment.id}</strong> <RecordStatus status={payment.status} /></p><p>Order: <code>{payment.orderId}</code> · Amount: {formatMoney(payment.amount)}</p>{payment.status === "SUCCEEDED" && !payment.orderConfirmedAt && <p className="error-message">Payment succeeded, but order confirmation still needs reconciliation. Repeat the confirm command for this same payment.</p>}{payment.pendingOperation && <p>Pending action: {payment.pendingOperation}. Complete the same action before choosing another one.</p>}</div>}
    <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); if (!canRunPayment(action, payment)) return; void command.run(async () => acceptPayment(await client.request<PaymentRecord>(`/payment/payments/${encodeURIComponent(id.trim())}/${action}`, { method: "PATCH" })), "Payment command completed. Check the returned status below; a simulated provider can decline confirmation."); }}>
      <Field id="admin-payment-action" label="Payment action"><select disabled={command.busy} id="admin-payment-action" value={action} onChange={(event) => setAction(event.target.value)}><option value="confirm" disabled={!canRunPayment("confirm", payment)}>Confirm simulated payment</option><option value="fail" disabled={!canRunPayment("fail", payment)}>Fail pending simulated payment</option><option value="refund" disabled={!canRunPayment("refund", payment)}>Refund successful simulated payment</option></select></Field><button className="button primary" disabled={command.busy || !id.trim() || !canRunPayment(action, payment)}>Run payment action</button>
    </form><Feedback command={command} />
  </section>;
}

function ShippingAdmin({ client }: { client: Client }) {
  const [orderId, setOrderId] = useState("");
  const [shipmentId, setShipmentId] = useState("");
  const [shipment, setShipment] = useState<ShipmentRecord | null>(null);
  const [status, setStatus] = useState("SHIPPED");
  const [trackingNumber, setTrackingNumber] = useState("");
  const command = useCommand();
  function acceptShipment(result: ShipmentRecord) {
    setShipment(result); setShipmentId(result.id); setTrackingNumber(result.trackingNumber ?? "");
    setStatus(["SHIPPED", "DELIVERED"].includes(result.status) ? "DELIVERED" : "SHIPPED");
  }
  return <section className="panel stack"><h2>Shipments</h2><p className="muted">Create the shipment while its order is CONFIRMED. The server copies the customer's delivery address and creates a PROCESSING shipment. Process the order before dispatching.</p>
    <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); void command.run(async () => acceptShipment(await client.request<ShipmentRecord>("/shipping/shipments", { method: "POST", body: { orderId: orderId.trim() } })), "Shipment created, or its existing shipment returned."); }}>
      <Field id="shipment-order-id" label="Confirmed order ID"><input disabled={command.busy} id="shipment-order-id" required value={orderId} onChange={(event) => setOrderId(event.target.value)} /></Field><button className="button primary" disabled={command.busy || !orderId.trim()}>Create shipment</button>
    </form>
    <form className="inline-actions" onSubmit={(event) => { event.preventDefault(); void command.run(async () => acceptShipment(await client.request<ShipmentRecord>(`/shipping/admin/shipments/${encodeURIComponent(shipmentId.trim())}`)), "Shipment loaded."); }}>
      <Field id="admin-shipment-id" label="Shipment ID"><input disabled={command.busy} id="admin-shipment-id" required value={shipmentId} onChange={(event) => { setShipmentId(event.target.value); setShipment(null); setTrackingNumber(""); setStatus("SHIPPED"); }} /></Field><button className="button secondary" disabled={command.busy || !shipmentId.trim()}>Look up shipment</button>
    </form>
    {shipment && <div className="stack"><p><strong>Shipment {shipment.id}</strong> <RecordStatus status={shipment.status} /></p><p>Order: <code>{shipment.orderId}</code></p>{shipment.trackingNumber && <p>Tracking: <strong>{shipment.trackingNumber}</strong></p>}{shipment.recipientName && <p>{shipment.recipientName} · {shipment.city}, {shipment.country}</p>}</div>}
    <form className="form-grid" onSubmit={(event) => { event.preventDefault(); if (!canRunShipment(status, shipment)) return; void command.run(async () => acceptShipment(await client.request<ShipmentRecord>(`/shipping/shipments/${encodeURIComponent(shipmentId.trim())}/status`, { method: "PATCH", body: { status, ...(status === "SHIPPED" ? { trackingNumber: trackingNumber.trim() } : {}) } })), "Shipment updated. Keep the order's shipping status in sync using the order actions."); }}>
      <Field id="admin-shipment-status" label="Shipment status"><select disabled={command.busy} id="admin-shipment-status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="SHIPPED" disabled={!canRunShipment("SHIPPED", shipment)}>Dispatch processing shipment</option><option value="DELIVERED" disabled={!canRunShipment("DELIVERED", shipment)}>Deliver shipped shipment</option><option value="CANCELLED" disabled={!canRunShipment("CANCELLED", shipment)}>Cancel undispatched shipment</option></select></Field>
      {status === "SHIPPED" && <Field id="admin-shipment-tracking" label="Tracking number"><input disabled={command.busy} readOnly={Boolean(shipment?.trackingNumber)} id="admin-shipment-tracking" required maxLength={128} value={trackingNumber} onChange={(event) => setTrackingNumber(event.target.value)} /></Field>}
      <button className="button primary" disabled={command.busy || !shipmentId.trim() || !canRunShipment(status, shipment)}>Update shipment</button>
    </form><Feedback command={command} />
  </section>;
}

export default function Admin({ client }: { client: Client }) {
  const [tab, setTab] = useState<"catalog" | "inventory" | "orders" | "fulfillment">("catalog");
  return <div className="stack admin-area">
    <div className="page-heading"><p className="eyebrow">STORE OPERATIONS</p><h1>Admin workspace</h1><p className="muted">Manage the catalog, stock, and each step of a customer order.</p></div>
    <nav className="admin-tabs inline-actions" aria-label="Admin sections">{(["catalog", "inventory", "orders", "fulfillment"] as const).map((item) => <button key={item} className={`button ${tab === item ? "primary" : "secondary"}`} aria-pressed={tab === item} onClick={() => setTab(item)}>{item === "catalog" ? "Catalog" : item === "inventory" ? "Inventory" : item === "orders" ? "Orders" : "Payments & fulfillment"}</button>)}</nav>
    {tab === "catalog" && <CatalogAdmin client={client} />}
    {tab === "inventory" && <InventoryAdmin client={client} />}
    {tab === "orders" && <AdminOrders client={client} />}
    {tab === "fulfillment" && <div className="stack"><section className="panel stack"><h2>Fulfillment sequence</h2><ol><li>Confirm the customer's simulated payment. Its order becomes CONFIRMED.</li><li>Create the shipment while the order is CONFIRMED.</li><li>Process the order to consume its stock reservation.</li><li>Dispatch the shipment with tracking, then mark the order shipped.</li><li>When delivered, update both the shipment and the order.</li></ol><p className="muted">Each command is checked by the server. The order and shipment have separate status records.</p></section><PaymentAdmin client={client} /><OrderAdmin client={client} /><ShippingAdmin client={client} /></div>}
  </div>;
}
