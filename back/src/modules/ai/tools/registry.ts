import { Prisma } from '@prisma/client';
import type { Order, OrderItem, Product } from '@prisma/client';
import type { ReadToolName, WriteToolName, ToolName } from '../schemas/intents.schemas';
import prisma from '../../../config/db.config';
import {
  toolSchemas,
  SearchProductsArgsSchema,
  GetOrderStatusArgsSchema,
  CalculateShippingArgsSchema,
  CheckCommuneArgsSchema,
  ConfirmOrderArgsSchema,
  CancelOrderArgsSchema,
  CreateOrderArgsSchema,
  SelectProductArgsSchema,
  GetProductDetailsArgsSchema,
  SuggestProductsArgsSchema,
  ModifyOrderArgsSchema,
  EscalateConversationArgsSchema,
} from '../schemas/intents.schemas';
import { findDeliveryCost, resolveCommune } from './places';
import { createOrderOnce } from './createOrderOnce';
import { assertUsageLimit } from '../../billing/billing.quota';
import { CHANGEABLE_ORDER_FILTER, judgeCancel, judgeConfirm, judgeModify } from './orderRules';
import type { ToolErrorCode } from './errorCodes';
import {
  linesSubtotal,
  orderSummaryName,
  recalculateOrderTotal,
  roundMoney,
  totalOrderQuantity,
} from '../../orders/orderItems';
import { productOptions, resolveOrderVariant } from '../../../connections/productOptions';
import {
  buildProductCatalog,
  fetchProductsByIds,
  matchProductsWithLLM,
} from './searchHelpers';
import { TOOL_STATE_TRANSITIONS } from '../conversationState';
import {
  FOR_SALE,
  buildSuggestionPreferences,
  buildSuggestionCatalog,
  recentProducts,
  type PreferenceEntities,
} from './suggestionHelpers';

const unknownCommune = (commune: string, wilaya: string): ToolResult & { success: false } => ({
  success: false,
  errorCode: 'UNKNOWN_COMMUNE',
  error: `No commune "${commune}" in the wilaya ${wilaya}`,
});

// Outcome refines `success`. It lets downstream code treat two very different
// failures distinctly:
//   - NOT_FOUND  → the item definitively does not exist (search came back empty).
//   - AMBIGUOUS  → the request is too vague to identify an item (ask to clarify).
// Absent on plain operational failures (bad args, missing context, infra errors).
export type ToolOutcome = 'SUCCESS' | 'NOT_FOUND' | 'AMBIGUOUS';

// A failure always says why, so the agent can act on it.
export type ToolResult = {
  data?: Record<string, unknown>;
  outcome?: ToolOutcome;
} & (
  | { success: true; error?: undefined; errorCode?: undefined }
  | { success: false; error: string; errorCode: ToolErrorCode }
);

type ToolEntities = Record<string, unknown>;

type OrderWithItems = Order & { items: OrderItem[] };

const ORDER_ITEMS_INCLUDE = { items: { orderBy: { position: 'asc' as const } } };

const serializeToolOrderItem = (item: OrderItem) => ({
  productId: item.productId,
  productName: item.productName,
  variantId: item.variantId,
  optionLabel: item.optionLabel,
  quantity: item.quantity,
  unitPrice: item.unitPrice,
});

// Facts about the call that are not tool arguments, so they stay out of the argument schemas.
export interface ToolCallContext {
  // Same value on every try of the same customer message. Only createOrder reads it.
  idempotencyKey?: string;
}

type ToolHandler = (entities: ToolEntities, ctx?: ToolCallContext) => Promise<ToolResult>;

function parseOptionalJson<T>(value: string | null | undefined): T | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

// Enough for a WhatsApp message.
const DESCRIPTION_LENGTH = 400;

/** Shopify descriptions are HTML. */
const plainText = (html: string): string => {
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&(#39|rsquo);/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > DESCRIPTION_LENGTH ? `${text.slice(0, DESCRIPTION_LENGTH)}...` : text;
};

const BROWSE_LIMIT = 20;

function formatProducts(products: Product[]) {
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    price: p.price,
    currency: p.currency,
    stockStatus: p.stockStatus,
    description: plainText(p.description),
    imageUrl: (p.images as string[] | null)?.[0] ?? '',
    options: productOptions(p.variants, p.price),
    optionNames: Array.isArray(p.optionNames) ? p.optionNames : [],
  }));
}

