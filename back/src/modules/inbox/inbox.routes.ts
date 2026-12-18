import { raw, Router } from 'express'
import { authenticate } from '../../middlwares/auth.middlware'
import * as controller from './inbox.controller'

const router: Router = Router()

router.get('/', authenticate, controller.listConversations)
router.get('/quick-replies', authenticate, controller.listQuickReplies)
router.post('/quick-replies', authenticate, controller.createQuickReply)
router.patch('/quick-replies/:id', authenticate, controller.updateQuickReply)
router.delete('/quick-replies/:id', authenticate, controller.deleteQuickReply)
router.get('/:id/messages', authenticate, controller.getConversationMessages)
router.post(
  '/:id/messages/image',
  authenticate,
  raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
    limit: '5mb',
  }),
  controller.sendImageMessage,
)
router.post('/:id/messages', authenticate, controller.sendMessage)
router.post('/:id/messages/:messageId/retry', authenticate, controller.retryMessage)
router.post('/:id/takeover', authenticate, controller.takeOver)
router.post('/:id/handback', authenticate, controller.handBack)
router.post('/:id/read', authenticate, controller.markRead)
router.post('/:id/unread', authenticate, controller.markUnread)

export default router
