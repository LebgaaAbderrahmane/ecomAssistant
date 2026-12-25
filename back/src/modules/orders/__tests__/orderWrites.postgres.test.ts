// Writes that change an order and its conversation together. Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { OrderStatus } from '@prisma/client';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;

describe('order and conversation writes on real Postgres', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  const loadBack = async () => ({
    prisma: (await import('../../../config/db.config')).default,
    redis: (await import('../../../config')).redis,
    ...(await import('../../ai/tools/registry')),
    ...(await import('../orders.service')),
    ...(await import('../../fakeMessages/fakeMessages.service')),
    ...(await import('../../../queues/message.queue')),
    ...(await import('../../../queues/order.queue')),
  });
  let back: Awaited<ReturnType<typeof loadBack>>;
  let ids: { merchantId: string; customerId: string; conversationId: string; orderId: string };

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
      ENCRYPTION_KEY: 'ab'.repeat(32),
      JWT_EXPIRES_IN: '1h',
    });
    back = await loadBack();
  });

  // Redis and BullMQ keep connections open.
  after(() => void setTimeout(() => process.exit(), 100));

  const makeShop = async (status: OrderStatus = 'PENDING') => {
    const { prisma } = back;
    const merchant = await prisma.merchant.create({ data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop' } });
    const customer = await prisma.customer.create({ data: { merchantId: merchant.id, name: 'Client', phone: 'fake-phone' } });
    const order = await prisma.order.create({
      data: { merchantId: merchant.id, customerId: customer.id, platformOrderId: '1', wilaya: 'Oran', commune: 'Oran', totalAmount: 100, status },
    });
    const conversation = await prisma.conversation.create({
      data: { merchantId: merchant.id, customerId: customer.id, currentOrderId: order.id, state: 'WAITING_CONFIRMATION', followUpPlannedAt: new Date() },
    });
    return { merchantId: merchant.id, customerId: customer.id, conversationId: conversation.id, orderId: order.id };
  };

  beforeEach(async () => {
    ids = await makeShop();
  });

  const saved = async ({ orderId, conversationId } = ids) => ({
    order: await back.prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
    conversation: await back.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } }),
  });

  for (const [tool, status] of [['cancelOrder', 'CANCELLED'], ['confirmOrder', 'CONFIRMED']] as const) {
    it(`${tool}: when the second write fails, the first is undone and a retry does both`, async () => {
      // No such conversation, so its update fails after the order update.
      assert.equal((await back.executeTool(tool, { ...ids, conversationId: 'missing' })).errorCode, 'INTERNAL');
      assert.equal((await saved()).order.status, 'PENDING');

      assert.equal((await back.executeTool(tool, ids)).success, true);
      const { order, conversation } = await saved();
      assert.deepEqual([order.status, conversation.state], [status, status]);
    });
  }

  it('escalateConversation: when the notification fails, the takeover is undone and a retry tells the merchant once', async () => {
    const args = { ...ids, reason: 'asked_human' };
    // No such merchant, so the notification fails after the takeover.
    assert.equal((await back.executeTool('escalateConversation', { ...args, merchantId: 'missing' })).success, false);
    assert.equal((await saved()).conversation.takenOverByHuman, false);

    const results = await Promise.all([1, 2].map(() => back.executeTool('escalateConversation', args)));
    assert.deepEqual(results.map((r) => r.data?.escalated).sort(), [false, true]);
    assert.equal((await saved()).conversation.takenOverByHuman, true);
    assert.equal(await back.prisma.notification.count({ where: { merchantId: ids.merchantId } }), 1);
  });

  for (const [status, state] of [
    ['PENDING', 'WAITING_CONFIRMATION'],
    ['CONFIRMED', 'CONFIRMED'],
    ['SHIPPED', 'SHIPPING'],
    ['DELIVERED', 'FINISHED'],
    ['CANCELLED', 'CANCELLED'],
  ] as const) {
    it(`bulkUpdateStatus ${status}: the conversation follows, and the customer can still ask about the order`, async () => {
      assert.equal(await back.bulkUpdateStatus(ids.merchantId, [ids.orderId], status), 1);

      const { order, conversation } = await saved();
      assert.deepEqual([order.status, conversation.state], [status, state]);
      assert.equal(conversation.currentOrderId, ids.orderId);
      // A planned reminder would still ask the customer to confirm.
      assert.equal(conversation.followUpPlannedAt === null, status !== 'PENDING');
      const answer = await back.executeTool('getOrderStatus', { ...ids, orderId: conversation.currentOrderId });
      assert.equal(answer.data?.status, status);
    });
  }

  it('bulkUpdateStatus keeps the reminders of a customer who confirmed: they are about something else, like a new order', async () => {
    const confirmed = await makeShop('CONFIRMED');
    await back.bulkUpdateStatus(confirmed.merchantId, [confirmed.orderId], 'CANCELLED');
    assert.ok((await saved(confirmed)).conversation.followUpPlannedAt);
  });

  it("bulkUpdateStatus never touches another shop's order or conversation", async () => {
    const other = await makeShop();
    assert.equal(await back.bulkUpdateStatus(ids.merchantId, [other.orderId], 'CANCELLED'), 0);

    const { order, conversation } = await saved(other);
    assert.deepEqual([order.status, conversation.state], ['PENDING', 'WAITING_CONFIRMATION']);
    assert.ok(conversation.followUpPlannedAt);
  });

  it('a customer whose order ended can write and order again: they keep their one conversation', async () => {
    // No Redis here: the queues are fake, and so is the place in the line of a conversation.
    mock.method(back.redis, 'eval', async () => 0);
    mock.method(back.messageQueue, 'add', async () => ({}));
    mock.method(back.orderQueue, 'add', async () => ({}));
    const { merchantId, orderId, conversationId } = ids;
    const product = await back.prisma.product.create({
      data: { merchantId, platformProductId: '1', name: 'Shoes', price: 100, images: [], variants: [] },
    });
    const who = { merchantId, customerPhone: 'fake-phone' };

    for (const status of ['DELIVERED', 'CANCELLED'] as const) {
      await back.bulkUpdateStatus(merchantId, [orderId], status);
      assert.equal((await back.ingestFakeMessage({ ...who, text: 'hi' })).conversationId, conversationId);
      await back.bulkUpdateStatus(merchantId, [orderId], status);
      const made = await back.ingestOrder({ ...who, productId: product.id, quantity: 1, wilaya: 'Oran', address: 'x', platformOrderId: status });
      assert.equal(made.conversationId, conversationId);
      await back.prisma.conversation.update({ where: { id: conversationId }, data: { currentOrderId: orderId } });
    }
  });

  it('a list page past the last row is empty, not an error', async () => {
    const cursor = Buffer.from(JSON.stringify({ createdAt: '2000-01-01T00:00:00.000Z', id: 'a' })).toString('base64url');
    const { getCustomers } = await import('../../customers/customers.service');
    const { getProducts } = await import('../../products/products.service');
    const { getEscalations } = await import('../../escalations/escalations.service');
    for (const list of [back.getOrders, getCustomers, getProducts, getEscalations]) {
      const page = await list({ merchantId: ids.merchantId, cursor });
      assert.deepEqual([page.data, page.pagination.prevCursor], [[], null]);
    }
  });
});
