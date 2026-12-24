import type { Prisma } from '@prisma/client';
import { shownOrderNumber } from './orderNumber';

export const orderInclude = {
  customer: { select: { id: true, name: true, phone: true } },
  conversation: { select: { takenOverByHuman: true } },
  items: { orderBy: { position: 'asc' as const } },
} satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

// One shape for every endpoint that returns an order row (list, detail, dashboard).
export const serializeOrder = (order: OrderWithRelations) => ({
  ...order,
  orderNumber: shownOrderNumber(order),
  customer: order.customer && { ...order.customer, phone: order.customer.phone ?? '' },
  customerName: order.customer?.name ?? '',
  customerPhone: order.customer?.phone ?? '',
});
