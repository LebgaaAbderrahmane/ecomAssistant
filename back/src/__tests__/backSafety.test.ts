// Bad or forged HTTP requests to back. The database and Redis are faked, so CI runs it.
import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

describe('back answers bad requests and stays up', () => {
  let server: Server;
  let api: string;
  let token: string;

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: 'unused',
      REDIS_URL: 'redis://127.0.0.1:1',
      REDIS_AUTO_CONNECT: 'false',
      NODE_ENV: 'development',
      JWT_SECRET: 'test',
      ENCRYPTION_KEY: 'ab'.repeat(32),
      INTERNAL_API_KEY: 'test',
      OPENWA_API_KEY: 'test',
      JWT_EXPIRES_IN: '1h',
      SHOPIFY_API_SECRET: 'test',
      OPENWA_WEBHOOK_SECRET: 'whatsapp-secret',
    });
    // db.config takes this one. It only knows the login check, so every other query fails.
    Object.assign(globalThis, { prisma: { merchant: { findUnique: async () => ({ id: 'm1' }) } } });
    // Imported late: config reads the environment when it loads.
    const { redis } = await import('../config');
    mock.method(redis, 'get', async () => null);
    token = (await import('../lib/jwt')).generateToken({ merchantId: 'm1', email: 'a@example.test' });
    server = createServer((await import('../app')).app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  // BullMQ keeps trying to reach Redis.
  after(() => {
    server?.close();
    setTimeout(() => process.exit(), 100);
  });

  const call = (method: string, path: string, body?: object) =>
    fetch(`${api}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });

  const cursorOf = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const brokenCursors: [string, string][] = [
    ['not JSON', 'cursor=!!!'],
    ['no fields', `cursor=${cursorOf({ x: 1 })}`],
    ['null', `cursor=${cursorOf(null)}`],
    ['a bad date', `cursor=${cursorOf({ createdAt: 'yesterday', id: 'o1' })}`],
    ['an id that is not text', `cursor=${cursorOf({ createdAt: '2026-01-01T00:00:00.000Z', id: { not: 'o1' } })}`],
    ['an id Postgres refuses', `cursor=${cursorOf({ createdAt: '2026-01-01T00:00:00.000Z', id: '\0' })}`],
    ['sent as an object', 'cursor[a]=1'],
  ];
  for (const path of ['/orders', '/products', '/customers', '/escalations']) {
    it(`GET ${path} answers 400 to a broken cursor`, async () => {
      for (const [name, query] of brokenCursors) {
        assert.equal((await call('GET', `${path}?${query}`)).status, 400, name);
      }
    });
  }

  it('an unknown order status is refused', async () => {
    const res = await call('PATCH', '/orders/bulk-status', { orderIds: ['o1'], status: 'BANANA' });

    assert.equal(res.status, 400);
  });

  for (const path of ['/agent-config', '/onboarding/status', '/products', '/orders/ids', '/delivery/status', '/delivery/providers', '/delivery/config', '/store-connection/status']) {
    it(`GET ${path} answers 500 when the database fails`, async () => {
      assert.equal((await call('GET', path)).status, 500);
    });
  }

  // Values that cannot become text broke the code before its try/catch. The first one needs no login.
  it('Shopify routes answer strange values', async () => {
    assert.equal((await call('GET', '/store-connection/shopify/callback?hmac=x&a[toString]=1')).status, 500);
    assert.equal((await call('PATCH', '/store-connection/shopify/store-settings', { currency: { toString: 1 } })).status, 500);
  });

  // Two spaces: the exact bytes are signed, not the parsed JSON.
  const ping = '{"event":"ping",  "sessionId":"s1"}';
  // HMAC-SHA256 of `ping` with the secret above, computed outside this code.
  const pingSignature = 'sha256=a01332410c8dc63a6a0fc78cd644be03bbf352c7ce05486a7ba877025fd575fd';
  const whatsapp = (body: string, signature?: string) =>
    fetch(`${api}/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(signature && { 'x-openwa-signature': signature }) },
      body,
      signal: AbortSignal.timeout(3000),
    });

  it('a WhatsApp webhook signed by OpenWA is accepted', async () => {
    assert.equal((await whatsapp(ping, pingSignature)).status, 200);
  });

  const forged: [string, string, string?][] = [
    ['no signature', ping],
    ['a short signature', ping, 'sha256=abc'],
    ['a wrong signature', ping, `sha256=${'0'.repeat(64)}`],
    ['a changed body', ping.replace('s1', 's2'), pingSignature],
  ];
  for (const [name, body, signature] of forged) {
    it(`a WhatsApp webhook with ${name} is refused, in dev too`, async () => {
      assert.equal((await whatsapp(body, signature)).status, 401);
    });
  }

  it('the test routes exist in dev only', async (t) => {
    const { config } = await import('../config');
    const routes = ['/orders/simulate-order', '/messages/fake-messages'];

    // 400: the route is there and refuses the empty body.
    for (const path of routes) assert.equal((await call('POST', path, {})).status, 400);

    config.isDev = false;
    t.after(() => { config.isDev = true; });
    for (const path of routes) assert.equal((await call('POST', path, {})).status, 404);
  });

  it('a parcel can only be made with ship-order, which checks the owner', async () => {
    assert.equal((await call('POST', '/delivery/parcels', { orderId: 'o1' })).status, 404);
  });
});
