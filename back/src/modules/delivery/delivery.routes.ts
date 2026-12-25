import { Router } from 'express'
import { authenticate } from '../../middlwares/auth.middlware.js'
import { asyncHandler } from '../../lib/asyncHandler.js'
import { webhookLimiter } from '../../middlwares/rateLimiter.js'
import * as controller from './delivery.controller.js'

const router: Router = Router()

router.get('/status', authenticate, asyncHandler(controller.getStatus))
router.get('/providers', authenticate, asyncHandler(controller.getProviders))
router.get('/config', authenticate, asyncHandler(controller.getConfig))
router.get('/wilaya-costs', authenticate, controller.getWilayaCosts)
router.put('/wilaya-costs', authenticate, controller.updateWilayaCosts)
router.post('/connect', authenticate, controller.connectProvider)
router.post('/disconnect', authenticate, asyncHandler(controller.disconnectProvider))
router.post('/ship-order/:orderId', authenticate, controller.shipOrder)
router.get('/tracking/:trackingNumber', authenticate, controller.getTracking)
router.post('/webhook/:provider', webhookLimiter, controller.handleWebhook)

export default router