const searchProducts: ToolHandler = async (entities) => {
  const parsedArgs = SearchProductsArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'No product name provided to search for' };
  }
  const query = parsedArgs.data.product.trim();
  if (!query) {
    const available = await prisma.product.findMany({
      where: {
        merchantId: parsedArgs.data.merchantId,
        ...FOR_SALE,
        stockStatus: 'in_stock',
      },
      orderBy: [{ name: 'asc' }],
      take: BROWSE_LIMIT + 1,
    });
    return {
      success: true,
      data: { products: formatProducts(available.slice(0, BROWSE_LIMIT)), more: available.length > BROWSE_LIMIT },
    };
  }

  // A pure explicit catalog query — no memory, no bare-reference resolution.
  // A name that is not in the catalog is authoritatively NOT_FOUND: the reply
  // must state that plainly instead of asking the customer which product they
  // mean.
  const fastResults = await prisma.product.findMany({
    where: { merchantId: parsedArgs.data.merchantId, ...FOR_SALE, name: { contains: query, mode: 'insensitive' } },
    take: 5,
  });
  if (fastResults.length) {
    return { success: true, data: { products: formatProducts(fastResults) } };
  }

  const catalog = await buildProductCatalog(parsedArgs.data.merchantId);
  if (catalog.length === 0) {
    return {
      success: false,
      outcome: 'NOT_FOUND',
      data: { query },
      errorCode: 'NOT_FOUND',
      error: `No product matching "${query}" exists in the store's catalog.`,
    };
  }

  const { ids } = await matchProductsWithLLM(catalog, query);
  if (ids.length) {
    const products = await fetchProductsByIds(parsedArgs.data.merchantId, ids);
    if (products.length) {
      return { success: true, data: { products: formatProducts(products.slice(0, 5)) } };
    }
  }

  return {
    success: false,
    outcome: 'NOT_FOUND',
    data: { query },
    errorCode: 'NOT_FOUND',
    error: `No product matching "${query}" exists in the store's catalog.`,
  };
};

const getOrderStatus: ToolHandler = async (entities) => {
  const parsedArgs = GetOrderStatusArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'No order provided to check status for' };
  }
  const orderId = parsedArgs.data.orderId;

  const order = await prisma.order.findFirst({
    where: { id: orderId, merchantId: parsedArgs.data.merchantId, customerId: parsedArgs.data.customerId },
  });

  if (!order) {
    return { success: false, outcome: 'NOT_FOUND', errorCode: 'NOT_FOUND', error: 'Order not found' };
  }

  return {
    success: true,
    data: { orderId: order.id, status: order.status, trackingNumber: order.trackingNumber },
  };
};

const calculateShipping: ToolHandler = async (entities) => {
  const parsedArgs = CalculateShippingArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'No wilaya provided to calculate shipping for' };
  }

  const cost = await findDeliveryCost(parsedArgs.data.merchantId, parsedArgs.data.wilaya);

  if (!cost) {
    return {
      success: false,
      outcome: 'NOT_FOUND',
      errorCode: 'NOT_FOUND',
      error: `No delivery cost configured for "${parsedArgs.data.wilaya}"`,
    };
  }

  return { success: true, data: { wilaya: cost.wilaya, cost: cost.cost } };
};

const checkCommune: ToolHandler = async (entities) => {
  const parsedArgs = CheckCommuneArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'No wilaya or commune provided to check' };
  }
  const { commune, wilaya } = parsedArgs.data;
  const place = await resolveCommune(commune, wilaya);
  return place ? { success: true, data: { ...place } } : unknownCommune(commune, wilaya);
};

// The guarded write found no row: the order changed after the read. Look again to say why.
const refusedAfterRace = async (
  mine: { id: string; merchantId: string; customerId: string },
  error: string,
): Promise<ToolResult> => {
  const now = await prisma.order.findFirst({ where: mine });
  if (now?.status === 'CANCELLED') {
    return { success: false, errorCode: 'ORDER_ALREADY_CANCELLED', error: 'Order is already cancelled' };
  }
  return { success: false, errorCode: 'NO_PENDING_ORDER', error };
};

