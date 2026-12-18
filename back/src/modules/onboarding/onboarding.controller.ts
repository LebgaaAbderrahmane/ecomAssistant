import { Response } from "express";
import { AuthenticatedRequest } from "../../middlwares/auth.middlware";
import { getOnboardingStatus } from "./onboarding.service";

export async function getStatus(req: AuthenticatedRequest, res: Response) {
  const merchantId = req.merchant!.merchantId;
  const status = await getOnboardingStatus(merchantId);
  res.json(status);
}
