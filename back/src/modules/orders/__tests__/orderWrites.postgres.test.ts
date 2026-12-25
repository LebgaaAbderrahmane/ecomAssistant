// Writes that change an order and its conversation together. Needs a throwaway database (`prisma db push`): TEST_DATABASE_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { OrderStatus } from '@prisma/client';

const { TEST_DATABASE_URL } = process.env;

describe('order and conversation writes on real Postgres', { skip: !TEST_DATABASE_URL }, () => {
  const loadBack = async () => ({
    prisma: (await import('../../../config/db.config')).default,
    ...(await import('../../ai/tools/registry')),
  });
  let back: Awaited<ReturnType<typeof loadBack>>;
  let ids: { merchantId: string; customerId: string; conversationId: string; orderId: string };

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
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
});
