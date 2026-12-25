import prisma from '../../config/db.config';
import { formatOrderItems, type OrderLineLike } from '../orders/orderItems';
import { orderInclude, serializeOrder, type OrderWithRelations } from '../orders/serializeOrder';
import { shownOrderNumber } from '../orders/orderNumber';

export type AttentionSeverity = 'danger' | 'warning' | 'info';

export interface DashboardAttentionItem {
  id: string;
  kind: string;
  severity: AttentionSeverity;
  title: string;
  context?: string;
  ageSeconds?: number;
  href: string;
}

export interface DashboardOrderTrendPoint {
  date: string;
  created: number;
  confirmed: number;
  cancelled: number;
}

export interface DashboardStatusCount {
  status: 'PENDING' | 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';
  count: number;
}

export interface DashboardSummary {
  attention: DashboardAttentionItem[];
  pulse: {
    confirmedToday: number | null;
    waitingOnCustomer: number | null;
    escalations: number | null;
    medianResponseSeconds: number | null;
  };
  charts: {
    orderTrend: DashboardOrderTrendPoint[];
    statusBreakdown: DashboardStatusCount[];
  };
  recentOrders: ReturnType<typeof serializeOrder>[];
}

export interface EscalationAttentionRow {
  id: string;
  escalatedAt: Date | null;
  customer: { id: string; name: string | null; phone: string | null };
  currentOrder: { id: string; platformOrderId: string; orderNumber: string | null } | null;
}

export interface PendingOrderAttentionRow {
  id: string;
  platformOrderId: string;
  orderNumber: string | null;
  items: OrderLineLike[];
  noAnswerAt: Date | null;
  createdAt: Date;
  customer: { id: string; name: string | null; phone: string | null };
}

export interface WhatsAppSessionRow {
  status: string;
  phoneNumber: string | null;
  updatedAt: Date;
}

export interface ResponseMessageRow {
  conversationId: string;
  sender: string;
  createdAt: Date;
}

export interface OrderActivityRow {
  status: string;
  createdAt: Date;
}

export interface OrderStatusGroupRow {
  status: string;
  count: number;
}

export interface DashboardDeps {
  findOpenEscalations: (merchantId: string) => Promise<EscalationAttentionRow[]>;
  countOpenEscalations: (merchantId: string) => Promise<number>;
  findPendingOrdersNeedingAttention: (
    merchantId: string,
    olderThan: Date,
  ) => Promise<PendingOrderAttentionRow[]>;
  findRecentOrders: (merchantId: string) => Promise<OrderWithRelations[]>;
  countConfirmedSince: (merchantId: string, since: Date) => Promise<number>;
  countPendingOrders: (merchantId: string) => Promise<number>;
  findWhatsAppSession: (merchantId: string) => Promise<WhatsAppSessionRow | null>;
  findMessagesSince: (
    merchantId: string,
    since: Date,
    take: number,
  ) => Promise<ResponseMessageRow[]>;
  findOrdersSince: (merchantId: string, since: Date) => Promise<OrderActivityRow[]>;
  countOrdersByStatus: (merchantId: string) => Promise<OrderStatusGroupRow[]>;
}

export interface DashboardSummaryData {
  escalations: EscalationAttentionRow[];
  escalationCount: number;
  pendingOrders: PendingOrderAttentionRow[];
  recentOrders: OrderWithRelations[];
  confirmedToday: number;
  pendingCount: number;
  whatsAppSession: WhatsAppSessionRow | null;
  messages: ResponseMessageRow[];
  orderActivity: OrderActivityRow[];
  statusGroups: OrderStatusGroupRow[];
}

const ATTENTION_ESCALATIONS_LIMIT = 10;
const ATTENTION_PENDING_LIMIT = 10;
const RECENT_ORDERS_LIMIT = 8;
const STUCK_PENDING_HOURS = 24;
const MEDIAN_WINDOW_DAYS = 7;
const RESPONSE_MESSAGE_SAMPLE = 5000;
const ORDER_TREND_DAYS = 14;

export const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
] as const;

const CONFIRMED_STATUSES = new Set(['CONFIRMED', 'SHIPPED', 'DELIVERED']);

const openEscalationWhere = (merchantId: string) => ({
  merchantId,
  escalatedAt: { not: null },
  status: { not: 'RESOLVED' as const },
});

