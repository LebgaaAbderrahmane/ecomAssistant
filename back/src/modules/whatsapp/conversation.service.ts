import prisma from "../../config/db.config";
import { clearNoAnswer } from "../orders/noAnswer";
import type { ConversationStatus, Prisma } from "@prisma/client";
import { assertUsageLimit } from "../billing/billing.quota";

export const conversationService = {
  getByPhone: async (merchantId: string, phone: string) => {
    const clean = phone.replace(/^\+/, "");
    const customer = await prisma.customer.findFirst({
      where: {
        merchantId,
        phone: { in: [`+${clean}`, clean] },
      },
    });
    if (!customer) return null;

    return prisma.conversation.findFirst({
      where: { merchantId, customerId: customer.id },
      include: { messages: { orderBy: { createdAt: "asc" } }, customer: true },
    });
  },

  getByJid: async (merchantId: string, jid: string) => {
    const customer = await prisma.customer.findFirst({
      where: { merchantId, waJid: jid },
    });
    if (!customer) return null;

    return prisma.conversation.findFirst({
      where: { merchantId, customerId: customer.id },
      include: { messages: { orderBy: { createdAt: "asc" } }, customer: true },
    });
  },

  addMessage: async (
    conversationId: string,
    role: "agent" | "customer" | "system",
    content: string,
    opts: {
      direction?: "IN" | "OUT";
      sender?: "CUSTOMER" | "AI" | "MERCHANT";
      contentType?: string;
      mediaUrl?: string;
      mimeType?: string;
      rawPayload?: Record<string, unknown>;
      messageType?: "text" | "voice" | "image";
      filePath?: string;
      createdAt?: Date;
      whatsappMessageId?: string;
      deliveryStatus?: string;
      deliveryError?: string;
    } = {},
  ) => {
    const now = opts.createdAt ?? new Date();
    const [message] = await Promise.all([
      prisma.message.create({
        data: {
          conversationId,
          role,
          content,
          text: content,
          direction: opts.direction ?? (role === "customer" ? "IN" : "OUT"),
          sender: opts.sender ?? (role === "customer" ? "CUSTOMER" : "AI"),
          contentType: opts.contentType ?? "text",
          mediaUrl: opts.mediaUrl ?? null,
          mimeType: opts.mimeType ?? null,
          rawPayload: (opts.rawPayload as Prisma.InputJsonValue) ?? undefined,
          messageType: opts.messageType ?? "text",
          filePath: opts.filePath ?? null,
          whatsappMessageId: opts.whatsappMessageId ?? null,
          deliveryStatus: opts.deliveryStatus ?? null,
          deliveryError: opts.deliveryError ?? null,
          createdAt: now,
        },
      }),
      prisma.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: now },
      }),
    ]);
    if (message.direction === "IN") await clearNoAnswer(conversationId);
    return message;
  },

  getById: async (id: string) => {
    return prisma.conversation.findUnique({
      where: { id },
      include: {
        messages: { orderBy: { createdAt: "asc" } },
        customer: true,
      },
    });
  },

  markAsRead: async (id: string) => {
    return prisma.conversation.update({
      where: { id },
      data: { lastReadMessageAt: new Date() },
    });
  },

  updateStatus: async (id: string, status: "ACTIVE" | "RESOLVED") => {
    return prisma.conversation.update({
      where: { id },
      data: { status },
    });
  },

  findOrCreateByCustomer: async (
    merchantId: string,
    customerId: string,
    customerPhone: string,
  ) => {
    const existing = await prisma.conversation.findUnique({
      where: { merchantId_customerId: { merchantId, customerId } },
    });
    if (existing) return existing;
    await assertUsageLimit(merchantId, "conversations");

    // Two quick first messages can both get here.
    await prisma.conversation.createMany({
      data: [{ merchantId, customerId, customerPhone, status: "ACTIVE" }],
      skipDuplicates: true,
    });
    return prisma.conversation.findUniqueOrThrow({ where: { merchantId_customerId: { merchantId, customerId } } });
  },

  createFromOrder: async (
    merchantId: string,
    orderId: string,
    customerId: string,
    customerPhone: string,
  ) => {
    const existing = await prisma.conversation.findUnique({
      where: { merchantId_customerId: { merchantId, customerId } },
    });
    if (existing) {
      await prisma.conversation.update({
        where: { id: existing.id },
        data: { currentOrderId: orderId },
      });
      return existing;
    }
    await assertUsageLimit(merchantId, "conversations");

    return prisma.conversation.create({
      data: {
        merchantId,
        customerId,
        customerPhone,
        currentOrderId: orderId,
        status: "ACTIVE",
      },
    });
  },

  list: async (params: {
    merchantId: string;
    status?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const { merchantId, status, search, limit = 20, offset = 0 } = params;

    const where: Prisma.ConversationWhereInput = { merchantId };
    if (status) where.status = status as ConversationStatus;
    if (search) {
      where.customer = {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { phone: { contains: search } },
        ],
      };
    }

    const [data, total] = await Promise.all([
      prisma.conversation.findMany({
        where,
        include: {
          customer: true,
          messages: { orderBy: { createdAt: "desc" }, take: 1 },
          _count: {
            select: {
              messages: {
                where: {
                  role: "customer",
                  OR: [
                    { conversation: { lastReadMessageAt: null } },
                    { createdAt: { gt: undefined as unknown as Date } },
                  ],
                },
              },
            },
          },
        },
        orderBy: [
          { lastMessageAt: { sort: "desc", nulls: "last" } },
          { createdAt: "desc" },
        ],
        skip: offset,
        take: limit + 1,
      }),
      prisma.conversation.count({ where }),
    ]);

    const hasMore = data.length > limit;
    if (hasMore) data.pop();

    const result = await Promise.all(
      data.map(async (conv) => {
        const unreadWhere: Prisma.MessageWhereInput = {
          conversationId: conv.id,
          role: "customer",
        };
        if (conv.lastReadMessageAt) {
          unreadWhere.createdAt = { gt: conv.lastReadMessageAt };
        }
        const unreadCount = await prisma.message.count({
          where: unreadWhere,
        });
        return { ...conv, unreadCount };
      }),
    );

    return {
      data: result,
      pagination: {
        total,
        hasMore,
        nextOffset: hasMore ? offset + limit : null,
      },
    };
  },
};
