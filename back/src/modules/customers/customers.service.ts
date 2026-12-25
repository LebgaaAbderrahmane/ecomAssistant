import prisma from "../../config/db.config";
import { PaginatedResult } from "../../types/pagination.types";

interface GetCustomersParams {
  merchantId: string;
  cursor?: string;
  limit?: number | string;
  search?: string;
  orderFilter?: string;
}

const encodeCursor = (createdAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString("base64url");

const decodeCursor = (cursor: string): { createdAt: Date; id: string } => {
  const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  return { createdAt: new Date(decoded.createdAt), id: decoded.id };
};

function buildWhere(merchantId: string, search?: string, orderFilter?: string): any {
  const where: any = { merchantId };
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { phone: { contains: search } },
    ];
  }
  if (orderFilter) {
    const filters = orderFilter.split(',');
    if (filters.length === 1) {
      if (filters[0] === "with_orders") {
        where.orders = { _count: { gt: 0 } };
      } else if (filters[0] === "without_orders") {
        where.orders = { _count: 0 };
      }
    }
  }
  return where;
}

export const getCustomers = async (
  params: GetCustomersParams,
): Promise<PaginatedResult<any>> => {
  const { merchantId, cursor, search, orderFilter } = params;
  const limit = Math.min(Number(params.limit) || 20, 100);

  const where = buildWhere(merchantId, search, orderFilter);

  let cursorWhere = {};
  let decodedCursor: { createdAt: Date; id: string } | null = null;

  if (cursor) {
    decodedCursor = decodeCursor(cursor);
    cursorWhere = {
      OR: [
        { createdAt: { lt: decodedCursor.createdAt } },
        {
          createdAt: { equals: decodedCursor.createdAt },
          id: { lt: decodedCursor.id },
        },
      ],
    };
  }

  const [customers, total] = await Promise.all([
    prisma.customer.findMany({
      where: { AND: [where, cursorWhere] },
      include: {
        _count: { select: { orders: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    }),
    prisma.customer.count({ where }),
  ]);

  const hasNextPage = customers.length > limit;
  if (hasNextPage) customers.pop();

  const customerIds = customers.map((c) => c.id);

  const [confirmedCounts, cancelledCounts] = customerIds.length > 0
    ? await Promise.all([
        prisma.order.groupBy({
          by: ["customerId"],
          where: { merchantId, customerId: { in: customerIds }, status: "CONFIRMED" },
          _count: true,
        }),
        prisma.order.groupBy({
          by: ["customerId"],
          where: { merchantId, customerId: { in: customerIds }, status: "CANCELLED" },
          _count: true,
        }),
      ])
    : [[], []];

  const confirmedMap = new Map(confirmedCounts.map((c) => [c.customerId, c._count]));
  const cancelledMap = new Map(cancelledCounts.map((c) => [c.customerId, c._count]));

  const data = customers.map((c) => ({
    ...c,
    phone: c.phone ?? '',
    confirmedOrders: confirmedMap.get(c.id) || 0,
    cancelledOrders: cancelledMap.get(c.id) || 0,
  }));

  const nextCursor =
    hasNextPage
      ? encodeCursor(customers[customers.length - 1].createdAt, customers[customers.length - 1].id)
      : null;

  const prevCursor = decodedCursor
    ? encodeCursor(customers[0].createdAt, customers[0].id)
    : null;

  return {
    data,
    pagination: {
      total,
      hasNextPage,
      hasPrevPage: !!cursor,
      nextCursor,
      prevCursor,
    },
  };
};

export const listCustomerIds = async (
  merchantId: string,
  search?: string,
  orderFilter?: string,
): Promise<string[]> => {
  const where = buildWhere(merchantId, search, orderFilter);

  const customers = await prisma.customer.findMany({
    where,
    select: { id: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  return customers.map((c) => c.id);
};

export const bulkBlockCustomers = async (
  merchantId: string,
  customerIds: string[],
  blocked: boolean,
): Promise<number> => {
  const result = await prisma.customer.updateMany({
    where: { merchantId, id: { in: customerIds } },
    data: { blocked },
  });
  return result.count;
};
