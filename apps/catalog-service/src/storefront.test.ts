import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createGatewaySecretMiddleware, errorHandler } from "@shared/utils";

const database = vi.hoisted(() => ({
  products: vi.fn(), count: vi.fn(), product: vi.fn(), productImage: vi.fn(),
  categories: vi.fn(), category: vi.fn(), brands: vi.fn(), brand: vi.fn(),
}));

vi.mock("./config/db.js", () => ({ default: {
  product: { findMany: database.products, count: database.count, findUnique: database.product },
  productImage: { findUnique: database.productImage },
  category: { findMany: database.categories, findUnique: database.category },
  brand: { findMany: database.brands, findUnique: database.brand },
} }));

const { default: storefrontRoutes } = await import("./routes/storefront.route.js");
const { default: productRoutes } = await import("./routes/products.route.js");
const secret = "storefront-read-test-secret";
const published = { id: "product-1", name: "Training mat", price: "19.99", isPublished: true };
const category = { id: "category-1", name: "Mobility", slug: "mobility" };
const brand = { id: "brand-1", name: "FitSupply", slug: "fitsupply" };

function createApp() {
  const app = express();
  app.use(express.json(), createGatewaySecretMiddleware(secret), storefrontRoutes, productRoutes, errorHandler);
  return app;
}

beforeEach(() => {
  vi.resetAllMocks();
  database.products.mockResolvedValue([published]); database.count.mockResolvedValue(1);
  database.product.mockResolvedValue(published);
  database.categories.mockResolvedValue([category]); database.category.mockResolvedValue(category);
  database.brands.mockResolvedValue([brand]); database.brand.mockResolvedValue(brand);
});

describe("published storefront catalog", () => {
  it("forces published-only data and totals even when a caller requests drafts", async () => {
    const response = await request(createApp())
      .get("/storefront/products?isPublished=false&categoryId=category-1&brandId=brand-1&sort=price_asc&limit=1")
      .set("x-internal-secret", secret).set("x-user-role", "ADMIN").expect(200);
    expect(response.body).toMatchObject({ success: true, data: [published], pagination: { totals: 1, totalPages: 1, limit: 1 } });
    expect(database.products).toHaveBeenCalledWith(expect.objectContaining({
      where: { isPublished: true, categoryId: "category-1", brandId: "brand-1" },
      orderBy: { price: "asc" }, take: 1,
    }));
    expect(database.count).toHaveBeenCalledWith({ where: { isPublished: true, categoryId: "category-1", brandId: "brand-1" } });
  });

  it("parses the protected admin draft filter without treating the string false as true", async () => {
    const draft = { ...published, isPublished: false };
    database.products.mockResolvedValue([draft]);
    const response = await request(createApp()).get("/products?isPublished=false")
      .set("x-internal-secret", secret).expect(200);
    expect(response.body.data).toEqual([draft]);
    expect(database.products).toHaveBeenCalledWith(expect.objectContaining({ where: { isPublished: false } }));
  });

  it("does not reveal an unpublished product even with an admin identity", async () => {
    database.product.mockResolvedValue({ ...published, isPublished: false });
    const response = await request(createApp()).get("/storefront/products/product-1")
      .set("x-internal-secret", secret).set("x-user-role", "ADMIN").expect(404);
    expect(response.body.error).toMatchObject({ code: "NOT_FOUND", message: "Product not found" });
    expect(response.text).not.toContain("Training mat");
  });

  it("returns the same safe error for a nonexistent product", async () => {
    database.product.mockResolvedValue(null);
    const response = await request(createApp()).get("/storefront/products/missing").set("x-internal-secret", secret).expect(404);
    expect(response.body.error).toMatchObject({ code: "NOT_FOUND", message: "Product not found" });
  });

  it("returns published detail with its authoritative decimal price and supports HEAD", async () => {
    const response = await request(createApp()).get("/storefront/products/product-1").set("x-internal-secret", secret).expect(200);
    expect(response.body).toMatchObject({ success: true, data: published });
    const head = await request(createApp()).head("/storefront/products/product-1").set("x-internal-secret", secret).expect(200);
    expect(head.text).toBeUndefined();
  });

  it("serves JPEG bytes using a published-product lookup", async () => {
    const content = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    database.productImage.mockResolvedValue({ content });
    const path = "/storefront/images/strength-01.jpg";
    const response = await request(createApp()).get(path).set("x-internal-secret", secret)
      .expect("Content-Type", /image\/jpeg/).expect("X-Content-Type-Options", "nosniff").expect(200);
    expect(response.body).toEqual(content);
    expect(database.productImage).toHaveBeenCalledWith({
      where: { filename: "strength-01.jpg", product: { isPublished: true } },
      select: { content: true },
    });
    database.productImage.mockResolvedValue(null);
    await request(createApp()).get(path).set("x-internal-secret", secret).expect(404);
  });

  it.each([
    ["/storefront/categories", [category]], ["/storefront/categories/category-1", category],
    ["/storefront/brands", [brand]], ["/storefront/brands/brand-1", brand],
  ])("exposes catalog navigation metadata at %s", async (path, data) => {
    const response = await request(createApp()).get(String(path)).set("x-internal-secret", secret).expect(200);
    expect(response.body).toEqual({ success: true, data });
  });

  it("still requires the internal secret and has no write endpoints", async () => {
    await request(createApp()).get("/storefront/products").expect(403);
    await request(createApp()).post("/storefront/products").set("x-internal-secret", secret).send(published).expect(404);
    expect(database.products).not.toHaveBeenCalled();
  });

  it.each(["limit=101", "isPublished=invalid", "page=0", "sort=unknown"])("validates public query %s", async (query) => {
    await request(createApp()).get(`/storefront/products?${query}`).set("x-internal-secret", secret).expect(400);
    expect(database.products).not.toHaveBeenCalled();
  });
});