const confirmOrder: ToolHandler = async (entities) => {
  const parsedArgs = ConfirmOrderArgsSchema.safeParse(entities);

  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'Missing order confirmation parameters' };
  }

  const mine = {
    id: parsedArgs.data.orderId,
    merchantId: parsedArgs.data.merchantId,
    customerId: parsedArgs.data.customerId,
  };
  const existing = await prisma.order.findFirst({ where: mine, include: ORDER_ITEMS_INCLUDE });
  if (!existing) {
    return { success: false, errorCode: 'NOT_FOUND', error: 'Order not found' };
  }

  const verdict = judgeConfirm(existing);
  if (verdict === 'cancelled') {
    return { success: false, errorCode: 'ORDER_ALREADY_CANCELLED', error: 'Order is cancelled' };
  }
  if (verdict === 'locked') {
    return { success: false, errorCode: 'NO_PENDING_ORDER', error: 'Order can no longer be confirmed' };
  }

  // Already CONFIRMED: the customer's yes is repeated, so it succeeds and writes nothing.
  let order = existing;
  if (verdict === 'allowed') {
    try {
      // The status is in the filter: an order that was cancelled since the read is not confirmed.
      order = await prisma.order.update({
        where: { ...mine, status: 'PENDING' },
        data: { status: 'CONFIRMED' },
        include: ORDER_ITEMS_INCLUDE,
      });
    } catch (err: any) {
      if (err?.code === 'P2025') {
        return refusedAfterRace(mine, 'Order can no longer be confirmed');
      }
      throw err;
    }
  }

  await prisma.conversation.update({
    where: { id: parsedArgs.data.conversationId },
    data: { state: TOOL_STATE_TRANSITIONS.confirmOrder! },
  });

  return {
    success: true,
    data: { orderId: order.id, productName: orderSummaryName(order.items), status: order.status },
  };
};

const cancelOrder: ToolHandler = async (entities) => {
  const parsedArgs = CancelOrderArgsSchema.safeParse(entities);

  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'Missing order cancellation parameters' };
  }

  const mine = {
    id: parsedArgs.data.orderId,
    merchantId: parsedArgs.data.merchantId,
    customerId: parsedArgs.data.customerId,
  };
  try {
    const existing = await prisma.order.findFirst({ where: mine, include: ORDER_ITEMS_INCLUDE });

    if (!existing) {
      return { success: false, errorCode: 'NOT_FOUND', error: 'Order not found' };
    }

    const verdict = judgeCancel(existing);
    if (verdict === 'cancelled') {
      return { success: false, errorCode: 'ORDER_ALREADY_CANCELLED', error: 'Order is already cancelled' };
    }
    if (verdict === 'locked') {
      return { success: false, errorCode: 'NO_PENDING_ORDER', error: 'Order can no longer be cancelled' };
    }

    // The same rule is in the filter: an order that ships between the read and the write is not cancelled.
    const order = await prisma.order.update({
      where: { ...mine, ...CHANGEABLE_ORDER_FILTER },
      data: {
        status: 'CANCELLED',
      },
      include: ORDER_ITEMS_INCLUDE,
    });

    await prisma.conversation.update({
      where: { id: parsedArgs.data.conversationId },
      data: { state: TOOL_STATE_TRANSITIONS.cancelOrder! },
    });

    return {
      success: true,
      data: {
        orderId: order.id,
        productName: orderSummaryName(order.items),
        status: order.status,
      },
    };
  } catch (err: any) {
    if (err?.code === 'P2025') {
      return refusedAfterRace(mine, 'Order can no longer be cancelled');
    }

    throw err;
  }
};

const selectProduct: ToolHandler = async (entities) => {
  const parsedArgs = SelectProductArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'No product name or product id provided to select' };
  }

  let product: Product | null = null;

  if (parsedArgs.data.productId) {
    product = await prisma.product.findFirst({
      where: { id: parsedArgs.data.productId, merchantId: parsedArgs.data.merchantId, ...FOR_SALE },
    });
  } else if (parsedArgs.data.productName) {
    product = await prisma.product.findFirst({
      where: {
        merchantId: parsedArgs.data.merchantId,
        ...FOR_SALE,
        name: { contains: parsedArgs.data.productName, mode: 'insensitive' },
      },
    });
  }

  if (!product) {
    return { success: false, outcome: 'NOT_FOUND', errorCode: 'NOT_FOUND', error: 'Product not found' };
  }

  return {
    success: true,
    data: {
      productId: product.id,
      productName: product.name,
      price: product.price,
      currency: product.currency,
      stockStatus: product.stockStatus,
      description: product.description,
    },
  };
};

