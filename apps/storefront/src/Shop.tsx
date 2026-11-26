import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ApiClient } from "./api";
import Icon from "./Icon";
import { Link, navigate } from "./navigation";
import { dataOf, formatMoney, productImage } from "./types";
import type { Product, ProductPage, Taxonomy } from "./types";
import { Empty, ResourceState, useResource } from "./ui";

function Image({ images, name }: { images: string[]; name: string }) {
  return <img src={productImage(images)} alt={name} loading="lazy" onError={(event) => { if (!event.currentTarget.src.endsWith("/images/dumbbells.svg")) event.currentTarget.src = "/images/dumbbells.svg"; }} />;
}

export function Shop({ client, location, add, busy }: { client: ApiClient; location: string; add: (id: string) => void; busy: boolean }) {
  const url = new URL(location, "http://store.local");
  const home = url.pathname === "/";
  const search = url.searchParams.get("search") ?? "";
  const categoryId = url.searchParams.get("categoryId") ?? "";
  const brandId = url.searchParams.get("brandId") ?? "";
  const sort = ["newest", "oldest", "price_asc", "price_desc"].includes(url.searchParams.get("sort") ?? "") ? url.searchParams.get("sort")! : "newest";
  const page = Math.max(1, Math.min(1000000, Number(url.searchParams.get("page")) || 1));
  const [query, setQuery] = useState(search);
  useEffect(() => setQuery(search), [search]);
  const catalog = useResource(() => client.request<ProductPage>(`/catalog/storefront/products?${new URLSearchParams({ page: String(page), limit: "12", search, categoryId, brandId, sort })}`, { auth: false }), [client, page, search, categoryId, brandId, sort]);
  const taxonomies = useResource(async () => {
    const [categories, brands] = await Promise.all([client.request<{ data: Taxonomy[] }>("/catalog/storefront/categories", { auth: false }), client.request<{ data: Taxonomy[] }>("/catalog/storefront/brands", { auth: false })]);
    return { categories: dataOf(categories), brands: dataOf(brands) };
  }, [client]);
  function filter(changes: Record<string, string>) {
    const params = new URLSearchParams(url.searchParams);
    params.delete("page");
    for (const [key, value] of Object.entries(changes)) if (value) params.set(key, value); else params.delete(key);
    navigate(`/shop${params.size ? `?${params}` : ""}`);
  }
  function submit(event: FormEvent) { event.preventDefault(); filter({ search: query.trim() }); }
  return <>
    {home && <>
      <section className="hero" aria-labelledby="hero-title"><img className="hero-image" src="/images/hero-gym.jpg" alt="Dumbbells lined up in a sunlit training studio" fetchPriority="high" /><div className="hero-shade" /><div className="container hero-inner"><div className="hero-copy"><p className="eyebrow hero-eyebrow"><span /> MADE FOR YOUR NEXT REP</p><h1 id="hero-title">SHOW UP.<br />GET STRONGER.</h1><p>Good gear. Real progress.<br />Training essentials for wherever you move.</p><div className="hero-actions"><Link className="button primary" href="/shop">Shop equipment</Link><a className="button hero-secondary" href="#categories">Find your fit</a></div><div className="hero-footnote"><span className="small-line" /> YOUR PACE. YOUR SPACE. YOUR PROGRESS.</div></div><div className="hero-image-caption"><span>THE EVERYDAY ATHLETE COLLECTION</span><p>Built around your ambition.</p></div></div></section>
      <div className="benefits"><div className="container benefits-inner"><span><Icon name="truck" size={27} /><span><strong>Your gear. Your destination.</strong><small>Delivery details saved with your order.</small></span></span><span><Icon name="shield" size={27} /><span><strong>A little more considered</strong><small>Purposeful equipment for everyday progress.</small></span></span><span><Icon name="dumbbell" size={27} /><span><strong>Make the next rep yours</strong><small>Find your pace. Build your routine.</small></span></span></div></div>
      <section className="container section categories-section" id="categories" aria-labelledby="categories-title"><div className="section-heading"><div><p className="eyebrow">FIND YOUR MOVEMENT</p><h2 id="categories-title">Your training. Your way.</h2></div><Link className="text-link" href="/shop">Explore all equipment</Link></div>{taxonomies.data && <div className="category-grid">{taxonomies.data.categories.slice(0, 4).map((category, index) => <Link key={category.id} href={`/shop?categoryId=${encodeURIComponent(category.id)}`} className={`category-card category-${index}`}><img src={["/images/dumbbells.svg", "/images/mat.svg", "/images/bands.svg", "/images/bottle.svg"][index]} alt="" width="240" height="160" /><span><strong>{category.name}</strong><small>{category.description ?? "Find your next essential"}</small></span><span className="category-plus" aria-hidden="true"><Icon name="plus" size={18} /></span></Link>)}</div>}</section>
    </>}
    <section className="container section products-section" aria-labelledby="products-title"><div className="section-heading"><div><p className="eyebrow">THE EVERYDAY LINEUP</p><h2 id="products-title">{home ? "Small upgrades. Stronger sessions." : "Find your next essential."}</h2></div>{catalog.data && <span className="section-note">{catalog.data.pagination.totals} products</span>}</div>
      <form className="catalog-search" role="search" onSubmit={submit}><label className="sr-only" htmlFor="catalog-query">Search gear</label><input id="catalog-query" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search equipment, brands, or your next goal" maxLength={200} /><button className="button primary" type="submit"><Icon name="search" size={18} /> Search</button></form>
      <div className="catalog-filters"><label>Category<select value={categoryId} onChange={(event) => filter({ categoryId: event.target.value })}><option value="">All equipment</option>{taxonomies.data?.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Brand<select value={brandId} onChange={(event) => filter({ brandId: event.target.value })}><option value="">All brands</option>{taxonomies.data?.brands.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Sort by<select value={sort} onChange={(event) => filter({ sort: event.target.value })}><option value="newest">Newest arrivals</option><option value="oldest">Oldest arrivals</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select></label>{(search || categoryId || brandId) && <Link className="text-link" href="/shop">Clear filters</Link>}</div>
      {taxonomies.error && <p className="muted">Categories and brands could not load. <button className="text-link" onClick={taxonomies.reload}>Try again</button></p>}
      <ResourceState {...catalog} retry={catalog.reload} />
      {catalog.data && <><div className="product-grid" aria-live="polite">{catalog.data.data.map((product) => <article className="product-card" key={product.id}><Link className="product-image-button" href={`/products/${encodeURIComponent(product.id)}`} aria-label={`View ${product.name}`}><Image images={product.images} name={product.name} /><span className="quick-view">Explore equipment</span></Link><div className="product-content"><p className="product-category">{product.category?.name ?? "Equipment"}</p><h3><Link href={`/products/${encodeURIComponent(product.id)}`}>{product.name}</Link></h3><p className="product-detail">{product.brand?.name}</p><div className="product-bottom"><div className="price"><strong>{formatMoney(product.price)}</strong></div><button className="add-button" disabled={busy} onClick={() => add(product.id)} aria-label={`Add ${product.name} to bag`}><Icon name="plus" size={19} /><span>Add to bag</span></button></div></div></article>)}</div>{catalog.data.data.length === 0 && <Empty title="No gear found this time."><p>Try another search or explore all our essentials.</p><Link href="/shop" className="button primary">Show all gear</Link></Empty>}<nav className="pagination" aria-label="Product pages"><button className="button secondary" disabled={page <= 1} onClick={() => filter({ page: String(page - 1) })}>Previous</button><span>Page {page} of {Math.max(1, catalog.data.pagination.totalPages)}</span><button className="button secondary" disabled={page >= catalog.data.pagination.totalPages} onClick={() => filter({ page: String(page + 1) })}>Next</button></nav></>}
    </section>
    {home && <section className="container story-section" id="our-story" aria-labelledby="story-title"><div className="story-visual"><img src="/images/hero-gym.jpg" alt="A training space filled with everyday strength equipment" loading="lazy" width="700" height="450" /><span className="story-stamp"><Icon name="dumbbell" size={32} /> Fewer excuses.<br />More possibilities.</span></div><div className="story-copy"><p className="eyebrow">WHY WE SHOW UP</p><h2 id="story-title">Big goals.<br />Everyday beginnings.</h2><p>You don’t need a perfect routine. You need a place to start, the will to keep going, and gear that fits your life.</p><p>Simple, purposeful training essentials. For your first rep, your next stretch, and everything you’re working toward.</p><Link className="button primary" href="/shop">Find your everyday essentials</Link></div></section>}
  </>;
}

export function ProductDetail({ client, id, add, busy }: { client: ApiClient; id: string; add: (id: string) => void; busy: boolean }) {
  const resource = useResource(async () => dataOf(await client.request<{ data: Product }>(`/catalog/storefront/products/${encodeURIComponent(id)}`, { auth: false })), [client, id]);
  return <section className="container page-section"><Link className="text-link back-link" href="/shop">← All equipment</Link><ResourceState {...resource} retry={resource.reload} />{resource.data && <div className="product-detail-layout"><div className="product-detail-photo"><Image images={resource.data.images} name={resource.data.name} /></div><div className="product-detail-copy"><p className="eyebrow">{resource.data.category?.name}</p><h1>{resource.data.name}</h1><p className="muted">{resource.data.brand?.name} · SKU {resource.data.sku}</p><p className="detail-price">{formatMoney(resource.data.price)}</p><p className="product-description">{resource.data.description}</p>
    {Boolean(resource.data.variants?.length) && <nav aria-label="Product options" className="inline-actions">
      {resource.data.variants?.map((variant) => (
        <Link key={variant.id} href={`/products/${encodeURIComponent(variant.id)}`}
          className={`button ${variant.id === id ? "primary" : "secondary"}`} aria-current={variant.id === id ? "page" : undefined}>
          {[variant.size, variant.color].filter(Boolean).join(" · ")}
        </Link>
      ))}
    </nav>}<button className="button primary" disabled={busy} onClick={() => add(resource.data!.id)}><Icon name="bag" size={20} />{busy ? "Adding…" : "Add to bag"}</button><p className="muted">Availability and the final total are checked when you place your order.</p></div></div>}</section>;
}
