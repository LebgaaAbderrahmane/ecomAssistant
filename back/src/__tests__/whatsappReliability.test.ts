// WhatsApp problems (restart, lost session, failed send), seen from the webhook, the API and the regular check.
// Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, beforeEach, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;

describe('WhatsApp reliability', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  // The fake OpenWA. Other test files share the database, so a session it does not know gets an error, not 404.
  const openwa = { sessions: new Map<string, string>(), started: [] as string[], sends: 0, sendFails: false, down: false };
  let servers: Server[] = [];
  let api: string;
  let load: Awaited<ReturnType<typeof loadBack>>;
  let shop: { merchantId: string; sessionId: string; token: string };

  // Imported late: config reads the environment when it loads.
  const loadBack = async () => ({
    prisma: (await import('../config/db.config')).default,
    app: (await import('../app')).app,
    generateToken: (await import('../lib/jwt')).generateToken,
    conversations: (await import('../modules/whatsapp/conversation.service')).conversationService,
    messageQueue: (await import('../queues/message.queue')).messageQueue,
    ...(await import('../modules/whatsapp/sessionCheck')),
    ...(await import('../modules/whatsapp/whatsapp.controller')),
  });

  const listen = (server: Server) =>
    new Promise<string>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });

  const answerAsOpenWA = (method: string, url: string): [number, object] => {
    const [, id, action] = url.match(/^\/api\/sessions\/([^/]+)\/?(.*)$/) ?? [];
    const status = openwa.sessions.get(id);
    if (openwa.down || !status) return [500, { message: 'down' }];
    if (status === 'gone') return [404, { message: 'not found' }];
    if (action === 'start') {
      // Like the real one: a failed session keeps its engine, so it must be stopped first.
      if (status !== 'disconnected') return [400, { message: 'Session is already started' }];
      openwa.sessions.set(id, 'initializing');
      openwa.started.push(id);
    }
    if (action === 'messages/send-text') {
      openwa.sends++;
      return openwa.sendFails ? [400, { message: 'bad number' }] : [201, { messageId: `wa-${randomUUID()}` }];
    }
    if (action === 'stop') openwa.sessions.set(id, 'disconnected');
    return [200, { id, status: openwa.sessions.get(id), phone: null }];
  };

  before(async () => {
    const whatsapp = createServer((req, res) => {
      req.resume().on('end', () => {
        const [code, body] = answerAsOpenWA(req.method!, req.url!);
        res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      });
    });
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
      JWT_SECRET: 'test',
      ENCRYPTION_KEY: 'ab'.repeat(32),
      INTERNAL_API_KEY: 'test',
      OPENWA_API_KEY: 'test',
      JWT_EXPIRES_IN: '1h',
      SHOPIFY_API_SECRET: 'test',
      OPENWA_WEBHOOK_SECRET: 'test',
      OPENWA_URL: await listen(whatsapp),
    });
    load = await loadBack();
    const back = createServer(load.app);
    api = await listen(back);
    servers = [whatsapp, back];
  });

  // Redis and BullMQ keep connections open.
  after(() => {
    servers.forEach((server) => server.close());
    setTimeout(() => process.exit(), 100);
  });

  beforeEach(async () => {
    Object.assign(openwa, { sessions: new Map(), started: [], sends: 0, sendFails: false, down: false });
    const email = `${randomUUID()}@example.test`;
    const { id: merchantId } = await load.prisma.merchant.create({ data: { email, name: 'Test', shopName: 'Shop' } });
    const sessionId = randomUUID();
    await load.prisma.whatsAppSession.create({ data: { merchantId, sessionId, status: 'connecting' } });
    shop = { merchantId, sessionId, token: load.generateToken({ merchantId, email }) };
  });

  const webhook = (event: string, data: object) => {
    const body = JSON.stringify({ event, sessionId: shop.sessionId, data });
    return fetch(`${api}/whatsapp/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-openwa-signature': `sha256=${createHmac('sha256', 'test').update(body).digest('hex')}`,
      },
      body,
    });
  };
  /** OpenWA changes the status and tells back. */
  const statusEvent = async (status: string) => {
    openwa.sessions.set(shop.sessionId, status);
    assert.equal((await webhook('session.status', { status })).status, 200);
  };
  const call = (method: string, path: string) =>
    fetch(`${api}/whatsapp${path}`, { method, headers: { authorization: `Bearer ${shop.token}` } });
  const dashboardStatus = async () => ((await (await call('GET', '/session/status')).json()) as { status: string }).status;
  const savedStatus = async () =>
    (await load.prisma.whatsAppSession.findUniqueOrThrow({ where: { merchantId: shop.merchantId } })).status;

  describe('after an OpenWA restart', () => {
    /** OpenWA comes back with every session off, and tells nobody. */
    const restart = () => openwa.sessions.set(shop.sessionId, 'disconnected');

    it('a connected session is started again, and the saved status is the real one', async () => {
      await statusEvent('ready');
      restart();

      await load.checkSessions();

      assert.deepEqual(openwa.started, [shop.sessionId]);
      assert.equal(await savedStatus(), 'disconnected');
      await statusEvent('ready');
      assert.equal(await savedStatus(), 'connected');
    });

    it('a session the merchant disconnected stays off', async () => {
      await statusEvent('ready');
      assert.equal((await call('POST', '/session/disconnect')).status, 200);
      restart();

      await load.checkSessions();

      assert.deepEqual(openwa.started, []);
    });

    it('a session that was never linked is not started', async () => {
      await statusEvent('qr_ready');
      restart();

      await load.checkSessions();

      assert.deepEqual(openwa.started, []);
    });

    it('a device removed on the phone needs a new QR code: it is not started again', async () => {
      await statusEvent('ready');
      restart();
      await load.checkSessions();
      await statusEvent('qr_ready');
      restart();

      await load.checkSessions();

      assert.equal(openwa.started.length, 1);
    });

    it('a session saved as connected before this check existed is started again', async () => {
      await load.prisma.whatsAppSession.update({ where: { merchantId: shop.merchantId }, data: { status: 'ready' } });
      restart();

      await load.checkSessions();

      assert.deepEqual(openwa.started, [shop.sessionId]);
    });
  });

  it('a failed session is stopped, then started', async () => {
    await statusEvent('ready');
    openwa.sessions.set(shop.sessionId, 'failed');

    await load.checkSessions();

    assert.deepEqual(openwa.started, [shop.sessionId]);
  });

  it('a session that OpenWA does not know any more is shown as disconnected and not started', async () => {
    await statusEvent('ready');
    openwa.sessions.set(shop.sessionId, 'gone');

    await load.checkSessions();
    await load.checkSessions();

    assert.equal(await savedStatus(), 'disconnected');
    assert.deepEqual(openwa.started, []);
  });

  it('one broken session does not stop the check of the others', async () => {
    await statusEvent('ready');
    openwa.down = true;
    await load.checkSessions();
    openwa.down = false;
    openwa.sessions.set(shop.sessionId, 'disconnected');

    await load.checkSessions();

    assert.deepEqual(openwa.started, [shop.sessionId]);
  });

  describe('alerts to the merchant', () => {
    const alerts = async () =>
      (await load.prisma.notification.findMany({ where: { merchantId: shop.merchantId }, orderBy: { createdAt: 'asc' } }))
        .map((n) => n.type);

    it('none while the merchant waits for the QR scan', async () => {
      for (const status of ['qr_ready', 'disconnected', 'initializing', 'qr_ready', 'failed']) await statusEvent(status);
      await load.checkSessions();

      assert.deepEqual(await alerts(), []);
    });

    it('one when a device is removed on the phone, and one when it is linked again', async () => {
      for (const status of ['ready', 'disconnected', 'initializing', 'qr_ready', 'disconnected', 'qr_ready']) await statusEvent(status);
      assert.deepEqual(await alerts(), ['whatsapp_disconnected']);

      await statusEvent('ready');
      assert.deepEqual(await alerts(), ['whatsapp_disconnected', 'whatsapp_reconnected']);
    });

    it('one when the connection is lost for good, not one for each new try', async () => {
      for (const status of ['ready', 'initializing', 'failed', 'initializing', 'failed']) await statusEvent(status);

      assert.deepEqual(await alerts(), ['whatsapp_disconnected']);
    });

    it('none when a restart is repaired by the first check, one when the session is still off at the next', async () => {
      await statusEvent('ready');
      openwa.sessions.set(shop.sessionId, 'disconnected');
      await load.checkSessions();
      assert.deepEqual(await alerts(), []);

      openwa.sessions.set(shop.sessionId, 'disconnected');
      await load.checkSessions();
      assert.deepEqual(await alerts(), ['whatsapp_disconnected']);
    });

    it('none when the merchant disconnects', async () => {
      await statusEvent('ready');
      await call('POST', '/session/disconnect');
      await statusEvent('disconnected');
      await load.checkSessions();

      assert.deepEqual(await alerts(), []);
    });
  });

  describe('when OpenWA gives an error', () => {
    it('a connected session stays connected', async () => {
      await statusEvent('ready');
      openwa.down = true;

      assert.equal(await dashboardStatus(), 'connected');
      assert.equal((await call('GET', '/session/qr')).status, 202);
      assert.equal(await savedStatus(), 'connected');
    });

    it('a session it does not know any more is disconnected, and needs a new QR code', async () => {
      await statusEvent('ready');
      openwa.sessions.set(shop.sessionId, 'gone');

      assert.equal(await dashboardStatus(), 'disconnected');
      assert.equal((await call('GET', '/session/qr')).status, 409);
      assert.equal(await savedStatus(), 'disconnected');
    });
  });

  describe('a customer message that cannot enter the queue', () => {
    const customerMessage = () => ({ id: randomUUID(), from: '213600000000@c.us', senderPhone: '213600000000', body: 'salam' });
    const savedMessage = (id: string) => load.prisma.message.findUniqueOrThrow({ where: { whatsappMessageId: id } });

    const problems: [string, () => Promise<never>][] = [
      ['Redis gives an error', async () => { throw new Error('redis down'); }],
      ['Redis does not answer', () => new Promise(() => {})],
    ];
    for (const [name, add] of problems) {
      it(`${name}: OpenWA is told to send it again, and then it is queued`, async (t) => {
        const data = customerMessage();
        const broken = t.mock.method(load.messageQueue, 'add', add);
        assert.equal((await webhook('message.received', data)).status, 500);
        broken.mock.restore();

        assert.equal((await webhook('message.received', data)).status, 200);

        const { id, conversationId } = await savedMessage(data.id);
        assert.deepEqual((await load.messageQueue.getJob(id))?.data, { messageId: id, conversationId });
      });
    }

    it('a message that is already in the queue is not added again', async (t) => {
      const data = customerMessage();
      const add = t.mock.method(load.messageQueue, 'add');
      await webhook('message.received', data);
      await webhook('message.received', data);

      assert.equal(add.mock.callCount(), 1);
    });
  });

  it('a Follow-up job waits while a message of the same Conversation is first', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-01-01T12:00:00Z') });
    const { takePlace } = await import('../queues/conversationLine');
    await import('../workers/followUp.worker');
    const { enqueueFollowUp, followUpQueue } = await import('../queues/followUp.queue');
    const conversationId = randomUUID();
    await takePlace(conversationId, load.messageQueue.toKey(randomUUID()));
    await enqueueFollowUp({ conversationId, plannedAt: 1, step: 0, steps: 1 }, 0);
    const job = () => followUpQueue.getJob(`${conversationId}-1-0`);

    for (let i = 0; i < 50 && !(await (await job())?.isDelayed()); i++) await new Promise((resolve) => setTimeout(resolve, 100));

    assert.equal(await (await job())?.isDelayed(), true);
    assert.equal((await job())!.attemptsMade, 0);
  });

  it('a Follow-up job that runs late at night waits for the morning, and no message waits for it', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2030-01-01T23:00:00Z') });
    const { followUpWorker } = await import('../workers/followUp.worker');
    const { enqueueFollowUp, followUpQueue } = await import('../queues/followUp.queue');
    const { takePlace } = await import('../queues/conversationLine');
    const { redis } = await import('../config');
    const conversationId = randomUUID();
    await takePlace(conversationId, followUpQueue.toKey(`${conversationId}-1-0`));
    await enqueueFollowUp({ conversationId, plannedAt: 1, step: 0, steps: 1 }, 0);
    const job = () => followUpQueue.getJob(`${conversationId}-1-0`);

    for (let i = 0; i < 50 && !(await (await job())?.isDelayed()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await redis.exists(`conversation-line:${conversationId}`), 0);
    await followUpWorker.close();

    const waiting = await job();
    assert.equal(await waiting?.isDelayed(), true);
    assert.ok(waiting!.delay >= 9 * 3_600_000 && waiting!.delay <= 9.5 * 3_600_000, `${waiting!.delay} ms`);
    assert.equal(waiting!.attemptsMade, 0);
  });

  describe('the message of a website order', () => {
    const makeOrder = async () => {
      const { merchantId } = shop;
      await load.prisma.agentConfig.create({ data: { merchantId, isActive: true, followUpDelays: [] } });
      const customer = await load.prisma.customer.create({ data: { merchantId, phone: '+213600000000', name: 'Client' } });
      return load.prisma.order.create({
        data: { merchantId, customerId: customer.id, platformOrderId: randomUUID(), totalAmount: 100, wilaya: 'Oran', commune: 'Oran' },
      });
    };
    const waits = async (id: string) => (await load.prisma.order.findUniqueOrThrow({ where: { id } })).notifyPending;
    /** Skips the wait before the second try and the pause between orders. */
    const noWait = (t: TestContext) => {
      const real = globalThis.setTimeout;
      t.mock.method(globalThis, 'setTimeout', ((fn: () => void, ms?: number, ...args: []) =>
        real(fn, ms === 20_000 || ms === 3000 ? 0 : ms, ...args)) as never);
    };

    it('is not sent again when it went out but could not be saved', async (t) => {
      await statusEvent('ready');
      const order = await makeOrder();
      t.mock.method(load.conversations, 'addMessage', async () => { throw new Error('db down'); });

      await load.sendOrderNotification({ id: order.id });
      await load.sendMissedOrderNotifications(shop.merchantId);

      assert.equal(openwa.sends, 1);
      assert.equal(await waits(order.id), false);
    });

    it('stops after 3 failed sends, and the merchant is told once', async (t) => {
      noWait(t);
      await statusEvent('ready');
      const order = await makeOrder();
      openwa.sendFails = true;

      await load.sendOrderNotification({ id: order.id });
      for (let i = 0; i < 4; i++) await load.sendMissedOrderNotifications(shop.merchantId);

      // Each send is tried twice.
      assert.equal(openwa.sends, 6);
      assert.equal(await waits(order.id), false);
      const told = { merchantId: shop.merchantId, type: 'order_message_failed' };
      assert.equal(await load.prisma.notification.count({ where: told }), 1);
    });

    it('a send that fails because OpenWA is off does not count', async (t) => {
      noWait(t);
      await statusEvent('ready');
      const order = await makeOrder();
      openwa.down = true;
      await load.sendOrderNotification({ id: order.id });
      for (let i = 0; i < 4; i++) await load.sendMissedOrderNotifications(shop.merchantId);
      openwa.down = false;

      await load.sendMissedOrderNotifications(shop.merchantId);

      assert.equal(openwa.sends, 1);
      assert.equal(await waits(order.id), false);
    });
  });
});
