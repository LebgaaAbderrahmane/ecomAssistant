import { Response } from 'express'
import { AuthenticatedRequest } from '../../middlwares/auth.middlware'
import * as inboxService from './inbox.service'
import { InboxError } from './inbox.service'

function respondError(res: Response, err: unknown) {
  if (err instanceof InboxError) {
    return res.status(err.status).json({ code: err.code, message: err.message })
  }
  console.error('[Inbox] error:', err instanceof Error ? err.message : err)
  return res.status(500).json({ message: 'Internal server error' })
}

export async function listConversations(req: AuthenticatedRequest, res: Response) {
  try {
    const { cursor, limit, filter, search } = req.query as {
      cursor?: string
      limit?: string
      filter?: string
      search?: string
    }
    const result = await inboxService.listConversations({
      merchantId: req.merchant!.merchantId,
      cursor,
      limit,
      filter,
      search,
    })
    return res.status(200).json(result)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function getConversationMessages(req: AuthenticatedRequest, res: Response) {
  try {
    const detail = await inboxService.getConversationDetail(
      req.merchant!.merchantId,
      req.params.id,
    )
    return res.status(200).json(detail)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function sendMessage(req: AuthenticatedRequest, res: Response) {
  try {
    const result = await inboxService.sendMerchantMessage(
      req.merchant!.merchantId,
      req.params.id,
      req.body?.text,
    )
    return res.status(201).json(result)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function retryMessage(req: AuthenticatedRequest, res: Response) {
  try {
    const result = await inboxService.retryConversationMessage(
      req.merchant!.merchantId,
      req.params.id,
      req.params.messageId,
    )
    return res.status(200).json(result)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function takeOver(req: AuthenticatedRequest, res: Response) {
  try {
    const conversation = await inboxService.takeOverConversation(
      req.merchant!.merchantId,
      req.params.id,
    )
    return res.status(200).json({ conversation })
  } catch (err) {
    return respondError(res, err)
  }
}

export async function handBack(req: AuthenticatedRequest, res: Response) {
  try {
    const conversation = await inboxService.handBackConversation(
      req.merchant!.merchantId,
      req.params.id,
    )
    return res.status(200).json({ conversation })
  } catch (err) {
    return respondError(res, err)
  }
}

export async function markRead(req: AuthenticatedRequest, res: Response) {
  try {
    const result = await inboxService.markConversationRead(
      req.merchant!.merchantId,
      req.params.id,
    )
    return res.status(200).json(result)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function markUnread(req: AuthenticatedRequest, res: Response) {
  try {
    const result = await inboxService.markConversationUnread(
      req.merchant!.merchantId,
      req.params.id,
    )
    return res.status(200).json(result)
  } catch (err) {
    return respondError(res, err)
  }
}
