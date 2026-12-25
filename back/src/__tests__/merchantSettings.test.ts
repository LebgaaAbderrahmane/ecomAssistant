// Each setting is changed through the API, then a message or an order comes in.
// Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { join } from 'node:path';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;

describe('merchant settings, from the API to the customer', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  const sent: string[] = [];
  const agentCalls: any[] = [];
  let agentAnswer: object;
  let servers: Server[];
  let agent: grpc.Server;
  let shop: Awaited<ReturnType<typeof makeShop>>;
  let load: Awaited<ReturnType<typeof loadBack>>;

  // Imported late: config reads the environment when it loads.
  const loadBack = async () => ({
    prisma: (await import('../config/db.config')).default,
    app: (await import('../app')).app,
    generateToken: (await import('../lib/jwt')).generateToken,
    ...(await import('../modules/ai/agent.bridge')),
    ...(await import('../modules/orders/orderConfirmation.service')),
    ...(await import('../modules/whatsapp/whatsapp.controller')),
  });

  const listen = (server: Server) =>
    new Promise<string>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });

  before(async () => {
    const whatsapp = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        if (req.url!.endsWith('/send-text')) sent.push(JSON.parse(body).text);
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ messageId: randomUUID() }));
      });
    });
    const { loaderOptions, PROTO_ROOT } = await import('../grpc/proto');
    const proto = grpc.loadPackageDefinition(loadSync(join(PROTO_ROOT, 'agent/v1/agent.proto'), loaderOptions)) as any;
    agent = new grpc.Server();
    agent.addService(proto.ecomassistant.agent.v1.AgentService.service, {
      Health: (_call: unknown, done: Function) => done(null, {}),
      ProcessMessage: (call: any, done: Function) => {
        agentCalls.push(call.request);
        done(null, agentAnswer);
      },
    });
    const agentPort = await new Promise<number>((resolve, reject) => {
      agent.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, port) =>
        err ? reject(err) : resolve(port));
    });
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
      JWT_SECRET: 'test',
      ENCRYPTION_KEY: 'ab'.repeat(32),
      INTERNAL_API_KEY: 'test',
      OPENWA_API_KEY: 'test',
      SHOPIFY_API_SECRET: 'test',
      JWT_EXPIRES_IN: '1h',
      OPENWA_WEBHOOK_SECRET: 'test',
      OPENWA_URL: await listen(whatsapp),
      AGENT_GRPC_ADDR: `127.0.0.1:${agentPort}`,
    });
    load = await loadBack();
    const api = createServer(load.app);
    process.env.TEST_API = await listen(api);
    servers = [whatsapp, api];
  });

  // Redis and BullMQ keep connections open.
  after(() => {
    servers?.forEach((server) => server.close());
    agent?.forceShutdown();
    setTimeout(() => process.exit(), 100);
  });

  const makeShop = async () => {
    const { prisma, generateToken } = load;
    const email = `${randomUUID()}@example.test`;
    const merchant = await prisma.merchant.create({ data: { email, name: 'Test', shopName: 'Old name' } });
    const merchantId = merchant.id;
    const customer = await prisma.customer.create({ data: { merchantId, phone: '+213600000000', name: 'Client' } });
    const conversation = await prisma.conversation.create({ data: { merchantId, customerId: customer.id } });
    await prisma.whatsAppSession.create({ data: { merchantId, sessionId: randomUUID(), status: 'connected' } });
    const product = await prisma.product.create({
      data: { merchantId, platformProductId: randomUUID(), name: 'Nike', price: 12000, images: [], variants: [] },
    });
    const order = await prisma.order.create({
      data: {
        merchantId, customerId: customer.id, platformOrderId: randomUUID(),
        totalAmount: 12000, wilaya: 'Oran', commune: 'Es Senia',
        items: {
          create: [{ productId: product.id, productName: 'Nike', variantId: null, optionLabel: '', quantity: 1, unitPrice: 12000, position: 0 }],
        },
      },
    });
    const token = generateToken({ merchantId, email });
    return { merchantId, customer, conversation, order, token };
  };

  const call = async (method: string, path: string, body: object) => {
    const res = await fetch(`${process.env.TEST_API}${path}`, {
      method,
      headers: { authorization: `Bearer ${shop.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200, await res.text());
  };

  const customerWrites = async () => {
    const message = await load.prisma.message.create({
      data: { conversationId: shop.conversation.id, role: 'customer', content: 'salam', text: 'salam', direction: 'IN', sender: 'CUSTOMER' },
    });
    await load.handleMessageViaAgent(message.id);
  };

  const allOrderMessages = async () => {
    const { merchantId, customer, order } = shop;
    const details = {
      merchantId, customerId: customer.id, customerName: 'Client', customerPhone: customer.phone!,
      items: [{ productName: 'Nike', optionLabel: '', quantity: 1 }],
      orderNumber: 'C-1', platformOrderId: order.platformOrderId, totalAmount: 12000, wilaya: 'Oran',
    };
    await load.sendOrderConfirmation(order.id);
    await load.sendOrderNotification({ id: order.id });
    await load.sendDeliveryStatusNotification({
      ...details, orderId: order.id, trackingNumber: 'TRK1', status: 'shipped', provider: 'yalidine',
    });
  };

  beforeEach(async () => {
    shop = await makeShop();
    await call('PUT', '/agent-config', { isActive: true });
    sent.length = agentCalls.length = 0;
    agentAnswer = { decision: 'DECISION_REPLY', text: 'agent reply' };
  });

  it('agent on: the customer gets the reply and the order messages', async () => {
    await customerWrites();
    assert.deepEqual(sent, ['agent reply']);

    await allOrderMessages();
    assert.ok(sent.some((text) => text.includes('Confirmez-vous')));
    assert.ok(sent.some((text) => text.includes('TRK1') && text.includes('#C-1 ')));
  });

  it('Follow-ups are planned only when the customer got the message', async () => {
    const { prisma } = load;
    const session = (status: string) => prisma.whatsAppSession.update({ where: { merchantId: shop.merchantId }, data: { status } });
    const planned = async () =>
      (await prisma.conversation.findUniqueOrThrow({ where: { id: shop.conversation.id } })).followUpPlannedAt !== null;

    await session('disconnected');
    await customerWrites();
    assert.equal(await planned(), false, 'agent reply not delivered');
    await load.sendOrderConfirmation(shop.order.id);
    assert.equal(await planned(), false, 'order confirmation not delivered');

    await session('connected');
    await load.sendOrderConfirmation(shop.order.id);
    assert.equal(await planned(), true, 'order confirmation delivered');
    await prisma.conversation.update({ where: { id: shop.conversation.id }, data: { followUpPlannedAt: null } });
    await customerWrites();
    assert.equal(await planned(), true, 'agent reply delivered');
  });

  for (const [defaultLanguage, question] of [['french', 'Confirmez-vous'], ['arabic', 'هل تؤكد'], ['derdja', 'Tconfirmi']]) {
    it(`the website order message is in the language of the shop (${defaultLanguage})`, async () => {
      await call('PUT', '/agent-config', { defaultLanguage });
      await load.sendOrderConfirmation(shop.order.id);
      assert.ok(sent.at(-1)!.includes(question), sent.join('\n'));
    });
  }

  it('the merchant sees why the agent handed the chat over', async () => {
    agentAnswer = { decision: 'DECISION_ESCALATE', text: 'Une personne arrive.', escalateReason: 'angry' };
    await customerWrites();

    assert.deepEqual(sent, ['Une personne arrive.']);
    const where = { merchantId: shop.merchantId };
    const { message } = await load.prisma.notification.findFirstOrThrow({ where: { ...where, type: 'escalation' } });
    assert.match(message, /Client : le client est mécontent\.$/);
    const { getEscalations } = await import('../modules/escalations/escalations.service');
    const { data } = await getEscalations(where);
    assert.deepEqual(data.map((c: any) => [c.id, c.escalationReason]), [[shop.conversation.id, 'angry']]);
  });

  const switches: Array<[string, () => Promise<void>, () => Promise<void>]> = [
    [
      'agent off',
      () => call('PUT', '/agent-config', { isActive: false }),
      () => call('PUT', '/agent-config', { isActive: true }),
    ],
    [
      'blocked customer',
      () => call('PATCH', '/customers/bulk-block', { customerIds: [shop.customer.id], blocked: true }),
      () => call('PATCH', '/customers/bulk-block', { customerIds: [shop.customer.id], blocked: false }),
    ],
  ];
  for (const [name, turnOff, turnOn] of switches) {
    it(`${name}: nothing is sent, until it is undone`, async () => {
      await turnOff();
      await customerWrites();
      await allOrderMessages();
      assert.deepEqual([sent, agentCalls], [[], []]);

      await turnOn();
      await customerWrites();
      assert.deepEqual(sent, ['agent reply']);
    });
  }

  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    fetch(`${process.env.TEST_API}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const postWhatsapp = (body: object) =>
    post('/whatsapp/webhook', body, {
      'x-openwa-signature': `sha256=${createHmac('sha256', 'test').update(JSON.stringify(body)).digest('hex')}`,
    });

  const until = async (check: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 50; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail('waited 5 s');
  };

  const websiteOrder = async (order: object) => {
    const { prisma } = load;
    const { merchantId } = shop;
    const shopDomain = `${merchantId}.myshopify.com`;
    const product = await prisma.product.findFirstOrThrow({ where: { merchantId } });
    if (!(await prisma.storeConnection.findFirst({ where: { merchantId } }))) {
      await prisma.storeConnection.create({
        data: {
          merchantId, source: 'SHOPIFY', storeName: 's', storeUrl: 's',
          shopifyConnection: { create: { shopDomain, accessToken: 'x' } },
        },
      });
    }
    const id = randomUUID();
    const body = {
      id, financial_status: 'pending', total_price: '12000', customer: { first_name: 'Ali', phone: null },
      line_items: [{ product_id: product.platformProductId, title: 'Nike', quantity: 1 }], ...order,
    };
    const hmac = createHmac('sha256', 'test').update(JSON.stringify(body)).digest('base64');
    const res = await post('/store-connection/shopify/webhooks/orders', body, {
      'x-shopify-hmac-sha256': hmac, 'x-shopify-shop-domain': shopDomain,
    });
    assert.equal(res.status, 200);
    return prisma.order.findFirstOrThrow({
      where: { merchantId, platformOrderId: body.id },
      include: { customer: true, items: { orderBy: { position: 'asc' } } },
    });
  };

  it('website order with the phone in the delivery address only: the customer is asked', async () => {
    const order = await websiteOrder({ shipping_address: { phone: '0550 11 22 33', city: 'Es Senia' } });

    assert.equal(order.customer.phone, '+213550112233');
    await until(() => sent.length === 1);
    assert.match(sent[0], /Confirmez-vous/);
  });

  it('the customer sees the Shopify order number, not the internal id', async () => {
    const order = await websiteOrder({ name: '#1001', phone: '0550112233' });
    await until(() => sent.length === 1);
    assert.match(sent[0], /#1001 /);
    assert.ok(!sent[0].includes(order.platformOrderId));
  });

  it('website orders with no phone and no address are kept, and the merchant is told', async () => {
    await websiteOrder({});
    await websiteOrder({});

    const { merchantId } = shop;
    await until(async () => (await load.prisma.notification.count({ where: { merchantId, type: 'order_without_phone' } })) === 2);
    assert.deepEqual(sent, []);
  });

  it('paid website order: no question', async () => {
    const order = await websiteOrder({
      financial_status: 'paid', phone: '0550112233', total_shipping_price_set: { shop_money: { amount: '500.00' } },
    });

    assert.equal(order.status, 'CONFIRMED');
    assert.deepEqual([order.totalAmount, order.deliveryCost], [12000, 500]);
    await until(() => sent.length === 1);
    assert.match(sent[0], /est confirmée/);
    assert.doesNotMatch(sent[0], /Confirmez-vous/);
  });

  it('order cancelled or refunded in Shopify before the app knows it: nothing is sent', async () => {
    const cancelled = await websiteOrder({ phone: '0550112233', cancelled_at: new Date().toISOString() });
    const refunded = await websiteOrder({ phone: '0550112233', financial_status: 'refunded' });
    assert.deepEqual([cancelled.status, refunded.status], ['CANCELLED', 'CANCELLED']);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(sent, []);
  });

  it('the first send fails and the order is cancelled before the second one: nothing is sent', async (t) => {
    const { openwaService } = await import('../modules/whatsapp/whatsapp.service');
    let tries = 0;
    t.mock.method(openwaService, 'sendText', async () => {
      tries++;
      await load.prisma.order.update({ where: { id: shop.order.id }, data: { status: 'CANCELLED' } });
      throw new Error('down');
    });
    const wait = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms?: number) => wait(fn, ms === 20_000 ? 0 : ms));
    await load.sendOrderNotification({ id: shop.order.id });
    assert.equal(tries, 1);
  });

  it('WhatsApp off: the question goes out once, when it is connected again', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    const session = await prisma.whatsAppSession.update({ where: { merchantId }, data: { status: 'disconnected' } });
    const { id } = await websiteOrder({ phone: '0550112233' });
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id } })).notifyPending);
    assert.deepEqual(sent, []);

    const connected = { event: 'session.status', sessionId: session.sessionId, data: { status: 'ready' } };
    await Promise.all([postWhatsapp(connected), postWhatsapp(connected)]);

    await until(() => sent.length > 0);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Confirmez-vous/);
  });

  const HOUR = 60 * 60 * 1000;
  const shopifyOrder = (order: object) => ({
    id: randomUUID(), created_at: new Date().toISOString(), financial_status: 'pending', total_price: '12000',
    customer: { first_name: 'Ali', phone: '0550112233' }, line_items: [{ product_id: null, title: 'Nike', quantity: 1 }], ...order,
  });

  const syncOrders = async (orders: object[]) => {
    const { merchantId } = shop;
    const { encryptToken } = await import('../lib/crypto');
    const { ShopifyConnection } = await import('../connections/ShopifyConnection');
    const store = (await load.prisma.storeConnection.findFirst({ where: { merchantId } })) ??
      (await load.prisma.storeConnection.create({
        data: {
          merchantId, source: 'SHOPIFY', storeName: 's', storeUrl: 's',
          shopifyConnection: { create: { shopDomain: `${merchantId}.myshopify.com`, accessToken: encryptToken('x') } },
        },
      }));
    const connection = Object.assign(new ShopifyConnection(merchantId, store.id, 's') as any, {
      http: { get: async () => ({ data: { orders }, headers: {} }) },
    });
    await connection.syncOrders();
  };

  it('order that enters by sync: the customer is asked once, also when the webhook comes after', async () => {
    const order = shopifyOrder({});
    await syncOrders([order]);
    await until(() => sent.length === 1);
    assert.match(sent[0], /Confirmez-vous/);

    await websiteOrder(order);
    await syncOrders([order]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(sent.length, 1);
  });

  it('sync and webhook at the same moment: one order, one question', async () => {
    await syncOrders([]);
    const order = shopifyOrder({});
    await Promise.all([syncOrders([order]), websiteOrder(order)]);

    await until(() => sent.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(sent.length, 1);
  });

  it('sync sends nothing for an old, paid, cancelled or shipped order', async () => {
    await syncOrders([
      shopifyOrder({ created_at: new Date(Date.now() - 25 * HOUR).toISOString() }),
      shopifyOrder({ financial_status: 'paid' }),
      shopifyOrder({ cancelled_at: new Date().toISOString() }),
      shopifyOrder({ fulfillment_status: 'fulfilled' }),
    ]);

    const orders = await load.prisma.order.findMany({ where: { merchantId: shop.merchantId, id: { not: shop.order.id } } });
    assert.deepEqual(orders.map((o) => o.notifyPending), [false, false, false, false]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(sent, []);
  });

  it('sync asks only for its own new orders: not for one that already failed, nor one cancelled in the meantime', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    // WhatsApp may have sent this one and still answered with an error.
    await prisma.order.update({ where: { id: shop.order.id }, data: { notifyPending: true } });
    const [first, second] = [shopifyOrder({}), shopifyOrder({ phone: '0550112234', customer: null })];
    await syncOrders([first, second]);
    await until(() => sent.length === 1);
    await prisma.order.updateMany({ where: { merchantId, platformOrderId: second.id }, data: { status: 'CANCELLED' } });

    await new Promise((resolve) => setTimeout(resolve, 4000));
    assert.equal(sent.length, 1);
    assert.ok(sent[0].includes(first.id));
  });

  it('the merchant notification fails: the customer is still asked', async (t) => {
    const { notificationService } = await import('../modules/whatsapp/notification.service');
    t.mock.method(notificationService, 'createNotification', async () => assert.fail('no database'));
    await websiteOrder(shopifyOrder({ line_items: [{ product_id: 988, title: 'Red bag', quantity: 1, price: '1' }] }));
    await until(() => sent.length === 1);
  });

  it('order with a product the app does not know: it is kept, the merchant is told, the customer is asked', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    const bag = { product_id: 987, title: 'Blue bag', quantity: 2, price: '6000.00' };
    const order = await websiteOrder(shopifyOrder({ line_items: [bag] }));
    const again = await websiteOrder(shopifyOrder({ line_items: [bag] }));
    const custom = await websiteOrder(shopifyOrder({ line_items: [{ ...bag, product_id: null, title: 'Gift card' }] }));

    assert.deepEqual([order.items[0].productName, order.items[0].quantity, order.status], ['Blue bag', 2, 'PENDING']);
    assert.equal(again.items[0].productId, order.items[0].productId);
    assert.notEqual(custom.items[0].productId, order.items[0].productId);
    const product = await prisma.product.findUniqueOrThrow({ where: { id: order.items[0].productId } });
    assert.deepEqual([product.platformProductId, product.price, product.available], ['987', 6000, false]);
    // Once for each product, not for each order.
    assert.equal(await prisma.notification.count({ where: { merchantId, type: 'order_unknown_product' } }), 2);
    await until(() => sent.length === 3);
  });

  it('multi-line Shopify order saves every line with options, discounts, exact total, and notifies once per order for unknown products', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    const order = await websiteOrder(
      shopifyOrder({
        total_price: '12600.00',
        total_shipping_price_set: { shop_money: { amount: '600.00' } },
        line_items: [
          {
            product_id: 701,
            variant_id: 801,
            title: 'Shoes',
            variant_title: '42 / Black',
            quantity: 2,
            price: '5000.00',
            discount_allocations: [{ amount: '1000.00' }],
          },
          {
            product_id: 702,
            variant_id: 802,
            title: 'Shirt',
            variant_title: 'Default Title',
            quantity: 1,
            price: '3000.00',
            discount_allocations: [],
          },
        ],
      }),
    );

    assert.equal(order.totalAmount, 12600);
    assert.equal(order.deliveryCost, 600);
    assert.deepEqual(
      order.items.map((i) => ({
        productName: i.productName,
        variantId: i.variantId,
        optionLabel: i.optionLabel,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        position: i.position,
      })),
      [
        { productName: 'Shoes', variantId: '801', optionLabel: '42 / Black', quantity: 2, unitPrice: 4500, position: 0 },
        { productName: 'Shirt', variantId: '802', optionLabel: '', quantity: 1, unitPrice: 3000, position: 1 },
      ],
    );
    // Two unknown products in one order -> one notification for that order.
    assert.equal(await prisma.notification.count({ where: { merchantId, type: 'order_unknown_product' } }), 1);
    await until(() => sent.length === 1);
    assert.match(sent[0], /Shoes 42 \/ Black x2, Shirt x1/);
  });

  it('old synced order with an unknown product: it is kept, with no notification', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    await syncOrders([shopifyOrder({ created_at: new Date(Date.now() - 25 * HOUR).toISOString(), line_items: [{ product_id: 5, title: 'Old bag', quantity: 1, price: '1' }] })]);

    assert.equal(await prisma.order.count({ where: { merchantId, items: { some: { productName: 'Old bag' } } } }), 1);
    assert.equal(await prisma.notification.count({ where: { merchantId, type: 'order_unknown_product' } }), 0);
  });

  it('skips a Shopify order whose lines are all removed and uses current_total_price when a line is dropped', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    const emptyOrderId = randomUUID();
    const editedOrderId = randomUUID();

    await syncOrders([
      shopifyOrder({
        id: emptyOrderId,
        line_items: [{ product_id: 901, title: 'Gone', quantity: 2, current_quantity: 0, price: '3000.00' }],
      }),
      shopifyOrder({
        id: editedOrderId,
        total_price: '10600.00',
        current_total_price: '5100.00',
        total_shipping_price_set: { shop_money: { amount: '600.00' } },
        line_items: [
          { product_id: 902, title: 'Removed', quantity: 1, current_quantity: 0, price: '5000.00' },
          { product_id: 903, title: 'Kept', quantity: 2, current_quantity: 1, price: '5000.00', discount_allocations: [{ amount: '1000.00' }] },
        ],
      }),
    ]);

    assert.equal(await prisma.order.findFirst({ where: { merchantId, platformOrderId: emptyOrderId } }), null);
    const saved = await prisma.order.findFirstOrThrow({
      where: { merchantId, platformOrderId: editedOrderId },
      include: { items: { orderBy: { position: 'asc' } } },
    });
    assert.equal(saved.totalAmount, 5100);
    assert.deepEqual(
      saved.items.map((i) => ({ productName: i.productName, quantity: i.quantity, unitPrice: i.unitPrice })),
      [{ productName: 'Kept', quantity: 1, unitPrice: 4500 }],
    );
  });

  it('a shop that had "Confirmed" as default status: an unpaid order still asks the customer', async () => {
    await syncOrders([]);
    await load.prisma.shopifyConnection.updateMany({
      where: { storeConnection: { merchantId: shop.merchantId } }, data: { defaultOrderStatus: 'CONFIRMED' },
    });

    assert.equal((await websiteOrder(shopifyOrder({}))).status, 'PENDING');
    await until(() => sent.length === 1);
    assert.match(sent[0], /Confirmez-vous/);
  });

  it('first message of an unknown number: a customer is made, but not for a group', async () => {
    const { merchantId } = shop;
    const { sessionId } = await load.prisma.whatsAppSession.findUniqueOrThrow({ where: { merchantId } });
    const write = async (from: string) =>
      (await postWhatsapp({ event: 'message.received', sessionId, data: { id: randomUUID(), from, body: 'salam', type: 'text' } })).json();

    const together = await Promise.all(['a', 'b', 'c', 'd'].map(() => write('213661000111@c.us')));
    assert.deepEqual(together, Array(4).fill({ status: 'received' }));
    assert.deepEqual(await write('120363000000@g.us'), { status: 'ignored' });
    const made = await load.prisma.customer.findMany({ where: { merchantId, id: { not: shop.customer.id } } });
    assert.deepEqual(made.map((c) => c.phone), ['+213661000111']);
  });

  it('an old Shopify token is refreshed once, also when two calls need it together', async () => {
    const { prisma } = load;
    const { merchantId } = shop;
    const { encryptToken } = await import('../lib/crypto');
    const { ShopifyConnection } = await import('../connections/ShopifyConnection');
    const store = await prisma.storeConnection.create({
      data: {
        merchantId, source: 'SHOPIFY', storeName: 's', storeUrl: 's',
        shopifyConnection: {
          create: { shopDomain: 's', accessToken: encryptToken('old'), refreshToken: encryptToken('r1'), tokenExpiresAt: new Date() },
        },
      },
    });
    let refreshes = 0;
    const open = () =>
      Object.assign(new ShopifyConnection(merchantId, store.id, 's') as any, {
        http: {
          post: async () => {
            refreshes++;
            return { data: { access_token: 'new', refresh_token: 'r2', expires_in: 3600 } };
          },
          get: async (_url: string, { headers }: { headers: Record<string, string> }) => ({
            data: { shop: headers['X-Shopify-Access-Token'] },
          }),
        },
      });

    const tokens = await Promise.all([open().getShopInfo(), open().getShopInfo()]);

    assert.deepEqual([tokens, refreshes], [['new', 'new'], 1]);
  });

  it('shop name, tone, language and failed turn limit reach the agent', async () => {
    await call('PATCH', '/auth/me', { shopName: 'Dar Sneakers' });
    await call('PUT', '/agent-config', { tone: 'formal', defaultLanguage: 'french', escalationThreshold: 5 });

    await customerWrites();

    const { shopName, tone, defaultLanguage, failedTurnLimit } = agentCalls[0].settings;
    assert.deepEqual([shopName, tone, defaultLanguage, failedTurnLimit], ['Dar Sneakers', 'formal', 'french', 5]);
  });
});
