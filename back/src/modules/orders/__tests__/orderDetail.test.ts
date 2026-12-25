import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { EventEmitter } from 'node:events';
import type { Router } from 'express';
import type { OrderWithRelations } from '../serializeOrder';

// Unit tests do not need a live Redis; keep the config client lazy.
process.env.REDIS_AUTO_CONNECT = 'false';

// The routes and service load the config on import, and the config refuses to load without these.
for (const key of [
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'CHARGILY_BASE_URL',
  'CHARGILY_PUBLIC_KEY',
  'CHARGILY_PRIVATE_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'INTERNAL_API_KEY',
  'OPENWA_API_KEY',
  'OPENWA_WEBHOOK_SECRET',
]) {
  process.env[key] ||= 'test';
}
process.env.ENCRYPTION_KEY ||= 'ab'.repeat(32);
const { default: ordersRouter } = await import('../orders.routes');
const { getOrderById } = await import('../orders.service');
const { orderInclude } = await import('../serializeOrder');
const { authenticate } = await import('../../../middlwares/auth.middlware');
const { orderQueue } = await import('../../../queues/order.queue');
const { messageQueue } = await import('../../../queues/message.queue');
// Close the queue clients so the test process can exit.
after(async () => {
  for (const queue of [orderQueue, messageQueue]) {
    await queue.close();
    // close() removes every listener. Without this one, a Redis lookup that fails just after it crashes the file.
    (queue as unknown as { connection: EventEmitter }).connection.on('error', () => {});
  }
});

const makeOrder = (overrides: Partial<OrderWithRelations> = {}): OrderWithRelations => ({
  id: 'ord-1',
  merchantId: 'mer-1',
  customerId: 'cus-1',
  platformOrderId: '6001',
  orderNumber: '0047',
  wilaya: 'Alger',
  commune: 'Bab Ezzouar',
  address: '12 rue des Tests',
  totalAmount: 12900,
  deliveryCost: 500,
  status: 'PENDING',
  trackingNumber: 'TRK-123',
  deliveryProvider: 'yalidine',
  noAnswerAt: new Date('2026-12-17T10:00:00.000Z'),
  notifyPending: false,
  notifyFailures: 0,
  platformCreatedAt: null,
  currency: 'DZD',
  createdAt: new Date('2026-12-16T09:00:00.000Z'),
  updatedAt: new Date('2026-12-17T10:00:00.000Z'),
  customer: { id: 'cus-1', name: 'Amina', phone: '+213555000111' },
  conversation: { takenOverByHuman: true },
  items: [
    {
      id: 'item-1',
      orderId: 'ord-1',
      productId: 'prod-1',
      productName: 'Montre connectée',
      variantId: null,
      optionLabel: '',
      quantity: 1,
      unitPrice: 12400,
      position: 0,
    },
  ],
  ...overrides,
});

const routeLayerIndex = (router: Router, method: string, path: string): number =>
  (router as any).stack.findIndex(
    (layer: any) => layer.route?.path === path && layer.route.methods[method],
  );

const routeHandles = (router: Router, method: string, path: string): unknown[] => {
  const layer = (router as any).stack.find(
    (l: any) => l.route?.path === path && l.route.methods[method],
  );
  return layer?.route.stack.map((s: any) => s.handle) ?? [];
};

describe('GET /orders/:id', () => {
  it('is authenticated and registered after /ids', () => {
    const idsIndex = routeLayerIndex(ordersRouter, 'get', '/ids');
    const detailIndex = routeLayerIndex(ordersRouter, 'get', '/:id');

    assert.ok(idsIndex >= 0);
    assert.ok(detailIndex > idsIndex);
    const handles = routeHandles(ordersRouter, 'get', '/:id');
    assert.equal(handles[0], authenticate);
    assert.equal(handles.length, 2);
  });

  it('scopes the lookup by id and merchantId and returns the list row shape', async () => {
    let receivedArgs: any;
    const order = await getOrderById('mer-1', 'ord-1', async (args) => {
      receivedArgs = args;
      return makeOrder();
    });

    assert.deepEqual(receivedArgs, {
      where: { id: 'ord-1', merchantId: 'mer-1' },
      include: orderInclude,
    });
    assert.ok(order);
    assert.equal(order.customerName, 'Amina');
    assert.equal(order.customerPhone, '+213555000111');
    assert.equal('productName' in order, false);
    assert.equal('quantity' in order, false);
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].productName, 'Montre connectée');
    assert.equal(order.items[0].quantity, 1);
    assert.equal(order.items[0].unitPrice, 12400);
    assert.deepEqual(order.customer, { id: 'cus-1', name: 'Amina', phone: '+213555000111' });
    assert.deepEqual(order.conversation, { takenOverByHuman: true });
    assert.equal(order.trackingNumber, 'TRK-123');
    assert.equal(order.deliveryProvider, 'yalidine');
    assert.equal(order.noAnswerAt?.toISOString(), '2026-12-17T10:00:00.000Z');
  });

  it('returns null when the order belongs to another merchant or does not exist', async () => {
    let receivedArgs: any;
    const order = await getOrderById('mer-2', 'ord-1', async (args) => {
      receivedArgs = args;
      return null;
    });

    assert.equal(order, null);
    assert.deepEqual(receivedArgs.where, { id: 'ord-1', merchantId: 'mer-2' });
  });

  it('falls back to empty customer name/phone when the customer has no name', async () => {
    const order = await getOrderById('mer-1', 'ord-1', async () =>
      makeOrder({ customer: { id: 'cus-1', name: null, phone: '+213555000111' } }),
    );

    assert.equal(order?.customerName, '');
    assert.equal(order?.customerPhone, '+213555000111');
  });
});
