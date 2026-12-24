-- Same as the migration order_number, for a database made with `prisma db push`. Safe to run at every start.
DO $$
BEGIN
  IF to_regclass('"Order"') IS NULL OR EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'Order'
      AND column_name = 'orderNumber'
  ) THEN
    RETURN;
  END IF;

  -- AlterTable
  ALTER TABLE "Merchant" ADD COLUMN "chatOrderCount" INTEGER NOT NULL DEFAULT 0;

  -- AlterTable
  ALTER TABLE "Order" ADD COLUMN "orderNumber" TEXT;

  -- Number the old chat orders. Old Shopify orders get theirs at the next order sync.
  UPDATE "Order" o
  SET "orderNumber" = 'C-' || n."rank"
  FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "merchantId" ORDER BY "createdAt", "id") AS "rank"
    FROM "Order"
    WHERE "platformOrderId" LIKE 'AGENT-%' OR "platformOrderId" LIKE 'FAKE-%'
  ) n
  WHERE o."id" = n."id";

  UPDATE "Merchant" m
  SET "chatOrderCount" = (
    SELECT COUNT(*) FROM "Order" o WHERE o."merchantId" = m."id" AND o."orderNumber" IS NOT NULL
  );
END $$;
