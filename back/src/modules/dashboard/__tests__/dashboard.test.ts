import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Router } from 'express';
import {
  buildDashboardSummary,
  buildOrderTrend,
  buildStatusBreakdown,
  computeMedianResponseSeconds,
  getDashboardSummary,
  type DashboardDeps,
  type DashboardSummaryData,
  type EscalationAttentionRow,
  type OrderActivityRow,
  type OrderStatusGroupRow,
  type PendingOrderAttentionRow,
  type ResponseMessageRow,
  type WhatsAppSessionRow,
} from '../dashboard.service';
import type { OrderWithRelations } from '../../orders/serializeOrder';

// Unit tests do not need a live Redis; keep the config client lazy.
process.env.REDIS_AUTO_CONNECT = 'false';

// The auth middleware loads the config on import, and the config refuses to load without these.
for (const key of [
  'DATABASE_URL',
  'JWT_SECRET',
  'JWT_EXPIRES_IN',
  'CHARGILY_BASE_URL',
  'CHARGILY_PUBLIC_KEY',
  'CHARGILY_PRIVATE_KEY',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'INTERNAL_API_KEY',
  'OPENWA_API_KEY',
  'OPENWA_WEBHOOK_SECRET',
]) {
  process.env[key] ||= 'test';
}
process.env.ENCRYPTION_KEY ||= 'ab'.repeat(32);
const { default: dashboardRouter } = await import('../dashboard.routes');
const { authenticate } = await import('../../../middlwares/auth.middlware');

const NOW = new Date(2026, 11, 18, 12, 0, 0);
const secondsAgo = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

const makeOrder = (overrides: Partial<OrderWithRelations> = {}): OrderWithRelations => ({
  id: 'ord-recent',
  merchantId: 'mer-1',
  customerId: 'cus-1',
  platformOrderId: '6100',
  orderNumber: '0100',
  wilaya: 'Alger',
  commune: 'Bab Ezzouar',
  address: '12 rue des Tests',
  totalAmount: 8900,
  deliveryCost: 400,
  status: 'CONFIRMED',
  trackingNumber: null,
  deliveryProvider: null,
  noAnswerAt: null,
  notifyPending: false,
  notifyFailures: 0,
  platformCreatedAt: null,
  currency: 'DZD',
  createdAt: secondsAgo(300),
  updatedAt: secondsAgo(100),
  customer: { id: 'cus-1', name: 'Karim', phone: '+213555000222' },
  conversation: null,
  items: [
    {
      id: 'item-recent',
      orderId: 'ord-recent',
      productId: 'prod-1',
      productName: 'Casque Bluetooth',
      variantId: null,
      optionLabel: '',
      quantity: 1,
      unitPrice: 8500,
      position: 0,
    },
  ],
  ...overrides,
});

const makeEscalation = (
  overrides: Partial<EscalationAttentionRow> = {},
): EscalationAttentionRow => ({
  id: 'conv-esc-1',
  escalatedAt: secondsAgo(600),
  customer: { id: 'cus-2', name: 'Yassine', phone: '+213555000333' },
  currentOrder: { id: 'ord-esc', platformOrderId: '6099', orderNumber: '0099' },
  ...overrides,
});

const makePendingOrder = (
  overrides: Partial<PendingOrderAttentionRow> = {},
): PendingOrderAttentionRow => ({
  id: 'ord-pending-1',
  platformOrderId: '6098',
  orderNumber: '0098',
  items: [{ productName: 'Chargeur rapide', optionLabel: '', quantity: 1 }],
  noAnswerAt: null,
  createdAt: secondsAgo(48 * 3600),
  customer: { id: 'cus-3', name: 'Sofiane', phone: '+213555000444' },
  ...overrides,
});

