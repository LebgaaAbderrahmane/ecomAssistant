// From the WhatsApp webhook to the agent, with the real relay worker and a fake agent.
// Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { loaderOptions, PROTO_ROOT } from '../grpc/proto';
import type { ProcessMessageRequest } from '../grpc/agent.client';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;

describe('messages reach the agent in order', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  const uploads = mkdtempSync(join(tmpdir(), 'uploads-'));
  const sessionId = randomUUID();
  let load: Awaited<ReturnType<typeof loadBack>>;
  let servers: Server[] = [];
  let agent: grpc.Server;
  let api: string;
  let merchantId: string;
  let phone: string;
  let calls: string[];
  let answer: (text: string) => Promise<object>;
  let transcript: Promise<string>;

  // Imported late: config reads the environment when it loads.
  const loadBack = async () => ({
    prisma: (await import('../config/db.config')).default,
    app: (await import('../app')).app,
    conversations: (await import('../modules/whatsapp/conversation.service')).conversationService,
    redis: (await import('../config')).redis,
    ...(await import('../queues/message.queue')),
    ...(await import('../queues/messageQueueOptions')),
    ...(await import('../workers/relay.worker')),
  });
  const listen = (server: Server) =>
    new Promise<string>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });
  const startAgent = async () => {
    const service = loadSync(join(PROTO_ROOT, 'agent/v1/agent.proto'), loaderOptions)['ecomassistant.agent.v1.AgentService'];
    agent = new grpc.Server();
    agent.addService(service as grpc.ServiceDefinition, {
      ProcessMessage: async ({ request }: { request: ProcessMessageRequest }, reply: grpc.sendUnaryData<object>) => {
        const message = request.messageId && (await load.prisma.message.findUniqueOrThrow({ where: { id: request.messageId } }));
        const text = message ? message.text : request.trigger;
        calls.push(text);
        answer(text).then((value) => reply(null, value), () => reply({ code: grpc.status.UNAVAILABLE }));
      },
    });
    return new Promise<number>((resolve, reject) => {
      agent.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, port) => (err ? reject(err) : resolve(port)));
    });
  };

  before(async () => {
    const google = createServer((req, res) => {
      req.resume().on('end', async () => {
        const text = await transcript;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] }));
      });
    });
    // Its own Redis database: the relay worker must not take the jobs of other test files.
    const redisUrl = new URL(TEST_REDIS_URL!);
    redisUrl.pathname = '/7';
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: redisUrl.href,
      NODE_ENV: 'development',
      JWT_SECRET: 'test',
      ENCRYPTION_KEY: 'ab'.repeat(32),
      INTERNAL_API_KEY: 'test',
      OPENWA_API_KEY: 'test',
      JWT_EXPIRES_IN: '1h',
      SHOPIFY_API_SECRET: 'test',
      OPENWA_WEBHOOK_SECRET: 'test',
      UPLOADS_DIR: uploads,
      GOOGLE_GEMINI_BASE_URL: await listen(google),
      AGENT_GRPC_ADDR: `127.0.0.1:${await startAgent()}`,
    });
    load = await loadBack();
    // Jobs left by a run that failed.
    await load.redis.flushDb();
    // The real wait between tries is 20 s and more.
    load.MESSAGE_JOB_BACKOFF.delay = 100;
    const back = createServer(load.app);
    api = await listen(back);
    servers = [google, back];

    ({ id: merchantId } = await load.prisma.merchant.create({
      data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop', agentConfig: { create: { isActive: true, followUpDelays: [] } } },
    }));
    // Not connected: replies are saved and not sent.
    await load.prisma.whatsAppSession.create({ data: { merchantId, sessionId, status: 'disconnected' } });
  });

  // Redis and BullMQ keep connections open.
  after(async () => {
    await load?.relayWorker.close();
    agent?.forceShutdown();
    servers.forEach((server) => server.close());
    rmSync(uploads, { recursive: true, force: true });
    if (servers.length) setTimeout(() => process.exit(), 100);
  });

  let phones = 0;
  beforeEach(() => {
    phone = `21360000${String(phones++).padStart(4, '0')}`;
    calls = [];
    answer = async () => ({ decision: 'DECISION_REPLY', text: 'ok' });
    transcript = Promise.resolve('voice');
  });

  const send = async (data: object) => {
    const body = JSON.stringify({ event: 'message.received', sessionId, data: { id: randomUUID(), from: `${phone}@c.us`, senderPhone: phone, ...data } });
    const res = await fetch(`${api}/whatsapp/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-openwa-signature': `sha256=${createHmac('sha256', 'test').update(body).digest('hex')}` },
      body,
    });
    assert.equal(res.status, 200, await res.text());
  };
  const until = async (done: () => boolean | Promise<boolean>, seconds = 20) => {
    for (const end = Date.now() + seconds * 1000; !(await done()); await sleep(20)) {
      assert.ok(Date.now() < end, `not done after ${seconds} s, calls: ${calls}`);
    }
  };
  const conversation = () => load.prisma.conversation.findFirstOrThrow({ where: { merchantId, customer: { phone: { contains: phone } } } });

  it('30 messages sent fast get 30 answers, in order and one at a time', async () => {
    let running = 0;
    let most = 0;
    answer = async () => {
      most = Math.max(most, ++running);
      await sleep(30);
      running--;
      return { decision: 'DECISION_REPLY', text: 'ok' };
    };
    const texts = Array.from({ length: 30 }, (_, i) => `message ${i}`);
    for (const body of texts) await send({ body });

    await until(() => calls.length >= 30 && running === 0, 40);

    assert.deepEqual(calls, texts);
    assert.equal(most, 1);
  });

  it('a message that arrives while the one before it is being saved stays behind it', async (t) => {
    const save = load.conversations.addMessage.bind(load.conversations);
    t.mock.method(load.conversations, 'addMessage', async (...args: Parameters<typeof save>) => {
      if (args[2] === 'one') await sleep(400);
      return save(...args);
    });
    await send({ body: 'zero' });
    const one = send({ body: 'one' });
    await sleep(150);
    await send({ body: 'two' });
    await one;

    await until(() => calls.length === 3);
    assert.deepEqual(calls, ['zero', 'one', 'two']);
  });

  it('a voice note keeps its place while back reads it', async () => {
    let heard = (_text: string) => {};
    transcript = new Promise((resolve) => { heard = resolve; });
    await send({ body: 'before' });
    const voice = send({ type: 'voice', media: { mimetype: 'audio/ogg', data: Buffer.alloc(100, 1).toString('base64') } });
    await until(async () => (await load.prisma.message.count({ where: { conversationId: (await conversation()).id, messageType: 'voice' } })) === 1);
    await sleep(200);
    await send({ body: 'after' });
    await sleep(700);
    heard('voice');
    await voice;

    await until(() => calls.length === 3);
    assert.deepEqual(calls, ['before', 'voice', 'after']);
  });

  it('an event keeps its place between two messages', async () => {
    await send({ body: 'one' });
    await load.enqueueAgentEventJob({ conversationId: (await conversation()).id, trigger: 'TRIGGER_HANDBACK' });
    await send({ body: 'two' });

    await until(() => calls.length === 3);
    assert.deepEqual(calls, ['one', 'TRIGGER_HANDBACK', 'two']);
  });

  it('the next message waits for the new try of the message that failed', async () => {
    let fails = 2;
    answer = async (text) => {
      if (text === 'one' && fails-- > 0) throw new Error('down');
      return { decision: 'DECISION_REPLY', text: 'ok' };
    };
    await send({ body: 'one' });
    await send({ body: 'two' });

    await until(() => calls.length === 4);
    assert.deepEqual(calls, ['one', 'one', 'one', 'two']);
  });

  it('after the last try a human gets the chat, and the messages behind it stay silent', async () => {
    answer = async () => { throw new Error('down'); };
    await send({ body: 'one' });
    await send({ body: 'two' });

    await until(async () => (await conversation()).takenOverByHuman);
    const two = await load.prisma.message.findFirstOrThrow({ where: { conversationId: (await conversation()).id, text: 'two' } });
    await until(async () => (await load.messageQueue.getJob(two.id))!.isCompleted());
    assert.deepEqual(calls, Array(5).fill('one'));
  });
});
