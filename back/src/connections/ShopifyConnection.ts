import crypto from "crypto";
import prisma from "../config/db.config";
import { redis } from "../config";
import { decryptToken, encryptToken } from "../lib/crypto";
import { mapShopifyOrderStatus, nextShopifyStatus, isRecentOrder, syncMayAsk } from "./shopifyOrderStatus";
import { shopifyHttp, ShopifyError } from "./shopifyHttp";
import { contactFromOrder, orderLinesFromShopify, orderDateFromShopify, orderNumberFromShopify, orderTotalFromShopify, type ShopifyVariant } from "./shopifyMapping";
import { createUnknownProduct, upsertSingleProduct } from "../modules/products/products.service";
import { wilayaOfCity } from "../modules/ai/tools/places";
import { agentDeps } from "../modules/ai/agent.bridge";
import { notificationService } from "../modules/whatsapp/notification.service";
import { sendMissedOrderNotifications } from "../modules/whatsapp/whatsapp.controller";
import { waitsForCodConfirmation } from "../modules/orders/confirmationRules";
import {
  AbstractStoreConnection,
  OrderDetails,
  ProductDetails,
  SavedOrder,
  StoreWebhook,
  TokenResult,
} from "./AbstractStoreConnection";

const { SHOPIFY_API_KEY, SHOPIFY_API_SECRET, SHOPIFY_SCOPES, APP_URL } =
  process.env;

const NONCE_TTL = 600;
const API_VERSION = "2025-07";

// The most ids Shopify takes in one query.
const TRACKING_BATCH = 250;
const TRACKING_QUERY = `query ($ids: [ID!]!) {
  nodes(ids: $ids) { ... on ProductVariant { legacyResourceId inventoryItem { tracked } } }
}`;

// A sync can run for minutes on one token.
const REFRESH_BEFORE_MS = 5 * 60 * 1000;
// Shopify takes a refresh token once, so calls at the same time share one refresh.
const refreshes = new Map<string, Promise<TokenResult>>();

export class ShopifyConnection extends AbstractStoreConnection {
  private shopDomain: string;
  private http = shopifyHttp(() => this.markLoginDead());

  constructor(
    merchantId: string,
    storeConnectionId: string,
    shopDomain: string,
  ) {
    super(merchantId, storeConnectionId);
    this.shopDomain = shopDomain;
  }

  // ─────────────────────────────────────────────
  // Authentication
  // ─────────────────────────────────────────────

  async connect(shop: string): Promise<string> {
    const nonce = crypto.randomBytes(16).toString("hex");
    await redis.set(
      `shopify-nonce:${nonce}`,
      JSON.stringify({ merchantId: this.merchantId, shop }),
      { EX: NONCE_TTL },
    );

    const redirectUri = `${APP_URL}/store-connection/shopify/callback`;

    return (
      `https://${shop}/admin/oauth/authorize` +
      `?client_id=${SHOPIFY_API_KEY}` +
      `&scope=${SHOPIFY_SCOPES}` +
      `&redirect_uri=${redirectUri}` +
      `&state=${nonce}`
    );
  }

  async disconnect(): Promise<void> {
    const shopifyConn = await prisma.shopifyConnection.findUnique({
      where: { storeConnectionId: this.storeConnectionId },
    });

    if (!shopifyConn) throw new Error("Shopify connection not found");

    await prisma.storeConnection.delete({
      where: { id: this.storeConnectionId },
    });
    // ShopifyConnection is cascade deleted via relation
  }

  refreshAccessToken(): Promise<TokenResult> {
    const running = refreshes.get(this.storeConnectionId);
    if (running) return running;
    const refresh = this.refreshOnce().finally(() => refreshes.delete(this.storeConnectionId));
    refreshes.set(this.storeConnectionId, refresh);
    return refresh;
  }

