// The part of the orders list filter that holds the merchant scope. Every list and count starts here.
const ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED'] as const;
type OrderStatus = (typeof ORDER_STATUSES)[number];

const validStatuses = (raw?: string): OrderStatus[] => {
  if (!raw) return [];
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is OrderStatus => (ORDER_STATUSES as readonly string[]).includes(value));
};

export const ordersWhere = (params: { merchantId: string; status?: string; noAnswer?: boolean }) => {
  const statuses = validStatuses(params.status);
  return {
    merchantId: params.merchantId,
    ...(statuses.length > 0 && { status: { in: statuses } }),
    // Only a still-waiting order is "No answer"; AND keeps a status filter intact.
    ...(params.noAnswer && { AND: [{ noAnswerAt: { not: null } }, { status: 'PENDING' }] }),
  };
};
