import { Response } from 'express'
import { AuthenticatedRequest } from '../../middlwares/auth.middlware'
import * as inboxService from './inbox.service'
import { InboxError } from './inbox.service'
import * as quickReplyService from './quickReplies.service'

function respondError(res: Response, err: unknown) {
  if (err instanceof InboxError) {
    return res.status(err.status).json({ code: err.code, message: err.message })
  }
  if (err && typeof err === 'object' && 'status' in err && 'code' in err) {
    const appError = err as { status?: number; code?: string; message?: string }
    return res.status(appError.status ?? 400).json({
      code: appError.code ?? 'BAD_REQUEST',
      message: appError.message ?? 'Request failed',
    })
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


export async function listQuickReplies(req: AuthenticatedRequest, res: Response) {
  try {
    return res.json(await quickReplyService.listQuickReplies(req.merchant!.merchantId))
  } catch (err) {
    return respondError(res, err)
  }
}

export async function createQuickReply(req: AuthenticatedRequest, res: Response) {
  try {
    const reply = await quickReplyService.createQuickReply(
      req.merchant!.merchantId,
      req.body?.text,
    )
    return res.status(201).json(reply)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function updateQuickReply(req: AuthenticatedRequest, res: Response) {
  try {
    const reply = await quickReplyService.updateQuickReply(
      req.merchant!.merchantId,
      req.params.id,
      req.body?.text,
    )
    return res.json(reply)
  } catch (err) {
    return respondError(res, err)
  }
}

export async function deleteQuickReply(req: AuthenticatedRequest, res: Response) {
  try {
    return res.json(
      await quickReplyService.deleteQuickReply(req.merchant!.merchantId, req.params.id),
    )
  } catch (err) {
    return respondError(res, err)
  }
}

export async function sendImageMessage(req: AuthenticatedRequest, res: Response) {
  try {
    const header = req.headers['x-caption']
    let caption = ''
    if (typeof header === 'string' && header) {
      try {
        caption = decodeURIComponent(header)
      } catch {
        throw new InboxError(400, 'INVALID_IMAGE', 'Caption header is invalid')
      }
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
    const result = await inboxService.sendMerchantImage(
      req.merchant!.merchantId,
      req.params.id,
      buffer,
      caption,
    )
    return res.status(201).json(result)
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
