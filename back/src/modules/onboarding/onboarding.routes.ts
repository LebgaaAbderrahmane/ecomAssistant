import { Router } from "express";
import { authenticate } from "../../middlwares/auth.middlware";
import { asyncHandler } from "../../lib/asyncHandler";
import * as controller from "./onboarding.controller";

const router: Router = Router();

router.get("/status", authenticate, asyncHandler(controller.getStatus));

export default router;
