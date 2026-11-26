import { z } from "zod";

export const productImageParamsSchema = z.object({
  filename: z.string().max(128).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|png|webp)$/),
});
export type ProductImageParams = z.infer<typeof productImageParamsSchema>;

const productSchema = z.object({
  name: z.string().min(1, "Name is required"),
  slug: z.string().min(1, "Slug is required"),
  description: z.string().min(1, "Description is required"),
  sku: z.string().min(1, "SKU is required"),
  price: z.coerce.number().positive("Price must be greater than 0"),
  images: z.array(z.string().min(1)),
  imageUpload: z.string().min(1).max(Math.ceil((700 * 1024) / 3) * 4).optional(),
  variantGroup: z.string().trim().toLowerCase().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).nullable().optional(),
  size: z.string().trim().max(60).toUpperCase().optional(),
  color: z.string().trim().max(60).toLowerCase().optional(),
  isPublished: z.boolean(),
  categoryId: z.string().min(1, "Category is required"),
  brandId: z.string().min(1, "Brand is required"),
});

export const createProductSchema = productSchema.extend({
  images: productSchema.shape.images.default([]),
  isPublished: productSchema.shape.isPublished.default(false),
});

export const updateProductSchema = productSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const getProductQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  categoryId: z.string().optional(),
  brandId: z.string().optional(),
  search: z.string().optional(),
  isPublished: z.preprocess(
    (value) => value === "true" ? true : value === "false" ? false : value,
    z.boolean(),
  ).optional(),
  sort: z
  .enum(["price_asc", "price_desc", "newest", "oldest"])
  .optional()
})

export const productParamsSchema = z.object({
  id: z.string().min(1, "Product id is required"),
});

export type ProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type ProductQueryInput = z.infer<typeof getProductQuerySchema>;
export type ProductParamsInput = z.infer<typeof productParamsSchema>;