  private async refreshOnce(): Promise<TokenResult> {
    const shopifyConn = await prisma.shopifyConnection.findUnique({
      where: { storeConnectionId: this.storeConnectionId },
    });

    if (!shopifyConn?.refreshToken) {
      await this.markLoginDead();
      throw new Error("No refresh token available");
    }

    const decryptedRefreshToken = decryptToken(shopifyConn.refreshToken);

    const response = await this.http
      .post(`https://${this.shopDomain}/admin/oauth/access_token`, {
        client_id: SHOPIFY_API_KEY,
        client_secret: SHOPIFY_API_SECRET,
        grant_type: "refresh_token",
        refresh_token: decryptedRefreshToken,
      })
      .catch(async (err: ShopifyError) => {
        // 400: the refresh token is too old or already used. Only the merchant can log in again.
        if (err.status === 400) await this.markLoginDead();
        throw err;
      });

    const { access_token, refresh_token, expires_in } = response.data;

    // Shopify already took the old refresh token: a bad date here would lose the new ones.
    const tokenExpiresAt = expires_in ? new Date(Date.now() + expires_in * 1000) : null;

    await prisma.shopifyConnection.update({
      where: { storeConnectionId: this.storeConnectionId },
      data: {
        accessToken: encryptToken(access_token),
        refreshToken: refresh_token ? encryptToken(refresh_token) : undefined,
        tokenExpiresAt,
      },
    });

    return {
      accessToken: access_token,
      refreshToken: refresh_token,
      tokenExpiresAt: tokenExpiresAt ?? undefined,
    };
  }

  /** Order webhooks still arrive, but nothing can be read from the store until the merchant reconnects. */
  private async markLoginDead(): Promise<void> {
    const { count } = await prisma.storeConnection.updateMany({
      where: { id: this.storeConnectionId, isActive: true },
      data: { isActive: false },
    });
    if (count === 0) return;
    await notificationService.createNotification(
      this.merchantId,
      "store_disconnected",
      "Shopify déconnecté",
      "La connexion à votre boutique Shopify a expiré. Reconnectez-la pour synchroniser vos produits.",
      "/dashboard/settings?tab=store",
    );
  }

  // ─────────────────────────────────────────────
  // Token helper
  // ─────────────────────────────────────────────

  private async getValidAccessToken(): Promise<string> {
    const shopifyConn = await prisma.shopifyConnection.findUnique({
      where: { storeConnectionId: this.storeConnectionId },
    });

    if (!shopifyConn) throw new Error("Shopify connection not found");

    const isExpired =
      shopifyConn.tokenExpiresAt && shopifyConn.tokenExpiresAt.getTime() <= Date.now() + REFRESH_BEFORE_MS;

    if (isExpired) {
      const refreshed = await this.refreshAccessToken();
      return refreshed.accessToken;
    }

    return decryptToken(shopifyConn.accessToken);
  }

  // ─────────────────────────────────────────────
  // Data Sync
  // ─────────────────────────────────────────────

  async syncProducts(): Promise<void> {
    const accessToken = await this.getValidAccessToken();
    const startedAt = new Date();
    const currency = await this.syncCurrency();
    const seen: string[] = [];
    const headers = { "X-Shopify-Access-Token": accessToken };

    let url: string | null =
      `https://${this.shopDomain}/admin/api/${API_VERSION}/products.json?limit=250`;

    while (url) {
      const { data, headers: resHeaders } = await this.http.get(url, { headers });
      await this.fillStockTracking(data.products);
      for (const product of data.products) {
        await upsertSingleProduct(this.merchantId, product, currency);
        seen.push(String(product.id));
      }
      url = this.extractNextPageUrl(resHeaders["link"]);
    }
    // Deleted in the store while the app did not listen.
    await prisma.product.updateMany({
      where: { merchantId: this.merchantId, platformProductId: { notIn: seen }, createdAt: { lt: startedAt } },
      data: { available: false },
    });
  }

  async upsertProduct(product: any): Promise<void> {
    await this.fillStockTracking([product]);
    await upsertSingleProduct(this.merchantId, product);
  }

  /** Product webhooks come without inventory_management since API 2024-07, so Shopify is asked for it. */
  private async fillStockTracking(products: { variants?: ShopifyVariant[] }[]): Promise<void> {
    const unknown = products.flatMap((p) => p.variants ?? []).filter((v) => v.inventory_management === undefined);
    if (unknown.length === 0) return;
    const accessToken = await this.getValidAccessToken();

    for (let i = 0; i < unknown.length; i += TRACKING_BATCH) {
      const batch = unknown.slice(i, i + TRACKING_BATCH);
      const { data } = await this.http.post(
        `https://${this.shopDomain}/admin/api/${API_VERSION}/graphql.json`,
        { query: TRACKING_QUERY, variables: { ids: batch.map((v) => `gid://shopify/ProductVariant/${v.id}`) } },
        { headers: { "X-Shopify-Access-Token": accessToken } },
      );
      // GraphQL answers 200 also when it fails.
      if (data.errors) throw new ShopifyError(`Shopify stock tracking failed: ${JSON.stringify(data.errors)}`);
      const tracked = new Map<string, boolean>(
        data.data.nodes.filter(Boolean).map((n: any) => [String(n.legacyResourceId), n.inventoryItem.tracked]),
      );
      for (const v of batch) {
        const isTracked = tracked.get(String(v.id));
        if (isTracked !== undefined) v.inventory_management = isTracked ? "shopify" : null;
      }
    }
  }

