import express, {Router} from "express"
import {authenticate} from "../../../middlwares/auth.middlware"
import { asyncHandler } from "../../../lib/asyncHandler"
import * as controller from "./shopify.controller"
import { validate } from "../../../middlwares/validation.middleware";
import { shopifyAuthSchema } from "../../../validators/shopify.validator"


const router:Router = express.Router();

router.get("/authenticate",authenticate, validate(shopifyAuthSchema,"query"), controller.authenticateShopify)
router.get("/callback", asyncHandler(controller.callBack)); // called by shopify
router.post("/webhooks/orders", controller.handleOrderWebhook); // called by shopify 
router.post("/webhooks/products", controller.handleProductWebhook); // called by shopify
router.post("/disconnect", authenticate, controller.disconnect);
router.get('/sync-orders', authenticate, controller.syncOrders);
router.get('/sync-all', authenticate, controller.syncStore);
router.post('/sync-products', authenticate, controller.syncProducts);

router.get("/shop-info", authenticate, controller.getShopInfo);
router.get("/webhooks", authenticate, controller.listWebhooks);
router.post("/re-register-webhooks", authenticate, controller.reRegisterWebhooks);
router.get("/store-settings", authenticate, controller.getStoreSettings);
router.patch("/store-settings", authenticate, asyncHandler(controller.updateStoreSettings));

export default router;