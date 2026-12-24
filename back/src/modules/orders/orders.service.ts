// src/modules/order/order.service.ts
import { findDeliveryCost } from '../ai/tools/places';
import prisma  from '../../config/db.config';
import { PaginatedResult } from '../../types/pagination.types';
import { Order } from '@prisma/client';
import { enqueueOrderJob } from '../../queues/order.queue';
import { enqueueOrderCreatedEvent } from '../../queues/message.queue';
import { handBackDeps } from '../escalations/handBack.deps';
import { ordersWhere } from './ordersWhere';
import { orderInclude, serializeOrder, type OrderWithRelations } from './serializeOrder';
import { holdAgent } from './holdAgent';
import { announceOrderCreated } from './announceOrder';
import { FakeOrderInput } from '../../validators/order.validator';
import { resolveOrderVariant } from '../../connections/productOptions';
import { roundMoney } from './orderItems';
import eventBus from '../../events/eventBus';
import { assertUsageLimit } from '../billing/billing.quota';

interface GetOrdersParams {
  merchantId: string;
  cursor?: string;
  limit?: number | string; 
  status?: string;
  search?: string;
  dateRange?: string;
  storeConnectionId?: string;
  noAnswer?: boolean;
}

// Cursor shape: { createdAt: ISO string, id: string }
const encodeCursor = (createdAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString('base64url');

const decodeCursor = (cursor: string): { createdAt: Date; id: string } => {
  const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  return { createdAt: new Date(decoded.createdAt), id: decoded.id };
};

export const getOrders = async (
  params: GetOrdersParams
): Promise<PaginatedResult<Order>> => {
  const { merchantId, cursor, status, search, dateRange, noAnswer } = params;
  const limit = Math.min(Number(params.limit) || 20, 100);  
  const where: any = ordersWhere({ merchantId, status, noAnswer });
  if (search) {
    where.OR = [
      { customer: { name: { contains: search, mode: 'insensitive' } } },
      { customer: { phone: { contains: search } } },
      {
        items: {
          some: {
            OR: [
              { productName: { contains: search, mode: 'insensitive' } },
              { optionLabel: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      },
    ];
  }
  if (dateRange) {
    const now = new Date();
    let start: Date | null = null;
    switch (dateRange) {
      case 'today':
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week': {
        start = new Date(now);
        const day = start.getDay();
        const diff = day === 0 ? 6 : day - 1;
        start.setDate(start.getDate() - diff);
        start.setHours(0, 0, 0, 0);
        break;
      }
      case 'month':
        start = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case 'year':
        start = new Date(now.getFullYear(), 0, 1);
        break;
      default:
        start = null;
    }
    if (start) where.createdAt = { gte: start };
  }

  let cursorWhere = {};
  let decodedCursor: { createdAt: Date; id: string } | null = null;

  if (cursor) {
    decodedCursor = decodeCursor(cursor);
    // Rows that come after (createdAt DESC, id DESC):
    // either createdAt is older, or same createdAt with smaller id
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

  const [rawOrders, total] = await Promise.all([
    prisma.order.findMany({
      // Both can hold an `OR`, so a spread would drop the search.
      where: { AND: [where, cursorWhere] },
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    }),
    prisma.order.count({ where }),
  ]);

  const orders = rawOrders.map(serializeOrder);

  const hasNextPage = orders.length > limit;
  if (hasNextPage) orders.pop();

  const nextCursor =
    hasNextPage ? encodeCursor(orders[orders.length - 1].createdAt, orders[orders.length - 1].id) : null;

  const prevCursor = decodedCursor
    ? encodeCursor(orders[0].createdAt, orders[0].id)
    : null;

  return {
    data: orders,
    pagination: {
      total,
      hasNextPage,
      hasPrevPage: !!cursor,
      nextCursor,
      prevCursor,
    },
  };
};

type FindOrderById = (args: {
  where: { id: string; merchantId: string };
  include: typeof orderInclude;
}) => Promise<OrderWithRelations | null>;

export const getOrderById = async (
  merchantId: string,
  id: string,
  findOrder: FindOrderById = (args) => prisma.order.findFirst(args),
) => {
  const order = await findOrder({ where: { id, merchantId }, include: orderInclude });
  return order ? serializeOrder(order) : null;
};

export const ingestOrder = async (input: FakeOrderInput) => {
  await assertUsageLimit(input.merchantId, 'orders');
  const product = await prisma.product.findFirst({
    where: { id: input.productId, merchantId: input.merchantId },
  });
  if (!product) {
    throw new Error(`Product ${input.productId} not found for merchant ${input.merchantId}`);
  }

  const resolved = resolveOrderVariant(product, input.variantId);
  if (!resolved.ok) {
    const err: any = new Error(resolved.error);
    err.status = 400;
    err.code = resolved.errorCode;
    throw err;
  }

  const customer = await prisma.customer.upsert({
    where: { merchantId_phone: { merchantId: input.merchantId, phone: input.customerPhone } },
    update: { name: input.customerName },
    create: { merchantId: input.merchantId, phone: input.customerPhone, name: input.customerName },
  });

  // Backend computes delivery cost and total — never trust a client-supplied
  // amount for a COD order, even a simulated one. Falls back to 0 with a
  // warning if the merchant hasn't configured this wilaya yet, rather than
  // blocking order creation entirely.
  const deliveryCost = await findDeliveryCost(input.merchantId, input.wilaya);
  if (!deliveryCost) {
    console.warn(`[orders] no delivery cost configured for wilaya "${input.wilaya}" — defaulting to 0`);
  }
  const deliveryCostValue = deliveryCost?.cost ?? 0;
  const totalAmount = roundMoney(resolved.unitPrice * input.quantity + deliveryCostValue);

  const platformOrderId = input.platformOrderId ?? `FAKE-${Date.now()}`;

  let order;
  try {
    order = await prisma.order.create({
      data: {
        merchantId: input.merchantId,
        customerId: customer.id,
        platformOrderId,
        wilaya: input.wilaya,
        commune: input.commune ?? "",
        address: input.address,
        totalAmount,
        currency: product.currency,
        deliveryCost: deliveryCostValue,
        items: {
          create: [
            {
              productId: product.id,
              productName: product.name,
              variantId: resolved.variantId,
              optionLabel: resolved.optionLabel,
              quantity: input.quantity,
              unitPrice: resolved.unitPrice,
              position: 0,
            },
          ],
        },
      },
    });
  } catch (err: any) {
    if (err?.code === 'P2002') {
      console.warn(`[orders] Order with platformOrderId "${platformOrderId}" already exists for merchant ${input.merchantId} — skipping duplicate`);
      const duplicateError: any = new Error(`Order with platformOrderId "${platformOrderId}" already exists`);
      duplicateError.status = 409;
      throw duplicateError;
    }
    throw err;
  }

  // TODO: duplicate of the conversation find-or-create logic in
  // fakeMessages.service.ts — collapse both onto conversation.service.ts's
  // helper once its exported function name is confirmed.
  const conversation =
    (await prisma.conversation.findFirst({
      where: { merchantId: input.merchantId, customerId: customer.id, state: { notIn: ['FINISHED', 'CANCELLED'] } },
    })) ??
    (await prisma.conversation.create({
      data: { merchantId: input.merchantId, customerId: customer.id },
    }));

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { currentOrderId: order.id, state: 'WAITING_CONFIRMATION' },
  });

  await enqueueOrderJob(order.id);
  await announceOrderCreated(
    { merchantId: input.merchantId, conversationId: conversation.id, orderId: order.id },
    {
      findWhatsAppStatus: async (merchantId) => {
        const session = await prisma.whatsAppSession.findUnique({ where: { merchantId } });
        return session?.status ?? null;
      },
      sendOrderCreated: enqueueOrderCreatedEvent,
    },
  );

  return { orderId: order.id, conversationId: conversation.id };
};

export interface OrderCreatedEvent {
  merchantId: string;
  orderId: string;
}

export const emitOrderCreated = (data: OrderCreatedEvent) => {
  eventBus.emit("order.created", data);
};

export const onOrderCreated = (listener: (data: OrderCreatedEvent) => void) => {
  eventBus.on("order.created", listener);
};

export const offOrderCreated = (listener: (data: OrderCreatedEvent) => void) => {
  eventBus.off("order.created", listener);
};

export const bulkUpdateStatus = async (
  merchantId: string,
  orderIds: string[],
  status: string,
): Promise<number> => {
  const result = await prisma.order.updateMany({
    where: { merchantId, id: { in: orderIds } },
    data: { status: status as any },
  });
  return result.count;
};

export const bulkHoldAgent = async (
  merchantId: string,
  orderIds: string[],
  hold: boolean,
): Promise<number> =>
  holdAgent(merchantId, orderIds, hold, {
    ...handBackDeps(merchantId),
    findConversations: async (merchant, ids) => {
      const conversations = await prisma.conversation.findMany({
        where: { merchantId: merchant, currentOrderId: { in: ids } },
        select: { id: true },
      });
      return conversations.map((c) => c.id);
    },
    pause: async (merchant, ids) => {
      const result = await prisma.conversation.updateMany({
        where: { merchantId: merchant, currentOrderId: { in: ids } },
        data: { takenOverByHuman: true },
      });
      return result.count;
    },
  });

export const listOrderIds = async (
  merchantId: string,
  status?: string,
  search?: string,
  dateRange?: string,
  noAnswer?: boolean,
): Promise<string[]> => {
  const where: any = ordersWhere({ merchantId, status, noAnswer });
  if (search) {
    where.OR = [
      { customer: { name: { contains: search, mode: 'insensitive' } } },
      { customer: { phone: { contains: search } } },
      {
        items: {
          some: {
            OR: [
              { productName: { contains: search, mode: 'insensitive' } },
              { optionLabel: { contains: search, mode: 'insensitive' } },
            ],
          },
        },
      },
    ];
  }
  if (dateRange) {
    const now = new Date();
    let start: Date | null = null;
    switch (dateRange) {
      case 'today':
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week': {
        start = new Date(now);
        const day = start.getDay();
        const diff = day === 0 ? 6 : day - 1;
        start.setDate(start.getDate() - diff);
        start.setHours(0, 0, 0, 0);
        break;
      }
      case 'month':
        start = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
      case 'year':
        start = new Date(now.getFullYear(), 0, 1);
        break;
    }
    if (start) where.createdAt = { gte: start };
  }

  const orders = await prisma.order.findMany({
    where,
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });

  return orders.map(o => o.id);
};

export const bulkUpdateTracking = async (
  merchantId: string,
  orderIds: string[],
  trackingNumber: string,
  deliveryProvider: string,
): Promise<number> => {
  const result = await prisma.order.updateMany({
    where: { merchantId, id: { in: orderIds } },
    data: { trackingNumber, deliveryProvider },
  });
  return result.count;
};