import { Response } from 'express';
import { AuthenticatedRequest } from '../../middlwares/auth.middlware';
import { getDashboardSummary } from './dashboard.service';

export const summary = async (req: AuthenticatedRequest, res: Response) => {
  try {
    const merchantId = req.merchant!.merchantId;
    const result = await getDashboardSummary(merchantId);
    return res.status(200).json(result);
  } catch (err: any) {
    console.error('[Dashboard] summary error:', err.message || err);
    return res.status(500).json({ message: err.message || 'Internal server error' });
  }
};
