import type { Subscription } from "@prisma/client";
import prisma from "../../config/db.config";
import {
  addDays,
  billingPeriodFor,
  effectiveSubscriptionStatus,
  planPauseReason,
  TRIAL_DAYS,
  type BillingPeriod,
  type PauseReason,
} from "./billing.helpers";
import { notificationService } from "../whatsapp/notification.service";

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

export async function usageIn(merchantId: string, period: BillingPeriod) {
  const range = { gte: period.periodStart, lte: period.countRangeEnd };
  const [orders, conversations] = await Promise.all([
    prisma.order.count({
      where: {
        merchantId,
        // An old order imported from Shopify belongs to the month it was made in.
        OR: [{ platformCreatedAt: range }, { platformCreatedAt: null, createdAt: range }],
      },
    }),
    prisma.conversation.count({ where: { merchantId, createdAt: range } }),
  ]);
  return { orders, conversations };
}

const PAUSE_ALERTS: Record<PauseReason, { title: string; message: string }> = {
  limit_reached: {
    title: "Limite de votre plan atteinte",
    message:
      "L'agent est en pause : il ne répond plus et n'envoie plus de messages. Les nouvelles commandes et les nouveaux messages sont enregistrés. Répondez vous-même à vos clients, ou passez à un autre plan pour relancer l'agent tout de suite. Renouveler le même plan ne relance pas l'agent avant le mois suivant.",
  },
  plan_ended: {
    title: "Votre plan est terminé",
    message:
      "L'agent est en pause : il ne répond plus et n'envoie plus de messages. Les nouvelles commandes et les nouveaux messages sont enregistrés. Répondez vous-même à vos clients, ou choisissez un plan pour relancer l'agent.",
  },
};

/** True when the plan ended or its limit is passed: the agent is silent for the whole shop. The merchant is told once per period. */
export async function checkPlanPause(merchantId: string): Promise<boolean> {
  const now = new Date();
  const subscription = await ensureSubscription(merchantId);
  const status = effectiveSubscriptionStatus(subscription, now);
  const period = billingPeriodFor(subscription, status, now);
  const reason = planPauseReason({ status, planKey: subscription.planKey, ...(await usageIn(merchantId, period)) });
  if (!reason) return false;

  const planEnd = (status !== "expired" && subscription.currentPeriodEnd) || subscription.trialEndsAt;
  await tellPaused(subscription, reason, reason === "plan_ended" ? planEnd : period.periodStart);
  return true;
}

/** Never throws: the pause does not depend on the alert. */
async function tellPaused(
  { merchantId, pauseNotifiedAt }: Subscription,
  reason: PauseReason,
  since: Date,
): Promise<void> {
  if (pauseNotifiedAt && pauseNotifiedAt >= since) return;
  try {
    // Claimed first, so messages that come at the same moment make one alert.
    const { count } = await prisma.subscription.updateMany({
      where: { merchantId, pauseNotifiedAt },
      data: { pauseNotifiedAt: new Date() },
    });
    if (count === 0) return;
    const { title, message } = PAUSE_ALERTS[reason];
    try {
      await notificationService.createNotification(merchantId, "agent_paused", title, message, "/dashboard/billing");
    } catch (err) {
      await prisma.subscription.update({ where: { merchantId }, data: { pauseNotifiedAt } });
      throw err;
    }
  } catch (err) {
    console.error(`[Billing] Merchant ${merchantId} was not told that the agent is paused:`, err);
  }
}
