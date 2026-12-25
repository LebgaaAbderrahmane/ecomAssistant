// At a plan limit everything is saved and the agent pauses.
// Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

describe('plan limit and plan end', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  let load: Awaited<ReturnType<typeof loadBack>>;
  let server: Server;
  let merchantId: string;
  let customerId: string;

  // Imported late: config reads the environment when it loads.
  const loadBack = async () => ({
    prisma: (await import('../../../config/db.config')).default,
    app: (await import('../../../app')).app,
    billing: (await import('../billing.service')).billingService,
    notifications: (await import('../../whatsapp/notification.service')).notificationService,
    ShopifyConnection: (await import('../../../connections/ShopifyConnection')).ShopifyConnection,
    ...(await import('../../ai/agent.bridge')),
    ...(await import('../../ai/tools/registry')),
    ...(await import('../../fakeMessages/fakeMessages.service')),
    ...(await import('../../orders/orders.service')),
  });

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY', 'SHOPIFY_API_SECRET'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
      ENCRYPTION_KEY: 'ab'.repeat(32),
      JWT_EXPIRES_IN: '1h',
      OPENWA_URL: 'http://127.0.0.1:1',
    });
    load = await loadBack();
    server = load.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
  });

  // Redis and BullMQ keep connections open.
  after(() => {
    server.close();
    setTimeout(() => process.exit(), 100);
  });

  beforeEach(async () => {
    const merchant = await load.prisma.merchant.create({
      data: {
        email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop',
        agentConfig: { create: { isActive: true, followUpDelays: [] } },
        customers: { create: { phone: '+213600000000', name: 'Client' } },
      },
      include: { customers: true },
    });
    merchantId = merchant.id;
    customerId = merchant.customers[0].id;
  });

  /** Base: 300 orders and 1,000 conversations each month. */
  const basePlan = (start: Date, end: Date) => {
    const plan = { status: 'active', planKey: 'base', trialEndsAt: start, currentPeriodStart: start, currentPeriodEnd: end };
    return load.prisma.subscription.upsert({ where: { merchantId }, update: plan, create: { merchantId, ...plan } });
  };
  const endedPlan = () => basePlan(daysAgo(40), daysAgo(9));
  const addOrders = (count: number, dates: { createdAt?: Date; platformCreatedAt?: Date } = {}) =>
    load.prisma.order.createMany({
      data: Array.from({ length: count }, () => ({
        merchantId, customerId, platformOrderId: randomUUID(), wilaya: 'Oran', commune: 'Oran', totalAmount: 1, ...dates,
      })),
    });
  const agentAnswers = () => load.mayMessageCustomer({ merchantId, customerId });
  const alerts = () => load.prisma.notification.findMany({ where: { merchantId, type: 'agent_paused' } });
  const shopify = () => new load.ShopifyConnection(merchantId, 'unused', 'unused');
  const shopifyOrder = (id: number, createdAt = new Date()) => ({
    id, created_at: createdAt.toISOString(), financial_status: 'pending', total_price: '100',
    customer: { first_name: 'Ali', phone: '+213600000001' }, line_items: [{ product_id: null, title: 'Nike', quantity: 1, price: '100' }],
  });

  describe('the plan ended: everything is still saved', () => {
    beforeEach(() => endedPlan());

    it('a Shopify order', async () => {
      assert.equal((await shopify().upsertOrders([shopifyOrder(1)])).length, 1);
    });

    for (const event of ['message.received', 'message.sent']) {
      it(`a WhatsApp message of a new chat: ${event}`, async () => {
        const sessionId = randomUUID();
        await load.prisma.whatsAppSession.create({ data: { merchantId, sessionId, status: 'connected' } });
        const chat = '213600000002@c.us';
        const data = { id: randomUUID(), from: chat, to: chat, body: 'salam' };
        const body = JSON.stringify({ event, sessionId, data });
        const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/whatsapp/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-openwa-signature': `sha256=${createHmac('sha256', 'test').update(body).digest('hex')}` },
          body,
        });
        assert.equal(res.status, 200);
        const saved = await load.prisma.message.findUniqueOrThrow({ where: { whatsappMessageId: data.id }, include: { conversation: true } });
        assert.deepEqual([saved.content, saved.conversation.merchantId], ['salam', merchantId]);
      });
    }

    it('an order made by the agent, a simulated order and a simulated message', async () => {
      const { prisma } = load;
      await prisma.commune.createMany({ data: [{ name: 'Es Senia', wilaya: 'Oran', wilayaCode: 31 }], skipDuplicates: true });
      const product = await prisma.product.create({ data: { merchantId, platformProductId: '1', name: 'Shoes', price: 100, images: [], variants: [] } });
      const { conversationId } = await load.ingestFakeMessage({ merchantId, customerPhone: '+213600000000', text: 'salam' });
      const place = { wilaya: 'Oran', commune: 'Es Senia', address: 'rue 1' };

      const made = await load.executeTool('createOrder', {
        ...place, items: [{ productId: product.id, quantity: 1 }], merchantId, customerId, conversationId,
      });
      await load.ingestOrder({ ...place, merchantId, productId: product.id, quantity: 1, customerPhone: '+213600000003' });

      assert.equal(made.success, true, made.error);
      assert.equal(await prisma.order.count({ where: { merchantId } }), 2);
    });
  });

  describe('the agent pauses', () => {
    it('after the last order of the plan, not before it', async () => {
      await basePlan(daysAgo(5), daysAgo(-25));
      await addOrders(300);
      assert.equal(await agentAnswers(), true);
      await addOrders(1);
      assert.equal(await agentAnswers(), false);
    });

    it('after the last conversation of the plan', async () => {
      await basePlan(daysAgo(5), daysAgo(-25));
      const customers = Array.from({ length: 1001 }, () => ({ id: randomUUID(), merchantId }));
      await load.prisma.customer.createMany({ data: customers });
      const chats = customers.map(({ id }) => ({ merchantId, customerId: id }));
      await load.prisma.conversation.createMany({ data: chats.slice(1) });
      assert.equal(await agentAnswers(), true);
      await load.prisma.conversation.createMany({ data: chats.slice(0, 1) });
      assert.equal(await agentAnswers(), false);
    });

    it('when the trial ended', async () => {
      await load.prisma.merchant.update({ where: { id: merchantId }, data: { createdAt: daysAgo(15) } });
      assert.equal(await agentAnswers(), false);
    });
  });

  describe('the merchant is told', () => {
    it('once per period, also when many messages come at the same moment', async () => {
      await basePlan(daysAgo(35), daysAgo(-25));
      await addOrders(301, { createdAt: daysAgo(1) });
      await Promise.all(Array.from({ length: 10 }, agentAnswers));
      await agentAnswers();
      assert.equal((await alerts()).length, 1);

      // The alert was in the month before.
      await load.prisma.subscription.update({ where: { merchantId }, data: { pauseNotifiedAt: daysAgo(10) } });
      await agentAnswers();
      assert.equal((await alerts()).length, 2);
    });

    it('again when the plan ends after its limit was reached', async () => {
      await endedPlan();
      await load.prisma.subscription.update({ where: { merchantId }, data: { pauseNotifiedAt: daysAgo(12) } });
      await agentAnswers();
      await agentAnswers();
      assert.equal((await alerts()).length, 1);
    });

    it('by a new Shopify order, also when WhatsApp is not connected', async () => {
      await endedPlan();
      await shopify().upsertOrders([shopifyOrder(1), shopifyOrder(2)]);
      assert.equal((await alerts()).length, 1);
    });

    it('at the next message when the alert could not be saved', async (t) => {
      await endedPlan();
      const broken = t.mock.method(load.notifications, 'createNotification', async () => { throw new Error('db down'); });
      assert.equal(await agentAnswers(), false);
      broken.mock.restore();
      await agentAnswers();
      assert.equal((await alerts()).length, 1);
    });

    it('not when the merchant turned the agent off', async () => {
      await endedPlan();
      await load.prisma.agentConfig.update({ where: { merchantId }, data: { isActive: false } });
      await agentAnswers();
      assert.equal((await alerts()).length, 0);
    });
  });

  describe('the pause ends', () => {
    it('when a plan that ended is paid again', async () => {
      await endedPlan();
      assert.equal(await agentAnswers(), false);
      await load.billing.handleWebhookEvent({ kind: 'paid', merchantId, plan: 'base', checkoutId: randomUUID() });
      assert.equal(await agentAnswers(), true);
    });

    it('when the merchant takes a bigger plan', async () => {
      await basePlan(daysAgo(5), daysAgo(-25));
      await addOrders(301, { createdAt: daysAgo(1) });
      assert.equal(await agentAnswers(), false);
      await load.billing.handleWebhookEvent({ kind: 'paid', merchantId, plan: 'max', checkoutId: randomUUID() });
      assert.equal(await agentAnswers(), true);
    });

    it('when a new month of the plan starts', async () => {
      await addOrders(301, { createdAt: daysAgo(10) });
      await basePlan(daysAgo(20), daysAgo(-40));
      assert.equal(await agentAnswers(), false);
      // Paid two months ahead, and the second one started 4 days ago.
      await basePlan(daysAgo(35), daysAgo(-25));
      assert.equal(await agentAnswers(), true);
    });
  });

  describe('orders imported from Shopify count by their Shopify date', () => {
    const used = async () => (await load.billing.getSummary(merchantId)).usage.orders;
    beforeEach(() => basePlan(daysAgo(5), daysAgo(-25)));

    it('an old one does not count, a new one does', async () => {
      await shopify().upsertOrders([shopifyOrder(1, daysAgo(60)), shopifyOrder(2)], true);
      assert.equal(await load.prisma.order.count({ where: { merchantId } }), 2);
      assert.equal(await used(), 1);
    });

    it('many old ones do not pause the agent', async () => {
      await addOrders(301, { platformCreatedAt: daysAgo(60) });
      assert.equal(await agentAnswers(), true);
    });

    it('one saved before this rule gets its date at the next sync', async () => {
      const order = shopifyOrder(1, daysAgo(60));
      await shopify().upsertOrders([order]);
      await load.prisma.order.updateMany({ where: { merchantId }, data: { platformCreatedAt: null } });
      assert.equal(await used(), 1);
      await shopify().upsertOrders([order]);
      assert.equal(await used(), 0);
    });
  });
});
