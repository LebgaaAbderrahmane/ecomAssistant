import prisma from "../../config/db.config";
import {
  addDays,
  billingPeriodFor,
  effectiveSubscriptionStatus,
  evaluateUsageLimit,
  TRIAL_DAYS,
  type BillingUsageKind,
} from "./billing.helpers";

export async function ensureSubscription(merchantId: string) {
  const existing = await prisma.subscription.findUnique({ where: { merchantId } });
  if (existing) return existing;
  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    select: { createdAt: true },
  });
  if (!merchant) throw Object.assign(new Error("Merchant not found"), { status: 404 });
  // Two first messages of a new shop can both get here.
  await prisma.subscription.createMany({
    data: [{ merchantId, status: "trialing", trialEndsAt: addDays(merchant.createdAt, TRIAL_DAYS) }],
    skipDuplicates: true,
  });
  return prisma.subscription.findUniqueOrThrow({ where: { merchantId } });
}

export async function assertUsageLimit(merchantId: string, kind: BillingUsageKind) {
  const now = new Date();
  let subscription = await ensureSubscription(merchantId);
  const status = effectiveSubscriptionStatus(subscription, now);
  if (status !== subscription.status) {
    subscription = await prisma.subscription.update({
      where: { merchantId },
      data: { status },
    });
  }
  const period = billingPeriodFor(subscription, status, now);
  const used =
    kind === "orders"
      ? await prisma.order.count({
          where: {
            merchantId,
            createdAt: { gte: period.periodStart, lte: period.countRangeEnd },
          },
        })
      : await prisma.conversation.count({
          where: {
            merchantId,
            createdAt: { gte: period.periodStart, lte: period.countRangeEnd },
          },
        });
  const decision = evaluateUsageLimit({
    status,
    planKey: subscription.planKey,
    kind,
    used,
  });
  if (!decision.allowed) {
    throw Object.assign(new Error(decision.message), {
      status: decision.status,
      code: decision.code,
    });
  }
}
