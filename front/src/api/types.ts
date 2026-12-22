export interface Pagination {
  total?: number
  hasNextPage: boolean
  hasPrevPage?: boolean
  nextCursor: string | null
  prevCursor?: string | null
}

export interface ListResponse<T> {
  data: T[]
  pagination: Pagination
}

export interface OrderItem {
  id: string
  orderId: string
  productId: string
  productName: string
  variantId: string | null
  optionLabel: string
  quantity: number
  unitPrice: number
  position: number
}

export interface Order {
  id: string
  platformOrderId: string
  customerName: string
  customerPhone: string
  customer: { id: string; name: string | null; phone: string }
  wilaya: string
  commune: string | null
  address: string
  items?: OrderItem[]
  productName: string
  quantity: number
  totalAmount: number
  currency: string
  deliveryCost: number
  status: OrderStatus
  trackingNumber: string | null
  deliveryProvider: string | null
  noAnswerAt?: string | null
  conversation: { takenOverByHuman: boolean } | null
  createdAt: string
  updatedAt: string
}

export type OrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'SHIPPED'
  | 'DELIVERED'

export interface Customer {
  id: string
  name: string | null
  phone: string
  blocked: boolean
  createdAt: string
  _count: { orders: number }
  confirmedOrders: number
  cancelledOrders: number
}

export interface Product {
  id: string
  platformProductId: string
  name: string
  description: string
  price: number
  currency: string
  images: string[]
  variants: Array<{ sku?: string; inventory_quantity?: number; [key: string]: unknown }>
  stockStatus: string
  category: string | null
  agentEnabled: boolean
  shopDomain: string | null
  createdAt: string
}

export interface Escalation {
  id: string
  status: string
  escalatedAt: string
  takenOverByHuman: boolean
  customerPhone: string
  customer: { id: string; name: string | null; phone: string }
  messages: { content: string; createdAt: string }[]
}

export interface NotificationItem {
  id: string
  type: string
  title: string
  message: string
  link: string | null
  read: boolean
  createdAt: string
}

export interface AgentConfig {
  isActive?: boolean
  defaultLanguage?: string
  tone?: string
  followUpsEnabled?: boolean
  followUpDelays?: number[]
  maxFollowUps?: number
  escalationThreshold?: number
  templates?: Record<string, string>
}

export interface StoreStatus {
  connected: boolean
  source?: string
  storeName?: string
  storeUrl?: string
}

export interface WhatsAppSessionStatus {
  status: string
  phoneNumber: string | null
  hasSession?: boolean
}

export interface WhatsAppQrResponse {
  qrBase64?: string
  connected?: boolean
  pending?: boolean
  status?: string
}

export type OnboardingNextStep = 'store' | 'whatsapp' | 'agent' | 'activate'

export interface OnboardingStatus {
  steps: {
    store: { done: boolean }
    whatsapp: { done: boolean; status: string; hasSession: boolean }
    agent: { done: boolean; isActive: boolean }
    catalog: { done: boolean; productsCount: number }
  }
  nextStep: OnboardingNextStep
  complete: boolean
}

export interface DeliveryStatus {
  connected: boolean
  provider: string | null
}

export interface DashboardAttentionItem {
  id: string
  kind: string
  severity: 'danger' | 'warning' | 'info'
  title: string
  context?: string
  ageSeconds?: number
  href: string
}

export interface DashboardOrderTrendPoint {
  date: string
  created: number
  confirmed: number
  cancelled: number
}

export interface DashboardStatusCount {
  status: OrderStatus
  count: number
}

export interface DashboardSummary {
  attention: DashboardAttentionItem[]
  pulse: {
    confirmedToday: number | null
    waitingOnCustomer: number | null
    escalations: number | null
    medianResponseSeconds: number | null
  }
  charts: {
    orderTrend: DashboardOrderTrendPoint[]
    statusBreakdown: DashboardStatusCount[]
  }
  recentOrders: Order[]
}

export interface BulkMutationResult {
  count: number
}

export interface DeliveryProviderInfo {
  key: string
  connected: boolean
  available: boolean
}

export interface InboxCustomer {
  id: string
  name: string | null
  phone: string
  blocked: boolean
  wilaya: string | null
  commune: string | null
  language: string | null
  createdAt: string
}

export interface InboxMessage {
  id: string
  conversationId: string
  content: string
  text: string
  contentType: string
  messageType: string
  mediaUrl: string | null
  mimeType: string | null
  direction: 'IN' | 'OUT'
  sender: 'CUSTOMER' | 'AI' | 'MERCHANT'
  role: string
  deliveryStatus: 'queued' | 'sent' | 'failed' | null
  deliveryError: string | null
  whatsappMessageId: string | null
  createdAt: string
}

export interface InboxOrderContext {
  id: string
  platformOrderId: string
  productName: string
  quantity: number
  totalAmount: number
  currency: string
  deliveryCost: number
  status: OrderStatus
  wilaya: string
  commune: string
  address: string | null
  trackingNumber: string | null
  createdAt: string
}

export interface ConversationSummary {
  id: string
  status: 'ACTIVE' | 'RESOLVED'
  owner: 'AI' | 'HUMAN'
  takenOverByHuman: boolean
  escalatedAt: string | null
  escalationReason: string | null
  lastMessageAt: string | null
  lastReadMessageAt: string | null
  currentOrderId: string | null
  createdAt: string
  customer: InboxCustomer
  currentOrder?: { id: string; platformOrderId: string; status: OrderStatus } | null
  lastMessage: InboxMessage | null
  unreadCount: number
}

export interface ConversationContext {
  currentOrder: InboxOrderContext | null
  recentOrders: InboxOrderContext[]
  productsDiscussed: string[]
  escalationReason: string | null
  escalatedAt: string | null
  currentProduct: {
    id: string
    name: string
    price: number
    currency: string
    stockStatus: string
  } | null
}

export interface ConversationDetail {
  conversation: ConversationSummary
  customer: InboxCustomer
  context: ConversationContext
  messages: InboxMessage[]
}

export interface BillingPlan {
  key: string
  name: string
  amount: number
  currency: string
  interval: 'monthly' | string
  recommended: boolean
  limits: {
    ordersPerMonth: number | null
    conversationsPerMonth: number | null
  }
  features: string[]
}

export type BillingStatus = 'trialing' | 'active' | 'past_due' | 'expired' | 'canceled'

export interface BillingSummary {
  plans: BillingPlan[]
  subscription: {
    status: BillingStatus
    planKey: string | null
    planName: string | null
    pendingPlanKey: string | null
    trialEndsAt: string
    trialDaysLeft: number
    currentPeriodStart: string | null
    currentPeriodEnd: string | null
    cancelAtPeriodEnd: boolean
  }
  usage: {
    periodStart: string
    periodEnd: string
    orders: number
    conversations: number
    messages: number
    limits: {
      ordersPerMonth: number | null
      conversationsPerMonth: number | null
    } | null
  }
  invoices: Array<{
    id: string
    number: string
    planKey: string
    planName: string
    amount: number
    currency: string
    status: string
    issuedAt: string
    paidAt: string | null
  }>
}

export interface QuickReply {
  id: string
  text: string
  createdAt: string
  updatedAt: string
}
