// A webhook is only a hint: the status comes from the delivery company's API. The database and that API are faked.
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import axios from 'axios';

const base64 = (text: string) => Buffer.from(text).toString('base64');
/** What Maystro posts: JSON, encoded twice. */
const maystro = (status: number, tracking = 'MAY-1') =>
  ({ message: { data: base64(base64(JSON.stringify({ event: 'order', payload: { status, display_id_order: tracking } }))) } });

describe('delivery webhooks', () => {
  let server: Server;
  let url: string;
  let order: { id: string; status: string; [key: string]: unknown };
  let realStatus: number | Error;
  let asked: { path: string; authorization: string }[];
  let notified: number;
  // Orders of other merchants with the same number.
  let others: (typeof order)[];
  // The saved keys of each merchant. m1 is the normal one.
  let keys: Record<string, { apiId: string | null; apiToken: string }>;
  let encrypt: (secret: string) => string;

  before(async () => {
    const unused = [
      'JWT_SECRET', 'JWT_EXPIRES_IN', 'CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'DATABASE_URL', 'SHOPIFY_API_SECRET', 'INTERNAL_API_KEY',
      'OPENWA_API_KEY', 'OPENWA_WEBHOOK_SECRET',
    ];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      REDIS_URL: 'redis://127.0.0.1:1',
      REDIS_AUTO_CONNECT: 'false',
      ENCRYPTION_KEY: 'ab'.repeat(32),
    });
    Object.assign(globalThis, {
      prisma: {
        order: {
          findMany: async ({ where }: any) =>
            [...others, order]
              .filter((o) => where.deliveryProvider === o.deliveryProvider && where.OR.some((or: any) => or.trackingNumber === o.trackingNumber))
              .map((o) => ({ ...o })),
          updateMany: async ({ where, data }: any) => {
            const found = [...others, order].find((o) => o.id === where.id)!;
            if (found.status === where.status.not) return { count: 0 };
            Object.assign(found, data);
            return { count: 1 };
          },
        },
        deliveryProviderConfig: { findUnique: async ({ where }: any) => ({ provider: 'maystro', isConnected: true, ...keys[where.merchantId] }) },
        // The first thing the WhatsApp message needs. No session: nothing is sent.
        whatsAppSession: { findUnique: async () => (notified++, null) },
      },
    });
    mock.method(axios, 'create', ({ headers }: any) => ({
      get: async (path: string) => {
        asked.push({ path, authorization: headers.Authorization });
        if (realStatus instanceof Error) throw realStatus;
        return { data: { status: realStatus } };
      },
    }));
    encrypt = (await import('../../../lib/crypto')).encryptToken;
    server = createServer((await import('../../../app')).app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/delivery/webhook`;
  });

  beforeEach(() => {
    order = {
      id: 'o1', merchantId: 'm1', customerId: 'c1', status: 'CONFIRMED', trackingNumber: 'MAY-1', deliveryProvider: 'maystro',
      platformOrderId: 'p1', totalAmount: 1000, wilaya: 'Oran', items: [], customer: { name: 'Client', phone: '+213600000000' },
    };
    others = [];
    keys = { m1: { apiId: encrypt(''), apiToken: encrypt('merchant-token') } };
    realStatus = 41;
    asked = [];
    notified = 0;
  });

  // BullMQ keeps trying to reach Redis.
  after(() => {
    server?.close();
    setTimeout(() => process.exit(), 100);
  });

  const post = async (provider: string, body: object) => {
    const res = await fetch(`${url}/${provider}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, body: await res.json() };
  };

  it('a real delivery updates the order and tells the customer', async () => {
    const res = await post('maystro', maystro(41));

    assert.deepEqual(res, { status: 200, body: { received: true } });
    assert.equal(order.status, 'DELIVERED');
    assert.equal(notified, 1);
    assert.deepEqual(asked, [{ path: '/app/orders/MAY-1/', authorization: 'Token merchant-token' }]);
  });

  it('the status in the webhook is not trusted', async () => {
    realStatus = 15;

    await post('maystro', maystro(41));

    assert.equal(order.status, 'SHIPPED');
  });

  it('nothing changes when Maystro has no final status for the parcel', async () => {
    realStatus = 4;

    await post('maystro', maystro(41));

    assert.equal(order.status, 'CONFIRMED');
    assert.equal(notified, 0);
  });

  it('the same webhook twice tells the customer once', async () => {
    await post('maystro', maystro(41));
    await post('maystro', maystro(41));

    assert.equal(notified, 1);
  });

  it('nothing changes when Maystro does not answer, and the webhook gets an error', async () => {
    realStatus = new Error('down');

    assert.equal((await post('maystro', maystro(41))).status, 502);
    assert.equal(order.status, 'CONFIRMED');
  });

  it('a merchant with a key we cannot read does not stop the others', async (t) => {
    const logs = t.mock.method(console, 'error', () => {});
    others = [{ ...order, id: 'o2', merchantId: 'm2' }];
    keys.m2 = { apiId: 'old-id', apiToken: 'old-plain-token' };

    assert.equal((await post('maystro', maystro(41))).status, 502);

    assert.equal(others[0].status, 'CONFIRMED');
    assert.equal(order.status, 'DELIVERED');
    const logged = logs.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
    assert.match(logged, /merchant m2/);
    assert.doesNotMatch(logged, /old-plain-token|old-id/);
  });

  it('a connected merchant without an API id works', async () => {
    keys.m1.apiId = null;

    await post('maystro', maystro(41));

    assert.equal(order.status, 'DELIVERED');
  });

  it('an order sent with another company is left alone', async () => {
    order.deliveryProvider = 'noest';

    await post('maystro', maystro(41));

    assert.equal(order.status, 'CONFIRMED');
    assert.equal(asked.length, 0);
  });

  it('a body that is not from Maystro changes nothing', async () => {
    for (const body of [{}, { message: { data: 'x' } }, maystro(41, '')]) assert.equal((await post('maystro', body)).status, 200);
    assert.equal(asked.length, 0);
  });

  for (const provider of ['yalidine', 'noest', 'procolis', 'unknown', 'constructor']) {
    it(`a webhook for ${provider} is refused`, async () => {
      assert.equal((await post(provider, maystro(41))).status, 403);
      assert.equal(order.status, 'CONFIRMED');
    });
  }

  it('too many webhooks are slowed down', async () => {
    const statuses = await Promise.all(Array.from({ length: 310 }, () => post('unknown', {}).then(({ status }) => status)));

    assert.ok(statuses.includes(429));
  });
});