  /** The prices are in the store's own currency. Delivery costs are always in DZD, so the merchant must know. */
  private async syncCurrency(): Promise<string> {
    const currency = String((await this.getShopInfo()).currency ?? "DZD");
    const { count } = await prisma.shopifyConnection.updateMany({
      where: { storeConnectionId: this.storeConnectionId, currency: { not: currency } },
      data: { currency },
    });
    if (count > 0 && currency !== "DZD") {
      await notificationService.createNotification(
        this.merchantId,
        "store_currency",
        `Votre boutique est en ${currency}`,
        `Vos prix sont affichés en ${currency}. Passez votre boutique Shopify en DZD pour vendre avec paiement à la livraison.`,
        "/dashboard/settings?tab=store",
      );
    }
    return currency;
  }

  async syncOrders(): Promise<void> {
    const accessToken = await this.getValidAccessToken();
    const headers = { "X-Shopify-Access-Token": accessToken };

    let url: string | null =
      `https://${this.shopDomain}/admin/api/${API_VERSION}/orders.json?limit=250&status=any`;

    let totalCount = 0;
    const newOrderIds: string[] = [];
    try {
      while (url) {
        const { data, headers: resHeaders } = await this.http.get(url, { headers });
        const orders = data.orders || [];
        totalCount += orders.length;
        console.log(`[Shopify] Fetched ${orders.length} orders from Shopify`);
        const saved = await this.upsertOrders(orders, true);
        newOrderIds.push(...saved.map(({ id }) => id));
        url = this.extractNextPageUrl(resHeaders["link"]);
      }
    } finally {
      // Not awaited: there is a pause between two messages. Also after a failed page, for the orders already saved.
      sendMissedOrderNotifications(this.merchantId, newOrderIds).catch((err) => {
        console.error("[Shopify] Failed to send the messages of the synced orders:", err);
      });
    }
    console.log(`[Shopify] syncOrders completed — total fetched: ${totalCount}`);
  }

  // ─────────────────────────────────────────────
  // Webhooks
  // ─────────────────────────────────────────────

  async registerWebhooks(): Promise<void> {
    const accessToken = await this.getValidAccessToken();
    const headers = { "X-Shopify-Access-Token": accessToken };
    const base = `https://${this.shopDomain}/admin/api/${API_VERSION}`;

    const topics: { topic: string; address: string }[] = [
      { topic: "orders/create", address: `${APP_URL}/store-connection/shopify/webhooks/orders` },
      { topic: "orders/cancelled", address: `${APP_URL}/store-connection/shopify/webhooks/orders` },
      { topic: "products/create", address: `${APP_URL}/store-connection/shopify/webhooks/products` },
      { topic: "products/update", address: `${APP_URL}/store-connection/shopify/webhooks/products` },
      { topic: "products/delete", address: `${APP_URL}/store-connection/shopify/webhooks/products` },
    ];

    // Shopify lists only the webhooks of our own app.
    const registered = await this.listWebhooks();

    for (const { topic, address } of topics) {
      const already = registered.some(
        (w) => w.topic === topic && w.address === address,
      );
      if (already) {
        console.log(`[Shopify] Webhook ${topic} already registered, skipping.`);
        continue;
      }
      await this.http.post(
        `${base}/webhooks.json`,
        { webhook: { topic, address, format: "json" } },
        { headers },
      );
      console.log(`[Shopify] Registered webhook: ${topic}`);
    }

    // Last, so a failed registration leaves the old ones in place.
    const old = registered.filter((w) => topics.some(({ topic, address }) => w.topic === topic && w.address !== address));
    for (const { id, topic } of old) {
      await this.http.delete(`${base}/webhooks/${id}.json`, { headers }).catch((err: ShopifyError) => {
        if (err.status !== 404) throw err;
      });
      console.log(`[Shopify] Removed old webhook: ${topic}`);
    }
  }

  verifyWebhookSignature(payload: Buffer, signature: string): boolean {
    const generated = crypto
      .createHmac("sha256", SHOPIFY_API_SECRET!)
      .update(payload)
      .digest("base64");

    try {
      return crypto.timingSafeEqual(
        Buffer.from(generated),
        Buffer.from(signature),
      );
    } catch {
      return false;
    }
  }

