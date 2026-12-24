import type { Prisma } from '@prisma/client'
import fs from 'fs/promises'
import path from 'path'
import prisma from '../../config/db.config'
import { resolveMediaPath } from '../../lib/uploads'
import { conversationService } from '../whatsapp/conversation.service'
import { openwaService } from '../whatsapp/whatsapp.service'
import { resolveDeliveryTarget } from '../whatsapp/reply.service'
import { handBack } from '../escalations/handBack'
import { enqueueAgentEventJob } from '../../queues/message.queue'
import { inboxEvents } from './inboxEvents'
import {
  IMAGE_PLACEHOLDER,
  InboxMediaError,
  imageCaptionFromContent,
  normalizeImageCaption,
  saveInboxImage,
} from './inbox.media'
import { formatOrderLineName } from '../orders/orderItems'
import { shownOrderNumber } from '../orders/orderNumber'
import {
  buildConversationWhere,
  buildCursorWhere,
  decodeInboxCursor,
  encodeInboxCursor,
  parseInboxFilter,
  serializeContextOrder,
  serializeConversationSummary,
  serializeCustomer,
  serializeMessage,
} from './inbox.helpers'

export class InboxError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function unreadCountFor(
  conversation: { id: string; lastReadMessageAt: Date | null },
): Promise<number> {
  const where: Prisma.MessageWhereInput = {
    conversationId: conversation.id,
    direction: 'IN',
  }
  if (conversation.lastReadMessageAt) {
    where.createdAt = { gt: conversation.lastReadMessageAt }
  }
  return prisma.message.count({ where })
}

export async function listConversations(params: {
  merchantId: string
  filter?: string
  search?: string
  cursor?: string
  limit?: number | string
}) {
  const merchantId = params.merchantId
  const limit = Math.min(Math.max(Number(params.limit) || 25, 1), 100)
  const filter = parseInboxFilter(params.filter)
  const where = buildConversationWhere(merchantId, filter, params.search)
  const decodedCursor = params.cursor ? decodeInboxCursor(params.cursor) : null
  const cursorWhere = decodedCursor ? buildCursorWhere(decodedCursor) : null

  const [rows, total] = await Promise.all([
    prisma.conversation.findMany({
      where: cursorWhere ? { AND: [where, cursorWhere] } : where,
      include: {
        customer: true,
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        currentOrder: { select: { id: true, platformOrderId: true, orderNumber: true, status: true } },
      },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: limit + 1,
    }),
    prisma.conversation.count({ where }),
  ])

  const hasNextPage = rows.length > limit
  if (hasNextPage) rows.pop()

  const data = await Promise.all(
    rows.map(async (conversation) => {
      const unreadCount = await unreadCountFor(conversation)
      const lastMessage = conversation.messages[0]
        ? serializeMessage(conversation.messages[0])
        : null
      return {
        ...serializeConversationSummary(conversation),
        customer: serializeCustomer(conversation.customer),
        currentOrder: conversation.currentOrder && {
          id: conversation.currentOrder.id,
          orderNumber: shownOrderNumber(conversation.currentOrder),
          status: conversation.currentOrder.status,
        },
        lastMessage,
        unreadCount,
      }
    }),
  )

  const lastRow = rows[rows.length - 1]
  const nextCursor =
    hasNextPage && lastRow
      ? encodeInboxCursor(lastRow.lastMessageAt, lastRow.id)
      : null

  return {
    data,
    pagination: {
      total,
      hasNextPage,
      nextCursor,
      prevCursor: null,
    },
  }
}

export async function getConversationDetail(merchantId: string, conversationId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    include: {
      customer: true,
      currentOrder: { include: { items: { orderBy: { position: 'asc' } } } },
      messages: { orderBy: { createdAt: 'asc' } },
    },
  })
  if (!conversation) {
    throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')
  }

  const [recentOrders, currentProduct, unreadCount] = await Promise.all([
    prisma.order.findMany({
      where: { merchantId, customerId: conversation.customerId },
      include: { items: { orderBy: { position: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    conversation.currentProductId
      ? prisma.product.findFirst({
          where: { id: conversation.currentProductId, merchantId },
          select: { id: true, name: true, price: true, currency: true, stockStatus: true },
        })
      : Promise.resolve(null),
    unreadCountFor(conversation),
  ])

  const currentOrder = conversation.currentOrder ?? recentOrders[0] ?? null
  const productsDiscussed = Array.from(
    new Set([
      ...(currentProduct ? [currentProduct.name] : []),
      ...(conversation.currentOrder
        ? conversation.currentOrder.items.map(formatOrderLineName)
        : []),
      ...recentOrders.flatMap((order) => order.items.map(formatOrderLineName)),
    ]),
  )

  const lastMessage = conversation.messages[conversation.messages.length - 1]

  return {
    conversation: {
      ...serializeConversationSummary(conversation),
      customer: serializeCustomer(conversation.customer),
      lastMessage: lastMessage ? serializeMessage(lastMessage) : null,
      unreadCount,
    },
    customer: serializeCustomer(conversation.customer),
    context: {
      currentOrder: currentOrder ? serializeContextOrder(currentOrder) : null,
      recentOrders: recentOrders.map(serializeContextOrder),
      productsDiscussed,
      escalationReason: conversation.escalationReason,
      escalatedAt: conversation.escalatedAt
        ? conversation.escalatedAt.toISOString()
        : null,
      currentProduct,
    },
    messages: conversation.messages.map(serializeMessage),
  }
}

export async function markConversationRead(merchantId: string, conversationId: string) {
  const existing = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    select: { id: true },
  })
  if (!existing) throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')

  const now = new Date()
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { lastReadMessageAt: now },
  })
  inboxEvents.emitConversation({ merchantId, conversationId })
  return { id: conversationId, lastReadMessageAt: now.toISOString() }
}

