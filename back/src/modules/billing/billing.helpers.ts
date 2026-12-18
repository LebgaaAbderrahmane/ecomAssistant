import { PLAN_KEYS, type PlanKey } from '../../config/plans'

export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'expired' | 'canceled'
export const TRIAL_DAYS = 14
const DAY_MS = 86_400_000

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS)
}

export function addMonths(date: Date, months: number): Date {
  const next = new Date(date)
  next.setMonth(next.getMonth() + months)
  return next
}

export function effectiveSubscriptionStatus(
  subscription: {
    status: string
    trialEndsAt: Date
    currentPeriodEnd?: Date | null
  },
  now: Date = new Date(),
): BillingStatus {
  const status = subscription.status as BillingStatus
  if (status === 'trialing' && now >= subscription.trialEndsAt) return 'expired'
  if (status === 'active' && subscription.currentPeriodEnd && now >= subscription.currentPeriodEnd) {
    return 'past_due'
  }
  return status
}

export interface ParsedChargilyEvent {
  kind: 'paid' | 'failed'
  merchantId: string
  plan: PlanKey
  checkoutId: string
  amount?: number
  currency?: string
}

export function parseChargilyWebhook(body: unknown): ParsedChargilyEvent | null {
  if (!body || typeof body !== 'object') return null
  const root = body as Record<string, unknown>
  const data =
    root.data && typeof root.data === 'object'
      ? (root.data as Record<string, unknown>)
      : root
  const metadata =
    data.metadata && typeof data.metadata === 'object'
      ? (data.metadata as Record<string, unknown>)
      : root.metadata && typeof root.metadata === 'object'
        ? (root.metadata as Record<string, unknown>)
        : undefined
  const eventType =
    typeof root.type === 'string'
      ? root.type.toLowerCase()
      : typeof root.event === 'string'
        ? root.event.toLowerCase()
        : ''
  const checkoutStatus = typeof data.status === 'string' ? data.status.toLowerCase() : ''

  let kind: 'paid' | 'failed' | null = null
  if (eventType.includes('paid') || eventType.includes('succeed') || checkoutStatus === 'paid' || checkoutStatus === 'succeeded') {
    kind = 'paid'
  } else if (
    eventType.includes('fail') ||
    eventType.includes('expire') ||
    eventType.includes('cancel') ||
    checkoutStatus === 'failed' ||
    checkoutStatus === 'canceled' ||
    checkoutStatus === 'expired'
  ) {
    kind = 'failed'
  }
  if (!kind) return null

  const merchantId =
    typeof metadata?.merchantId === 'string'
      ? metadata.merchantId
      : typeof data.merchantId === 'string'
        ? data.merchantId
        : null
  const plan =
    typeof metadata?.plan === 'string'
      ? metadata.plan
      : typeof data.plan === 'string'
        ? data.plan
        : null
  const checkoutId =
    typeof data.id === 'string'
      ? data.id
      : typeof root.id === 'string'
        ? root.id
        : null
  if (!merchantId || !plan || !PLAN_KEYS.includes(plan as PlanKey) || !checkoutId) return null

  return {
    kind,
    merchantId,
    plan: plan as PlanKey,
    checkoutId,
    ...(typeof data.amount === 'number' ? { amount: data.amount } : {}),
    ...(typeof data.currency === 'string' ? { currency: data.currency } : {}),
  }
}
