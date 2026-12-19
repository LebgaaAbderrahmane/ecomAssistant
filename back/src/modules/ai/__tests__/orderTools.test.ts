import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

// The tool registry loads the Gemini client, which throws without a key. This fake key is never sent anywhere.
process.env.GEMINI_API_KEY_1 ??= 'test-key';
const { default: prisma } = await import('../../../config/db.config');
const { executeTool } = await import('../tools/registry');

type Row = { id: string; status: string; trackingNumber: string | null };

const ids = { orderId: 'o1', merchantId: 'm1', customerId: 'c1', conversationId: 'conv1' };

// Prisma builds its model objects on demand, so a fake replaces the whole object on the client.
const originals = new Map<string, PropertyDescriptor | undefined>();
const fakeModel = (name: string, methods: unknown) => {
  if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(prisma, name));
  Object.defineProperty(prisma, name, { value: methods, configurable: true, writable: true });
};

// One order in a fake database. Only the calls the handlers make are faked.
const fakeOrder = (row: Row | null) => {
  const orderRow = row && {
    ...row, merchantId: 'm1', customerId: 'c1', productId: 'p1', productName: 'Nike', quantity: 1,
    wilaya: 'Oran', commune: 'Es Senia', address: 'x', deliveryCost: 600, totalAmount: 12600, currency: 'DZD',
  };
  const updates: unknown[] = [];
  fakeModel('order', {
    findFirst: async () => orderRow,
    update: async (args: { data: Record<string, unknown> }) => {
      updates.push(args.data);
      return { ...orderRow, ...args.data };
    },
  });
  fakeModel('conversation', { update: async () => ({}) });
  fakeModel('customer', { update: async () => ({}) });
  return { updates };
};

afterEach(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(prisma, name, descriptor);
    else delete (prisma as unknown as Record<string, unknown>)[name];
  }
  originals.clear();
});

describe('confirmOrder', () => {
  it('confirms a PENDING order', async () => {
    const db = fakeOrder({ id: 'o1', status: 'PENDING', trackingNumber: null });
    const result = await executeTool('confirmOrder', ids);
    assert.equal(result.success, true);
    assert.deepEqual(db.updates, [{ status: 'CONFIRMED' }]);
  });

  it('succeeds again on a CONFIRMED order and writes nothing', async () => {
    const db = fakeOrder({ id: 'o1', status: 'CONFIRMED', trackingNumber: null });
    const result = await executeTool('confirmOrder', ids);
    assert.equal(result.success, true);
    assert.equal(result.data?.status, 'CONFIRMED');
    assert.deepEqual(db.updates, []);
  });

  it('refuses a CANCELLED order', async () => {
    const db = fakeOrder({ id: 'o1', status: 'CANCELLED', trackingNumber: null });
    const result = await executeTool('confirmOrder', ids);
    assert.equal(result.errorCode, 'ORDER_ALREADY_CANCELLED');
    assert.deepEqual(db.updates, []);
  });

  for (const status of ['SHIPPED', 'DELIVERED']) {
    it(`refuses a ${status} order`, async () => {
      const db = fakeOrder({ id: 'o1', status, trackingNumber: 'T1' });
      const result = await executeTool('confirmOrder', ids);
      assert.equal(result.errorCode, 'NO_PENDING_ORDER');
      assert.deepEqual(db.updates, []);
    });
  }

  it("says NOT_FOUND when the order is not the customer's", async () => {
    fakeOrder(null);
    const result = await executeTool('confirmOrder', ids);
    assert.equal(result.errorCode, 'NOT_FOUND');
  });
});

