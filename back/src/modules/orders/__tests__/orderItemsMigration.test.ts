import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const { TEST_DATABASE_URL } = process.env;
const BACK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const PRISMA_BIN = resolve(BACK_ROOT, 'node_modules/.bin/prisma');

const schemaUrl = (baseUrl: string, schema: string): string => {
  const url = new URL(baseUrl);
  url.searchParams.set('schema', schema);
  return url.toString();
};

const runPrisma = (args: string[], databaseUrl: string): string =>
  execFileSync(PRISMA_BIN, args, {
    cwd: BACK_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// Exact pre-184 DDL for Merchant, Product, Customer, and Order (with productId, productName, quantity).
const PRE_184_DDL = [
  `CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED')`,
  `CREATE TABLE "Merchant" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "shopName" TEXT NOT NULL,
    "preferredLanguage" TEXT NOT NULL DEFAULT 'fr',
    "googleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verificationTokenHash" TEXT,
    "verificationTokenExpiresAt" TIMESTAMP(3),
    CONSTRAINT "Merchant_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX "Merchant_email_key" ON "Merchant"("email")`,
  `CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "platformProductId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'DZD',
    "images" JSONB NOT NULL,
    "variants" JSONB NOT NULL,
    "stockStatus" TEXT NOT NULL DEFAULT 'in_stock',
    "category" TEXT,
    "agentEnabled" BOOLEAN NOT NULL DEFAULT true,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX "Product_merchantId_idx" ON "Product"("merchantId")`,
  `CREATE INDEX "Product_merchantId_createdAt_id_idx" ON "Product"("merchantId", "createdAt", "id")`,
  `CREATE UNIQUE INDEX "Product_merchantId_platformProductId_key" ON "Product"("merchantId", "platformProductId")`,
  `ALTER TABLE "Product" ADD CONSTRAINT "Product_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  `CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "phone" TEXT,
    "name" TEXT,
    "language" TEXT,
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "wilaya" TEXT,
    "commune" TEXT,
    "waJid" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX "Customer_merchantId_idx" ON "Customer"("merchantId")`,
  `CREATE INDEX "Customer_merchantId_waJid_idx" ON "Customer"("merchantId", "waJid")`,
  `CREATE UNIQUE INDEX "Customer_merchantId_phone_key" ON "Customer"("merchantId", "phone")`,
  `ALTER TABLE "Customer" ADD CONSTRAINT "Customer_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  `CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "platformOrderId" TEXT NOT NULL,
    "wilaya" TEXT NOT NULL,
    "commune" TEXT NOT NULL,
    "address" TEXT,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'DZD',
    "deliveryCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "trackingNumber" TEXT,
    "deliveryProvider" TEXT,
    "noAnswerAt" TIMESTAMP(3),
    "notifyPending" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX "Order_merchantId_idx" ON "Order"("merchantId")`,
  `CREATE INDEX "Order_customerId_idx" ON "Order"("customerId")`,
  `CREATE INDEX "Order_merchantId_noAnswerAt_idx" ON "Order"("merchantId", "noAnswerAt")`,
  `CREATE UNIQUE INDEX "Order_merchantId_platformOrderId_key" ON "Order"("merchantId", "platformOrderId")`,
  `ALTER TABLE "Order" ADD CONSTRAINT "Order_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  `ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
  `ALTER TABLE "Order" ADD CONSTRAINT "Order_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
];

describe('order-items.sql migration on real Postgres', { skip: !TEST_DATABASE_URL }, () => {
  const createdSchemas: string[] = [];

  const admin = TEST_DATABASE_URL ? new PrismaClient({ datasources: { db: { url: TEST_DATABASE_URL } } }) : null;

  after(async () => {
    if (!admin) return;
    for (const schema of createdSchemas) {
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
    await admin.$disconnect();
  });

  it('is a no-op on an empty database and lets prisma db push create the schema', async () => {
    const schema = `t184_empty_${randomUUID().slice(0, 8)}`;
    createdSchemas.push(schema);
    await admin!.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const url = schemaUrl(TEST_DATABASE_URL!, schema);

    runPrisma(['db', 'execute', '--file=prisma/order-items.sql', '--schema=prisma/schema.prisma'], url);
    runPrisma(['db', 'push', '--schema=prisma/schema.prisma', '--skip-generate'], url);

    const client = new PrismaClient({ datasources: { db: { url } } });
    try {
      assert.equal(await client.orderItem.count(), 0);
    } finally {
      await client.$disconnect();
    }
  });

  it('migrates old orders from the real pre-184 schema, is idempotent, and needs no --accept-data-loss', async () => {
    const schema = `t184_old_${randomUUID().slice(0, 8)}`;
    createdSchemas.push(schema);
    await admin!.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const url = schemaUrl(TEST_DATABASE_URL!, schema);

    const client = new PrismaClient({ datasources: { db: { url } } });
    try {
      for (const stmt of PRE_184_DDL) {
        await client.$executeRawUnsafe(stmt);
      }

      await client.$executeRawUnsafe(`
        INSERT INTO "Merchant" ("id", "email", "name", "shopName", "updatedAt")
        VALUES ('m1', 'm1@example.com', 'Shop', 'Shop', NOW());
      `);
      await client.$executeRawUnsafe(`
        INSERT INTO "Customer" ("id", "merchantId", "phone", "name", "updatedAt")
        VALUES ('c1', 'm1', '+213550000001', 'Ali', NOW());
      `);
      await client.$executeRawUnsafe(`
        INSERT INTO "Product" ("id", "merchantId", "platformProductId", "name", "price", "images", "variants")
        VALUES ('p1', 'm1', 'sp1', 'Nike Air', 5000, '[]'::jsonb, '[]'::jsonb);
      `);
      await client.$executeRawUnsafe(`
        INSERT INTO "Order" ("id", "merchantId", "customerId", "platformOrderId", "wilaya", "commune", "productId", "productName", "quantity", "totalAmount", "deliveryCost", "updatedAt")
        VALUES
          ('o1', 'm1', 'c1', 'ord-1', 'Oran', 'Es Senia', 'p1', 'Nike Air', 2, 10600, 600, NOW()),
          ('o2', 'm1', 'c1', 'ord-2', 'Alger', 'Bab Ezzouar', 'p1', 'Nike Air', 3, 10000, 600, NOW());
      `);

      // Run twice to prove idempotency, then push without --accept-data-loss.
      runPrisma(['db', 'execute', '--file=prisma/order-items.sql', '--schema=prisma/schema.prisma'], url);
      runPrisma(['db', 'execute', '--file=prisma/order-items.sql', '--schema=prisma/schema.prisma'], url);
      runPrisma(['db', 'push', '--schema=prisma/schema.prisma', '--skip-generate'], url);

      const items = await client.orderItem.findMany({ orderBy: { orderId: 'asc' } });
      assert.equal(items.length, 2);
      assert.deepEqual(
        items.map(({ orderId, productId, productName, variantId, optionLabel, quantity, unitPrice, position }) => ({
          orderId,
          productId,
          productName,
          variantId,
          optionLabel,
          quantity,
          unitPrice,
          position,
        })),
        [
          {
            orderId: 'o1',
            productId: 'p1',
            productName: 'Nike Air',
            variantId: null,
            optionLabel: '',
            quantity: 2,
            unitPrice: 5000,
            position: 0,
          },
          {
            orderId: 'o2',
            productId: 'p1',
            productName: 'Nike Air',
            variantId: null,
            optionLabel: '',
            quantity: 3,
            unitPrice: 3133.33,
            position: 0,
          },
        ],
      );
    } finally {
      await client.$disconnect();
    }
  });

  it('order-numbers.sql gives old chat orders a number once, and new orders go on from there', async () => {
    const schema = `t205_${randomUUID().slice(0, 8)}`;
    createdSchemas.push(schema);
    await admin!.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const url = schemaUrl(TEST_DATABASE_URL!, schema);
    const client = new PrismaClient({ datasources: { db: { url } } });
    const run = (file: string) => runPrisma(['db', 'execute', `--file=prisma/${file}`, '--schema=prisma/schema.prisma'], url);
    try {
      run('order-numbers.sql'); // an empty database
      for (const stmt of PRE_184_DDL) await client.$executeRawUnsafe(stmt);
      await client.$executeRawUnsafe(`INSERT INTO "Merchant" ("id", "email", "name", "shopName", "updatedAt")
        VALUES ('m1', 'm1@example.com', 'S', 'S', NOW()), ('m2', 'm2@example.com', 'S', 'S', NOW())`);
      await client.$executeRawUnsafe(`INSERT INTO "Customer" ("id", "merchantId", "updatedAt") VALUES ('c1', 'm1', NOW()), ('c2', 'm2', NOW())`);
      await client.$executeRawUnsafe(`INSERT INTO "Product" ("id", "merchantId", "platformProductId", "name", "price", "images", "variants")
        VALUES ('p1', 'm1', 'sp1', 'Nike', 1, '[]', '[]')`);
      await client.$executeRawUnsafe(`INSERT INTO "Order" ("id", "merchantId", "customerId", "platformOrderId", "wilaya", "commune", "productId", "productName", "totalAmount", "createdAt", "updatedAt")
        VALUES
          ('second', 'm1', 'c1', 'FAKE-2', 'Oran', 'x', 'p1', 'Nike', 1, '2026-02-02', NOW()),
          ('first', 'm1', 'c1', 'AGENT-1', 'Oran', 'x', 'p1', 'Nike', 1, '2026-01-01', NOW()),
          ('shopify', 'm1', 'c1', '6001', 'Oran', 'x', 'p1', 'Nike', 1, '2026-01-02', NOW()),
          ('other', 'm2', 'c2', 'AGENT-1', 'Oran', 'x', 'p1', 'Nike', 1, '2026-01-01', NOW())`);

      run('order-items.sql');
      run('order-numbers.sql');
      run('order-numbers.sql');
      runPrisma(['db', 'push', '--schema=prisma/schema.prisma', '--skip-generate'], url);

      const orders = await client.order.findMany({ orderBy: { id: 'asc' } });
      assert.deepEqual(orders.map((o) => [o.id, o.orderNumber]), [['first', 'C-1'], ['other', 'C-1'], ['second', 'C-2'], ['shopify', null]]);
      const merchants = await client.merchant.findMany({ orderBy: { id: 'asc' } });
      assert.deepEqual(merchants.map((m) => m.chatOrderCount), [2, 1]);
    } finally {
      await client.$disconnect();
    }
  });
});