const makeData = (overrides: Partial<DashboardSummaryData> = {}): DashboardSummaryData => ({
  escalations: [makeEscalation()],
  escalationCount: 3,
  pendingOrders: [
    makePendingOrder({
      id: 'ord-no-answer',
      platformOrderId: '6097',
      orderNumber: '0097',
      noAnswerAt: secondsAgo(3600),
    }),
    makePendingOrder(),
  ],
  recentOrders: [makeOrder()],
  confirmedToday: 5,
  pendingCount: 7,
  whatsAppSession: {
    status: 'disconnected',
    phoneNumber: '+213555000999',
    updatedAt: secondsAgo(120),
  },
  messages: [],
  orderActivity: [
    { status: 'CONFIRMED', createdAt: NOW },
    { status: 'CANCELLED', createdAt: secondsAgo(3600) },
    { status: 'PENDING', createdAt: secondsAgo(2 * 86400) },
  ],
  statusGroups: [
    { status: 'PENDING', count: 7 },
    { status: 'CONFIRMED', count: 5 },
    { status: 'CANCELLED', count: 2 },
  ],
  ...overrides,
});

const routeHandles = (router: Router, method: string, path: string): unknown[] => {
  const layer = (router as any).stack.find(
    (l: any) => l.route?.path === path && l.route.methods[method],
  );
  return layer?.route.stack.map((s: any) => s.handle) ?? [];
};

describe('dashboard routes', () => {
  it('exposes GET /summary behind authenticate', () => {
    const handles = routeHandles(dashboardRouter, 'get', '/summary');
    assert.equal(handles.length, 2);
    assert.equal(handles[0], authenticate);
  });
});

describe('computeMedianResponseSeconds', () => {
  it('returns null when there is no customer message followed by an AI reply', () => {
    assert.equal(computeMedianResponseSeconds([]), null);
    assert.equal(
      computeMedianResponseSeconds([
        { conversationId: 'c1', sender: 'AI', createdAt: secondsAgo(20) },
        { conversationId: 'c1', sender: 'CUSTOMER', createdAt: secondsAgo(10) },
      ]),
      null,
    );
  });

  it('pairs each customer message with the next AI reply per conversation and takes the median', () => {
    const messages: ResponseMessageRow[] = [
      { conversationId: 'c1', sender: 'CUSTOMER', createdAt: secondsAgo(300) },
      { conversationId: 'c1', sender: 'AI', createdAt: secondsAgo(290) },
      { conversationId: 'c1', sender: 'CUSTOMER', createdAt: secondsAgo(200) },
      { conversationId: 'c1', sender: 'AI', createdAt: secondsAgo(170) },
      { conversationId: 'c2', sender: 'CUSTOMER', createdAt: secondsAgo(500) },
      { conversationId: 'c2', sender: 'AI', createdAt: secondsAgo(400) },
    ];

    assert.equal(computeMedianResponseSeconds(messages), 30);
  });

  it('rounds the average of the two middle delays for an even count and uses the latest customer message before a reply', () => {
    const messages: ResponseMessageRow[] = [
      { conversationId: 'c1', sender: 'CUSTOMER', createdAt: secondsAgo(100) },
      { conversationId: 'c1', sender: 'CUSTOMER', createdAt: secondsAgo(95) },
      { conversationId: 'c1', sender: 'AI', createdAt: secondsAgo(90) },
      { conversationId: 'c2', sender: 'CUSTOMER', createdAt: secondsAgo(100) },
      { conversationId: 'c2', sender: 'AI', createdAt: secondsAgo(70) },
    ];

    assert.equal(computeMedianResponseSeconds(messages), 18);
  });
});

describe('buildOrderTrend', () => {
  it('builds 14 daily buckets ending today, counts confirmed statuses and ignores old rows', () => {
    const rows: OrderActivityRow[] = [
      { status: 'CONFIRMED', createdAt: NOW },
      { status: 'SHIPPED', createdAt: NOW },
      { status: 'DELIVERED', createdAt: NOW },
      { status: 'CANCELLED', createdAt: secondsAgo(10) },
      { status: 'PENDING', createdAt: secondsAgo(86400) },
      { status: 'CONFIRMED', createdAt: new Date(2026, 10, 1, 12, 0, 0) },
    ];
    const trend = buildOrderTrend(rows, NOW);
    assert.equal(trend.length, 14);
    assert.equal(trend[0].date, '2026-12-05');
    assert.deepEqual(trend[13], { date: '2026-12-18', created: 4, confirmed: 3, cancelled: 1 });
    assert.deepEqual(trend[12], { date: '2026-12-17', created: 1, confirmed: 0, cancelled: 0 });
    assert.equal(
      trend.reduce((sum, point) => sum + point.created, 0),
      5,
    );
  });
});

