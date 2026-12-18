import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays,
  addMonths,
  effectiveSubscriptionStatus,
  parseChargilyWebhook,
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
