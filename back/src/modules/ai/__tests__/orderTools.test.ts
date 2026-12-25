import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

// The tool registry loads the Gemini client, which throws without a key. This fake key is never sent anywhere.
process.env.GEMINI_API_KEY_1 ??= 'test-key';
const { default: prisma } = await import('../../../config/db.config');
const { executeTool } = await import('../tools/registry');

type Row = {
  id: string;
  status: string;
  trackingNumber: string | null;
  totalAmount?: number;
  deliveryCost?: number;
  items?: Array<{
    id: string;
    orderId: string;
    productId: string;
    productName: string;
    variantId: string | null;
    optionLabel: string;
    quantity: number;
    unitPrice: number;
    position: number;
  }>;
};

const ids = { orderId: 'o1', merchantId: 'm1', customerId: 'c1', conversationId: 'conv1' };

// Prisma builds its model objects on demand, so a fake replaces the whole object on the client.
const originals = new Map<string, PropertyDescriptor | undefined>();
const fakeModel = (name: string, methods: unknown) => {
  if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(prisma, name));
  Object.defineProperty(prisma, name, { value: methods, configurable: true, writable: true });
};

const defaultItems = [
  {
    id: 'item-1',
    orderId: 'o1',
    productId: 'p1',
    productName: 'Nike',
    variantId: null,
    optionLabel: '',
    quantity: 1,
    unitPrice: 12000,
    position: 0,
  },
];