export async function markConversationUnread(merchantId: string, conversationId: string) {
  const existing = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    select: { id: true },
  })
  if (!existing) throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')

  const lastInbound = await prisma.message.findFirst({
    where: { conversationId, direction: 'IN' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  const lastReadMessageAt = lastInbound
    ? new Date(lastInbound.createdAt.getTime() - 1)
    : null
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { lastReadMessageAt },
  })
  inboxEvents.emitConversation({ merchantId, conversationId })
  return {
    id: conversationId,
    lastReadMessageAt: lastReadMessageAt ? lastReadMessageAt.toISOString() : null,
  }
}

export async function takeOverConversation(merchantId: string, conversationId: string) {
  const result = await prisma.conversation.updateMany({
    where: { id: conversationId, merchantId },
    data: { takenOverByHuman: true, status: 'ACTIVE' },
  })
  if (result.count === 0) {
    throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')
  }
  inboxEvents.emitConversation({ merchantId, conversationId })
  return {
    id: conversationId,
    owner: 'HUMAN' as const,
    takenOverByHuman: true,
    status: 'ACTIVE' as const,
  }
}

export async function handBackConversation(merchantId: string, conversationId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    select: { id: true, takenOverByHuman: true },
  })
  if (!conversation) {
    throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')
  }
  if (!conversation.takenOverByHuman) {
    return {
      id: conversationId,
      owner: 'AI' as const,
      takenOverByHuman: false,
      status: 'ACTIVE' as const,
    }
  }

  await handBack(conversationId, {
    release: async (id) => {
      const { count } = await prisma.conversation.updateMany({
        where: { id, merchantId, takenOverByHuman: true },
        data: {
          takenOverByHuman: false,
          status: 'ACTIVE',
          escalatedAt: null,
          escalationReason: null,
          followUpPlannedAt: null,
        },
      })
      return count === 1
    },
    sendHandback: (id) => enqueueAgentEventJob({ conversationId: id, trigger: 'TRIGGER_HANDBACK' }),
  })
  inboxEvents.emitConversation({ merchantId, conversationId })

  return {
    id: conversationId,
    owner: 'AI' as const,
    takenOverByHuman: false,
    status: 'ACTIVE' as const,
  }
}

async function requireConnectedSession(merchantId: string) {
  const waSession = await prisma.whatsAppSession.findUnique({ where: { merchantId } })
  if (
    !waSession ||
    (waSession.status !== 'connected' && waSession.status !== 'ready')
  ) {
    throw new InboxError(409, 'WHATSAPP_DISCONNECTED', 'WhatsApp is disconnected')
  }
  return waSession
}

async function deliverMerchantMessage(input: {
  merchantId: string
  conversationId: string
  sessionId: string
  target: string
  message: {
    id: string
    content: string
    contentType: string
    mediaUrl: string | null
    mimeType: string | null
    filePath: string | null
  }
}) {
  try {
    let messageId: string
    if (input.message.contentType === 'image') {
      const source = input.message.filePath || input.message.mediaUrl
      if (!source) throw new Error('Image file is missing')
      const fullPath = resolveMediaPath(source)
      const buffer = await fs.readFile(fullPath)
      const caption = imageCaptionFromContent(input.message.content)
      const result = await openwaService.sendImage(input.sessionId, input.target, {
        base64: buffer.toString('base64'),
        mimetype: input.message.mimeType || 'image/png',
        filename: path.basename(fullPath),
        ...(caption ? { caption } : {}),
      })
      messageId = result.messageId
    } else {
      const result = await openwaService.sendText(
        input.sessionId,
        input.target,
        input.message.content,
      )
      messageId = result.messageId
    }
    const updated = await prisma.message.update({
      where: { id: input.message.id },
      data: {
        deliveryStatus: 'sent',
        deliveryError: null,
        whatsappMessageId: messageId,
      },
    })
    inboxEvents.emitMessage({
      merchantId: input.merchantId,
      conversationId: input.conversationId,
      messageId: updated.id,
    })
    return updated
  } catch (err) {
    const updated = await prisma.message.update({
      where: { id: input.message.id },
      data: {
        deliveryStatus: 'failed',
        deliveryError: (err instanceof Error ? err.message : String(err)).slice(0, 500),
      },
    })
    inboxEvents.emitMessage({
      merchantId: input.merchantId,
      conversationId: input.conversationId,
      messageId: updated.id,
    })
    return updated
  }
}

