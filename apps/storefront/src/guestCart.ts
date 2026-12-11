import type { Cart, CartItem, Product } from "./types";

const key = "fitsupply.guestCart";
const legacyKey = "fitsupply.pendingProduct";
const maxItems = 100;
const maxQuantity = 2147483647;

type GuestItem = Omit<CartItem, "id" | "subtotal">;
export type GuestCart = {
  items: GuestItem[];
  // While pending, items are the immutable source of the request payload.
  pending?: { userId: string; key: string };
};

function validItem(value: unknown): value is GuestItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Partial<GuestItem>;
  return typeof item.productId === "string" && item.productId.length > 0 &&
    typeof item.name === "string" && typeof item.quantity === "number" &&
    Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= maxQuantity &&
    (item.unitPrice === "Unavailable" || typeof item.unitPrice === "number" && Number.isFinite(item.unitPrice) && item.unitPrice >= 0) &&
    (item.image === null || typeof item.image === "string");
}

export function readGuestCart(): GuestCart | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw === null) {
      const productId = window.sessionStorage.getItem(legacyKey);
      return { items: productId ? [{ productId, quantity: 1, name: "Equipment", unitPrice: "Unavailable", image: null }] : [] };
    }
    const value = JSON.parse(raw) as Partial<GuestCart> | null;
    if (!value || !Array.isArray(value.items) || value.items.length > maxItems || !value.items.every(validItem) ||
      new Set(value.items.map((item) => item.productId)).size !== value.items.length) return null;
    const pending = value.pending;
    if (pending !== undefined && (!pending || !value.items.length || typeof pending.userId !== "string" ||
      !pending.userId || typeof pending.key !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(pending.key))) return null;
    return { items: value.items, pending };
  } catch {
    return null;
  }
}

export function saveGuestCart(cart: GuestCart) {
  window.sessionStorage.setItem(key, JSON.stringify(cart));
  // The new record is authoritative even if removing the old key fails.
  try { window.sessionStorage.removeItem(legacyKey); } catch { /* Ignore legacy cleanup failure. */ }
}

export function guestAdd(cart: GuestCart, product: Product): GuestCart {
  const current = cart.items.find((item) => item.productId === product.id);
  if (!current && cart.items.length >= maxItems) throw new Error("Your bag can hold up to 100 different items.");
  if (current?.quantity === maxQuantity) throw new Error("This item is already at the maximum quantity.");
  const price = Number(product.price);
  const item: GuestItem = {
    productId: product.id, name: product.name, quantity: (current?.quantity ?? 0) + 1,
    unitPrice: Number.isFinite(price) && price >= 0 ? price : "Unavailable", image: product.images[0] ?? null,
  };
  return { items: current
    ? cart.items.map((entry) => entry.productId === product.id ? item : entry)
    : [...cart.items, item] };
}

export function guestCartView(cart: GuestCart): Cart {
  const items = cart.items.map((item) => ({
    ...item, id: item.productId,
    subtotal: item.unitPrice === "Unavailable" ? item.unitPrice : Math.round(Number(item.unitPrice) * 100) * item.quantity / 100,
  }));
  const totalAmount = items.some((item) => item.subtotal === "Unavailable") ? "Unavailable" :
    items.reduce((total, item) => total + Math.round(Number(item.subtotal) * 100), 0) / 100;
  return { id: null, userId: "", items, totalAmount, totalItems: items.reduce((total, item) => total + item.quantity, 0) };
}
