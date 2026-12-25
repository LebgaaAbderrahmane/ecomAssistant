// The email codes for sign-up and password reset. Redis and the database are faked, so CI runs it.
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

const EMAIL = 'shop@example.test';
const RIGHT = '123456';
const WRONG = '000000';

describe('email codes', () => {
  const store = new Map<string, string>();
  let updates: object[];
  let auth: typeof import('../modules/auth/auth.service');
  let hashOTP: (code: string) => Promise<string>;

  before(async () => {
    const unused = [
      'JWT_SECRET', 'CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY', 'OPENWA_WEBHOOK_SECRET', 'DATABASE_URL',
    ];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      REDIS_URL: 'redis://127.0.0.1:1',
      REDIS_AUTO_CONNECT: 'false',
      JWT_EXPIRES_IN: '1h',
      ENCRYPTION_KEY: 'ab'.repeat(32),
    });
    const merchant = { id: 'm1', email: EMAIL, shopName: 'Shop', preferredLanguage: 'fr' };
    Object.assign(globalThis, {
      prisma: {
        merchant: {
          // Not verified for sign-up. The reset path asks for a verified one.
          findUnique: async () => ({ ...merchant, isVerified: verified }),
          update: async ({ data }: { data: object }) => (updates.push(data), { ...merchant, ...data }),
        },
      },
    });
    const { redis } = await import('../config');
    const fake = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
      del: async (keys: string | string[]) => [keys].flat().filter((key) => store.delete(key)).length,
      incr: async (key: string) => {
        store.set(key, String(Number(store.get(key) ?? 0) + 1));
        return Number(store.get(key));
      },
      expire: async () => 1,
      keys: async () => [],
    };
    for (const [name, run] of Object.entries(fake)) mock.method(redis, name as 'get', run as any);
    const { emailQueue } = await import('../queues/email.queue');
    mock.method(emailQueue, 'add', async () => ({}));
    auth = await import('../modules/auth/auth.service');
    ({ hashOTP } = await import('../lib/otp'));
  });

  let verified = false;
  beforeEach(() => {
    store.clear();
    updates = [];
  });

  // BullMQ keeps trying to reach Redis.
  after(() => void setTimeout(() => process.exit(), 100));

  const flows = [
    { name: 'sign-up', key: `otp:${EMAIL}`, isVerified: false, use: (code: string) => auth.verifyEmail(EMAIL, code) },
    { name: 'password reset', key: `reset-otp:${EMAIL}`, isVerified: true, use: (code: string) => auth.resetPassword(EMAIL, code, 'new-pass-1') },
  ];

  for (const { name, key, isVerified, use } of flows) {
    describe(name, () => {
      beforeEach(async () => {
        verified = isVerified;
        store.set(key, await hashOTP(RIGHT));
      });

      it('takes the right code after 4 wrong ones, once', async () => {
        for (let i = 0; i < 4; i++) await assert.rejects(use(WRONG), /Invalid/);

        await use(RIGHT);

        assert.equal(updates.length, 1);
        await assert.rejects(use(RIGHT), /expired or invalid/);
      });

      it('refuses the right code after 5 wrong ones', async () => {
        for (let i = 0; i < 5; i++) await assert.rejects(use(WRONG));

        await assert.rejects(use(RIGHT), /expired or invalid/);
        assert.equal(updates.length, 0);
      });

      it('counts tries sent at the same time', async () => {
        const tries = [...Array(5).fill(WRONG), RIGHT].map((code) => use(code));

        assert.ok((await Promise.allSettled(tries)).every(({ status }) => status === 'rejected'));
        assert.equal(updates.length, 0);
      });
    });
  }

  it('a new code works at once after too many tries', async () => {
    verified = true;
    await auth.forgetPassword(EMAIL);
    for (let i = 0; i < 6; i++) await assert.rejects(auth.resetPassword(EMAIL, WRONG, 'new-pass-1'));

    await auth.forgetPassword(EMAIL);
    // The code the email worker sends: the last one saved.
    const [, code] = [...store].filter(([key]) => key.startsWith('mail-code:')).at(-1)!;
    await auth.resetPassword(EMAIL, code, 'new-pass-1');

    assert.equal(updates.length, 1);
  });

  it('wrong sign-up codes do not use up the tries of a password reset', async () => {
    verified = false;
    store.set(`otp:${EMAIL}`, await hashOTP(RIGHT));
    store.set(`reset-otp:${EMAIL}`, await hashOTP(RIGHT));
    for (let i = 0; i < 5; i++) await assert.rejects(auth.verifyEmail(EMAIL, WRONG));

    await auth.resetPassword(EMAIL, RIGHT, 'new-pass-1');

    assert.equal(updates.length, 1);
  });
});
