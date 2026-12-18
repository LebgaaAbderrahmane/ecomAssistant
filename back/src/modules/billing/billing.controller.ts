import { Response, Request } from "express";
import { config } from "../../config";
import { billingService } from "./billing.service";
import { chargilyClient } from "./chargily.client";
import { AuthenticatedRequest } from "../../middlwares/auth.middlware";
import type { BillingInput } from "../../validators/billing.validator";
import { parseChargilyWebhook } from "./billing.helpers";

export const summary = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await billingService.getSummary(req.merchant!.merchantId);
    res.json(result);
  } catch (err: unknown) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ message: err instanceof Error ? err.message : "Internal server error" });
  }
};

export const createCheckout = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const merchantId = req.merchant!.merchantId;
    const { plan } = req.body as BillingInput;
    const result = await billingService.createCheckout(merchantId, plan);
    res.json(result);
  } catch (err: unknown) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({ message: err instanceof Error ? err.message : "Payment provider unavailable" });
  }
};


export const cancel = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await billingService.cancelSubscription(req.merchant!.merchantId);
    res.json(result);
  } catch (err: unknown) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({
      code: (err as { code?: string }).code,
      message: err instanceof Error ? err.message : "Internal server error",
    });
  }
};

export const reactivate = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await billingService.reactivateSubscription(req.merchant!.merchantId);
    res.json(result);
  } catch (err: unknown) {
    const status = (err as { status?: number }).status || 500;
    res.status(status).json({
      code: (err as { code?: string }).code,
      message: err instanceof Error ? err.message : "Internal server error",
    });
  }
};

export const webhook = async (req: Request, res: Response) => {
  const signature = (req.headers["signature"] || req.headers["x-signature"]) as string | undefined;
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!signature || !rawBody || !chargilyClient.verifyWebhookSignature(signature, rawBody)) {
    res.status(401).json({ message: "Invalid webhook signature" });
    return;
  }
  const event = parseChargilyWebhook(req.body);
  if (!event) {
    res.status(400).json({ message: "Unsupported billing event" });
    return;
  }
  try {
    const result = await billingService.handleWebhookEvent(event);
    res.json(result);
  } catch (err: unknown) {
    console.error("[Billing] webhook error:", err);
    res.status(500).json({ message: "Failed to process billing event" });
  }
};

export const paymentSuccess = async (_req: Request, res: Response) => {
  res.redirect(`${config.frontendUrl}/dashboard/billing?checkout=success`);
};

export const paymentFailure = async (_req: Request, res: Response) => {
  res.redirect(`${config.frontendUrl}/dashboard/billing?checkout=failed`);
};
