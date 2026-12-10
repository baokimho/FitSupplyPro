import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";

test("the demo catalog contains only its sample products, taxonomy, and photos", () => {
  const catalog = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/demo-catalog.json.gz", import.meta.url))));
  assert.deepEqual(Object.keys(catalog).sort(), ["brands", "categories", "photos", "products", "version"]);
  assert.equal(catalog.version, 1);
  assert.equal(catalog.products.length, 54);
  assert.equal(catalog.photos.length, 54);
  assert.equal(new Set(catalog.products.map(({ sku }) => sku)).size, 54);
  assert.equal(new Set(catalog.photos.map(({ filename }) => filename)).size, 54);
  const categories = new Set(catalog.categories.map(({ id }) => id));
  const brands = new Set(catalog.brands.map(({ id }) => id));
  assert.equal(categories.size, 6);
  assert.equal(brands.size, 6);

  const photos = new Map(catalog.photos.map((photo) => [photo.productId, photo]));
  for (const product of catalog.products) {
    assert.match(product.id, /^storefront-demo-/);
    assert.match(product.sku, /^DEMO-/);
    assert(Number(product.price) > 0);
    assert(categories.has(product.categoryId));
    assert(brands.has(product.brandId));
    const photo = photos.get(product.id);
    assert(photo);
    assert.deepEqual(product.images, ["/api/catalog/storefront/images/" + photo.filename]);
    const jpeg = Buffer.from(photo.encoded, "base64");
    assert.equal(jpeg.readUInt16BE(), 0xffd8);
    assert.equal(jpeg.readUInt16BE(jpeg.length - 2), 0xffd9);
  }
});