  // ─────────────────────────────────────────────
  // Order Operations
  // ─────────────────────────────────────────────

  async getOrder(platformOrderId: string): Promise<OrderDetails> {
    const accessToken = await this.getValidAccessToken();

    const { data } = await this.http.get(
      `https://${this.shopDomain}/admin/api/${API_VERSION}/orders/${platformOrderId}.json`,
      { headers: { "X-Shopify-Access-Token": accessToken } },
    );

    const o = data.order;

    return {
      platformOrderId: String(o.id),
      customerName: o.customer
        ? `${o.customer.first_name} ${o.customer.last_name}`.trim()
        : "Unknown",
      customerPhone: o.customer?.phone ?? "",
      address: o.shipping_address?.address1 ?? "",
      wilaya: o.shipping_address?.province ?? "",
      commune: o.shipping_address?.city ?? undefined,
      totalAmount: parseFloat(o.total_price),
      lineItems: o.line_items.map(
        (item: { title: string; quantity: number; price: string }) => ({
          title: item.title,
          quantity: item.quantity,
          price: item.price,
        }),
      ),
    };
  }

  async updateOrderStatus(
    platformOrderId: string,
    status: string,
  ): Promise<void> {
    const accessToken = await this.getValidAccessToken();

    await this.http.post(
      `https://${this.shopDomain}/admin/api/${API_VERSION}/orders/${platformOrderId}/fulfillments.json`,
      { fulfillment: { status } },
      { headers: { "X-Shopify-Access-Token": accessToken } },
    );
  }

  // ─────────────────────────────────────────────
  // Shop info & settings
  // ─────────────────────────────────────────────

  async getShopInfo(): Promise<Record<string, unknown>> {
    const accessToken = await this.getValidAccessToken();
    const { data } = await this.http.get(
      `https://${this.shopDomain}/admin/api/${API_VERSION}/shop.json`,
      { headers: { "X-Shopify-Access-Token": accessToken } },
    );
    return data.shop;
  }

  async listWebhooks(): Promise<StoreWebhook[]> {
    const accessToken = await this.getValidAccessToken();
    const { data } = await this.http.get(
      `https://${this.shopDomain}/admin/api/${API_VERSION}/webhooks.json?limit=250`,
      { headers: { "X-Shopify-Access-Token": accessToken } },
    );
    const webhooks: { id: number; topic: string; address: string }[] = data.webhooks ?? [];
    return webhooks.map((w) => ({ ...w, current: w.address.startsWith(`${APP_URL}/`) }));
  }

  async updateSettings(settings: { currency?: string }): Promise<void> {
    const data: Record<string, unknown> = {};
    if (settings.currency !== undefined) data.currency = settings.currency;

    if (Object.keys(data).length > 0) {
      await prisma.shopifyConnection.update({
        where: { storeConnectionId: this.storeConnectionId },
        data,
      });
    }
  }

  // ─────────────────────────────────────────────
  // Private helpers
  // ─────────────────────────────────────────────

