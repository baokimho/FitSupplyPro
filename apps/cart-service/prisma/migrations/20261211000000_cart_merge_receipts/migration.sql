CREATE TABLE "CartMergeReceipt" (
    "userId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartMergeReceipt_pkey" PRIMARY KEY ("userId", "idempotencyKey")
);
