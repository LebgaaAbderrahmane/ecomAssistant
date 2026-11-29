import type { OrderStatus } from '@prisma/client';

// Statuses where modifyOrder may still change an order. A chat order is CONFIRMED right after the
// customer's yes, so CONFIRMED must stay changeable. From SHIPPED on, the parcel has left.
export const MODIFIABLE_ORDER_STATUSES = ['PENDING', 'CONFIRMED'] as const satisfies readonly OrderStatus[];

export const canModifyOrder = (status: string): boolean =>
  (MODIFIABLE_ORDER_STATUSES as readonly string[]).includes(status);
