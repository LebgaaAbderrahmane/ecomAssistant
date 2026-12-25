import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays,
  addMonths,
  billingPeriodFor,
  effectiveSubscriptionStatus,
  evaluateUsageLimit,
  parseChargilyWebhook,
  planLimitsFor,
  TRIAL_DAYS,
} from '../billing.helpers'

describe('billing helpers', () => {
  it('computes trial expiry and monthly period dates', () => {
    const start = new Date('2026-12-01T10:00:00.000Z')
    assert.equal(addDays(start, TRIAL_DAYS).toISOString(), '2026-12-15T10:00:00.000Z')
    assert.equal(addMonths(start, 1).toISOString(), '2027-01-01T10:00:00.000Z')
  })

  it('derives expired and past_due states from dates', () => {
    const now = new Date('2026-12-18T10:00:00.000Z')
    assert.equal(
      effectiveSubscriptionStatus(
        { status: 'trialing', trialEndsAt: new Date('2026-12-17T10:00:00.000Z') },
        now,
      ),
      'expired',
    )
    assert.equal(
      effectiveSubscriptionStatus(
        { status: 'trialing', trialEndsAt: new Date('2026-12-20T10:00:00.000Z') },
        now,
      ),
      'trialing',
    )
    assert.equal(
      effectiveSubscriptionStatus(
        {
          status: 'active',
          trialEndsAt: new Date('2026-12-01T10:00:00.000Z'),
          currentPeriodEnd: new Date('2026-12-17T10:00:00.000Z'),
        },
        now,
      ),
      'past_due',
    )
  })

  it('parses a paid Chargily checkout event', () => {
    assert.deepEqual(
      parseChargilyWebhook({
        type: 'checkout.paid',
        data: {
          id: 'ch_123',
          amount: 10000,
          currency: 'dzd',
          metadata: { merchantId: 'mer-1', plan: 'max' },
        },
      }),
      { kind: 'paid', merchantId: 'mer-1', plan: 'max', checkoutId: 'ch_123', amount: 10000, currency: 'dzd' },
    )
  })

  it('rejects unknown events and unknown plans', () => {
    assert.equal(parseChargilyWebhook({ type: 'something.else', data: {} }), null)
    assert.equal(
      parseChargilyWebhook({
        type: 'checkout.paid',
        data: { id: 'ch_1', metadata: { merchantId: 'mer-1', plan: 'unknown' } },
      }),
      null,
    )
  })
})

describe('billing lifecycle helpers', () => {
  const now = new Date('2026-12-18T10:00:00.000Z')
  const trialEndsAt = new Date('2026-12-25T10:00:00.000Z')

  it('derives canceled rather than past_due when cancellation is scheduled', () => {
    const sub = {
      status: 'active',
      trialEndsAt,
      currentPeriodStart: new Date('2026-12-01T10:00:00.000Z'),
      currentPeriodEnd: new Date('2026-12-17T10:00:00.000Z'),
      cancelAtPeriodEnd: true,
    }
    assert.equal(effectiveSubscriptionStatus(sub, now), 'canceled')
    assert.equal(effectiveSubscriptionStatus({ ...sub, cancelAtPeriodEnd: false }, now), 'past_due')
    assert.equal(
      effectiveSubscriptionStatus(
        { ...sub, cancelAtPeriodEnd: true, currentPeriodEnd: new Date('2026-12-20T10:00:00.000Z') },
        now,
      ),
      'active',
    )
  })

  it('computes trial and paid usage periods', () => {
    const trial = billingPeriodFor({ trialEndsAt }, 'trialing', now)
    assert.equal(trial.periodStart.toISOString(), '2026-12-11T10:00:00.000Z')
    assert.equal(trial.displayPeriodEnd.toISOString(), trialEndsAt.toISOString())
    assert.equal(trial.countRangeEnd.toISOString(), now.toISOString())

    const paid = billingPeriodFor(
      {
        trialEndsAt,
        currentPeriodStart: new Date('2026-12-01T10:00:00.000Z'),
        currentPeriodEnd: new Date('2027-01-01T10:00:00.000Z'),
      },
      'active',
      now,
    )
    assert.equal(paid.periodStart.toISOString(), '2026-12-01T10:00:00.000Z')
    assert.equal(paid.displayPeriodEnd.toISOString(), '2027-01-01T10:00:00.000Z')
    assert.equal(paid.countRangeEnd.toISOString(), now.toISOString())
  })

  it('counts the usage month by month when the plan is paid several months ahead', () => {
    const sub = {
      trialEndsAt,
      currentPeriodStart: new Date('2026-12-01T10:00:00.000Z'),
      currentPeriodEnd: new Date('2027-03-01T10:00:00.000Z'),
    }
    const month = (at: string) => {
      const { periodStart, displayPeriodEnd, countRangeEnd } = billingPeriodFor(sub, 'active', new Date(at))
      return [periodStart, displayPeriodEnd, countRangeEnd].map((date) => date.toISOString().slice(0, 10))
    }
    assert.deepEqual(month('2026-12-18T10:00:00.000Z'), ['2026-12-01', '2027-01-01', '2026-12-18'])
    assert.deepEqual(month('2027-01-01T10:00:00.000Z'), ['2027-01-01', '2027-02-01', '2027-01-01'])
    assert.deepEqual(month('2027-02-20T10:00:00.000Z'), ['2027-02-01', '2027-03-01', '2027-02-20'])
    // After the end, the last paid month stays on the page.
    assert.deepEqual(month('2027-05-01T10:00:00.000Z'), ['2027-02-01', '2027-03-01', '2027-03-01'])
  })

  it('resolves trial limits from Base and active limits from the plan', () => {
    assert.deepEqual(planLimitsFor('trialing', null), { ordersPerMonth: 300, conversationsPerMonth: 1000 })
    assert.deepEqual(planLimitsFor('active', 'max'), { ordersPerMonth: 1500, conversationsPerMonth: 5000 })
    assert.equal(planLimitsFor('active', 'entreprise')?.ordersPerMonth, null)
    assert.equal(planLimitsFor('expired', 'max'), null)
  })

  it('evaluates subscription and usage limits', () => {
    assert.deepEqual(
      evaluateUsageLimit({ status: 'active', planKey: 'max', kind: 'orders', used: 1499 }),
      { allowed: true, limit: 1500 },
    )
    assert.deepEqual(
      evaluateUsageLimit({ status: 'active', planKey: 'max', kind: 'orders', used: 1500 }),
      {
        allowed: false,
        status: 402,
        code: 'PLAN_LIMIT_REACHED',
        message: 'Your plan allows 1500 orders per month. Upgrade in Billing to continue.',
        limit: 1500,
      },
    )
    assert.deepEqual(
      evaluateUsageLimit({ status: 'active', planKey: 'entreprise', kind: 'conversations', used: 99999 }),
      { allowed: true, limit: null },
    )
    assert.equal(
      evaluateUsageLimit({ status: 'expired', planKey: null, kind: 'orders', used: 0 }).allowed,
      false,
    )
    assert.equal(
      evaluateUsageLimit({ status: 'canceled', planKey: 'base', kind: 'conversations', used: 0 }).allowed,
      false,
    )
    const trialLimit = evaluateUsageLimit({
      status: 'trialing',
      planKey: null,
      kind: 'conversations',
      used: 1000,
    })
    assert.equal(trialLimit.allowed, false)
    assert.equal(trialLimit.allowed ? null : trialLimit.code, 'PLAN_LIMIT_REACHED')
  })
})