const getProductDetails: ToolHandler = async (entities) => {
  const parsedArgs = GetProductDetailsArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'Missing product details context' };
  }
  const productName = parsedArgs.data.productName;

  let product: Product | null = null;

  if (productName) {
    product = await prisma.product.findFirst({
      where: {
        merchantId: parsedArgs.data.merchantId,
        ...FOR_SALE,
        name: { contains: productName, mode: 'insensitive' },
      },
    });
  } else if (parsedArgs.data.productId) {
    product = await prisma.product.findFirst({
      where: { id: parsedArgs.data.productId, merchantId: parsedArgs.data.merchantId, ...FOR_SALE },
    });
  }

  if (!product) {
    return { success: false, outcome: 'NOT_FOUND', errorCode: 'NOT_FOUND', error: 'Product not found' };
  }

  return {
    success: true,
    data: {
      productId: product.id,
      productName: product.name,
      description: product.description,
      price: product.price,
      currency: product.currency,
      stockStatus: product.stockStatus,
      category: product.category,
    },
  };
};

const suggestProducts: ToolHandler = async (entities) => {
  const parsedArgs = SuggestProductsArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'Missing suggestion context' };
  }

  // Explicit criteria only — abandoned/discussed product ids arrive as the
  // injected excludedProductIds (JSON string, transport-computed from
  // conversation memory). The tool never reads memory itself, so there is no
  // memory consolidation step here.
  const prefs = buildSuggestionPreferences(parsedArgs.data as unknown as PreferenceEntities);
  const excludeIds = parseOptionalJson<string[]>(parsedArgs.data.excludedProductIds) ?? [];

  const hasPreferences =
    prefs.terms.length > 0 ||
    prefs.category !== undefined ||
    prefs.minPrice !== undefined ||
    prefs.maxPrice !== undefined;

  let products: Product[];
  let basedOn: 'preferences' | 'popular';

  if (!hasPreferences) {
    // Bare "what do you recommend?" with no explicit signal → recent in-stock items.
    products = await recentProducts(parsedArgs.data.merchantId, excludeIds);
    basedOn = 'popular';
  } else {
    const catalog = await buildSuggestionCatalog(parsedArgs.data.merchantId, prefs, excludeIds);
    if (catalog.length === 0) {
      return {
        success: false,
        outcome: 'NOT_FOUND',
        errorCode: 'NOT_FOUND',
        error: 'No products in the store match those preferences.',
      };
    }

    // Rank the SQL-filtered candidates with the LLM matcher (same ranking path
    // as searchProducts); fall back to the SQL order when the matcher yields
    // nothing.
    const query = prefs.terms.join(', ') || 'recommended product';
    const { ids } = await matchProductsWithLLM(catalog, query);
    const ranked = ids.length ? await fetchProductsByIds(parsedArgs.data.merchantId, ids) : [];
    products = ranked.length
      ? ranked.slice(0, 5)
      : await fetchProductsByIds(parsedArgs.data.merchantId, catalog.slice(0, 5).map((c) => c.id));
    basedOn = 'preferences';
  }

  if (products.length === 0) {
    return {
      success: false,
      outcome: 'NOT_FOUND',
      errorCode: 'NOT_FOUND',
      error: 'No products available to recommend right now.',
    };
  }

  return {
    success: true,
    data: { products: formatProducts(products), recommended: true, basedOn },
  };
};