describe('buildStatusBreakdown', () => {
  it('returns every status in a stable order with zero defaults', () => {
    const groups: OrderStatusGroupRow[] = [
      { status: 'DELIVERED', count: 4 },
      { status: 'PENDING', count: 3 },
      { status: 'UNKNOWN', count: 9 },
    ];
    assert.deepEqual(buildStatusBreakdown(groups), [
      { status: 'PENDING', count: 3 },
      { status: 'CONFIRMED', count: 0 },
      { status: 'SHIPPED', count: 0 },
      { status: 'DELIVERED', count: 4 },
      { status: 'CANCELLED', count: 0 },
    ]);
  });
});

describe('buildDashboardSummary', () => {
  it('maps attention items, pulse and serialized recent orders', () => {
    const summary = buildDashboardSummary(makeData(), NOW);

    assert.equal(summary.pulse.confirmedToday, 5);
    assert.equal(summary.pulse.waitingOnCustomer, 7);
    assert.equal(summary.pulse.escalations, 3);
    assert.equal(summary.pulse.medianResponseSeconds, null);

    const escalation = summary.attention.find((i) => i.kind === 'escalation');
    assert.deepEqual(escalation, {
      id: 'conv-esc-1',
      kind: 'escalation',
      severity: 'danger',
      title: 'Conversation escaladée',
      context: 'Yassine · #0099',
      ageSeconds: 600,
      href: '/dashboard/escalations',
    });

    const noAnswer = summary.attention.find((i) => i.title === 'Commande #0097 sans réponse');
    assert.equal(noAnswer?.kind, 'order');
    assert.equal(noAnswer?.id, 'ord-no-answer');
    assert.equal(noAnswer?.href, '/dashboard/orders?order=ord-no-answer');
    assert.equal(noAnswer?.ageSeconds, 3600);
    assert.equal(noAnswer?.title, 'Commande #0097 sans réponse');

    const stuck = summary.attention.find((i) => i.title === 'Commande #0098 en attente');
    assert.equal(stuck?.kind, 'order');
    assert.equal(stuck?.ageSeconds, 48 * 3600);
    assert.equal(stuck?.href, '/dashboard/orders?order=ord-pending-1');

    const whatsapp = summary.attention.find((i) => i.kind === 'whatsapp');
    assert.deepEqual(whatsapp, {
      id: 'whatsapp-session',
      kind: 'whatsapp',
      severity: 'danger',
      title: 'Session WhatsApp déconnectée',
      context: 'Numéro : +213555000999',
      ageSeconds: 120,
      href: '/dashboard/settings?tab=whatsapp',
    });

    assert.equal(summary.recentOrders.length, 1);
    assert.equal(summary.recentOrders[0].customerName, 'Karim');
    assert.equal(summary.recentOrders[0].customerPhone, '+213555000222');
    assert.equal('productName' in summary.recentOrders[0], false);
    assert.equal('quantity' in summary.recentOrders[0], false);
    assert.equal(summary.recentOrders[0].items.length, 1);
    assert.equal(summary.recentOrders[0].items[0].productName, 'Casque Bluetooth');

    assert.equal(summary.charts.orderTrend.length, 14);
    const todayPoint = summary.charts.orderTrend[13];
    assert.equal(todayPoint.date, '2026-12-18');
    assert.equal(todayPoint.created, 2);
    assert.equal(todayPoint.confirmed, 1);
    assert.equal(todayPoint.cancelled, 1);
    assert.deepEqual(summary.charts.statusBreakdown, [
      { status: 'PENDING', count: 7 },
      { status: 'CONFIRMED', count: 5 },
      { status: 'SHIPPED', count: 0 },
      { status: 'DELIVERED', count: 0 },
      { status: 'CANCELLED', count: 2 },
    ]);
  });

  it('orders attention by severity then oldest age', () => {
    const summary = buildDashboardSummary(
      makeData({
        escalations: [
          makeEscalation({ id: 'newer', escalatedAt: secondsAgo(60) }),
          makeEscalation({ id: 'older', escalatedAt: secondsAgo(600) }),
        ],
        pendingOrders: [makePendingOrder({ noAnswerAt: secondsAgo(3600) })],
        whatsAppSession: { status: 'connected', phoneNumber: null, updatedAt: secondsAgo(10) },
      }),
      NOW,
    );

    assert.deepEqual(
      summary.attention.map((i) => i.id),
      ['older', 'newer', 'ord-pending-1'],
    );
  });

  it('skips the WhatsApp attention item when the session is connected or ready', () => {
    for (const status of ['connected', 'ready']) {
      const summary = buildDashboardSummary(
        makeData({
          whatsAppSession: { status, phoneNumber: null, updatedAt: secondsAgo(10) },
        }),
        NOW,
      );
      assert.equal(
        summary.attention.some((i) => i.kind === 'whatsapp'),
        false,
      );
    }
  });

  it('warns when there is no WhatsApp session at all', () => {
    const summary = buildDashboardSummary(makeData({ whatsAppSession: null }), NOW);
    const whatsapp = summary.attention.find((i) => i.kind === 'whatsapp');
    assert.equal(whatsapp?.severity, 'warning');
    assert.equal(whatsapp?.title, "WhatsApp n'est pas connecté");
    assert.equal(whatsapp?.ageSeconds, undefined);
  });
});

