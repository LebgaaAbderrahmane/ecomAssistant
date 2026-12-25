import prisma from "../../config/db.config";
import { PaginatedResult } from "../../types/pagination.types";
import type { Product } from "@prisma/client";
import eventBus from "../../events/eventBus";
import { productFromShopify } from "../../connections/shopifyMapping";

interface GetProductsParams {
  merchantId: string;
  cursor?: string;
  limit?: number | string;
  search?: string;
  stockStatus?: string;
}

const encodeCursor = (createdAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString("base64url");

const decodeCursor = (cursor: string): { createdAt: Date; id: string } => {
  const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  return { createdAt: new Date(decoded.createdAt), id: decoded.id };
};

function buildWhere(merchantId: string, search?: string, stockStatus?: string): any {
  const where: any = { merchantId, available: true };
  if (stockStatus) where.stockStatus = { in: stockStatus.split(',') };
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
    ];
  }
  return where;
}

export const getProducts = async (
  params: GetProductsParams,
): Promise<PaginatedResult<any>> => {
  const { merchantId, cursor, search, stockStatus } = params;
  const limit = Math.min(Number(params.limit) || 20, 100);

  const where = buildWhere(merchantId, search, stockStatus);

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

  const [products, total, shopConnection] = await Promise.all([
    prisma.product.findMany({
      where: { AND: [where, cursorWhere] },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    }),
    prisma.product.count({ where }),
    prisma.shopifyConnection.findFirst({
      where: { storeConnection: { merchantId } },
      select: { shopDomain: true },
    }),
  ]);

  const hasNextPage = products.length > limit;
  if (hasNextPage) products.pop();

  const shopDomain = shopConnection?.shopDomain ?? null;

  const data = products.map((p) => ({
    ...p,
    shopDomain,
  }));

  const nextCursor =
    hasNextPage
      ? encodeCursor(products[products.length - 1].createdAt, products[products.length - 1].id)
      : null;

  const prevCursor = decodedCursor
    ? encodeCursor(products[0].createdAt, products[0].id)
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

export const listProductIds = async (
  merchantId: string,
  search?: string,
  stockStatus?: string,
): Promise<string[]> => {
  const where = buildWhere(merchantId, search, stockStatus);

  const products = await prisma.product.findMany({
    where,
    select: { id: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  return products.map((p) => p.id);
};

export const bulkToggleAgent = async (
  merchantId: string,
  productIds: string[],
  agentEnabled: boolean,
): Promise<number> => {
  const result = await prisma.product.updateMany({
    where: { merchantId, id: { in: productIds } },
    data: { agentEnabled },
  });
  return result.count;
};

/** currency: the store's own. Read from the connection when the caller does not know it. */
export const upsertSingleProduct = async (merchantId: string, shopifyProduct: any, currency?: string): Promise<void> => {
  const connection = currency
    ? null
    : await prisma.shopifyConnection.findFirst({ where: { storeConnection: { merchantId } }, select: { currency: true } });
  const platformProductId = String(shopifyProduct.id);
  const data = productFromShopify(shopifyProduct, currency ?? connection?.currency ?? "DZD");

  await prisma.product.upsert({
    where: { merchantId_platformProductId: { merchantId, platformProductId } },
    update: data,
    create: { merchantId, platformProductId, ...data },
  });
};

/** An order needs a product row. Not for sale, until a product sync brings the real one. */
export const createUnknownProduct = async (
  merchantId: string,
  item: { product_id?: number | null; title: string; price?: string },
  currency?: string,
): Promise<Product> => {
  // A custom item has no Shopify id.
  const key = { merchantId, platformProductId: item.product_id ? String(item.product_id) : `custom:${item.title}` };
  // Not an upsert: Prisma's fails when two orders run it at once.
  await prisma.product.createMany({
    data: [{ ...key, name: item.title, price: parseFloat(item.price ?? "0"), currency, images: [], variants: [], available: false }],
    skipDuplicates: true,
  });
  return prisma.product.findUniqueOrThrow({ where: { merchantId_platformProductId: key } });
};

/** The row stays, because old orders point to it. */
export const removeProduct = async (merchantId: string, platformProductId: string): Promise<void> => {
  await prisma.product.updateMany({ where: { merchantId, platformProductId }, data: { available: false } });
};

export interface ProductsSyncedEvent {
  merchantId: string;
  count: number;
}

export const emitProductsSynced = (data: ProductsSyncedEvent) => {
  eventBus.emit("products.synced", data);
};

export const onProductsSynced = (listener: (data: ProductsSyncedEvent) => void) => {
  eventBus.on("products.synced", listener);
};

export const offProductsSynced = (listener: (data: ProductsSyncedEvent) => void) => {
  eventBus.off("products.synced", listener);
};
