import type { OrderStatus } from '@prisma/client';

type OrderLike = { status: string; trackingNumber: string | null };

// What an order lets the agent do. A chat order is CONFIRMED right after the customer's yes, so CONFIRMED
// must stay changeable. It stops when the parcel has left: SHIPPED or later, or a tracking number is set.
export type OrderVerdict =
  | 'allowed'
  // confirm only: it is CONFIRMED already, so there is nothing to write and the call still succeeds.
  | 'already_done'
  | 'cancelled'
  | 'locked';

const isChangeable = (order: OrderLike): boolean =>
  (order.status === 'PENDING' || order.status === 'CONFIRMED') && !order.trackingNumber;

export const judgeConfirm = (order: OrderLike): OrderVerdict => {
  if (order.status === 'PENDING') return 'allowed';
  if (order.status === 'CONFIRMED') return 'already_done';
  return order.status === 'CANCELLED' ? 'cancelled' : 'locked';
};

export const judgeCancel = (order: OrderLike): OrderVerdict => {
  if (order.status === 'CANCELLED') return 'cancelled';
  return isChangeable(order) ? 'allowed' : 'locked';
};

export const judgeModify = (order: OrderLike): OrderVerdict => (isChangeable(order) ? 'allowed' : 'locked');

// The same rule as a database filter. The write uses it too, so an order that ships between the read
// and the write is not changed.
export const CHANGEABLE_ORDER_FILTER: { status: { in: OrderStatus[] }; trackingNumber: null } = {
  status: { in: ['PENDING', 'CONFIRMED'] },
  trackingNumber: null,
};
