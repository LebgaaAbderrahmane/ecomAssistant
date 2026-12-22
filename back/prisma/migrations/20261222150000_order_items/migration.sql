-- AlterTable
ALTER TABLE "Product" ADD COLUMN "optionNames" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "variantId" TEXT,
    "optionLabel" TEXT NOT NULL DEFAULT '',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderItem_orderId_idx" ON "OrderItem"("orderId");

-- CreateIndex
CREATE INDEX "OrderItem_productId_idx" ON "OrderItem"("productId");

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill existing orders as one line each
INSERT INTO "OrderItem" ("id", "orderId", "productId", "productName", "variantId", "optionLabel", "quantity", "unitPrice", "position")
SELECT
    o."id" || '_0',
    o."id",
    o."productId",
    o."productName",
    NULL,
    '',
    GREATEST(o."quantity", 1),
    ROUND(COALESCE((o."totalAmount" - o."deliveryCost") / NULLIF(o."quantity", 0), 0)::numeric, 2)::double precision,
    0
FROM "Order" o;

-- DropForeignKey
ALTER TABLE "Order" DROP CONSTRAINT "Order_productId_fkey";

-- AlterTable
ALTER TABLE "Order" DROP COLUMN "productId",
DROP COLUMN "productName",
DROP COLUMN "quantity";
