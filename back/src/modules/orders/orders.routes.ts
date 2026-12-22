// src/modules/order/order.routes.ts
import express,{ Router } from 'express';
import * as controller from './orders.controller';
import { authenticate } from '../../middlwares/auth.middlware';
import { asyncHandler } from '../../lib/asyncHandler';
import { devOnly } from '../../middlwares/devOnly';
import { validate } from '../../middlwares/validation.middleware';
import { getOrdersSchema } from '../../validators/order.validator';
import { FakeOrderSchema } from '../../validators/order.validator';

const router: Router = express.Router();

router.get('/', authenticate, validate(getOrdersSchema), asyncHandler(controller.listOrders));
router.get('/ids', authenticate, asyncHandler(controller.getOrderIds));
router.get('/:id', authenticate, controller.getOneOrder);
router.post('/simulate-order', devOnly, validate(FakeOrderSchema), controller.postFakeOrder);
router.patch('/bulk-status', authenticate, asyncHandler(controller.patchBulkStatus));
router.patch('/bulk-hold', authenticate, asyncHandler(controller.patchBulkHold));
router.patch('/bulk-tracking', authenticate, asyncHandler(controller.patchBulkTracking));

export default router;