// One order in a fake database. Only the calls the handlers make are faked.
const fakeOrder = (row: Row | null, products: FakeProductRow[] = [makeProduct({ id: 'p1', name: 'Nike', price: 12000 })]) => {
  let orderRow = row && {
    merchantId: 'm1',
    customerId: 'c1',
    wilaya: 'Oran',
    commune: 'Es Senia',
    address: 'x',
    deliveryCost: 600,
    totalAmount: 12600,
    currency: 'DZD',
    items: defaultItems.map((i) => ({ ...i })),
    ...row,
  };
  const updates: Record<string, unknown>[] = [];
  const orderMethods = {
    findFirst: async () => orderRow,
    update: async (args: { data: Record<string, unknown> }) => {
      updates.push(args.data);
      let nextItems = orderRow ? orderRow.items.map((item) => ({ ...item })) : [];
      const itemCreate = (args.data.items as { create?: Array<Record<string, any>> } | undefined)?.create;
      if (itemCreate) {
        nextItems = itemCreate.map((line, idx) => ({ id: `oi-${idx}`, orderId: orderRow!.id, ...line })) as any;
      }
      orderRow = orderRow ? { ...orderRow, ...args.data, items: nextItems } : null;
      return orderRow;
    },
  };
  const productMethods = {
    findMany: async ({ where }: { where: Record<string, any> }) =>
      products.filter((p) => {
        if (where.merchantId !== undefined && p.merchantId !== where.merchantId) return false;
        if (where.agentEnabled !== undefined && p.agentEnabled !== where.agentEnabled) return false;
        if (where.available !== undefined && p.available !== where.available) return false;
        if (where.id?.in && !where.id.in.includes(p.id)) return false;
        return true;
      }),
  };
  fakeModel('order', orderMethods);
  fakeModel('product', productMethods);
  fakeModel('conversation', { update: async () => ({}) });
  fakeModel('customer', { update: async () => ({}) });
  const tx = {
    $queryRaw: async () => (orderRow ? [{ id: orderRow.id }] : []),
    order: orderMethods,
    conversation: { update: async () => ({}) },
    product: productMethods,
    customer: { update: async () => ({}) },
    // Each test fakes the delivery cost on prisma after this call.
    wilayaDeliveryCost: {
      findUnique: () => (prisma as unknown as { wilayaDeliveryCost: { findUnique: () => unknown } }).wilayaDeliveryCost.findUnique(),
    },
  };
  fakeModel('$transaction', async (fn: (t: typeof tx) => unknown) => fn(tx));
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
    assert.equal(result.data?.productName, 'Nike');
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
      assert.equal(result.data?.productName, 'Nike');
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
  const order = {
    findFirst: async () => ({ ...(rows.shift() ?? after), merchantId: 'm1', customerId: 'c1', items: defaultItems }),
    update: async () => {
      throw Object.assign(new Error('not found'), { code: 'P2025' });
    },
  };
  fakeModel('order', order);
  fakeModel('$transaction', async (fn: (tx: unknown) => unknown) => fn({ order }));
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

const activeSubscription = (planKey = 'max') => ({
  findUnique: async () => ({
    status: 'active',
    planKey,
    trialEndsAt: new Date(Date.now() + 86400000),
    currentPeriodStart: new Date(Date.now() - 86400000),
    currentPeriodEnd: new Date(Date.now() + 86400000),
    cancelAtPeriodEnd: false,
  }),
  update: async () => ({}),
});

interface FakeProductRow {
  id: string;
  merchantId: string;
  name: string;
  description?: string;
  images?: unknown[];
  price: number;
  currency: string;
  stockStatus: string;
  agentEnabled: boolean;
  available: boolean;
  variants: unknown[];
  optionNames?: unknown[];
}

const makeProduct = (overrides: Partial<FakeProductRow> & { id: string; name: string }): FakeProductRow => ({
  merchantId: 'm1',
  description: '',
  images: [],
  price: 12000,
  currency: 'DZD',
  stockStatus: 'in_stock',
  agentEnabled: true,
  available: true,
  variants: [],
  optionNames: [],
  ...overrides,
});

// Honours merchantId, id.in, name.contains, stockStatus, and FOR_SALE (agentEnabled, available) just like Prisma.
const fakeProducts = (rows: FakeProductRow[]) =>
  fakeModel('product', {
    findMany: async ({ where }: { where: Record<string, any> }) =>
      rows.filter((p) => {
        if (where.merchantId !== undefined && p.merchantId !== where.merchantId) return false;
        if (where.agentEnabled !== undefined && p.agentEnabled !== where.agentEnabled) return false;
        if (where.available !== undefined && p.available !== where.available) return false;
        if (where.stockStatus !== undefined && p.stockStatus !== where.stockStatus) return false;
        if (where.id?.in && !where.id.in.includes(p.id)) return false;
        if (where.name?.contains && !p.name.toLowerCase().includes(String(where.name.contains).toLowerCase())) return false;
        return true;
      }),
  });

describe('createOrder', () => {
  const customerUpdates: any[] = [];
  const setupCreateTx = () => {
    const created: any[] = [];
    customerUpdates.length = 0;
    const tx = {
      order: {
        create: async (args: any) => {
          created.push(args);
          return {
            id: 'o9',
            status: 'PENDING',
            trackingNumber: null,
            ...args.data,
            items: args.data.items.create.map((line: any, idx: number) => ({ id: `oi-${idx}`, orderId: 'o9', ...line })),
          };
        },
      },
      merchant: { update: async () => ({ chatOrderCount: 1 }) },
      customer: { update: async (args: any) => void customerUpdates.push(args.data) },
      conversation: { update: async () => ({}) },
    };
    fakeModel('$transaction', async (fn: (t: typeof tx) => unknown) => fn(tx));
    return created;
  };

  it('makes a PENDING order with multiple lines and options and leaves the COD confirmation job out', async () => {
    const created = setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({
        id: 'p1',
        name: 'Shoes',
        price: 12000,
        variants: [
          { id: 'v42', title: '42 / Black', price: '13000', inventory_management: 'shopify', inventory_quantity: 5 },
        ],
      }),
      makeProduct({
        id: 'p2',
        name: 'Shirt',
        price: 3000,
        variants: [{ id: 'v1', title: 'Default Title', price: '3000', inventory_management: null }],
      }),
    ]);
    fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 600 }) });
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    const result = await executeTool(
      'createOrder',
      {
        items: [
          { productId: 'p1', variantId: 'v42', quantity: 2 },
          { productId: 'p2', quantity: 1 },
        ],
        wilaya: 'Oran',
        commune: 'Es Senia',
        address: 'x',
        ...ids,
      },
      { idempotencyKey: 'draft-1' },
    );

    assert.equal(result.success, true);
    assert.equal(created.length, 1);
    assert.equal(created[0].data.totalAmount, 29600);
    assert.deepEqual(created[0].data.items.create, [
      { productId: 'p1', productName: 'Shoes', variantId: 'v42', optionLabel: '42 / Black', quantity: 2, unitPrice: 13000, position: 0 },
      { productId: 'p2', productName: 'Shirt', variantId: null, optionLabel: '', quantity: 1, unitPrice: 3000, position: 1 },
    ]);
    assert.equal(result.data?.productName, 'Shoes 42 / Black x2, Shirt x1');
    assert.equal(result.data?.quantity, 3);
    assert.equal(result.data?.totalAmount, 29600);
  });

  for (const [customerName, saved] of [
    ['  Test Client ', { name: 'Test Client' }],
    [undefined, {}],
  ] as const) {
    it(`saves the name given in the chat on the customer (${customerName})`, async () => {
      setupCreateTx();
      fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
      fakeProducts([makeProduct({ id: 'p1', name: 'Shoes', price: 12000 })]);
      fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 600 }) });
      fakeModel('subscription', activeSubscription());
      fakeModel('order', { findFirst: async () => null, count: async () => 0 });

      const result = await executeTool('createOrder', {
        items: [{ productId: 'p1', quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', customerName, ...ids,
      });

      assert.equal(result.success, true, result.error);
      assert.deepEqual(customerUpdates, [{ wilaya: 'Oran', commune: 'Es Senia', ...saved }]);
    });
  }

  it('allows the same product twice with different options', async () => {
    const created = setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({
        id: 'p1',
        name: 'Shoes',
        price: 12000,
        variants: [
          { id: 'v42', title: '42 / Black', price: '12000', inventory_management: 'shopify', inventory_quantity: 5 },
          { id: 'v43', title: '43 / White', price: '13500', inventory_management: 'shopify', inventory_quantity: 3 },
        ],
      }),
    ]);
    fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 600 }) });
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    const result = await executeTool(
      'createOrder',
      {
        items: [
          { productId: 'p1', variantId: 'v42', quantity: 1 },
          { productId: 'p1', variantId: 'v43', quantity: 2 },
        ],
        wilaya: 'Oran',
        commune: 'Es Senia',
        address: 'x',
        ...ids,
      },
      { idempotencyKey: 'draft-same-prod' },
    );

    assert.equal(result.success, true);
    assert.equal(created.length, 1);
    assert.equal(created[0].data.totalAmount, 39600);
    assert.deepEqual(created[0].data.items.create, [
      { productId: 'p1', productName: 'Shoes', variantId: 'v42', optionLabel: '42 / Black', quantity: 1, unitPrice: 12000, position: 0 },
      { productId: 'p1', productName: 'Shoes', variantId: 'v43', optionLabel: '43 / White', quantity: 2, unitPrice: 13500, position: 1 },
    ]);
  });

  it('refuses a product belonging to another merchant or not for sale', async () => {
    const created = setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({ id: 'p-other', merchantId: 'm2', name: 'Other Shop' }),
      makeProduct({ id: 'p-disabled', name: 'Hidden', agentEnabled: false }),
      makeProduct({ id: 'p-draft', name: 'Draft', available: false }),
    ]);
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    for (const productId of ['p-other', 'p-disabled', 'p-draft']) {
      const result = await executeTool(
        'createOrder',
        { items: [{ productId, quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
        { idempotencyKey: `draft-${productId}` },
      );
      assert.equal(result.success, false);
      assert.equal(result.errorCode, 'NOT_FOUND');
    }
    assert.equal(created.length, 0);
  });

  it('refuses products with different currencies before writing', async () => {
    const created = setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({ id: 'p1', name: 'Shoes', price: 12000, currency: 'DZD' }),
      makeProduct({ id: 'p2', name: 'Import Bag', price: 50, currency: 'EUR' }),
    ]);
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    const result = await executeTool(
      'createOrder',
      {
        items: [
          { productId: 'p1', quantity: 1 },
          { productId: 'p2', quantity: 1 },
        ],
        wilaya: 'Oran',
        commune: 'Es Senia',
        address: 'x',
        ...ids,
      },
      { idempotencyKey: 'draft-mixed-currency' },
    );

    assert.equal(result.success, false);
    assert.equal(result.errorCode, 'INVALID_ARGUMENT');
    assert.equal(created.length, 0);
  });

  it('refuses an out-of-stock variant and names both product and option', async () => {
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({
        id: 'p1',
        name: 'Shoes',
        price: 12000,
        variants: [
          { id: 'v42', title: '42 / Black', price: '13000', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 0 },
        ],
      }),
    ]);
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    const result = await executeTool(
      'createOrder',
      { items: [{ productId: 'p1', variantId: 'v42', quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
      { idempotencyKey: 'draft-oos' },
    );

    assert.equal(result.success, false);
    assert.equal(result.errorCode, 'OUT_OF_STOCK');
    assert.match(result.error ?? '', /Shoes/);
    assert.match(result.error ?? '', /42 \/ Black/);
  });

  it('makes no order when a price differs from the one the customer was told, and names every such line', async () => {
    const created = setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({ id: 'p1', name: 'Nike', price: 11000 }),
      makeProduct({ id: 'p2', name: 'Casio', price: 4500 }),
      makeProduct({ id: 'p3', name: 'Hoodie', price: 6500 }),
    ]);
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });
    const items = [
      { productId: 'p1', quantity: 1, unitPrice: 9500 },
      { productId: 'p2', quantity: 1, unitPrice: 4500 },
      { productId: 'p3', quantity: 2, unitPrice: 6000 },
    ];

    const result = await executeTool(
      'createOrder',
      { items, wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
      { idempotencyKey: 'draft-price' },
    );

    assert.equal(result.success, false);
    assert.equal(result.data?.optionError, 'price_changed');
    assert.deepEqual(result.data?.priceChanges, [
      { productId: 'p1', variantId: null, unitPrice: 11000 },
      { productId: 'p3', variantId: null, unitPrice: 6500 },
    ]);
    assert.equal(created.length, 0);
  });

  it('names the line that is gone', async () => {
    setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([makeProduct({ id: 'p1', name: 'Nike', price: 11000 })]);
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    const result = await executeTool(
      'createOrder',
      { items: [{ productId: 'p1', quantity: 1 }, { productId: 'p9', quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', ...ids },
      { idempotencyKey: 'draft-gone' },
    );

    assert.equal(result.errorCode, 'NOT_FOUND');
    assert.equal(result.data?.productId, 'p9');
  });

  it('refuses a missing, unknown or foreign variantId for a product with options as INVALID_ARGUMENT', async () => {
    const created = setupCreateTx();
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([
      makeProduct({
        id: 'p1',
        name: 'Shoes',
        price: 12000,
        variants: [
          { id: 'v42', title: '42 / Black', option1: '42', option2: 'Black', price: '12000', inventory_management: 'shopify', inventory_quantity: 5 },
          { id: 'v43', title: '43 / White', option1: '43', option2: 'White', price: '13000', inventory_management: 'shopify', inventory_quantity: 5 },
        ],
      }),
      makeProduct({
        id: 'p2',
        name: 'Hoodie',
        price: 6000,
        variants: [{ id: 'v-hoodie-m', title: 'M', option1: 'M', price: '6000', inventory_management: null }],
      }),
    ]);
    fakeModel('subscription', activeSubscription());
    fakeModel('order', { findFirst: async () => null, count: async () => 0 });

    for (const [label, line] of [
      ['missing', { productId: 'p1', quantity: 1 }],
      ['unknown', { productId: 'p1', variantId: 'v-does-not-exist', quantity: 1 }],
      ['foreign', { productId: 'p1', variantId: 'v-hoodie-m', quantity: 1 }],
    ] as const) {
      const result = await executeTool(
        'createOrder',
        { items: [line], wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
        { idempotencyKey: `draft-${label}` },
      );
      assert.equal(result.success, false, label);
      assert.equal(result.errorCode, 'INVALID_ARGUMENT', label);
      assert.match(result.error ?? '', /Shoes/, label);
      assert.equal(result.data?.productId, 'p1', label);
      assert.equal(result.data?.optionError, label === 'missing' ? 'missing_option' : 'unknown_option', label);
    }
    assert.equal(created.length, 0);
  });

  it('returns the existing order on a repeated idempotency key', async () => {
    const existing = {
      id: 'o9',
      status: 'PENDING',
      totalAmount: 12600,
      deliveryCost: 600,
      wilaya: 'Oran',
      commune: 'Es Senia',
      address: 'x',
      items: defaultItems,
    };
    fakeModel('order', { findFirst: async () => existing });

    const result = await executeTool(
      'createOrder',
      { items: [{ productId: 'p1', quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
      { idempotencyKey: 'draft-repeat' },
    );

    assert.equal(result.success, true);
    assert.equal(result.data?.orderId, 'o9');
    assert.equal(result.data?.productName, 'Nike');
  });

  it('refuses to create an order when the plan limit is reached', async () => {
    fakeModel('commune', { findMany: async () => [{ name: 'Es Senia' }] });
    fakeProducts([makeProduct({ id: 'p1', name: 'Nike', price: 12000 })]);
    fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 600 }) });
    fakeModel('subscription', activeSubscription('base'));
    fakeModel('order', { findFirst: async () => null, count: async () => 300 });

    const result = await executeTool(
      'createOrder',
      { items: [{ productId: 'p1', quantity: 1 }], wilaya: 'Oran', commune: 'Es Senia', address: 'x', ...ids },
      { idempotencyKey: 'draft-2' },
    );

    assert.equal(result.success, false);
    assert.match(result.error ?? '', /subscription in Billing/);
  });
});

describe('searchProducts', () => {
  it('returns options and optionNames for each product', async () => {
    fakeProducts([
      makeProduct({
        id: 'p1',
        name: 'Nike Air Max',
        price: 12000,
        optionNames: ['Size', 'Color'],
        variants: [
          { id: 10, title: '42 / Black', option1: '42', option2: 'Black', price: '12000', inventory_management: 'shopify', inventory_quantity: 3 },
          { id: 11, title: '43 / Red', option1: '43', option2: 'Red', price: '13000', inventory_management: 'shopify', inventory_quantity: 0 },
        ],
      }),
      makeProduct({
        id: 'p2',
        name: 'Montre Casio',
        price: 4500,
        optionNames: [],
        variants: [{ id: 20, title: 'Default Title', option1: 'Default Title', price: '4500', inventory_management: null }],
      }),
    ]);

    const result = await executeTool('searchProducts', { product: '', merchantId: 'm1', conversationId: 'conv1' });

    assert.equal(result.success, true);
    const products = result.data?.products as any[];
    assert.equal(products.length, 2);
    assert.deepEqual(products[0].optionNames, ['Size', 'Color']);
    assert.deepEqual(products[0].options, [
      { variantId: '10', values: ['42', 'Black'], label: '42 / Black', price: 12000, inStock: true },
      { variantId: '11', values: ['43', 'Red'], label: '43 / Red', price: 13000, inStock: false },
    ]);
    assert.deepEqual(products[1].optionNames, []);
    assert.deepEqual(products[1].options, []);
  });
});

describe('bad arguments', () => {
  it('the error names the field', async () => {
    const result = await executeTool('createOrder', { ...ids, items: [{ productId: 'p1', quantity: 'two' }], wilaya: 'Oran', commune: 'Oran', address: 'x' });
    assert.equal(result.errorCode, 'INVALID_ARGUMENT');
    assert.match(result.error ?? '', /^items\.0\.quantity: /);
  });
});

describe('modifyOrder', () => {
  const args = { orderId: 'o1', merchantId: 'm1', customerId: 'c1', items: [{ productId: 'p1', quantity: 3 }] };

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

  it('keeps the price the customer ordered at and preserves a Shopify discount', async () => {
    // 1 item @ 12000 + 600 delivery - 1000 discount = 11600. Changing qty to 3 adds 24000 -> 35600.
    const db = fakeOrder(
      { id: 'o1', status: 'PENDING', trackingNumber: null, totalAmount: 11600 },
      [makeProduct({ id: 'p1', name: 'Nike', price: 15000 })],
    );
    const street = { orderId: 'o1', merchantId: 'm1', customerId: 'c1', address: 'rue 5' };

    await executeTool('modifyOrder', street);
    await executeTool('modifyOrder', args);

    assert.deepEqual(db.updates[0], { address: 'rue 5', totalAmount: 11600 });
    assert.equal(db.updates[1].totalAmount, 35600);
    assert.equal((db.updates[1].items as any).create[0].quantity, 3);
    assert.equal((db.updates[1].items as any).create[0].unitPrice, 12000);
  });

  it('allows changing lines and address on a multi-line order and refuses an empty list', async () => {
    const twoLines = [
      { id: 'i1', orderId: 'o1', productId: 'p1', productName: 'Shoes', variantId: null, optionLabel: '42', quantity: 1, unitPrice: 5000, position: 0 },
      { id: 'i2', orderId: 'o1', productId: 'p2', productName: 'Shirt', variantId: null, optionLabel: 'L', quantity: 2, unitPrice: 2000, position: 1 },
    ];
    const db = fakeOrder(
      { id: 'o1', status: 'PENDING', trackingNumber: null, totalAmount: 9600, deliveryCost: 600, items: twoLines },
      [makeProduct({ id: 'p1', name: 'Shoes', price: 5000 }), makeProduct({ id: 'p2', name: 'Shirt', price: 2000 })],
    );
    fakeModel('wilayaDeliveryCost', { findUnique: async () => ({ cost: 400 }) });

    const addrResult = await executeTool('modifyOrder', { orderId: 'o1', merchantId: 'm1', customerId: 'c1', wilaya: 'Alger' });
    assert.equal(addrResult.success, true);
    assert.equal(addrResult.data?.totalAmount, 9400);

    const dropOne = await executeTool('modifyOrder', {
      orderId: 'o1', merchantId: 'm1', customerId: 'c1', items: [{ productId: 'p1', quantity: 1 }],
    });
    assert.equal(dropOne.success, true);
    assert.equal(dropOne.data?.totalAmount, 5400);

    const emptyResult = await executeTool('modifyOrder', { orderId: 'o1', merchantId: 'm1', customerId: 'c1', items: [] });
    assert.equal(emptyResult.success, false);
    assert.equal(emptyResult.errorCode, 'INVALID_ARGUMENT');
    assert.equal(db.updates.length, 2);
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