const defaultDeps: DashboardDeps = {
  findOpenEscalations: (merchantId) =>
    prisma.conversation.findMany({
      where: openEscalationWhere(merchantId),
      select: {
        id: true,
        escalatedAt: true,
        customer: { select: { id: true, name: true, phone: true } },
        currentOrder: { select: { id: true, platformOrderId: true, orderNumber: true } },
      },
      orderBy: [{ escalatedAt: 'asc' }, { id: 'asc' }],
      take: ATTENTION_ESCALATIONS_LIMIT,
    }),
  countOpenEscalations: (merchantId) =>
    prisma.conversation.count({ where: openEscalationWhere(merchantId) }),
  findPendingOrdersNeedingAttention: (merchantId, olderThan) =>
    prisma.order.findMany({
      where: {
        merchantId,
        status: 'PENDING',
        OR: [{ noAnswerAt: { not: null } }, { createdAt: { lt: olderThan } }],
      },
      select: {
        id: true,
        platformOrderId: true,
        orderNumber: true,
        items: {
          orderBy: { position: 'asc' },
          select: { productName: true, optionLabel: true, quantity: true },
        },
        noAnswerAt: true,
        createdAt: true,
        customer: { select: { id: true, name: true, phone: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: ATTENTION_PENDING_LIMIT,
    }),
  findRecentOrders: (merchantId) =>
    prisma.order.findMany({
      where: { merchantId },
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: RECENT_ORDERS_LIMIT,
    }),
  countConfirmedSince: (merchantId, since) =>
    prisma.order.count({
      where: { merchantId, status: 'CONFIRMED', updatedAt: { gte: since } },
    }),
  countPendingOrders: (merchantId) =>
    prisma.order.count({ where: { merchantId, status: 'PENDING' } }),
  findWhatsAppSession: (merchantId) =>
    prisma.whatsAppSession.findUnique({
      where: { merchantId },
      select: { status: true, phoneNumber: true, updatedAt: true },
    }),
  findMessagesSince: (merchantId, since, take) =>
    prisma.message.findMany({
      where: {
        conversation: { is: { merchantId } },
        sender: { in: ['CUSTOMER', 'AI'] },
        createdAt: { gte: since },
      },
      select: { conversationId: true, sender: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take,
    }),
  findOrdersSince: (merchantId, since) =>
    prisma.order.findMany({
      where: { merchantId, createdAt: { gte: since } },
      select: { status: true, createdAt: true },
    }),
  countOrdersByStatus: (merchantId) =>
    prisma.order.groupBy({
      by: ['status'],
      where: { merchantId },
      _count: { _all: true },
    }).then((rows) => rows.map((row) => ({ status: row.status, count: row._count._all }))),
};

const ageSeconds = (since: Date | null, now: Date): number | undefined => {
  if (!since) return undefined;
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 1000));
};

const customerLabel = (customer: { name: string | null; phone: string | null }): string =>
  customer.name?.trim() || customer.phone || 'Client';

export const computeMedianResponseSeconds = (messages: ResponseMessageRow[]): number | null => {
  const byConversation = new Map<string, Array<{ sender: string; createdAt: Date }>>();
  for (const message of messages) {
    const list = byConversation.get(message.conversationId) ?? [];
    list.push({ sender: message.sender, createdAt: message.createdAt });
    byConversation.set(message.conversationId, list);
  }

  const delays: number[] = [];
  for (const list of byConversation.values()) {
    list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    let waitingSince: Date | null = null;
    for (const message of list) {
      if (message.sender === 'CUSTOMER') {
        waitingSince = message.createdAt;
      } else if (message.sender === 'AI' && waitingSince) {
        const seconds = (message.createdAt.getTime() - waitingSince.getTime()) / 1000;
        if (seconds >= 0) delays.push(seconds);
        waitingSince = null;
      }
    }
  }

  if (delays.length === 0) return null;
  delays.sort((a, b) => a - b);
  const mid = Math.floor(delays.length / 2);
  const median =
    delays.length % 2 === 0 ? (delays[mid - 1] + delays[mid]) / 2 : delays[mid];
  return Math.round(median);
};

const SEVERITY_RANK: Record<AttentionSeverity, number> = {
  danger: 0,
  warning: 1,
  info: 2,
};

const dateKey = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const buildOrderTrend = (
  rows: OrderActivityRow[],
  now: Date,
): DashboardOrderTrendPoint[] => {
  const buckets = new Map<string, DashboardOrderTrendPoint>();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let offset = ORDER_TREND_DAYS - 1; offset >= 0; offset -= 1) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    buckets.set(dateKey(day), { date: dateKey(day), created: 0, confirmed: 0, cancelled: 0 });
  }

  for (const row of rows) {
    const bucket = buckets.get(dateKey(row.createdAt));
    if (!bucket) continue;
    bucket.created += 1;
    if (CONFIRMED_STATUSES.has(row.status)) bucket.confirmed += 1;
    if (row.status === 'CANCELLED') bucket.cancelled += 1;
  }

  return [...buckets.values()];
};

