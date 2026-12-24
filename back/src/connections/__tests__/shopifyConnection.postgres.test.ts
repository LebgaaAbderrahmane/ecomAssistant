// The store connection with a fake Shopify. Needs a throwaway database (`prisma db push`): TEST_DATABASE_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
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
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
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
});
