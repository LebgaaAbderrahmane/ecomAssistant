import prisma from "../../config/db.config";
import { PaginatedResult } from "../../types/pagination.types";
import { resolveChat, type ResolveDeps } from "./handBack";
import { handBackDeps } from "./handBack.deps";

interface GetEscalationsParams {
  merchantId: string;
  cursor?: string;
  limit?: number | string;
  search?: string;
  filter?: string;
}

const encodeCursor = (escalatedAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ escalatedAt: escalatedAt.toISOString(), id })).toString("base64url");

const decodeCursor = (cursor: string): { escalatedAt: Date; id: string } => {
  const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  return { escalatedAt: new Date(decoded.escalatedAt), id: decoded.id };
};

const buildEscalationWhere = (merchantId: string, search?: string, filter?: string) => {
  const conditions: any[] = [
    { merchantId, escalatedAt: { not: null }, status: { not: "RESOLVED" } },
  ];
  if (filter === "taken_over") conditions.push({ takenOverByHuman: true });
  if (filter === "pending") conditions.push({ takenOverByHuman: false });
  if (search) {
    conditions.push({
      OR: [
        { customer: { name: { contains: search, mode: "insensitive" } } },
        { customer: { phone: { contains: search } } },
        { messages: { some: { content: { contains: search, mode: "insensitive" } } } },
      ],
    });
  }
  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};

export const getEscalations = async (
  params: GetEscalationsParams,
): Promise<PaginatedResult<any>> => {
  const { merchantId, cursor, search, filter } = params;
  const limit = Math.min(Number(params.limit) || 20, 100);
  const where = buildEscalationWhere(merchantId, search, filter);

  let cursorCondition: any = null;
  let decodedCursor: { escalatedAt: Date; id: string } | null = null;

  if (cursor) {
    decodedCursor = decodeCursor(cursor);
    cursorCondition = {
      OR: [
        { escalatedAt: { lt: decodedCursor.escalatedAt } },
        {
          escalatedAt: { equals: decodedCursor.escalatedAt },
          id: { lt: decodedCursor.id },
        },
      ],
    };
  }

  const [conversations, total] = await Promise.all([
    prisma.conversation.findMany({
      where: cursorCondition ? { AND: [where, cursorCondition] } : where,
      include: {
        customer: true,
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: [{ escalatedAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    }),
    prisma.conversation.count({ where }),
  ]);

  const hasNextPage = conversations.length > limit;
  if (hasNextPage) conversations.pop();

  const nextCursor =
    hasNextPage
      ? encodeCursor(conversations[conversations.length - 1].escalatedAt!, conversations[conversations.length - 1].id)
      : null;

  const prevCursor = decodedCursor
    ? encodeCursor(conversations[0].escalatedAt!, conversations[0].id)
    : null;

  return {
    data: conversations,
    pagination: {
      total,
      hasNextPage,
      hasPrevPage: !!cursor,
      nextCursor,
      prevCursor,

    },
  };
};

const resolveDeps = (merchantId: string): ResolveDeps => ({
  ...handBackDeps(merchantId, { status: "RESOLVED" }),
  closeReleased: async (conversationId) => {
    await prisma.conversation.updateMany({
      where: { id: conversationId, merchantId, takenOverByHuman: false },
      data: { status: "RESOLVED" },
    });
  },
});

/** Resolving also hands the chat back to the agent. */
export const listEscalationIds = async (
  merchantId: string,
  search?: string,
  filter?: string,
): Promise<string[]> => {
  const where = buildEscalationWhere(merchantId, search, filter);
  const rows = await prisma.conversation.findMany({
    where,
    select: { id: true },
    orderBy: [{ escalatedAt: "desc" }, { id: "desc" }],
  });
  return rows.map((row) => row.id);
};

export const resolveEscalation = async (conversationId: string, merchantId: string) => {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    select: { id: true },
  });
  if (!conversation) return null;

  await resolveChat(conversationId, resolveDeps(merchantId));
  return conversation;
};

export const resolveAllEscalations = async (merchantId: string) => {
  const open = await prisma.conversation.findMany({
    where: {
      merchantId,
      escalatedAt: { not: null },
      status: { not: "RESOLVED" },
    },
    select: { id: true },
  });
  const deps = resolveDeps(merchantId);
  for (const { id } of open) await resolveChat(id, deps);
  return { count: open.length };
};