export const buildStatusBreakdown = (groups: OrderStatusGroupRow[]): DashboardStatusCount[] => {
  const counts = new Map(groups.map((group) => [group.status, group.count]));
  return ORDER_STATUSES.map((status) => ({ status, count: counts.get(status) ?? 0 }));
};

export const buildDashboardSummary = (
  data: DashboardSummaryData,
  now: Date,
): DashboardSummary => {
  const attention: DashboardAttentionItem[] = [];

  for (const escalation of data.escalations) {
    const age = ageSeconds(escalation.escalatedAt, now);
    attention.push({
      id: escalation.id,
      kind: 'escalation',
      severity: 'danger',
      title: 'Conversation escaladée',
      context: [customerLabel(escalation.customer), escalation.currentOrder && `#${shownOrderNumber(escalation.currentOrder)}`]
        .filter(Boolean)
        .join(' · '),
      ...(age !== undefined ? { ageSeconds: age } : {}),
      href: '/dashboard/escalations',
    });
  }

  for (const order of data.pendingOrders) {
    const aged = ageSeconds(order.noAnswerAt ?? order.createdAt, now);
    attention.push({
      id: order.id,
      kind: 'order',
      severity: 'warning',
      title: order.noAnswerAt
        ? `Commande #${shownOrderNumber(order)} sans réponse`
        : `Commande #${shownOrderNumber(order)} en attente`,
      context: `${customerLabel(order.customer)} · ${formatOrderItems(order.items)}`,
      ...(aged !== undefined ? { ageSeconds: aged } : {}),
      href: `/dashboard/orders?order=${encodeURIComponent(order.id)}`,
    });
  }

  const session = data.whatsAppSession;
  if (!session || (session.status !== 'connected' && session.status !== 'ready')) {
    const connectedButNotReady = session?.status === 'connecting';
    const age = session ? ageSeconds(session.updatedAt, now) : undefined;
    attention.push({
      id: 'whatsapp-session',
      kind: 'whatsapp',
      severity: session && !connectedButNotReady ? 'danger' : 'warning',
      title: connectedButNotReady
        ? 'WhatsApp en cours de connexion'
        : session
          ? 'Session WhatsApp déconnectée'
          : "WhatsApp n'est pas connecté",
      context: session?.phoneNumber
        ? `Numéro : ${session.phoneNumber}`
        : 'Connectez WhatsApp pour envoyer et recevoir des messages',
      ...(age !== undefined ? { ageSeconds: age } : {}),
      href: '/dashboard/settings?tab=whatsapp',
    });
  }

  attention.sort((a, b) => {
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const byAge = (b.ageSeconds ?? 0) - (a.ageSeconds ?? 0);
    if (byAge !== 0) return byAge;
    return a.id.localeCompare(b.id);
  });

  return {
    attention,
    pulse: {
      confirmedToday: data.confirmedToday,
      waitingOnCustomer: data.pendingCount,
      escalations: data.escalationCount,
      medianResponseSeconds: computeMedianResponseSeconds(data.messages),
    },
    charts: {
      orderTrend: buildOrderTrend(data.orderActivity, now),
      statusBreakdown: buildStatusBreakdown(data.statusGroups),
    },
    recentOrders: data.recentOrders.map(serializeOrder),
  };
};

export const getDashboardSummary = async (
  merchantId: string,
  deps: DashboardDeps = defaultDeps,
  now: Date = new Date(),
): Promise<DashboardSummary> => {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const stuckBefore = new Date(now.getTime() - STUCK_PENDING_HOURS * 60 * 60 * 1000);
  const messagesSince = new Date(now.getTime() - MEDIAN_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const trendSince = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (ORDER_TREND_DAYS - 1),
  );

  const [
    escalations,
    escalationCount,
    pendingOrders,
    recentOrders,
    confirmedToday,
    pendingCount,
    whatsAppSession,
    messages,
    orderActivity,
    statusGroups,
  ] = await Promise.all([
    deps.findOpenEscalations(merchantId),
    deps.countOpenEscalations(merchantId),
    deps.findPendingOrdersNeedingAttention(merchantId, stuckBefore),
    deps.findRecentOrders(merchantId),
    deps.countConfirmedSince(merchantId, startOfToday),
    deps.countPendingOrders(merchantId),
    deps.findWhatsAppSession(merchantId),
    deps.findMessagesSince(merchantId, messagesSince, RESPONSE_MESSAGE_SAMPLE),
    deps.findOrdersSince(merchantId, trendSince),
    deps.countOrdersByStatus(merchantId),
  ]);

  return buildDashboardSummary(
    {
      escalations,
      escalationCount,
      pendingOrders,
      recentOrders,
      confirmedToday,
      pendingCount,
      whatsAppSession,
      messages,
      orderActivity,
      statusGroups,
    },
    now,
  );
};
