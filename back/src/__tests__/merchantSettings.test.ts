// Each setting is changed through the API, then a message or an order comes in.
// Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { join } from 'node:path';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;

describe('merchant settings, from the API to the customer', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  const sent: string[] = [];
  const agentCalls: any[] = [];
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
        done(null, { decision: 'DECISION_REPLY', text: 'agent reply' });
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
      JWT_EXPIRES_IN: '1h',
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
        merchantId, customerId: customer.id, productId: product.id, platformOrderId: randomUUID(), productName: 'Nike',
        totalAmount: 12000, wilaya: 'Oran', commune: 'Es Senia',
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
      merchantId, customerId: customer.id, customerName: 'Client', customerPhone: customer.phone, productName: 'Nike',
      platformOrderId: order.platformOrderId, totalAmount: 12000, wilaya: 'Oran',
    };
    await load.sendOrderConfirmation(order.id);
    await load.sendOrderNotification({ ...details, id: order.id });
    await load.sendDeliveryStatusNotification({
      ...details, orderId: order.id, trackingNumber: 'TRK1', status: 'shipped', provider: 'yalidine',
    });
  };

  beforeEach(async () => {
    shop = await makeShop();
    await call('PUT', '/agent-config', { isActive: true });
    sent.length = agentCalls.length = 0;
  });

  it('agent on: the customer gets the reply and the order messages', async () => {
    await customerWrites();
    assert.deepEqual(sent, ['agent reply']);

    await allOrderMessages();
    assert.ok(sent.some((text) => text.includes('Confirmez-vous')));
    assert.ok(sent.some((text) => text.includes('TRK1')));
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

  it('shop name, tone, language and failed turn limit reach the agent', async () => {
    await call('PATCH', '/auth/me', { shopName: 'Dar Sneakers' });
    await call('PUT', '/agent-config', { tone: 'formal', defaultLanguage: 'french', escalationThreshold: 5 });

    await customerWrites();

    const { shopName, tone, defaultLanguage, failedTurnLimit } = agentCalls[0].settings;
    assert.deepEqual([shopName, tone, defaultLanguage, failedTurnLimit], ['Dar Sneakers', 'formal', 'french', 5]);
  });
});
