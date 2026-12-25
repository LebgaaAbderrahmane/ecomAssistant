import type { Prisma } from '@prisma/client';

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

const searchFilters = (search: string): Prisma.OrderWhereInput[] => {
  const number = search.trim().replace(/^#/, '');
  if (!number) return [];
  const text = { contains: search, mode: 'insensitive' as const };
  return [
    { orderNumber: { contains: number, mode: 'insensitive' } },
    // Exact: these ids are long, so a part of one would match a phone search.
    { platformOrderId: number },
    { customer: { name: text } },
    { customer: { phone: { contains: search } } },
    { items: { some: { OR: [{ productName: text }, { optionLabel: text }] } } },
  ];
};

export const ordersWhere = (params: { merchantId: string; status?: string; noAnswer?: boolean; search?: string }) => {
  const search = searchFilters(params.search ?? '');
  const statuses = validStatuses(params.status);
  return {
    merchantId: params.merchantId,
    ...(statuses.length > 0 && { status: { in: statuses } }),
    // Only a still-waiting order is "No answer"; AND keeps a status filter intact.
    ...(params.noAnswer && { AND: [{ noAnswerAt: { not: null } }, { status: 'PENDING' }] }),
    ...(search.length > 0 && { OR: search }),
  };
};
