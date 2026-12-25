// The search of each list, over several pages. Needs a throwaway database (`prisma db push`): TEST_DATABASE_URL.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const { TEST_DATABASE_URL } = process.env;

describe('list search on real Postgres', { skip: !TEST_DATABASE_URL }, () => {
  let prisma: (typeof import('../config/db.config'))['default'];
  let getOrders: (typeof import('../modules/orders/orders.service'))['getOrders'];
  let getCustomers: (typeof import('../modules/customers/customers.service'))['getCustomers'];
  let getProducts: (typeof import('../modules/products/products.service'))['getProducts'];
  let merchantId: string;

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      ENCRYPTION_KEY: 'ab'.repeat(32),
      JWT_EXPIRES_IN: '1h',
    });
    prisma = (await import('../config/db.config')).default;
    ({ getOrders } = await import('../modules/orders/orders.service'));
    ({ getCustomers } = await import('../modules/customers/customers.service'));
    ({ getProducts } = await import('../modules/products/products.service'));

    const merchant = await prisma.merchant.create({
      data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop' },
    });
    merchantId = merchant.id;
    // Newest first: Amina 5, Karim 4, Amina 3, Karim 2, Amina 1.
    const customers = await Promise.all(
      ['Amina', 'Karim'].map((name) => prisma.customer.create({ data: { merchantId, name } })),
    );
    for (let day = 1; day <= 5; day += 1) {
      await prisma.order.create({
        data: {
          merchantId,
          customerId: customers[day % 2 ? 0 : 1].id,
          platformOrderId: String(day),
          wilaya: 'Oran',
          commune: 'Oran',
          totalAmount: 100,
          createdAt: new Date(`2026-01-0${day}T10:00:00Z`),
        },
      });
    }
  });

  // Redis and BullMQ keep connections open.
  after(async () => {
    await prisma.merchant.delete({ where: { id: merchantId } });
    setTimeout(() => process.exit(), 100);
  });

  const pages = async (params: { search?: string }) => {
    const seen: string[][] = [];
    let cursor: string | undefined;
    do {
      const page = await getOrders({ merchantId, limit: 1, cursor, ...params });
      seen.push(page.data.map((order) => order.platformOrderId));
      cursor = page.pagination.nextCursor ?? undefined;
    } while (cursor);
    return seen;
  };

  it('orders: keeps the search on every page', async () => {
    assert.deepEqual(await pages({ search: 'amina' }), [['5'], ['3'], ['1']]);
  });

  it('orders: with no search, shows every order once', async () => {
    assert.deepEqual(await pages({}), [['5'], ['4'], ['3'], ['2'], ['1']]);
  });

  it('customers and products: the second page keeps the search', async () => {
    const other = await prisma.merchant.create({
      data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop' },
    });
    // The oldest does not match, so it may never show.
    for (const [day, name] of [[1, 'Karim'], [2, 'Amina 1'], [3, 'Amina 2']] as const) {
      const row = { merchantId: other.id, name, createdAt: new Date(`2026-01-0${day}T10:00:00Z`) };
      await prisma.customer.create({ data: row });
      await prisma.product.create({ data: { ...row, platformProductId: name, price: 1, images: [], variants: [] } });
    }
    for (const list of [getCustomers, getProducts]) {
      const search = { merchantId: other.id, search: 'amina', limit: 1 };
      const first = await list(search);
      const second = await list({ ...search, cursor: first.pagination.nextCursor! });
      assert.equal(second.data[0].name, 'Amina 1');
      assert.equal(second.pagination.hasNextPage, false);
    }
    await prisma.merchant.delete({ where: { id: other.id } });
  });
});
