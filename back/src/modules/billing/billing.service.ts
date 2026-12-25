import axios from "axios";
import prisma from "../../config/db.config";
import { config } from "../../config";
import { PLANS, PLAN_KEYS, type PlanKey } from "../../config/plans";
import { chargilyClient } from "./chargily.client";
import {
  addMonths,
  billingPeriodFor,
  effectiveSubscriptionStatus,
  parseChargilyWebhook,
  planLimitsFor,
  type ParsedChargilyEvent,
} from "./billing.helpers";
import { ensureSubscription } from "./billing.quota";

const CHECKOUT_LOCALE = "ar";

export const billingService = {
  ensureSubscription,

  getSummary: async (merchantId: string) => {
    const now = new Date();
    let subscription = await ensureSubscription(merchantId);
    const effectiveStatus = effectiveSubscriptionStatus(subscription, now);
    if (effectiveStatus !== subscription.status) {
      subscription = await prisma.subscription.update({
        where: { merchantId },
        data: { status: effectiveStatus },
      });
    }

    const period = billingPeriodFor(subscription, effectiveStatus, now);
    const periodStart = period.periodStart;
    const range = { gte: periodStart, lte: period.countRangeEnd };
    const displayPeriodEnd = period.displayPeriodEnd;

    const [orders, conversations, messages, invoices] = await Promise.all([
      prisma.order.count({ where: { merchantId, createdAt: range } }),
      prisma.conversation.count({ where: { merchantId, createdAt: range } }),
      prisma.message.count({
        where: { conversation: { merchantId }, createdAt: range },
      }),
      prisma.invoice.findMany({
        where: { merchantId },
        orderBy: { issuedAt: "desc" },
        take: 24,
      }),
    ]);

    const planKey = subscription.planKey as PlanKey | null;
    const planName = planKey && planKey in PLANS ? PLANS[planKey].name : null;
    const trialDaysLeft =
      effectiveStatus === "trialing"
        ? Math.max(0, Math.ceil((subscription.trialEndsAt.getTime() - now.getTime()) / 86_400_000))
        : 0;

    return {
      plans: PLAN_KEYS.map((key) => ({
        key,
        name: PLANS[key].name,
        amount: PLANS[key].amount,
        currency: PLANS[key].currency.toUpperCase(),
        interval: "monthly",
        recommended: PLANS[key].recommended,
        limits: PLANS[key].limits,
        features: [...PLANS[key].features],
      })),
      subscription: {
        status: effectiveStatus,
        planKey,
        planName,
        pendingPlanKey: subscription.pendingPlanKey,
        trialEndsAt: subscription.trialEndsAt.toISOString(),
        trialDaysLeft,
        currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
        currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd ?? false,
      },
      usage: {
        periodStart: periodStart.toISOString(),
        periodEnd: displayPeriodEnd.toISOString(),
        orders,
        conversations,
        messages,
        limits: planLimitsFor(effectiveStatus, planKey),
      },
      invoices: invoices.map((invoice) => ({
        id: invoice.id,
        number: invoice.number,
        planKey: invoice.planKey,
        planName: PLANS[invoice.planKey as PlanKey]?.name ?? invoice.planKey,
        amount: invoice.amount,
        currency: invoice.currency,
        status: invoice.status,
        issuedAt: invoice.issuedAt.toISOString(),
        paidAt: invoice.paidAt?.toISOString() ?? null,
      })),
    };
  },

  createCheckout: async (merchantId: string, plan: PlanKey) => {
    const planConfig = PLANS[plan];
    await ensureSubscription(merchantId);

    try {
      const checkout = await chargilyClient.createCheckout({
        amount: planConfig.amount,
        currency: planConfig.currency,
        success_url: `${config.frontendUrl}/dashboard/billing?checkout=success`,
        failure_url: `${config.frontendUrl}/dashboard/billing?checkout=failed`,
        webhook_endpoint: `${config.appUrl}/billing/webhook`,
        locale: CHECKOUT_LOCALE,
        description: `EcomAssistant ${planConfig.name} plan`,
        metadata: { merchantId, plan },
      });

      await prisma.subscription.update({
        where: { merchantId },
        data: { pendingPlanKey: plan, providerCheckoutId: checkout.id },
      });

      return {
        checkoutId: checkout.id,
        checkoutUrl: checkout.checkout_url,
        amount: checkout.amount,
        currency: checkout.currency,
      };
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        if (status && status >= 400 && status < 500) {
          const message =
            err.response?.data?.message ||
            "Chargily rejected the checkout request";
          const error: Error & { status?: number } = new Error(
            typeof message === "string" ? message : "Chargily rejected the checkout request",
          );
          error.status = status;
          throw error;
        }
      }

      const error: Error & { status?: number } = new Error("Payment provider unavailable");
      error.status = 502;
      throw error;
    }
  },

  cancelSubscription: async (merchantId: string) => {
    const now = new Date();
    let subscription = await ensureSubscription(merchantId);
    const status = effectiveSubscriptionStatus(subscription, now);
    if (status !== subscription.status) {
      subscription = await prisma.subscription.update({
        where: { merchantId },
        data: { status },
      });
    }
    if (status !== "active") {
      throw Object.assign(new Error("Only an active subscription can be canceled"), {
        status: 409,
        code: "NOT_ACTIVE",
      });
    }
    if (!subscription.cancelAtPeriodEnd) {
      await prisma.subscription.update({
        where: { merchantId },
        data: { cancelAtPeriodEnd: true },
      });
    }
    return billingService.getSummary(merchantId);
  },

  reactivateSubscription: async (merchantId: string) => {
    const now = new Date();
    let subscription = await ensureSubscription(merchantId);
    const status = effectiveSubscriptionStatus(subscription, now);
    if (status !== subscription.status) {
      subscription = await prisma.subscription.update({
        where: { merchantId },
        data: { status },
      });
    }
    if (status !== "active") {
      throw Object.assign(new Error("Choose a plan to reactivate your subscription"), {
        status: 409,
        code: "NOT_ACTIVE",
      });
    }
    if (subscription.cancelAtPeriodEnd) {
      await prisma.subscription.update({
        where: { merchantId },
        data: { cancelAtPeriodEnd: false },
      });
    }
    return billingService.getSummary(merchantId);
  },

  handleWebhookEvent: async (event: ParsedChargilyEvent) => {
    const now = new Date();
    const planConfig = PLANS[event.plan];
    await ensureSubscription(event.merchantId);

    if (event.kind === "paid") {
      await prisma.$transaction(async (tx) => {
        // One payment at a time, so the same event sent twice, or two payments, count right.
        await tx.$queryRaw`SELECT 1 FROM "Subscription" WHERE "merchantId" = ${event.merchantId} FOR UPDATE`;
        const counted = await tx.invoice.findUnique({ where: { providerInvoiceId: event.checkoutId } });
        if (counted) return;

        const current = await tx.subscription.findUniqueOrThrow({ where: { merchantId: event.merchantId } });
        // The same plan paid early goes on from its end. Another plan starts now.
        const renewedEnd =
          effectiveSubscriptionStatus(current, now) === "active" && current.planKey === event.plan
            ? current.currentPeriodEnd
            : null;
        const subscription = await tx.subscription.update({
          where: { merchantId: event.merchantId },
          data: {
            status: "active",
            planKey: event.plan,
            pendingPlanKey: null,
            providerCheckoutId: event.checkoutId,
            ...(renewedEnd ? {} : { currentPeriodStart: now }),
            currentPeriodEnd: addMonths(renewedEnd ?? now, 1),
            cancelAtPeriodEnd: false,
          },
        });
        const suffix = event.checkoutId.replace(/[^a-zA-Z0-9]/g, "").slice(-10).toUpperCase();
        await tx.invoice.create({
          data: {
            merchantId: event.merchantId,
            subscriptionId: subscription.id,
            number: `INV-${now.getFullYear()}-${suffix}-${now.getTime().toString(36).toUpperCase().slice(-4)}`,
            provider: "chargily",
            providerInvoiceId: event.checkoutId,
            planKey: event.plan,
            amount: event.amount ?? planConfig.amount,
            currency: (event.currency ?? planConfig.currency).toUpperCase(),
            status: "paid",
            issuedAt: now,
            paidAt: now,
          },
        });
      });
      return { received: true, activated: true, plan: event.plan };
    }

    await prisma.subscription.update({
      where: { merchantId: event.merchantId },
      data: { pendingPlanKey: null, providerCheckoutId: null },
    });
    return { received: true, activated: false, plan: event.plan };
  },

  parseWebhook: parseChargilyWebhook,
};
