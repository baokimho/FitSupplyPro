import { randomUUID } from "node:crypto";
import { BadRequestError, ConflictError, NotFoundError } from "@shared/utils";
import { Prisma } from "../generated/prisma/index.js";
import prisma from "../config/db.js";
import type {
  ProductInput,
  UpdateProductInput,
  ProductQueryInput
} from "../validations/product.schema.js";

export const getStorefrontProductImageService = async (filename: string) => {
  const image = await prisma.productImage.findUnique({
    where: { filename, product: { isPublished: true } },
    select: { content: true },
  });
  if (!image) throw new NotFoundError("Product image not found");
  return image.content;
};

function readImageUpload(encoded: string | undefined) {
  if (!encoded) return undefined;
  const content = Buffer.from(encoded, "base64");
  if (content.length > 700 * 1024 || content.toString("base64") !== encoded) {
    throw new BadRequestError("Invalid image upload. Maximum size is 700 KB.");
  }
  let extension: string;
  if (content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) && content.subarray(-2).equals(Buffer.from([0xff, 0xd9]))) {
    extension = "jpg";
  } else if (content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    extension = "png";
  } else if (content.length >= 16 && content.toString("ascii", 0, 4) === "RIFF" && content.toString("ascii", 8, 12) === "WEBP") {
    extension = "webp";
  } else {
    throw new BadRequestError("Upload a JPEG, PNG, or WebP image.");
  }
  const filename = `${randomUUID()}.${extension}`;
  return { filename, content, url: `/api/catalog/storefront/images/${filename}` };
}

function validateVariant(variantGroup: string | null | undefined, size?: string, color?: string) {
  if (Boolean(variantGroup) !== Boolean(size || color)) {
    throw new BadRequestError("A variant requires a group and at least one size or color.");
  }
}

async function saveProduct<T>(write: Promise<T>) {
  try {
    return await write;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictError("A product already uses this SKU, slug, or variant combination.");
    }
    throw error;
  }
}

export const getPublishedVariantsService = (variantGroup: string) => prisma.product.findMany({
  where: { variantGroup, isPublished: true },
  select: { id: true, size: true, color: true, sku: true },
  orderBy: [{ size: "asc" }, { color: "asc" }, { sku: "asc" }],
});

export const createProductService = async ({ imageUpload, ...body }: ProductInput) => {
  validateVariant(body.variantGroup, body.size, body.color);
  const image = readImageUpload(imageUpload);
  const existingProduct = await prisma.product.findFirst({
    where: {
      OR: [{ slug: body.slug }, { sku: body.sku }],
    },
    select: {
      id: true,
      slug: true,
      sku: true,
    },
  });

  if (existingProduct) {
    const field = existingProduct.slug === body.slug ? "slug" : "sku";
    throw new ConflictError(`Product ${field} already exists`, {
      field,
      value: field === "slug" ? body.slug : body.sku,
    });
  }

  const [category, brand] = await Promise.all([
    prisma.category.findUnique({ where: { id: body.categoryId }, select: { id: true } }),
    prisma.brand.findUnique({ where: { id: body.brandId }, select: { id: true } }),
  ]);

  if (!category) {
    throw new NotFoundError("Category not found");
  }

  if (!brand) {
    throw new NotFoundError("Brand not found");
  }

  return saveProduct(prisma.product.create({
    data: {
      ...body,
      ...(image ? { images: [image.url, ...body.images], storedImages: { create: { filename: image.filename, content: image.content } } } : {}),
    },
    include: {
      category: true,
      brand: {
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
        },
      },
    },
  }));
};

export const getAllProductsService = async (
  {  
  page = 1,
  limit = 20, 
  categoryId, 
  brandId,
  search, 
  isPublished, 
  sort
  }: ProductQueryInput
) => {
  const skip = (page - 1) * limit;

  const where: Prisma.ProductWhereInput = {
    ...(categoryId ? { categoryId } : {}),
    ...(brandId ? { brandId } : {}),

    ...(typeof isPublished === "boolean" ? { isPublished } : {}),

    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
            { sku: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  let orderBy: Prisma.ProductOrderByWithRelationInput;

  switch(sort){
    case "price_asc":
      orderBy = {
        price: "asc"
      };
      break
    case "price_desc":
      orderBy = {
        price: "desc"
      };
      break
    case "oldest":
      orderBy = {
        createdAt: "asc"
      };
      break
    default: 
      orderBy = {
        createdAt: "desc"
      };
  }

  const [products, totals] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
          }
        },
        brand: {
          select: {
            id: true,
            name: true,
            slug: true,
            logoUrl: true,
          }
        }
      },
    }),
    prisma.product.count(
      {where}
    )
  ])

  return {
    products,
    pagination: {
      page,
      limit,
      totals,
      totalPages: Math.ceil(totals / limit),
    },
  };
};

export const getProductByIdService = async (id: string) => {
  const product = await prisma.product.findUnique({
    where: {
      id,
    },
    include: {
      category: true,
      brand: {
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
        },
      },
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  return product;
};

export const updateProductService = async (
  id: string,
  { imageUpload, ...data }: UpdateProductInput,
) => {
  const product = await prisma.product.findUnique({
    where: {
      id,
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }
  validateVariant(data.variantGroup === undefined ? product.variantGroup : data.variantGroup,
    data.size ?? product.size, data.color ?? product.color);
  const image = readImageUpload(imageUpload);

  if (data.slug || data.sku) {
    const existingProduct = await prisma.product.findFirst({
      where: {
        id: {
          not: id,
        },
        OR: [
          ...(data.slug ? [{ slug: data.slug }] : []),
          ...(data.sku ? [{ sku: data.sku }] : []),
        ],
      },
      select: {
        id: true,
        slug: true,
        sku: true,
      },
    });

    if (existingProduct) {
      const field = data.slug && existingProduct.slug === data.slug ? "slug" : "sku";
      throw new ConflictError(`Product ${field} already exists`, {
        field,
        value: field === "slug" ? data.slug : data.sku,
      });
    }
  }

  if (data.categoryId || data.brandId) {
    const [category, brand] = await Promise.all([
      data.categoryId
        ? prisma.category.findUnique({ where: { id: data.categoryId }, select: { id: true } })
        : Promise.resolve(null),
      data.brandId
        ? prisma.brand.findUnique({ where: { id: data.brandId }, select: { id: true } })
        : Promise.resolve(null),
    ]);

    if (data.categoryId && !category) {
      throw new NotFoundError("Category not found");
    }

    if (data.brandId && !brand) {
      throw new NotFoundError("Brand not found");
    }
  }

  return saveProduct(prisma.product.update({
    where: {
      id,
    },
    data: {
      ...data,
      ...(image ? {
        images: data.images ? [image.url, ...data.images] : { push: image.url },
        storedImages: { create: { filename: image.filename, content: image.content } },
      } : {}),
    },
    include: {
      category: true,
      brand: {
        select: {
          id: true,
          name: true,
          slug: true,
          logoUrl: true,
        },
      },
    },
  }));
};

export const deleteProductService = async (id: string) => {
  const product = await prisma.product.findUnique({
    where: {
      id,
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  await prisma.product.delete({
    where: {
      id,
    },
  });
};

export const publishProductService = async (id: string) => {
  return prisma.product.update({
    where: { id },
    data: {
      isPublished: true,
    },
  });
};

export const unpublishProductService = async (id: string) => {
  return prisma.product.update({
    where: { id },
    data: {
      isPublished: false,
    },
  });
};
