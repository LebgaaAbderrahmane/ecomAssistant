import { PLANS, PLAN_KEYS, type PlanKey, type PlanLimits } from '../../config/plans'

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
    cancelAtPeriodEnd?: boolean
  },
  now: Date = new Date(),
): BillingStatus {
  const status = subscription.status as BillingStatus
  if (status === 'trialing' && now >= subscription.trialEndsAt) return 'expired'
  if (status === 'active' && subscription.currentPeriodEnd && now >= subscription.currentPeriodEnd) {
    return subscription.cancelAtPeriodEnd ? 'canceled' : 'past_due'
  }
  return status
}

export interface BillingPeriod {
  periodStart: Date
  displayPeriodEnd: Date
  countRangeEnd: Date
}

export function billingPeriodFor(
  subscription: {
    trialEndsAt: Date
    currentPeriodStart?: Date | null
    currentPeriodEnd?: Date | null
  },
  status: BillingStatus,
  now: Date = new Date(),
): BillingPeriod {
  const trialStart = addDays(subscription.trialEndsAt, -TRIAL_DAYS)
  if (status === 'trialing') {
    return {
      periodStart: trialStart,
      displayPeriodEnd: subscription.trialEndsAt,
      countRangeEnd: subscription.trialEndsAt < now ? subscription.trialEndsAt : now,
    }
  }
  let periodStart = subscription.currentPeriodStart ?? trialStart
  const periodEnd = subscription.currentPeriodEnd ?? now
  // Limits are per month, and an early renewal makes the paid time longer than one month.
  let monthEnd = addMonths(periodStart, 1)
  while (monthEnd <= now && monthEnd < periodEnd) {
    periodStart = monthEnd
    monthEnd = addMonths(periodStart, 1)
  }
  const displayPeriodEnd = monthEnd < periodEnd ? monthEnd : periodEnd
  return {
    periodStart,
    displayPeriodEnd,
    countRangeEnd: displayPeriodEnd < now ? displayPeriodEnd : now,
  }
}

export type BillingUsageKind = 'orders' | 'conversations'

export type UsageLimitDecision =
  | { allowed: true; limit: number | null }
  | {
      allowed: false
      status: number
      code: 'SUBSCRIPTION_INACTIVE' | 'PLAN_LIMIT_REACHED'
      message: string
      limit?: number
    }

export function planLimitsFor(status: BillingStatus, planKey?: string | null): PlanLimits | null {
  if (status === 'trialing') return PLANS.base.limits
  if (status === 'active' && planKey && planKey in PLANS) return PLANS[planKey as PlanKey].limits
  return null
}

export function evaluateUsageLimit(input: {
  status: BillingStatus
  planKey?: string | null
  kind: BillingUsageKind
  used: number
}): UsageLimitDecision {
  if (input.status !== 'trialing' && input.status !== 'active') {
    return {
      allowed: false,
      status: 402,
      code: 'SUBSCRIPTION_INACTIVE',
      message: `Your subscription is ${input.status}. Choose a plan in Billing to continue.`,
    }
  }
  const limits = planLimitsFor(input.status, input.planKey) ?? PLANS.base.limits
  const limit = input.kind === 'orders' ? limits.ordersPerMonth : limits.conversationsPerMonth
  if (limit === null) return { allowed: true, limit }
  if (input.used >= limit) {
    return {
      allowed: false,
      status: 402,
      code: 'PLAN_LIMIT_REACHED',
      message: `Your plan allows ${limit} ${input.kind} per month. Upgrade in Billing to continue.`,
      limit,
    }
  }
  return { allowed: true, limit }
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