const createOrder: ToolHandler = async (entities, ctx) => {
  const parsedArgs = CreateOrderArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    const missing = parsedArgs.error.issues.map(i => i.path.join('.')).join(', ');
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: `Missing required fields: ${missing}` };
  }

  const { items: wantedItems, wilaya: wilayaInput, address, merchantId, customerId, conversationId } = parsedArgs.data;
  const communeInput = parsedArgs.data.commune;

  // With a key, the order id on the platform comes from the key: a repeated call finds the first order.
  // The unique index (merchantId, platformOrderId) also stops two parallel calls.
  const idempotencyKey = ctx?.idempotencyKey;
  const platformOrderId = idempotencyKey ? `AGENT-${idempotencyKey}` : `FAKE-${Date.now()}`;

  const once = await createOrderOnce<OrderWithItems, ToolResult>({
    findExisting: async () =>
      // The customer is in the filter, so a key never gives back another customer's order.
      idempotencyKey
        ? prisma.order.findFirst({ where: { merchantId, customerId, platformOrderId }, include: ORDER_ITEMS_INCLUDE })
        : null,
    create: async () => {
      try {
        await assertUsageLimit(merchantId, 'orders');
      } catch (err) {
        if ((err as { code?: string }).code === 'PLAN_LIMIT_REACHED' || (err as { code?: string }).code === 'SUBSCRIPTION_INACTIVE') {
          return {
            ok: false,
            failure: {
              success: false,
              errorCode: 'INTERNAL',
              error: 'This store cannot create new orders right now. The merchant needs to review their subscription in Billing.',
            },
          };
        }
        throw err;
      }
      const place = await resolveCommune(communeInput, wilayaInput);
      if (!place) return { ok: false, failure: unknownCommune(communeInput, wilayaInput) };
      const { wilaya, commune } = place;

      const productIds = Array.from(new Set(wantedItems.map((line) => line.productId)));
      const products = await prisma.product.findMany({
        where: { id: { in: productIds }, merchantId, ...FOR_SALE },
      });
      const productsById = new Map(products.map((p) => [p.id, p]));

      const linesToCreate: Array<{
        productId: string;
        productName: string;
        variantId: string | null;
        optionLabel: string;
        quantity: number;
        unitPrice: number;
        position: number;
      }> = [];

      let currency: string | null = null;
      const priceChanges: Array<{ productId: string; variantId: string | null; unitPrice: number }> = [];
      for (let position = 0; position < wantedItems.length; position += 1) {
        const wanted = wantedItems[position];
        const product = productsById.get(wanted.productId);
        if (!product) {
          return {
            ok: false,
            failure: {
              success: false,
              errorCode: 'NOT_FOUND',
              error: `Product not found. Choose a product first.`,
              data: { productId: wanted.productId },
            },
          };
        }
        if (currency === null) {
          currency = product.currency;
        } else if (product.currency !== currency) {
          return {
            ok: false,
            failure: { success: false, errorCode: 'INVALID_ARGUMENT', error: 'All items in an order must use the same currency' },
          };
        }

        const resolved = resolveOrderVariant(product, wanted.variantId);
        if (!resolved.ok) {
          return {
            ok: false,
            failure: {
              success: false,
              errorCode: resolved.errorCode,
              error: resolved.error,
              data: { productId: product.id, variantId: wanted.variantId, optionError: resolved.reason },
            },
          };
        }

        if (wanted.unitPrice !== undefined && roundMoney(wanted.unitPrice) !== resolved.unitPrice) {
          priceChanges.push({ productId: product.id, variantId: resolved.variantId, unitPrice: resolved.unitPrice });
        }

        linesToCreate.push({
          productId: product.id,
          productName: product.name,
          variantId: resolved.variantId,
          optionLabel: resolved.optionLabel,
          quantity: wanted.quantity,
          unitPrice: resolved.unitPrice,
          position,
        });
      }

      if (priceChanges.length) {
        return {
          ok: false,
          failure: {
            success: false,
            errorCode: 'INVALID_ARGUMENT',
            error: 'The price changed since the customer was told',
            data: { ...priceChanges[0], optionError: 'price_changed', priceChanges },
          },
        };
      }

      const orderCurrency = currency!;

      // Delivery is in DZD: never add it to a price in another currency.
      const deliveryCostRow = orderCurrency === 'DZD' ? await findDeliveryCost(merchantId, wilaya) : null;
      if (!deliveryCostRow) {
        console.warn(`[createOrder] no delivery cost configured for wilaya "${wilaya}" — defaulting to 0`);
      }
      const deliveryCostValue = deliveryCostRow?.cost ?? 0;
      const totalAmount = roundMoney(linesSubtotal(linesToCreate) + deliveryCostValue);

      // One transaction: a call that dies in the middle leaves no order without its conversation link.
      const order = await prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            merchantId,
            customerId,
            platformOrderId,
            wilaya,
            commune,
            address,
            totalAmount,
            currency: orderCurrency,
            deliveryCost: deliveryCostValue,
            items: { create: linesToCreate },
          },
          include: ORDER_ITEMS_INCLUDE,
        });

        // Save delivery info to customer record for future orders
        await tx.customer.update({
          where: { id: customerId },
          data: { wilaya, commune },
        });

        await tx.conversation.update({
          where: { id: conversationId },
          data: { currentOrderId: created.id, state: 'WAITING_CONFIRMATION' },
        });

        return created;
      });
      return { ok: true, order };
    },
    isDuplicateError: (err) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002',
  });

  if (!once.ok) return once.failure;
  const { order } = once;
  if (!once.created) {
    console.log(`[createOrder] key ${idempotencyKey} already made order ${order.id}, returning it`);
  }

  return {
    success: true,
    data: {
      orderId: order.id,
      items: order.items.map(serializeToolOrderItem),
      productName: orderSummaryName(order.items),
      quantity: totalOrderQuantity(order.items),
      totalAmount: order.totalAmount,
      deliveryCost: order.deliveryCost,
      wilaya: order.wilaya,
      commune: order.commune,
      address: order.address,
    },
  };
};

