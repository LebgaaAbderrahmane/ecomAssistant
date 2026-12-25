// The store connection with a fake Shopify. Needs a throwaway database (`prisma db push`): TEST_DATABASE_URL.
import { after, before, beforeEach, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const { TEST_DATABASE_URL } = process.env;

type Call = { method: string; path: string; body?: any };

describe('ShopifyConnection', { skip: !TEST_DATABASE_URL }, () => {
  const calls: Call[] = [];
  let answer: (call: Call) => any;
  let load: Awaited<ReturnType<typeof loadBack>>;
  let merchantId: string;
  let connection: any;

  // Imported late: config reads the environment when it loads.
  const loadBack = async () => ({
    prisma: (await import('../../config/db.config')).default,
    encryptToken: (await import('../../lib/crypto')).encryptToken,
    ShopifyConnection: (await import('../ShopifyConnection')).ShopifyConnection,
  });

  const fakeHttp = () => {
    const run = (method: string) => async (url: string, body?: any) => {
      const call = { method, path: url.replace(/^.*?\/admin\//, ''), body: method === 'post' ? body : undefined };
      calls.push(call);
      return { data: await answer(call), headers: {} };
    };
    return { get: run('get'), post: run('post'), delete: run('delete') };
  };

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      ENCRYPTION_KEY: 'ab'.repeat(32),
      JWT_EXPIRES_IN: '1h',
      SHOPIFY_API_SECRET: 'test',
      APP_URL: 'https://new.test',
    });
    load = await loadBack();
  });

  // Redis and BullMQ keep connections open.
  after(() => void setTimeout(() => process.exit(), 100));

  beforeEach(async () => {
    calls.length = 0;
    const { prisma, encryptToken, ShopifyConnection } = load;
    const merchant = await prisma.merchant.create({ data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop' } });
    merchantId = merchant.id;
    const store = await prisma.storeConnection.create({
      data: {
        merchantId, source: 'SHOPIFY', storeName: 's', storeUrl: 's',
        shopifyConnection: { create: { shopDomain: `${merchantId}.myshopify.com`, accessToken: encryptToken('token'), refreshToken: encryptToken('refresh') } },
      },
    });
    connection = Object.assign(new ShopifyConnection(merchantId, store.id, 's'), { http: fakeHttp() });
  });

  describe('product webhook without inventory_management', () => {
    const variant = (id: number) => ({ id, title: `Size ${id}`, option1: `Size ${id}`, price: '100.00', inventory_policy: 'deny', inventory_quantity: 0 });
    const product = (...variants: object[]) => ({
      id: 1, title: 'Shoes', status: 'active', published_at: '2026-01-01', images: [], options: [{ name: 'Size', position: 1 }], variants,
    });
    const saved = () => load.prisma.product.findFirstOrThrow({ where: { merchantId } });
    const tracking = (byId: Record<number, boolean>) => ({
      data: { nodes: Object.entries(byId).map(([id, tracked]) => ({ legacyResourceId: id, inventoryItem: { tracked } })) },
    });

    it('stock is tracked and empty: out of stock', async () => {
      answer = () => tracking({ 1: true });
      await connection.upsertProduct(product(variant(1)));
      assert.equal((await saved()).stockStatus, 'out_of_stock');
    });

    it('stock is really not tracked: still for sale, and only that option', async () => {
      const { productOptions } = await import('../productOptions');
      answer = () => tracking({ 1: true, 2: false });
      await connection.upsertProduct(product(variant(1), variant(2)));
      const { stockStatus, variants } = await saved();
      assert.equal(stockStatus, 'in_stock');
      assert.deepEqual(productOptions(variants).map((o) => o.inStock), [false, true]);
    });

    it('Shopify does not answer the question: nothing is saved, so the webhook can come again', async () => {
      answer = () => ({ errors: [{ message: 'Throttled' }] });
      await assert.rejects(connection.upsertProduct(product(variant(1))), /Throttled/);
      assert.equal(await load.prisma.product.count({ where: { merchantId } }), 0);
    });

    it('the field is there: Shopify is not asked', async () => {
      await connection.upsertProduct(product({ ...variant(1), inventory_management: null }));
      assert.deepEqual([(await saved()).stockStatus, calls.length], ['in_stock', 0]);
    });
  });

  describe('login', () => {
    const login = () => load.prisma.shopifyConnection.findFirstOrThrow({ where: { storeConnection: { merchantId } } });
    const expire = () => load.prisma.shopifyConnection.updateMany({ where: { storeConnection: { merchantId } }, data: { tokenExpiresAt: new Date(0) } });

    it('a refresh with no expires_in keeps the new tokens, and they do not expire', async () => {
      const { decryptToken } = await import('../../lib/crypto');
      await expire();
      answer = () => ({ access_token: 'new-token', refresh_token: 'new-refresh' });
      await connection.refreshAccessToken();
      const { accessToken, refreshToken, tokenExpiresAt } = await login();
      assert.deepEqual([decryptToken(accessToken), decryptToken(refreshToken!), tokenExpiresAt], ['new-token', 'new-refresh', null]);
    });

    it('a new login with no expires_in drops the old end date', async () => {
      const { saveStoreConnection } = await import('../../modules/storeConnections/shopify/shopify.service');
      await expire();
      await saveStoreConnection(merchantId, 's', 'new-token', 'read_products');
      assert.equal((await login()).tokenExpiresAt, null);
    });

    it('a refresh that failed does not block the next one', async () => {
      await expire();
      answer = () => { throw new Error('no answer in time'); };
      await assert.rejects(connection.refreshAccessToken());
      answer = () => ({ access_token: 'new-token', expires_in: 3600 });
      assert.equal((await connection.refreshAccessToken()).accessToken, 'new-token');
    });
  });

  describe('webhooks', () => {
    const orders = 'https://new.test/store-connection/shopify/webhooks/orders';
    const products = 'https://new.test/store-connection/shopify/webhooks/products';
    const registered = [
      { id: 1, topic: 'orders/create', address: 'https://old.test/store-connection/shopify/webhooks/orders' },
      { id: 2, topic: 'products/create', address: 'https://old.test/store-connection/shopify/webhooks/products' },
      { id: 3, topic: 'products/create', address: products },
      { id: 4, topic: 'app/uninstalled', address: 'https://old.test/uninstalled' },
    ];
    const deleted = () => calls.filter((c) => c.method === 'delete').map((c) => c.path.split('/').pop());

    it('adds the missing ones first, then removes the old addresses of the same topics only', async () => {
      answer = () => ({ webhooks: registered });
      await connection.registerWebhooks();

      assert.deepEqual(
        calls.filter((c) => c.method === 'post').map((c) => [c.body.webhook.topic, c.body.webhook.address]),
        [['orders/create', orders], ['orders/cancelled', orders], ['products/update', products], ['products/delete', products]],
      );
      assert.deepEqual(deleted(), ['1.json', '2.json']);
      assert.deepEqual(calls.map((c) => c.method).join().replace(/(post,?)+/, 'post,'), 'get,post,delete,delete');
    });

    it('a new one is refused: the old ones stay', async () => {
      answer = ({ method }) => { if (method === 'post') throw new Error('refused'); return { webhooks: registered }; };
      await assert.rejects(connection.registerWebhooks());
      assert.deepEqual(deleted(), []);
    });

    it('an old one that is already gone does not stop the rest', async () => {
      const { ShopifyError } = await import('../shopifyHttp');
      answer = ({ method, path }) => {
        if (method === 'delete' && path.endsWith('/1.json')) throw new ShopifyError('gone', 404);
        return { webhooks: registered };
      };
      await connection.registerWebhooks();
      assert.deepEqual(deleted(), ['1.json', '2.json']);
    });

    it('the list tells which ones point to the current address', async () => {
      answer = () => ({ webhooks: registered });
      const list = await connection.listWebhooks();
      assert.deepEqual(list.map((w: any) => [w.id, w.current]), [[1, false], [2, false], [3, true], [4, false]]);
    });
  });

  describe('order cancelled in Shopify', () => {
    const order = (change: object = {}) => ({
      id: 500, created_at: new Date().toISOString(), financial_status: 'pending', total_price: '100',
      customer: { first_name: 'Ali', phone: '0550112233' }, line_items: [{ product_id: null, title: 'Nike', quantity: 1, price: '100' }], ...change,
    });
    const cancelled = order({ cancelled_at: new Date().toISOString() });
    const saved = () => load.prisma.order.findFirstOrThrow({ where: { merchantId } });

    it('a pending order becomes cancelled, and its reminders stop', async () => {
      await connection.upsertOrders([order()]);
      const { id, customerId } = await saved();
      const { id: conversationId } = await load.prisma.conversation.create({
        data: { merchantId, customerId, currentOrderId: id, followUpPlannedAt: new Date() },
      });
      await connection.upsertOrders([cancelled]);
      assert.equal((await saved()).status, 'CANCELLED');
      assert.equal((await load.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).followUpPlannedAt, null);
    });

    it('the cancel comes before the create, with its lines already removed: the order is saved as cancelled', async () => {
      const [line] = order().line_items;
      await connection.upsertOrders([{ ...cancelled, line_items: [{ ...line, current_quantity: 0 }] }]);
      await connection.upsertOrders([order()]);
      assert.equal((await saved()).status, 'CANCELLED');
    });

    it('an old "paid" page and a cancel at the same moment: the order ends cancelled', async () => {
      for (let id = 800; id < 815; id++) {
        await connection.upsertOrders([order({ id })]);
        await Promise.all([
          connection.upsertOrders([order({ id, financial_status: 'paid' })]),
          connection.upsertOrders([{ ...cancelled, id }]),
        ]);
        const row = await load.prisma.order.findFirstOrThrow({ where: { merchantId, platformOrderId: String(id) } });
        assert.equal(row.status, 'CANCELLED');
      }
    });

    it('the create and cancel webhooks come at the same moment: the order ends cancelled', async () => {
      await connection.upsertOrders([order({ id: 499 })]); // the customer is known, so only the order can clash
      for (let i = 0; i < 10; i++) {
        const id = 600 + i;
        await Promise.all([connection.upsertOrders([order({ id })]), connection.upsertOrders([{ ...cancelled, id }])]);
        const row = await load.prisma.order.findFirstOrThrow({ where: { merchantId, platformOrderId: String(id) } });
        assert.equal(row.status, 'CANCELLED');
      }
    });
  });

  describe('POST /sync-products', () => {
    const press = async (t: TestContext) => {
      const { syncProducts } = await import('../../modules/storeConnections/shopify/shopify.controller');
      const { StoreConnectionFactory } = await import('../StoreConnectionFactory');
      t.mock.method(StoreConnectionFactory, 'createForMerchant', async () => connection);
      let status = 200;
      const res: any = { status: (code: number) => ((status = code), res), json: () => res };
      await syncProducts({ merchant: { merchantId } } as any, res);
      return status;
    };

    it('an old product gets its option names, and orders are not touched', async (t) => {
      await load.prisma.product.create({ data: { merchantId, platformProductId: '1', name: 'Shoes', price: 1, images: [], variants: [] } });
      const shoes = {
        id: 1, title: 'Shoes', status: 'active', published_at: '2026-01-01', images: [], options: [{ name: 'Size', position: 1 }],
        variants: [{ id: 1, title: '42', option1: '42', price: '100.00', inventory_management: null }],
      };
      answer = ({ path }) => (path.includes('shop.json') ? { shop: { currency: 'DZD' } } : { products: [shoes] });

      assert.equal(await press(t), 200);
      assert.deepEqual((await load.prisma.product.findFirstOrThrow({ where: { merchantId } })).optionNames, ['Size']);
      assert.equal(calls.some(({ path }) => path.includes('orders')), false);
    });

    it('Shopify fails: the merchant is told', async (t) => {
      answer = () => { throw new Error('down'); };
      assert.equal(await press(t), 500);
    });
  });

  it('an order keeps the Shopify number, an old one gets it at the next sync, and no order is saved twice', async () => {
    const order = {
      id: 700, name: '#1001', created_at: new Date().toISOString(), financial_status: 'pending', total_price: '100',
      line_items: [{ product_id: null, title: 'Nike', quantity: 1, price: '100' }],
    };
    const { prisma } = load;
    await connection.upsertOrders([order]);
    const saved = await prisma.order.findFirstOrThrow({ where: { merchantId } });
    assert.deepEqual([saved.platformOrderId, saved.orderNumber], ['700', '1001']);

    await prisma.order.update({ where: { id: saved.id }, data: { orderNumber: null } });
    await connection.upsertOrders([order]);
    const orders = await prisma.order.findMany({ where: { merchantId } });
    assert.deepEqual(orders.map((o) => [o.orderNumber, o.status]), [['1001', 'PENDING']]);
  });
});
