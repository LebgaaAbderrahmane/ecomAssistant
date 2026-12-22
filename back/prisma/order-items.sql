BEGIN;

DO $$
BEGIN
  IF to_regclass('"Order"') IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'Order'
      AND column_name = 'productId'
  ) THEN
    RETURN;
  END IF;

  CREATE TABLE IF NOT EXISTS "OrderItem" (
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

  CREATE INDEX IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId");
  CREATE INDEX IF NOT EXISTS "OrderItem_productId_idx" ON "OrderItem"("productId");

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'OrderItem_orderId_fkey'
      AND connamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
  ) THEN
    ALTER TABLE "OrderItem"
      ADD CONSTRAINT "OrderItem_orderId_fkey"
      FOREIGN KEY ("orderId") REFERENCES "Order"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'OrderItem_productId_fkey'
      AND connamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
  ) THEN
    ALTER TABLE "OrderItem"
      ADD CONSTRAINT "OrderItem_productId_fkey"
      FOREIGN KEY ("productId") REFERENCES "Product"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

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
  FROM "Order" o
  WHERE NOT EXISTS (
    SELECT 1 FROM "OrderItem" oi WHERE oi."orderId" = o."id"
  );

  ALTER TABLE "Order" DROP CONSTRAINT IF EXISTS "Order_productId_fkey";
  ALTER TABLE "Order"
    DROP COLUMN IF EXISTS "productId",
    DROP COLUMN IF EXISTS "productName",
    DROP COLUMN IF EXISTS "quantity";
END $$;

COMMIT;