const modifyOrder: ToolHandler = async (entities) => {
  const parsedArgs = ModifyOrderArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'No fields provided to modify' };
  }

  const order = await prisma.order.findFirst({
    where: {
      id: parsedArgs.data.orderId,
      merchantId: parsedArgs.data.merchantId,
      customerId: parsedArgs.data.customerId,
    },
    include: ORDER_ITEMS_INCLUDE,
  });

  if (!order || judgeModify(order) !== 'allowed') {
    return { success: false, errorCode: 'NO_PENDING_ORDER', error: 'No order found that can still be changed' };
  }

  if (parsedArgs.data.quantity !== undefined && order.items.length !== 1) {
    return {
      success: false,
      errorCode: 'INVALID_ARGUMENT',
      error: 'Cannot change quantity directly on an order with multiple items',
    };
  }

  const updateData: Prisma.OrderUpdateInput = {};

  if (parsedArgs.data.address) {
    updateData.address = parsedArgs.data.address;
  }

  // Handle wilaya and commune change
  let wilaya = parsedArgs.data.wilaya;
  if (parsedArgs.data.commune) {
    const place = await resolveCommune(parsedArgs.data.commune, wilaya ?? order.wilaya);
    if (!place) return unknownCommune(parsedArgs.data.commune, wilaya ?? order.wilaya);
    updateData.commune = place.commune;
    wilaya = place.wilaya;
  }
  if (wilaya) {
    updateData.wilaya = wilaya;
  }

  // Recalculate delivery cost if wilaya changed
  let deliveryCostValue = order.deliveryCost;
  if (wilaya && wilaya !== order.wilaya) {
    const deliveryCostRow = order.currency === 'DZD' ? await findDeliveryCost(parsedArgs.data.merchantId, wilaya) : null;
    // No cost for this wilaya: keep what the customer was told, never drop it to 0.
    deliveryCostValue = deliveryCostRow?.cost ?? order.deliveryCost;
    updateData.deliveryCost = deliveryCostValue;
  }

  const newLines = parsedArgs.data.quantity !== undefined
    ? [{ quantity: parsedArgs.data.quantity, unitPrice: order.items[0].unitPrice }]
    : order.items;
  const newTotal = recalculateOrderTotal({
    oldTotal: order.totalAmount,
    oldLines: order.items,
    newLines,
    oldDeliveryCost: order.deliveryCost,
    newDeliveryCost: deliveryCostValue,
  });

  if (parsedArgs.data.quantity !== undefined) {
    updateData.items = {
      update: {
        where: { id: order.items[0].id },
        data: { quantity: parsedArgs.data.quantity },
      },
    };
  }

  let updatedOrder;
  try {
    // The same rule is in the filter: an order that ships between the read and the write is not changed.
    updatedOrder = await prisma.order.update({
      where: { id: order.id, ...CHANGEABLE_ORDER_FILTER },
      data: {
        ...updateData,
        totalAmount: newTotal,
      },
      include: ORDER_ITEMS_INCLUDE,
    });
  } catch (err: any) {
    if (err?.code === 'P2025') {
      return { success: false, errorCode: 'NO_PENDING_ORDER', error: 'No order found that can still be changed' };
    }
    throw err;
  }

  // Update customer record for future orders
  const customerUpdate: Record<string, string | null> = {};
  if (updateData.wilaya) customerUpdate.wilaya = updatedOrder.wilaya;
  if (updateData.commune) customerUpdate.commune = updatedOrder.commune;
  if (Object.keys(customerUpdate).length > 0) {
    await prisma.customer.update({
      where: { id: parsedArgs.data.customerId },
      data: customerUpdate,
    });
  }

  return {
    success: true,
    data: {
      orderId: updatedOrder.id,
      items: updatedOrder.items.map(serializeToolOrderItem),
      productName: orderSummaryName(updatedOrder.items),
      quantity: totalOrderQuantity(updatedOrder.items),
      wilaya: updatedOrder.wilaya,
      commune: updatedOrder.commune,
      address: updatedOrder.address,
      deliveryCost: deliveryCostValue,
      totalAmount: newTotal,
    },
  };
};

