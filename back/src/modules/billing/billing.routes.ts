import express, { Router } from 'express';
import * as controller from './billing.controller';
import { authenticate } from '../../middlwares/auth.middlware';
import { validate } from '../../middlwares/validation.middleware';
import { BillingSchema } from '../../validators/billing.validator';

const router: Router = express.Router();

router.get('/summary', authenticate, controller.summary);
router.post('/webhook', controller.webhook);
router.get('/payment/success', controller.paymentSuccess);
router.get('/payment/failure', controller.paymentFailure);
router.post('/checkout', authenticate, validate(BillingSchema), controller.createCheckout);
router.post('/cancel', authenticate, controller.cancel);
router.post('/reactivate', authenticate, controller.reactivate);

export default router;
