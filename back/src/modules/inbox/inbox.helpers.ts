import type { Conversation, Customer, Message, Order, OrderItem, Prisma } from '@prisma/client'
import { orderSummaryName, totalOrderQuantity } from '../orders/orderItems'

export type InboxFilter = 'all' | 'needs_human' | 'escalated' | 'mine'

export function parseInboxFilter(raw?: string): InboxFilter {
  if (raw === 'needs_human' || raw === 'escalated' || raw === 'mine') return raw
  return 'all'
}

export function buildConversationWhere(
  merchantId: string,
  filter: InboxFilter,
  search?: string,
): Prisma.ConversationWhereInput {
  const conditions: Prisma.ConversationWhereInput[] = [{ merchantId }]

  if (filter === 'needs_human') {
    conditions.push({ escalatedAt: { not: null }, status: { not: 'RESOLVED' } })
  }
  if (filter === 'escalated') {
    conditions.push({ escalatedAt: { not: null } })
  }
  if (filter === 'mine') {
    conditions.push({ takenOverByHuman: true })
  }
  if (search?.trim()) {
    const query = search.trim()
    conditions.push({
      OR: [
        { customer: { name: { contains: query, mode: 'insensitive' } } },
        { customer: { phone: { contains: query } } },
        { messages: { some: { content: { contains: query, mode: 'insensitive' } } } },
      ],
    })
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions }
}

export function encodeInboxCursor(lastMessageAt: Date | null, id: string): string {
  return Buffer.from(
    JSON.stringify({ lastMessageAt: lastMessageAt ? lastMessageAt.toISOString() : null, id }),
  ).toString('base64url')
}

export function decodeInboxCursor(
  cursor: string,
): { lastMessageAt: Date | null; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >
    if (typeof parsed.id !== 'string' || !parsed.id) return null
    if (parsed.lastMessageAt === null) return { lastMessageAt: null, id: parsed.id }
    if (typeof parsed.lastMessageAt !== 'string') return null
    const lastMessageAt = new Date(parsed.lastMessageAt)
    if (Number.isNaN(lastMessageAt.getTime())) return null
    return { lastMessageAt, id: parsed.id }
  } catch {
    return null
  }
}

export function buildCursorWhere(cursor: {
  lastMessageAt: Date | null
  id: string
}): Prisma.ConversationWhereInput {
  if (!cursor.lastMessageAt) {
    return { AND: [{ lastMessageAt: null }, { id: { lt: cursor.id } }] }
  }
  return {
    OR: [
      { lastMessageAt: { lt: cursor.lastMessageAt } },
      { lastMessageAt: { equals: cursor.lastMessageAt }, id: { lt: cursor.id } },
      { lastMessageAt: null },
    ],
  }
}

export function serializeMessage(message: Message) {
  const content = message.content || message.text
  return {
    id: message.id,
    conversationId: message.conversationId,
    content,
    text: content,
    contentType: message.contentType,
    messageType: message.messageType,
    mediaUrl: message.mediaUrl,
    mimeType: message.mimeType,
    direction: message.direction,
    sender: message.sender,
    role: message.role,
    deliveryStatus:
      message.direction === 'OUT' ? (message.deliveryStatus ?? 'sent') : null,
    deliveryError: message.deliveryError ?? null,
    whatsappMessageId: message.whatsappMessageId,
    createdAt: message.createdAt.toISOString(),
  }
}

export type SerializedInboxMessage = ReturnType<typeof serializeMessage>

export function serializeCustomer(customer: Customer) {
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone ?? '',
    blocked: customer.blocked,
    wilaya: customer.wilaya,
    commune: customer.commune,
    language: customer.language,
    createdAt: customer.createdAt.toISOString(),
  }
}

export function serializeContextOrder(order: Order & { items: OrderItem[] }) {
  return {
    id: order.id,
    platformOrderId: order.platformOrderId,
    productName: orderSummaryName(order.items),
    quantity: totalOrderQuantity(order.items),
    items: order.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      variantId: item.variantId,
      optionLabel: item.optionLabel,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      position: item.position,
    })),
    totalAmount: order.totalAmount,
    currency: order.currency,
    deliveryCost: order.deliveryCost,
    status: order.status,
    wilaya: order.wilaya,
    commune: order.commune,
    address: order.address,
    trackingNumber: order.trackingNumber,
    createdAt: order.createdAt.toISOString(),
  }
}

export function serializeConversationSummary(conversation: Conversation) {
  return {
    id: conversation.id,
    status: conversation.status,
    owner: conversation.takenOverByHuman ? 'HUMAN' : 'AI',
    takenOverByHuman: conversation.takenOverByHuman,
    escalatedAt: conversation.escalatedAt ? conversation.escalatedAt.toISOString() : null,
    escalationReason: conversation.escalationReason,
    lastMessageAt: conversation.lastMessageAt
      ? conversation.lastMessageAt.toISOString()
      : null,
    lastReadMessageAt: conversation.lastReadMessageAt
      ? conversation.lastReadMessageAt.toISOString()
      : null,
    currentOrderId: conversation.currentOrderId,
    createdAt: conversation.createdAt.toISOString(),
  }
}