describe('getDashboardSummary', () => {
  it('scopes every query to the merchant and computes the query windows from now', async () => {
    const calls: Record<string, unknown[]> = {};

    const connectedSession: WhatsAppSessionRow = {
      status: 'connected',
      phoneNumber: null,
      updatedAt: NOW,
    };
    const deps: DashboardDeps = {
      findOpenEscalations: async (merchantId) => {
        calls.findOpenEscalations = [merchantId];
        return [];
      },
      countOpenEscalations: async (merchantId) => {
        calls.countOpenEscalations = [merchantId];
        return 0;
      },
      findPendingOrdersNeedingAttention: async (merchantId, olderThan) => {
        calls.findPendingOrdersNeedingAttention = [merchantId, olderThan];
        return [];
      },
      findRecentOrders: async (merchantId) => {
        calls.findRecentOrders = [merchantId];
        return [];
      },
      countConfirmedSince: async (merchantId, since) => {
        calls.countConfirmedSince = [merchantId, since];
        return 0;
      },
      countPendingOrders: async (merchantId) => {
        calls.countPendingOrders = [merchantId];
        return 0;
      },
      findWhatsAppSession: async (merchantId) => {
        calls.findWhatsAppSession = [merchantId];
        return connectedSession;
      },
      findMessagesSince: async (merchantId, since, take) => {
        calls.findMessagesSince = [merchantId, since, take];
        return [];
      },
      findOrdersSince: async (merchantId, since) => {
        calls.findOrdersSince = [merchantId, since];
        return [];
      },
      countOrdersByStatus: async (merchantId) => {
        calls.countOrdersByStatus = [merchantId];
        return [];
      },
    };

    const summary = await getDashboardSummary('mer-1', deps, NOW);

    assert.equal(summary.charts.orderTrend.length, 14);
    assert.equal(summary.charts.statusBreakdown.length, 5);
    for (const [name] of Object.entries(deps)) {
      assert.equal(calls[name]?.[0], 'mer-1', `${name} must be scoped to the merchant`);
    }
    assert.equal(
      (calls.findOrdersSince[1] as Date).getTime(),
      new Date(2026, 11, 5, 0, 0, 0).getTime(),
    );
    assert.equal(
      (calls.findPendingOrdersNeedingAttention[1] as Date).getTime(),
      NOW.getTime() - 24 * 60 * 60 * 1000,
    );
    assert.equal(
      (calls.countConfirmedSince[1] as Date).getTime(),
      new Date(2026, 11, 18, 0, 0, 0).getTime(),
    );
    assert.equal(
      (calls.findMessagesSince[1] as Date).getTime(),
      NOW.getTime() - 7 * 24 * 60 * 60 * 1000,
    );
    assert.equal(calls.findMessagesSince[2], 5000);
  });
});
