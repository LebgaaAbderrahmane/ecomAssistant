import type { QuickReply } from '@prisma/client'
import prisma from '../../config/db.config'
import {
  MAX_QUICK_REPLIES,
  QuickReplyError,
  defaultQuickReplies,
  normalizeQuickReplyText,
} from './quickReplies.helpers'

export function serializeQuickReply(reply: QuickReply) {
  return {
    id: reply.id,
    text: reply.text,
    createdAt: reply.createdAt.toISOString(),
    updatedAt: reply.updatedAt.toISOString(),
  }
}

export async function seedDefaultQuickReplies(merchantId: string, language?: string | null) {
  const existing = await prisma.quickReply.count({ where: { merchantId } })
  if (existing > 0) return
  await prisma.quickReply.createMany({
    data: defaultQuickReplies(language).map((text) => ({ merchantId, text })),
  })
}

export async function listQuickReplies(merchantId: string) {
  const rows = await prisma.quickReply.findMany({
    where: { merchantId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map(serializeQuickReply)
}

export async function createQuickReply(merchantId: string, rawText: unknown) {
  const text = normalizeQuickReplyText(rawText)
  const count = await prisma.quickReply.count({ where: { merchantId } })
  if (count >= MAX_QUICK_REPLIES) {
    throw new QuickReplyError(
      'QUICK_REPLY_LIMIT',
      `You can save up to ${MAX_QUICK_REPLIES} quick replies`,
    )
  }
  const row = await prisma.quickReply.create({ data: { merchantId, text } })
  return serializeQuickReply(row)
}

export async function updateQuickReply(merchantId: string, id: string, rawText: unknown) {
  const text = normalizeQuickReplyText(rawText)
  const existing = await prisma.quickReply.findFirst({ where: { id, merchantId } })
  if (!existing) throw new QuickReplyError('NOT_FOUND', 'Quick reply not found')
  const row = await prisma.quickReply.update({ where: { id: existing.id }, data: { text } })
  return serializeQuickReply(row)
}

export async function deleteQuickReply(merchantId: string, id: string) {
  const result = await prisma.quickReply.deleteMany({ where: { id, merchantId } })
  if (result.count === 0) throw new QuickReplyError('NOT_FOUND', 'Quick reply not found')
  return { id }
}
