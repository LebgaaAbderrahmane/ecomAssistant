import { Router } from "express";
import { authenticate } from "../../middlwares/auth.middlware";
import * as controller from "./onboarding.controller";

const router: Router = Router();

router.get("/status", authenticate, controller.getStatus);

export default router;
