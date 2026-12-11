CREATE TYPE "CartMergeRejection" AS ENUM ('PRODUCT_MISSING', 'PRODUCT_UNPUBLISHED', 'QUANTITY_OVERFLOW');

ALTER TABLE "CartMergeReceipt"
    ADD COLUMN "rejection" "CartMergeRejection",
    ADD COLUMN "rejectedProductId" TEXT,
    ADD CONSTRAINT "CartMergeReceipt_rejection_product_check"
        CHECK (("rejection" IS NULL) = ("rejectedProductId" IS NULL));
