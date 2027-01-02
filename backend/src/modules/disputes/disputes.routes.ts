import { Router } from "express";
import { authenticate, authorize, rejectIfBanned } from "../../middlewares/auth.middleware";
import { t2Limiters } from "../../middlewares/rateLimit";
import { 
  openDisputeController, 
  resolveDisputeController, 
  escalateDisputeController,
  manualFreezeController,
  activeFreezesController,
  releaseFreezeController
} from "./disputes.controller";
import { idempotency } from "../../middlewares/idempotency";
import { adminRateLimit } from "../../middlewares/adminRateLimit";

const router = Router();

router.post("/open", authenticate, authorize("CLIENT"), rejectIfBanned("CLIENT"), ...t2Limiters, idempotency, openDisputeController);
router.post("/escalate", authenticate, rejectIfBanned(), ...t2Limiters, idempotency, escalateDisputeController);

// Admin only routes
router.post("/resolve", authenticate, authorize("ADMIN"), adminRateLimit, ...t2Limiters, idempotency, resolveDisputeController);
router.post("/manual-freeze", authenticate, authorize("ADMIN"), adminRateLimit, ...t2Limiters, idempotency, manualFreezeController);
router.get("/freezes", authenticate, authorize("ADMIN"), adminRateLimit, activeFreezesController);
router.post("/release-freeze", authenticate, authorize("ADMIN"), adminRateLimit, ...t2Limiters, idempotency, releaseFreezeController);

export default router;
