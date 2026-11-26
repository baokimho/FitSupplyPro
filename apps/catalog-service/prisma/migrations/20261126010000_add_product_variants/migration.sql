ALTER TABLE "Product"
    ADD COLUMN "variantGroup" TEXT,
    ADD COLUMN "size" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "color" TEXT NOT NULL DEFAULT '',
    ADD CONSTRAINT "Product_variant_options_check" CHECK (
        ("variantGroup" IS NULL AND "size" = '' AND "color" = '') OR
        ("variantGroup" IS NOT NULL AND ("size" <> '' OR "color" <> ''))
    );

CREATE UNIQUE INDEX "Product_variantGroup_size_color_key" ON "Product"("variantGroup", "size", "color");
