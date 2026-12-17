import { Router } from "express";
import * as controller from "./agent-config.controller";
import { authenticate } from "../../middlwares/auth.middlware";
import { validate } from "../../middlwares/validation.middleware";
import { followUpSettingsSchema } from "@ecomassistant/shared";

const router: Router = Router();

router.get("/", authenticate, controller.getConfig);
// passthrough: the other settings in the body are not checked here and must survive.
router.put("/", authenticate, validate(followUpSettingsSchema.partial().passthrough()), controller.saveConfig);
router.post("/activate", authenticate, controller.activate);

export default router;
