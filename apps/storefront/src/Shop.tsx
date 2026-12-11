import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiClient } from "./api";
import Icon from "./Icon";
import { Link, navigate } from "./navigation";
import { dataOf, formatMoney, productImage } from "./types";
import type { Product, ProductPage, Taxonomy } from "./types";
import { Empty, ResourceState, useResource } from "./ui";

const categoryArtwork = [
  ["strength-equipment", "/images/dumbbells.svg"],
  ["mobility-recovery", "/images/mat.svg"],
  ["cardio-conditioning", "/images/bands.svg"],
  ["gym-accessories", "/images/bottle.svg"],
  ["training-apparel", "/images/mat.svg"],
  ["sports-nutrition", "/images/bottle.svg"],
] as const;
const sortLabels = { newest: "Newest arrivals", oldest: "Oldest arrivals", price_asc: "Price: low to high", price_desc: "Price: high to low" };

function Image({ images, name }: { images: string[]; name: string }) {
  return <img src={productImage(images)} alt={name} loading="lazy" onError={(event) => { if (!event.currentTarget.src.endsWith("/images/dumbbells.svg")) event.currentTarget.src = "/images/dumbbells.svg"; }} />;
}

export function Shop({ client, location, add, busy }: { client: ApiClient; location: string; add: (product: Product) => void; busy: boolean }) {
  const url = new URL(location, "http://store.local");
  const home = url.pathname === "/";
  const search = url.searchParams.get("search") ?? "";
  const categoryId = url.searchParams.get("categoryId") ?? "";
  const brandId = url.searchParams.get("brandId") ?? "";
  const sortParam = url.searchParams.get("sort") ?? "";
  const sort = Object.hasOwn(sortLabels, sortParam) ? sortParam as keyof typeof sortLabels : "newest";
  const pageParam = Number(url.searchParams.get("page"));
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? Math.min(pageParam, 1000000) : 1;
  const [query, setQuery] = useState(search);
  const searchInput = useRef<HTMLInputElement>(null);
  const productsHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => setQuery(search), [search]);
  const catalog = useResource(() => client.request<ProductPage>(`/catalog/storefront/products?${new URLSearchParams({ page: String(page), limit: "12", search, categoryId, brandId, sort })}`, { auth: false }), [client, page, search, categoryId, brandId, sort]);
  const taxonomies = useResource(async () => {
    const [categories, brands] = await Promise.all([client.request<{ data: Taxonomy[] }>("/catalog/storefront/categories", { auth: false }), client.request<{ data: Taxonomy[] }>("/catalog/storefront/brands", { auth: false })]);
    return { categories: dataOf(categories), brands: dataOf(brands) };
  }, [client]);
  const categories = taxonomies.data?.categories ?? [];
  const featured = categoryArtwork.flatMap(([slug]) => categories.filter((category) => category.slug === slug));
  const homeCategories = [...featured, ...categories.filter((category) => !featured.includes(category))];
  const chips = [
    { key: "search", label: search && `Search: ${search}` },
    { key: "categoryId", label: categoryId && `Category: ${categories.find((item) => item.id === categoryId)?.name ?? "Selected category"}` },
    { key: "brandId", label: brandId && `Brand: ${taxonomies.data?.brands.find((item) => item.id === brandId)?.name ?? "Selected brand"}` },
    { key: "sort", label: sort !== "newest" && `Sort: ${sortLabels[sort]}` },
  ].filter(({ label }) => label);
  function filter(changes: Record<string, string>) {
    const params = new URLSearchParams(url.searchParams);
    params.delete("page");
    for (const [key, value] of Object.entries(changes)) if (value) params.set(key, value); else params.delete(key);
    navigate(`/shop${params.size ? `?${params}` : ""}`, false, home);
    if ("page" in changes) productsHeading.current?.focus();
  }
  function submit(event: FormEvent) { event.preventDefault(); filter({ search: query.trim() }); }
  return <>
    {home && <>
      <section className="hero" aria-labelledby="hero-title">
        <img className="hero-image" src="/images/hero-gym.jpg" alt="" fetchPriority="high" />
        <div className="hero-shade" />
        <div className="container hero-inner"><div className="hero-copy">
          <h1 id="hero-title">SHOW UP.<br />GET STRONGER.</h1>
          <div className="hero-actions"><Link className="button primary" href="/shop">Shop equipment</Link></div>
        </div></div>
      </section>
      <section className="container section categories-section" id="categories" aria-labelledby="categories-title">
        <div className="section-heading"><h2 id="categories-title">Shop by category</h2><Link className="text-link" href="/shop">Explore all equipment</Link></div>
        <ResourceState {...taxonomies} retry={taxonomies.reload} />
        {homeCategories.length > 0 && <div className="category-grid">{homeCategories.map((category) =>
          <Link key={category.id} href={`/shop?categoryId=${encodeURIComponent(category.id)}`} className="category-card">
            <img src={categoryArtwork.find(([slug]) => slug === category.slug)?.[1] ?? "/images/dumbbells.svg"} alt="" width="240" height="160" />
            <span><strong>{category.name}</strong></span>
            <span className="category-plus" aria-hidden="true"><Icon name="plus" size={18} /></span>
          </Link>
        )}</div>}
      </section>
    </>}
    <section className="container section products-section" aria-labelledby="products-title"><div className="section-heading"><div><p className="eyebrow">THE EVERYDAY LINEUP</p><h2 id="products-title" ref={productsHeading} tabIndex={-1}>{home ? "Small upgrades. Stronger sessions." : "Find your next essential."}</h2></div>{catalog.data && <span className="section-note">{catalog.data.pagination.totals} products</span>}</div>
      <form className="catalog-search" role="search" onSubmit={submit}><label className="sr-only" htmlFor="catalog-query">Search gear</label><input ref={searchInput} id="catalog-query" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search equipment" maxLength={200} /><button className="button primary" type="submit"><Icon name="search" size={18} /> Search</button></form>
      <div className="catalog-filters">
        <div><label htmlFor="catalog-category">Category</label><select id="catalog-category" value={categoryId} onChange={(event) => filter({ categoryId: event.target.value })}>
          <option value="">All equipment</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></div>
        <div><label htmlFor="catalog-brand">Brand</label><select id="catalog-brand" value={brandId} onChange={(event) => filter({ brandId: event.target.value })}>
          <option value="">All brands</option>{taxonomies.data?.brands.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></div>
        <div><label htmlFor="catalog-sort">Sort by</label><select id="catalog-sort" value={sort} onChange={(event) => filter({ sort: event.target.value })}>
          {Object.entries(sortLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></div>
      </div>
      {chips.length > 0 && <div className="filter-chips" role="group" aria-label="Applied filters">
        {chips.map(({ key, label }) => <button key={key} type="button" className="filter-chip" aria-label={`Remove ${label}`} onClick={() => { filter({ [key]: "" }); searchInput.current?.focus(); }}>
          {label}<Icon name="close" size={16} />
        </button>)}
        <Link className="text-link" href="/shop" onClick={() => searchInput.current?.focus({ preventScroll: true })}>Clear filters</Link>
      </div>}
      {!home && taxonomies.error && <p className="muted">Categories and brands could not load. <button className="text-link" onClick={taxonomies.reload}>Try again</button></p>}
      <ResourceState {...catalog} retry={catalog.reload} />
      {catalog.data && <><div className="product-grid" aria-live="polite">{catalog.data.data.map((product) => <article className="product-card" key={product.id}><Link className="product-image-button" href={`/products/${encodeURIComponent(product.id)}`} aria-label={`View ${product.name}`}><Image images={product.images} name={product.name} /><span className="quick-view">Explore equipment</span></Link><div className="product-content"><p className="product-category">{product.category?.name ?? "Equipment"}</p><h3><Link href={`/products/${encodeURIComponent(product.id)}`}>{product.name}</Link></h3><p className="product-detail">{product.brand?.name}</p><div className="product-bottom"><div className="price"><strong>{formatMoney(product.price)}</strong></div><button className="add-button" disabled={busy} onClick={() => add(product)} aria-label={`Add ${product.name} to bag`}><Icon name="plus" size={19} /><span>Add to bag</span></button></div></div></article>)}</div>{catalog.data.data.length === 0 && <Empty title="No gear found this time."><p>Try another search or explore all our essentials.</p><Link href="/shop" className="button primary">Show all gear</Link></Empty>}<nav className="pagination" aria-label="Product pages"><button className="button secondary" disabled={page <= 1} onClick={() => filter({ page: String(page - 1) })}>Previous</button><span>Page {page} of {Math.max(1, catalog.data.pagination.totalPages)}</span><button className="button secondary" disabled={page >= catalog.data.pagination.totalPages} onClick={() => filter({ page: String(page + 1) })}>Next</button></nav></>}
    </section>
    {home && <section className="container story-section" id="our-story" aria-labelledby="story-title"><div className="story-visual"><img src="/images/hero-gym.jpg" alt="A training space filled with everyday strength equipment" loading="lazy" width="700" height="450" /><span className="story-stamp"><Icon name="dumbbell" size={32} /> Fewer excuses.<br />More possibilities.</span></div><div className="story-copy"><p className="eyebrow">WHY WE SHOW UP</p><h2 id="story-title">Big goals.<br />Everyday beginnings.</h2><p>You don’t need a perfect routine. You need a place to start, the will to keep going, and gear that fits your life.</p><p>Simple, purposeful training essentials. For your first rep, your next stretch, and everything you’re working toward.</p><Link className="button primary" href="/shop">Find your everyday essentials</Link></div></section>}
  </>;
}

export function ProductDetail({ client, id, add, busy }: { client: ApiClient; id: string; add: (product: Product) => void; busy: boolean }) {
  const resource = useResource(async () => dataOf(await client.request<{ data: Product }>(`/catalog/storefront/products/${encodeURIComponent(id)}`, { auth: false })), [client, id]);
  const product = resource.data;
  const variants = product?.variants ?? [];
  const selected = variants.find((variant) => variant.id === product?.id);
  const options = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<{ dimension: "size" | "color"; id: string }>(null);

  useEffect(() => {
    const pending = restoreFocus.current;
    if (pending && pending.id === product?.id) {
      options.current?.querySelector<HTMLButtonElement>(`[data-option="${pending.dimension}"][aria-pressed="true"]`)?.focus();
      restoreFocus.current = null;
    }
  }, [product?.id]);

  return <section className="container page-section product-detail-section">
    <Link className="text-link back-link" href="/shop">← All equipment</Link>
    <ResourceState {...resource} retry={resource.reload} />
    {product && <div className="product-detail-layout">
      <div className="product-detail-photo"><Image images={product.images} name={product.name} /></div>
      <div className="product-detail-copy">
        <p className="eyebrow">{product.category?.name}</p>
        <h1>{product.name}</h1>
        <p className="muted">{product.brand?.name} · SKU {product.sku}</p>
        {selected && <div className="product-options" ref={options}>
          {(["size", "color"] as const).map((dimension) => {
            const values = [...new Set(variants.map((variant) => variant[dimension]))];
            if (!values.some(Boolean)) return null;
            const other = dimension === "size" ? "color" : "size";
            const label = dimension === "size" ? "Size" : "Color";
            return <fieldset key={dimension} className="variant-options">
              <legend>{label}: <strong>{selected[dimension] || "Not specified"}</strong></legend>
              <div className="inline-actions">{values.map((value) => {
                const matches = variants.filter((variant) => variant[dimension] === value);
                const target = matches.find((variant) => variant[other] === selected[other]) ?? matches[0];
                const pressed = selected[dimension] === value;
                return <button key={value} type="button" data-option={dimension} className="button secondary variant-option"
                  aria-pressed={pressed}
                  onClick={() => {
                    if (pressed) return;
                    restoreFocus.current = { dimension, id: target.id };
                    navigate(`/products/${encodeURIComponent(target.id)}`);
                  }}>{value || "Not specified"}</button>;
              })}</div>
            </fieldset>;
          })}
        </div>}
        <div className="purchase-bar">
          <p className="detail-price">{formatMoney(product.price)}</p>
          <button className="button primary" disabled={busy} onClick={() => add(product)}><Icon name="bag" size={20} />{busy ? "Adding…" : "Add to bag"}</button>
        </div>
        <p className="product-description">{product.description}</p>
        <p className="muted">Availability and the final total are checked when you place your order.</p>
      </div>
    </div>}
  </section>;
}
