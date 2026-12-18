import { Router } from 'express';
import { authenticate } from '../../middlwares/auth.middlware';
import * as controller from './dashboard.controller';

const router: Router = Router();

router.get('/summary', authenticate, controller.summary);

export default router;