describe('cancelOrder', () => {
  for (const status of ['PENDING', 'CONFIRMED']) {
    it(`cancels a ${status} order with no tracking number`, async () => {
      const db = fakeOrder({ id: 'o1', status, trackingNumber: null });
      const result = await executeTool('cancelOrder', ids);
      assert.equal(result.success, true);
      assert.deepEqual(db.updates, [{ status: 'CANCELLED' }]);
    });
  }

  it('refuses a CONFIRMED order that has a parcel', async () => {
    const db = fakeOrder({ id: 'o1', status: 'CONFIRMED', trackingNumber: 'T1' });
    const result = await executeTool('cancelOrder', ids);
    assert.equal(result.errorCode, 'NO_PENDING_ORDER');
    assert.deepEqual(db.updates, []);
  });

  for (const status of ['SHIPPED', 'DELIVERED']) {
    it(`refuses a ${status} order`, async () => {
      const db = fakeOrder({ id: 'o1', status, trackingNumber: null });
      const result = await executeTool('cancelOrder', ids);
      assert.equal(result.errorCode, 'NO_PENDING_ORDER');
      assert.deepEqual(db.updates, []);
    });
  }

  it('says ORDER_ALREADY_CANCELLED on a CANCELLED order', async () => {
    fakeOrder({ id: 'o1', status: 'CANCELLED', trackingNumber: null });
    const result = await executeTool('cancelOrder', ids);
    assert.equal(result.errorCode, 'ORDER_ALREADY_CANCELLED');
  });
});

// A write that finds no row, like Prisma when the filter no longer matches. The next read sees `after`.
const raceWith = (before: Row, after: Row) => {
  const rows = [before, after];
  fakeModel('order', {
    findFirst: async () => ({ ...(rows.shift() ?? after), merchantId: 'm1', customerId: 'c1', productName: 'Nike' }),
    update: async () => {
      throw Object.assign(new Error('not found'), { code: 'P2025' });
    },
  });
  fakeModel('conversation', { update: async () => ({}) });
};

describe('a status that changes between the read and the write', () => {
  it('cancelOrder says ORDER_ALREADY_CANCELLED when a parallel call cancelled it', async () => {
    raceWith({ id: 'o1', status: 'PENDING', trackingNumber: null }, { id: 'o1', status: 'CANCELLED', trackingNumber: null });
    const result = await executeTool('cancelOrder', ids);
    assert.equal(result.errorCode, 'ORDER_ALREADY_CANCELLED');
  });

  it('cancelOrder says NO_PENDING_ORDER when the order shipped meanwhile', async () => {
    raceWith({ id: 'o1', status: 'CONFIRMED', trackingNumber: null }, { id: 'o1', status: 'SHIPPED', trackingNumber: 'T1' });
    const result = await executeTool('cancelOrder', ids);
    assert.equal(result.errorCode, 'NO_PENDING_ORDER');
  });

  it('confirmOrder says ORDER_ALREADY_CANCELLED when it was cancelled meanwhile', async () => {
    raceWith({ id: 'o1', status: 'PENDING', trackingNumber: null }, { id: 'o1', status: 'CANCELLED', trackingNumber: null });
    const result = await executeTool('confirmOrder', ids);
    assert.equal(result.errorCode, 'ORDER_ALREADY_CANCELLED');
  });
});

