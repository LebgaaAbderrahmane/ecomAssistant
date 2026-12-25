// WhatsApp sends a voice note or a photo to the webhook. The agent then reads `Message.text`.
// Needs a throwaway database (`prisma db push`) and Redis: TEST_DATABASE_URL and TEST_REDIS_URL.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { TEST_DATABASE_URL, TEST_REDIS_URL } = process.env;
const MB = 1024 * 1024;

describe('voice notes and photos from WhatsApp', { skip: !TEST_DATABASE_URL || !TEST_REDIS_URL }, () => {
  const uploads = mkdtempSync(join(tmpdir(), 'uploads-'));
  const sessionId = randomUUID();
  let servers: Server[] = [];
  let api: string;
  let prisma: (typeof import('../../../config/db.config'))['default'];
  // What Gemini answers. null: it is down.
  let gemini: string | null;

  const listen = (server: Server) =>
    new Promise<string>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });

  before(async () => {
    const google = createServer((req, res) => {
      req.resume().on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.statusCode = gemini === null ? 400 : 200;
        res.end(JSON.stringify(gemini === null
          ? { error: { code: 400, message: 'down' } }
          : { candidates: [{ content: { role: 'model', parts: [{ text: gemini }] } }] }));
      });
    });
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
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
    });
    // Imported late: config reads the environment when it loads.
    prisma = (await import('../../../config/db.config')).default;
    const back = createServer((await import('../../../app')).app);
    api = await listen(back);
    servers = [google, back];

    const merchant = await prisma.merchant.create({
      data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop', agentConfig: { create: { isActive: true, followUpDelays: [] } } },
    });
    await prisma.whatsAppSession.create({ data: { merchantId: merchant.id, sessionId, status: 'connected' } });
  });

  // Redis and BullMQ keep connections open.
  after(() => {
    servers.forEach((server) => server.close());
    rmSync(uploads, { recursive: true, force: true });
    if (servers.length) setTimeout(() => process.exit(), 100);
  });

  const sign = (body: object) => `sha256=${createHmac('sha256', 'test').update(JSON.stringify(body)).digest('hex')}`;
  const post = (path: string, body: object) =>
    fetch(`${api}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-openwa-signature': sign(body) }, body: JSON.stringify(body) });

  const receive = async (data: object) => {
    const id = randomUUID();
    const res = await post('/whatsapp/webhook', {
      event: 'message.received', sessionId, data: { id, from: '213600000000@c.us', senderPhone: '213600000000', ...data },
    });
    assert.equal(res.status, 200, await res.text());
    return prisma.message.findUniqueOrThrow({ where: { whatsappMessageId: id } });
  };

  const voice = (bytes: number) => ({
    type: 'voice', media: { mimetype: 'audio/ogg; codecs=opus', data: Buffer.alloc(bytes, 1).toString('base64') },
  });

  it('a 5 MB voice note is saved and the agent reads its transcript', async () => {
    gemini = 'nheb Nike wa7da';

    const message = await receive(voice(5 * MB));

    assert.equal(message.text, 'nheb Nike wa7da');
    assert.equal(message.messageType, 'voice');
    assert.equal(statSync(join(uploads, message.mediaUrl!.replace('/uploads/', ''))).size, 5 * MB);
  });

  it('a body over 100 KB is still refused on the other routes', async () => {
    assert.equal((await post('/auth/login', { email: 'x'.repeat(200 * 1024) })).status, 413);
  });

  // Empty text: the agent asks the customer to send it again or write it.
  const unread: [string, object, string][] = [
    ['Gemini fails on a voice note', voice(1000), '[audio message]'],
    ['WhatsApp left out a big voice note', { type: 'voice', media: { mimetype: 'audio/ogg', omitted: true } }, '[audio message]'],
    ['WhatsApp could not download a photo', { type: 'image' }, '[image message]'],
  ];
  for (const [name, data, content] of unread) {
    it(`${name}: the agent gets no text, the inbox shows a placeholder`, async () => {
      gemini = null;

      const message = await receive(data);

      assert.equal(message.text, '');
      assert.equal(message.content, content);
      assert.equal(message.messageType, content === '[audio message]' ? 'voice' : 'image');
    });
  }

  it('a voice note with no words in it counts as not read', async () => {
    gemini = ' ';

    const message = await receive(voice(1000));

    assert.equal(message.text, '');
    assert.equal(message.content, '[audio message]');
  });

  const photo = (body?: string) => ({
    type: 'image', body, media: { mimetype: 'image/jpeg', data: Buffer.alloc(5 * MB, 1).toString('base64') },
  });
  const seen = JSON.stringify({ productName: 'Nike', description: 'black Nike shoe', category: 'PRODUCT_PHOTO' });

  it("the customer's text stays with the photo description", async () => {
    gemini = seen;

    const message = await receive(photo('nheb hadi, pointure 42'));

    assert.equal(message.text, 'nheb hadi, pointure 42\n[Photo: black Nike shoe]');
    assert.equal(message.content, message.text);
  });

  it('a photo alone is marked as a photo', async () => {
    gemini = seen;
    assert.equal((await receive(photo())).text, '[Photo: black Nike shoe]');
  });

  // "nheb hadi" with no photo could pick the wrong product, so the agent asks for the photo again.
  it('text with a photo that cannot be read: the agent gets no text, the inbox keeps the words', async () => {
    gemini = null;

    const message = await receive(photo('nheb hadi, pointure 42'));

    assert.equal(message.text, '');
    assert.equal(message.content, 'nheb hadi, pointure 42');
  });

  it("a big photo the merchant sends from the phone is saved without the file", async () => {
    const id = randomUUID();
    const media = { mimetype: 'image/jpeg', data: Buffer.alloc(5 * MB, 1).toString('base64') };

    const res = await post('/whatsapp/webhook', {
      event: 'message.sent', sessionId, data: { id, to: '213600000000@c.us', type: 'image', body: 'hak tswira', media },
    });

    assert.equal(res.status, 200, await res.text());
    const { content, rawPayload } = await prisma.message.findUniqueOrThrow({ where: { whatsappMessageId: id } });
    assert.equal(content, 'hak tswira');
    assert.deepEqual(Object.keys((rawPayload as any).media), ['mimetype']);
  });
});