  async upsertOrders(orders: any[], fromSync = false): Promise<SavedOrder[]> {
    const saved: SavedOrder[] = [];

    for (const o of orders) {
      if (await this.updateKnownOrder(o)) continue;

      const mappedLines = orderLinesFromShopify(o);
      if (mappedLines.length === 0) {
        console.log(`[Shopify] Skipping order ${o.id} — no line items`);
        continue;
      }

      const unknownTitles: string[] = [];
      const orderItems: Array<{
        productId: string;
        productName: string;
        variantId: string | null;
        optionLabel: string;
        quantity: number;
        unitPrice: number;
        position: number;
      }> = [];
      let fallbackCurrency = "DZD";

      for (const line of mappedLines) {
        let product = line.platformProductId
          ? await prisma.product.findFirst({
              where: { merchantId: this.merchantId, platformProductId: line.platformProductId },
            })
          : null;

        if (!product) {
          product = await prisma.product.findFirst({
            where: { merchantId: this.merchantId, name: line.title },
          });
        }

        if (!product) {
          if (!unknownTitles.includes(line.title)) unknownTitles.push(line.title);
          product = await createUnknownProduct(
            this.merchantId,
            { product_id: line.platformProductId ? Number(line.platformProductId) : null, title: line.title, price: line.rawPrice },
            o.currency,
          );
        }

        if (orderItems.length === 0) fallbackCurrency = product.currency;
        orderItems.push({
          productId: product.id,
          productName: line.title,
          variantId: line.variantId,
          optionLabel: line.optionLabel,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          position: line.position,
        });
      }

      const contact = contactFromOrder(o);
      const { phone, name } = contact;
      const customer = phone
        ? await prisma.customer.upsert({
            where: { merchantId_phone: { merchantId: this.merchantId, phone } },
            update: { name },
            create: { merchantId: this.merchantId, phone, name },
          })
        : await prisma.customer.create({ data: { merchantId: this.merchantId, name } });

      const status = mapShopifyOrderStatus(o.financial_status, o.cancelled_at);
      let created;
      try {
        created = await prisma.order.create({
          data: {
            merchantId: this.merchantId,
            customerId: customer.id,
            platformOrderId: String(o.id),
            orderNumber: orderNumberFromShopify(o),
            platformCreatedAt: orderDateFromShopify(o),
            // Shopify has no province list for Algeria, so the city tells the wilaya.
            wilaya: contact.wilaya || (await wilayaOfCity(contact.commune)),
            commune: contact.commune,
            address: contact.address,
            totalAmount: orderTotalFromShopify(o),
            currency: o.currency ?? fallbackCurrency,
            // Part of total_price. Kept apart, so a new quantity does not multiply it.
            deliveryCost: parseFloat(o.total_shipping_price_set?.shop_money?.amount ?? "0"),
            status,
            notifyPending: fromSync && waitsForCodConfirmation(status) && syncMayAsk(o),
            items: { create: orderItems },
          },
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          console.warn(`[Shopify] Order #${o.id} already exists for merchant ${this.merchantId} — skipping duplicate`);
          // Another webhook saved it a moment ago. This one can hold news, like a cancel.
          await this.updateKnownOrder(o);
          continue;
        }
        throw err;
      }

      // Not for the old orders of a first sync: their products may be deleted since long ago.
      if (unknownTitles.length > 0 && isRecentOrder(o)) {
        const number = orderNumberFromShopify(o) ?? o.id;
        const message =
          unknownTitles.length === 1
            ? `La commande #${number} contient "${unknownTitles[0]}", un produit absent de votre catalogue. La commande est enregistrée.`
            : `La commande #${number} contient des produits absents de votre catalogue (${unknownTitles.join(", ")}). La commande est enregistrée.`;
        await notificationService.createNotification(
          this.merchantId,
          "order_unknown_product",
          "Commande avec un produit inconnu",
          message,
          "/dashboard/orders",
        ).catch((err) => console.error(`[Shopify] Unknown product of order ${o.id}, the merchant was not told:`, err));
      }

      saved.push({ id: created.id, merchantId: created.merchantId });
    }

    if (saved.length > 0) {
      // Tells the merchant when the plan pauses the agent, also while WhatsApp is off and no message is tried.
      await agentDeps.findShopSettings(this.merchantId).catch((err) => {
        console.error(`[Shopify] The plan of merchant ${this.merchantId} was not checked:`, err);
      });
    }

    return saved;
  }

  /** False when the app does not have this order yet. */
  private async updateKnownOrder(o: any): Promise<boolean> {
    const existing = await prisma.order.findFirst({
      where: { merchantId: this.merchantId, platformOrderId: String(o.id) },
    });
    if (!existing) return false;

    const status = nextShopifyStatus(existing.status, o.financial_status, o.cancelled_at);
    const orderNumber = existing.orderNumber ?? orderNumberFromShopify(o);
    const platformCreatedAt = existing.platformCreatedAt ?? orderDateFromShopify(o);
    if (!status && orderNumber === existing.orderNumber && platformCreatedAt === existing.platformCreatedAt) return true;
    if (status === "CANCELLED") {
      // A planned reminder would still ask the customer to confirm.
      await prisma.conversation.updateMany({ where: { currentOrderId: existing.id }, data: { followUpPlannedAt: null } });
    }
    const { count } = await prisma.order.updateMany({
      where: { id: existing.id, status: existing.status },
      data: { status: status ?? undefined, orderNumber, platformCreatedAt },
    });
    // The status changed since it was read: decide again.
    return count > 0 || this.updateKnownOrder(o);
  }

  private extractNextPageUrl(linkHeader: string | undefined): string | null {
    if (!linkHeader) return null;
    const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/);
    return match ? match[1] : null;
  }
}