describe('createOrder', () => {
  it('makes a PENDING order and leaves the COD confirmation job out', async () => {
    const created: unknown[] = [];
    const order = {
      id: 'o9', status: 'PENDING', trackingNumber: null, productName: 'Nike', quantity: 2, totalAmount: 24600,
      deliveryCost: 600, wilaya: 'Oran', commune: 'Es Senia', address: 'x',
    };
    const tx = {
      order: { create: async (args: unknown) => (created.push(args), order) },
      customer: { update: async () => ({}) },
      conversation: { update: async () => ({}) },
    };
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeModel('product', { findFirst: async () => ({ id: 'p1', name: 'Nike', price: 12000, currency: 'DZD', stockStatus: 'in_stock' }) });
    fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 600 }) });
    fakeModel('subscription', {
      findUnique: async () => ({
        status: 'active',
        planKey: 'max',
        trialEndsAt: new Date(Date.now() + 86400000),
        currentPeriodStart: new Date(Date.now() - 86400000),
        currentPeriodEnd: new Date(Date.now() + 86400000),
        cancelAtPeriodEnd: false,
      }),
      update: async () => ({}),
    });
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });
    fakeModel('$transaction', async (fn: (t: typeof tx) => unknown) => fn(tx));

    // The registry has no queue import. A COD job would open a Redis connection and the run would hang.
    const result = await executeTool(
      'createOrder',
      { productId: 'p1', quantity: 2, wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
      { idempotencyKey: 'draft-1' },
    );

    assert.equal(result.success, true);
    assert.equal(created.length, 1);
  });

  it('refuses to create an order when the plan limit is reached', async () => {
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeModel('product', { findFirst: async () => ({ id: 'p1', name: 'Nike', price: 12000, currency: 'DZD', stockStatus: 'in_stock' }) });
    fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 600 }) });
    fakeModel('subscription', {
      findUnique: async () => ({
        status: 'active',
        planKey: 'base',
        trialEndsAt: new Date(Date.now() + 86400000),
        currentPeriodStart: new Date(Date.now() - 86400000),
        currentPeriodEnd: new Date(Date.now() + 86400000),
        cancelAtPeriodEnd: false,
      }),
      update: async () => ({}),
    });
    fakeModel('order', { findFirst: async () => null, count: async () => 300 });

    const result = await executeTool(
      'createOrder',
      { productId: 'p1', quantity: 1, wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
      { idempotencyKey: 'draft-2' },
    );

    assert.equal(result.success, false);
    assert.match(result.error ?? '', /subscription in Billing/);
  });
});

describe('modifyOrder', () => {
  const args = { orderId: 'o1', merchantId: 'm1', customerId: 'c1', quantity: 3 };

  for (const status of ['PENDING', 'CONFIRMED']) {
    it(`changes a ${status} order with no tracking number`, async () => {
      const db = fakeOrder({ id: 'o1', status, trackingNumber: null });
      const result = await executeTool('modifyOrder', args);
      assert.equal(result.success, true);
      assert.equal(db.updates.length, 1);
    });
  }

  it('another wilaya with no delivery cost keeps the delivery the customer was told', async () => {
    const db = fakeOrder({ id: 'o1', status: 'PENDING', trackingNumber: null });
    fakeModel('wilayaDeliveryCost', { findUnique: async () => null });

    await executeTool('modifyOrder', { orderId: 'o1', merchantId: 'm1', customerId: 'c1', wilaya: 'Alger' });

    assert.deepEqual(db.updates, [{ wilaya: 'Alger', deliveryCost: 600, totalAmount: 12600 }]);
  });

  it('keeps the price the customer ordered at', async () => {
    const db = fakeOrder({ id: 'o1', status: 'PENDING', trackingNumber: null });
    const street = { orderId: 'o1', merchantId: 'm1', customerId: 'c1', address: 'rue 5' };

    await executeTool('modifyOrder', street);
    await executeTool('modifyOrder', args);

    assert.deepEqual(db.updates, [
      { address: 'rue 5', totalAmount: 12600 },
      { quantity: 3, totalAmount: 36600 },
    ]);
  });

  it('refuses a CONFIRMED order that has a parcel', async () => {
    const db = fakeOrder({ id: 'o1', status: 'CONFIRMED', trackingNumber: 'T1' });
    const result = await executeTool('modifyOrder', args);
    assert.equal(result.errorCode, 'NO_PENDING_ORDER');
    assert.deepEqual(db.updates, []);
  });

  for (const status of ['SHIPPED', 'DELIVERED', 'CANCELLED']) {
    it(`refuses a ${status} order`, async () => {
      const db = fakeOrder({ id: 'o1', status, trackingNumber: null });
      const result = await executeTool('modifyOrder', args);
      assert.equal(result.errorCode, 'NO_PENDING_ORDER');
      assert.deepEqual(db.updates, []);
    });
  }
});
