import type { Request, Response } from "express";
import { getParam, NotFoundError } from "@shared/utils";
import { getAllProductsService, getProductByIdService, getPublishedVariantsService, getStorefrontProductImageService } from "../services/products.service.js";
import type { ProductImageParams, ProductParamsInput, ProductQueryInput } from "../validations/product.schema.js";

export const getStorefrontProductImage = async (req: Request<ProductImageParams>, res: Response) => {
  const filename = getParam(req, "filename");
  const content = await getStorefrontProductImageService(filename);
  res.type(filename).set("X-Content-Type-Options", "nosniff").send(Buffer.from(content));
};

export const getStorefrontProducts = async (
  _req: Request<{}, {}, {}, ProductQueryInput>,
  res: Response,
) => {
  const query = res.locals.validatedQuery as ProductQueryInput;
  const result = await getAllProductsService({ ...query, isPublished: true });
  res.json({ success: true, data: result.products, pagination: result.pagination });
};

export const getStorefrontProduct = async (req: Request<ProductParamsInput>, res: Response) => {
  const product = await getProductByIdService(getParam(req, "id"));
  if (!product.isPublished) throw new NotFoundError("Product not found");
  const variants = product.variantGroup ? await getPublishedVariantsService(product.variantGroup) : [];
  res.json({ success: true, data: { ...product, variants } });
};
