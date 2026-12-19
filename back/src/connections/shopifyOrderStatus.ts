import type { OrderStatus } from "@prisma/client";

// The payment decides these alone.
const DECIDED: Record<string, OrderStatus> = {
  paid: "CONFIRMED",
  refunded: "CANCELLED",
  voided: "CANCELLED",
};

export function mapShopifyOrderStatus(
  financialStatus: string,
  defaultOrderStatus?: string | null,
): OrderStatus {
  const fallback: OrderStatus = defaultOrderStatus === "CONFIRMED" ? "CONFIRMED" : "PENDING";
  return DECIDED[financialStatus] ?? fallback;
}

/** For an order the app knows. Null: keep the status, the customer or the merchant decided it here. */
export function nextShopifyStatus(current: OrderStatus, financialStatus: string): OrderStatus | null {
  const decided = DECIDED[financialStatus];
  if (!decided || decided === current) return null;
  if (decided === "CANCELLED") return current === "PENDING" || current === "CONFIRMED" ? decided : null;
  return current === "PENDING" ? decided : null;
}
