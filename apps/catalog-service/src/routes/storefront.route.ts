import { Router } from "express";
import { validateRequest, wrapAsync } from "@shared/utils";
import { getAllCategories, getCategoryById } from "../controllers/catalog.controller.js";
import { getAllBrands, getBrandById } from "../controllers/brands.controller.js";
import { getStorefrontProduct, getStorefrontProductImage, getStorefrontProducts } from "../controllers/storefront.controller.js";
import { getProductQuerySchema, productImageParamsSchema, productParamsSchema } from "../validations/product.schema.js";
import { categoryParamsSchema } from "../validations/category.schema.js";
import { brandParamsSchema } from "../validations/brand.schema.js";

const router = Router();

router.get("/storefront/products", validateRequest("query", getProductQuerySchema), wrapAsync(getStorefrontProducts));
router.get("/storefront/products/:id", validateRequest("params", productParamsSchema), wrapAsync(getStorefrontProduct));
router.get("/storefront/images/:filename", validateRequest("params", productImageParamsSchema), wrapAsync(getStorefrontProductImage));
router.get("/storefront/categories", wrapAsync(getAllCategories));
router.get("/storefront/categories/:id", validateRequest("params", categoryParamsSchema), wrapAsync(getCategoryById));
router.get("/storefront/brands", wrapAsync(getAllBrands));
router.get("/storefront/brands/:id", validateRequest("params", brandParamsSchema), wrapAsync(getBrandById));

export default router;