export async function sendMerchantMessage(
  merchantId: string,
  conversationId: string,
  rawText: unknown,
) {
  const text = typeof rawText === 'string' ? rawText.trim() : ''
  if (!text) throw new InboxError(400, 'INVALID_TEXT', 'Message text is required')
  if (text.length > 4096) {
    throw new InboxError(400, 'INVALID_TEXT', 'Message text is too long')
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    include: { customer: true },
  })
  if (!conversation) throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')
  if (!conversation.takenOverByHuman) {
    throw new InboxError(
      409,
      'NOT_TAKEN_OVER',
      'Take over the conversation before replying',
    )
  }

  const waSession = await requireConnectedSession(merchantId)
  const target = resolveDeliveryTarget(conversation.customer) ?? (conversation.customerPhone || null)
  if (!target) throw new InboxError(400, 'NO_TARGET', 'Customer has no WhatsApp number')

  const created = await conversationService.addMessage(conversation.id, 'agent', text, {
    direction: 'OUT',
    sender: 'MERCHANT',
    contentType: 'text',
    deliveryStatus: 'queued',
  })
  const delivered = await deliverMerchantMessage({
    merchantId,
    conversationId,
    sessionId: waSession.sessionId,
    target,
    message: {
      id: created.id,
      content: created.content,
      contentType: created.contentType,
      mediaUrl: created.mediaUrl,
      mimeType: created.mimeType,
      filePath: created.filePath,
    },
  })
  return { message: serializeMessage(delivered) }
}

export async function sendMerchantImage(
  merchantId: string,
  conversationId: string,
  buffer: Buffer,
  rawCaption: unknown,
) {
  let caption: string
  try {
    caption = normalizeImageCaption(rawCaption)
  } catch (err) {
    if (err instanceof InboxMediaError) throw new InboxError(400, 'INVALID_IMAGE', err.message)
    throw err
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    include: { customer: true },
  })
  if (!conversation) throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')
  if (!conversation.takenOverByHuman) {
    throw new InboxError(409, 'NOT_TAKEN_OVER', 'Take over the conversation before replying')
  }

  const waSession = await requireConnectedSession(merchantId)
  const target = resolveDeliveryTarget(conversation.customer) ?? (conversation.customerPhone || null)
  if (!target) throw new InboxError(400, 'NO_TARGET', 'Customer has no WhatsApp number')

  let stored: Awaited<ReturnType<typeof saveInboxImage>>
  try {
    stored = await saveInboxImage(buffer)
  } catch (err) {
    if (err instanceof InboxMediaError) throw new InboxError(400, 'INVALID_IMAGE', err.message)
    throw err
  }

  const content = caption || IMAGE_PLACEHOLDER
  const created = await conversationService.addMessage(conversation.id, 'agent', content, {
    direction: 'OUT',
    sender: 'MERCHANT',
    contentType: 'image',
    mediaUrl: stored.mediaUrl,
    mimeType: stored.mimeType,
    filePath: stored.filePath,
    messageType: 'image',
    deliveryStatus: 'queued',
  })
  const delivered = await deliverMerchantMessage({
    merchantId,
    conversationId,
    sessionId: waSession.sessionId,
    target,
    message: {
      id: created.id,
      content: created.content,
      contentType: created.contentType,
      mediaUrl: created.mediaUrl,
      mimeType: created.mimeType,
      filePath: created.filePath,
    },
  })
  return { message: serializeMessage(delivered) }
}

export async function retryConversationMessage(
  merchantId: string,
  conversationId: string,
  messageId: string,
) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, merchantId },
    include: { customer: true },
  })
  if (!conversation) throw new InboxError(404, 'NOT_FOUND', 'Conversation not found')

  const message = await prisma.message.findFirst({
    where: { id: messageId, conversationId },
  })
  if (!message) throw new InboxError(404, 'NOT_FOUND', 'Message not found')
  if (message.deliveryStatus === 'sent') {
    return { message: serializeMessage(message) }
  }
  if (message.direction !== 'OUT' || message.sender !== 'MERCHANT') {
    throw new InboxError(400, 'NOT_RETRYABLE', 'Only failed merchant messages can be retried')
  }

  const waSession = await requireConnectedSession(merchantId)
  const target = resolveDeliveryTarget(conversation.customer) ?? (conversation.customerPhone || null)
  if (!target) throw new InboxError(400, 'NO_TARGET', 'Customer has no WhatsApp number')

  await prisma.message.update({
    where: { id: message.id },
    data: { deliveryStatus: 'queued', deliveryError: null },
  })
  const delivered = await deliverMerchantMessage({
    merchantId,
    conversationId,
    sessionId: waSession.sessionId,
    target,
    message: {
      id: message.id,
      content: message.content,
      contentType: message.contentType,
      mediaUrl: message.mediaUrl,
      mimeType: message.mimeType,
      filePath: message.filePath,
    },
  })
  return { message: serializeMessage(delivered) }
}
