import type { OrderStatus } from "@prisma/client";

// The payment decides these alone, unless the order is cancelled.
const DECIDED: Record<string, OrderStatus> = {
  paid: "CONFIRMED",
  refunded: "CANCELLED",
  voided: "CANCELLED",
};

const decide = (financialStatus: string, cancelledAt?: string | null): OrderStatus | undefined =>
  cancelledAt ? "CANCELLED" : DECIDED[financialStatus];

/** An unpaid order always waits for the customer's answer. */
export function mapShopifyOrderStatus(financialStatus: string, cancelledAt?: string | null): OrderStatus {
  return decide(financialStatus, cancelledAt) ?? "PENDING";
}

const RECENT_MS = 24 * 60 * 60 * 1000;

export const isRecentOrder = (o: { created_at?: string }): boolean =>
  Date.now() - Date.parse(o.created_at ?? "") < RECENT_MS;

/** A sync brings the whole history. Only a new order that the shop has not closed may still ask the customer. */
export const syncMayAsk = (o: { created_at?: string; cancelled_at?: string | null; fulfillment_status?: string | null }): boolean =>
  isRecentOrder(o) && !o.cancelled_at && !o.fulfillment_status;

/** For an order the app knows. Null: keep the status, the customer or the merchant decided it here. */
export function nextShopifyStatus(
  current: OrderStatus,
  financialStatus: string,
  cancelledAt?: string | null,
): OrderStatus | null {
  const decided = decide(financialStatus, cancelledAt);
  if (!decided || decided === current) return null;
  if (decided === "CANCELLED") return current === "PENDING" || current === "CONFIRMED" ? decided : null;
  return current === "PENDING" ? decided : null;
}
