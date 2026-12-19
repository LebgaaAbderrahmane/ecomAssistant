import type { Prisma } from '@prisma/client';

export const orderInclude = {
  customer: { select: { id: true, name: true, phone: true } },
  conversation: { select: { takenOverByHuman: true } },
  product: { select: { currency: true } },
} satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

// One shape for every endpoint that returns an order row (list, detail, dashboard).
export const serializeOrder = ({ product, ...order }: OrderWithRelations) => ({
  ...order,
  customer: order.customer && { ...order.customer, phone: order.customer.phone ?? '' },
  currency: product.currency,
  customerName: order.customer?.name ?? '',
  customerPhone: order.customer?.phone ?? '',
});
