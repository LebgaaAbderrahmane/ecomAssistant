import type { OrderStatus } from "@prisma/client";

export function mapShopifyOrderStatus(
  financialStatus: string,
  defaultOrderStatus?: string | null,
): OrderStatus {
  const fallback: OrderStatus = defaultOrderStatus === "CONFIRMED" ? "CONFIRMED" : "PENDING";
  const fixed: Record<string, OrderStatus> = {
    paid: "CONFIRMED",
    refunded: "CANCELLED",
    voided: "CANCELLED",
  };
  return fixed[financialStatus] ?? fallback;
}
