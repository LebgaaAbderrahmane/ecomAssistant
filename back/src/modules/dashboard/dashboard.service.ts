import prisma from '../../config/db.config';
import { orderInclude, serializeOrder, type OrderWithRelations } from '../orders/serializeOrder';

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

export interface DashboardSummary {
  attention: DashboardAttentionItem[];
  pulse: {
    confirmedToday: number | null;
    waitingOnCustomer: number | null;
    escalations: number | null;
    medianResponseSeconds: number | null;
  };
  recentOrders: ReturnType<typeof serializeOrder>[];
}

export interface EscalationAttentionRow {
  id: string;
  escalatedAt: Date | null;
  customer: { id: string; name: string | null; phone: string };
  currentOrder: { id: string; platformOrderId: string } | null;
}

export interface PendingOrderAttentionRow {
  id: string;
  platformOrderId: string;
  productName: string;
  noAnswerAt: Date | null;
  createdAt: Date;
  customer: { id: string; name: string | null; phone: string };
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
}

const ATTENTION_ESCALATIONS_LIMIT = 10;
const ATTENTION_PENDING_LIMIT = 10;
const RECENT_ORDERS_LIMIT = 8;
const STUCK_PENDING_HOURS = 24;
const MEDIAN_WINDOW_DAYS = 7;
const RESPONSE_MESSAGE_SAMPLE = 5000;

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
        currentOrder: { select: { id: true, platformOrderId: true } },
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
        productName: true,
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
};

const ageSeconds = (since: Date | null, now: Date): number | undefined => {
  if (!since) return undefined;
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 1000));
};

const customerLabel = (customer: { name: string | null; phone: string }): string =>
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
      context: [customerLabel(escalation.customer), escalation.currentOrder?.platformOrderId]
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
        ? `Commande ${order.platformOrderId} sans réponse`
        : `Commande ${order.platformOrderId} en attente`,
      context: `${customerLabel(order.customer)} · ${order.productName}`,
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

  const [
    escalations,
    escalationCount,
    pendingOrders,
    recentOrders,
    confirmedToday,
    pendingCount,
    whatsAppSession,
    messages,
  ] = await Promise.all([
    deps.findOpenEscalations(merchantId),
    deps.countOpenEscalations(merchantId),
    deps.findPendingOrdersNeedingAttention(merchantId, stuckBefore),
    deps.findRecentOrders(merchantId),
    deps.countConfirmedSince(merchantId, startOfToday),
    deps.countPendingOrders(merchantId),
    deps.findWhatsAppSession(merchantId),
    deps.findMessagesSince(merchantId, messagesSince, RESPONSE_MESSAGE_SAMPLE),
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
    },
    now,
  );
};
