// Payments of a plan. Needs a throwaway database (`prisma db push`): TEST_DATABASE_URL.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { PlanKey } from '../../../config/plans';

const { TEST_DATABASE_URL } = process.env;
const DAY = 86_400_000;

describe('plan payments on real Postgres', { skip: !TEST_DATABASE_URL }, () => {
  let prisma: (typeof import('../../../config/db.config'))['default'];
  let billing: (typeof import('../billing.service'))['billingService'];
  let addMonths: (typeof import('../billing.helpers'))['addMonths'];
  let merchantId: string;
  const merchants: string[] = [];

  before(async () => {
    const unused = ['CHARGILY_BASE_URL', 'CHARGILY_PUBLIC_KEY', 'CHARGILY_PRIVATE_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY_1', 'JWT_SECRET', 'OPENWA_WEBHOOK_SECRET', 'INTERNAL_API_KEY', 'OPENWA_API_KEY'];
    Object.assign(process.env, Object.fromEntries(unused.map((key) => [key, 'test'])), {
      DATABASE_URL: TEST_DATABASE_URL,
      ENCRYPTION_KEY: 'ab'.repeat(32),
      JWT_EXPIRES_IN: '1h',
    });
    prisma = (await import('../../../config/db.config')).default;
    billing = (await import('../billing.service')).billingService;
    ({ addMonths } = await import('../billing.helpers'));
  });

  // Redis keeps a connection open.
  after(async () => {
    await prisma.merchant.deleteMany({ where: { id: { in: merchants } } });
    setTimeout(() => process.exit(), 100);
  });

  beforeEach(async () => {
    const merchant = await prisma.merchant.create({
      data: { email: `${randomUUID()}@example.test`, name: 'Test', shopName: 'Shop' },
    });
    merchantId = merchant.id;
    merchants.push(merchantId);
  });

  /** A Base plan that ends in this many days. */
  const activeBase = async (daysLeft: number) => {
    const currentPeriodStart = new Date(Date.now() - 20 * DAY);
    const currentPeriodEnd = new Date(Date.now() + daysLeft * DAY);
    await prisma.subscription.create({
      data: { merchantId, status: 'active', planKey: 'base', trialEndsAt: currentPeriodStart, currentPeriodStart, currentPeriodEnd },
    });
    return { currentPeriodStart, currentPeriodEnd };
  };

  const pay = (checkoutId: string = randomUUID(), plan: PlanKey = 'base') =>
    billing.handleWebhookEvent({ kind: 'paid', merchantId, plan, checkoutId });
  const subscription = () => prisma.subscription.findUniqueOrThrow({ where: { merchantId } });
  const invoices = () => prisma.invoice.count({ where: { merchantId } });
  const near = (date: Date | null, expected: Date) =>
    assert.ok(Math.abs(date!.getTime() - expected.getTime()) < 10_000, `${date?.toISOString()} is not ${expected.toISOString()}`);

  it('early renewal keeps the days that are left', async () => {
    const { currentPeriodStart, currentPeriodEnd } = await activeBase(10);
    await pay();
    const after = await subscription();
    assert.deepEqual(after.currentPeriodStart, currentPeriodStart);
    assert.deepEqual(after.currentPeriodEnd, addMonths(currentPeriodEnd, 1));
    assert.equal(await invoices(), 1);
  });

  it('the same payment sent twice counts once, also at the same time', async () => {
    const { currentPeriodEnd } = await activeBase(10);
    const checkoutId = randomUUID();
    await Promise.all([pay(checkoutId), pay(checkoutId)]);
    await pay(checkoutId);
    assert.deepEqual((await subscription()).currentPeriodEnd, addMonths(currentPeriodEnd, 1));
    assert.equal(await invoices(), 1);
  });

  it('two payments at the same time add two months', async () => {
    const { currentPeriodEnd } = await activeBase(10);
    await Promise.all([pay(), pay()]);
    assert.deepEqual((await subscription()).currentPeriodEnd, addMonths(addMonths(currentPeriodEnd, 1), 1));
    assert.equal(await invoices(), 2);
  });

  it('an old payment sent again does not bring back a plan that ended', async () => {
    const checkoutId = randomUUID();
    await pay(checkoutId);
    const ended = new Date(Date.now() - DAY);
    await prisma.subscription.update({ where: { merchantId }, data: { currentPeriodEnd: ended } });
    await pay(checkoutId);
    assert.deepEqual((await subscription()).currentPeriodEnd, ended);
  });

  for (const [name, daysLeft, plan] of [
    ['a plan that ended starts again today', -3, 'base'],
    ['another plan starts today', 10, 'max'],
  ] as const) {
    it(name, async () => {
      await activeBase(daysLeft);
      await pay(undefined, plan);
      const after = await subscription();
      assert.equal(after.planKey, plan);
      near(after.currentPeriodStart, new Date());
      near(after.currentPeriodEnd, addMonths(new Date(), 1));
    });
  }
});
