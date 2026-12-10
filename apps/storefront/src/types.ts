export type Money = number | string;
export type User = { id: string; name: string; email: string; role: "CUSTOMER" | "ADMIN" };
export type Taxonomy = { id: string; name: string; slug: string; description?: string; logoUrl?: string | null };
export type ProductVariant = { id: string; size: string; color: string; sku: string };
export type Product = { id: string; name: string; slug: string; sku: string; description: string; price: Money; images: string[]; isPublished: boolean; categoryId: string; brandId: string; category: Taxonomy; brand: Taxonomy; variants?: ProductVariant[] };
export type ProductPage = { data: Product[]; pagination: { page: number; limit: number; totals: number; totalPages: number } };
export type CartItem = { id: string; productId: string; name: string; quantity: number; unitPrice: Money; subtotal: Money; image: string | null };
export type Cart = { id: string | null; userId: string; items: CartItem[]; totalItems: number; totalAmount: Money };
export type Delivery = { recipientName: string; contactPhone: string; addressLine1: string; addressLine2?: string; city: string; region?: string; postalCode: string; countryCode: string };
export type OrderStatus = "PENDING" | "CONFIRMED" | "PROCESSING" | "SHIPPED" | "DELIVERED" | "CANCELLED";
export type Order = { id: string; userId: string; status: OrderStatus; totalAmount: Money; delivery: Delivery | null; items: { id: string; productId: string; productName: string; quantity: number; unitPrice: Money; subtotal: Money }[]; createdAt: string };
export type Payment = { id: string; orderId: string; amount: Money; currency: string; status: "PENDING" | "SUCCEEDED" | "FAILED" | "REFUNDED"; progressState?: string; failureCode?: string | null; createdAt?: string; orderConfirmedAt?: string | null };
export type Shipment = { id: string; orderId: string; status: string; trackingNumber: string | null; recipientName: string; addressLine1: string; city: string; postalCode: string; country: string; createdAt?: string; updatedAt?: string };
export type Notification = { id: string; title: string; message: string; isRead: boolean; createdAt: string };

export function dataOf<T>(value: T | { data: T }): T {
  if (typeof value === "object" && value !== null && "data" in value) return (value as { data: T }).data;
  return value as T;
}

export function formatMoney(value: Money): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount) : "Unavailable";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function productImage(images: string[] | null | undefined): string {
  const url = images?.[0];
  // Existing carts keep the image URL from the time each item was added.
  if (url && /^\/images\/catalog\/[a-z0-9-]+\.jpg$/.test(url)) return url.replace("/images/catalog/", "/api/catalog/storefront/images/");
  if (url?.startsWith("/") && !url.startsWith("//")) return url;
  if (url && /^https?:\/\//i.test(url)) return url;
  return "/images/dumbbells.svg";
}
