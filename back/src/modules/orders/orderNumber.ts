import type { Prisma } from '@prisma/client';

/** The number people see. platformOrderId is only for duplicates and carriers: a Shopify order saved before has no number yet. */
export const shownOrderNumber = (order: { orderNumber: string | null; platformOrderId: string }): string =>
  order.orderNumber ?? order.platformOrderId;

/** Call it in the transaction that makes the order: a failed order then uses no number. */
export const nextChatOrderNumber = async (tx: Prisma.TransactionClient, merchantId: string): Promise<string> => {
  const { chatOrderCount } = await tx.merchant.update({
    where: { id: merchantId },
    data: { chatOrderCount: { increment: 1 } },
    select: { chatOrderCount: true },
  });
  return `C-${chatOrderCount}`;
};