const escalateConversation: ToolHandler = async (entities) => {
  const parsedArgs = EscalateConversationArgsSchema.safeParse(entities);
  if (!parsedArgs.success) {
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: 'Missing escalation context' };
  }
  const { merchantId, customerId, conversationId, reason } = parsedArgs.data;

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
  });
  if (!conversation) {
    return { success: false, errorCode: 'NOT_FOUND', error: 'Conversation not found' };
  }

  // Idempotent — one escalation per conversation.
  if (conversation.takenOverByHuman) {
    return { success: true, data: { escalated: false } };
  }

  await prisma.conversation.update({
    where: { id: conversationId },
    // A chat resolved before must show on the Escalations page again.
    data: { takenOverByHuman: true, escalatedAt: new Date(), status: 'ACTIVE', escalationReason: reason },
  });

  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { name: true, phone: true },
  });

  try {
    await prisma.notification.create({
      data: {
        merchantId,
        type: 'escalation',
        title: 'Conversation escaladée',
        message: `Le client ${customer?.name || customer?.phone || 'inconnu'} a besoin d'un agent: ${reason}`,
        link: '/dashboard/escalations',
      },
    });
  } catch (err) {
    console.error('[tools] Failed to create escalation notification:', err);
  }

  return { success: true, data: { escalated: true, reason } };
};

// Read tools have no business side-effects (orders/customer/takeover untouched;
// conversation navigation state/memory is fine). They are suppressed while a
// human owns the conversation.
export const readToolRegistry: Record<ReadToolName, ToolHandler> = {
  searchProducts,
  selectProduct,
  getProductDetails,
  suggestProducts,
  calculateShipping,
  checkCommune,
  getOrderStatus,
};

// Write tools mutate business data (order lifecycle, customer profile, takeover
// flag). They execute even while a human owns the conversation.
export const writeToolRegistry: Record<WriteToolName, ToolHandler> = {
  createOrder,
  confirmOrder,
  modifyOrder,
  cancelOrder,
  escalateConversation,
};

// Combined registry — the union of the two policy groups. `Record<ToolName,
// ToolHandler>` (plus a test) enforces that every tool lands in exactly one.
export const toolRegistry: Record<ToolName, ToolHandler> = {
  ...readToolRegistry,
  ...writeToolRegistry,
};

export const executeTool = async (
  toolName: ToolName,
  entities: ToolEntities,
  ctx?: ToolCallContext,
): Promise<ToolResult> => {
  const parsed = toolSchemas[toolName].safeParse(entities);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { success: false, errorCode: 'INVALID_ARGUMENT', error: issue?.message ?? 'Invalid tool arguments' };
  }
  try {
    return await toolRegistry[toolName](parsed.data as ToolEntities, ctx);
  } catch (err) {
    console.error(`[tools] "${toolName}" threw an unexpected error`, err);
    return { success: false, errorCode: 'INTERNAL', error: 'Tool execution failed unexpectedly' };
  }
};