import { Router } from "express";
import {
  authenticate,
  authorize,
} from "../../middlewares/auth.middleware";
import {
  banUserController,
  getAdminStatsController,
  getAllBansController,
  getAllConversationsController,
  getConversationMessagesController,
  getPendingVerificationsController,
  lookupUserController,
  unbanUserController,
  updateVerificationController,
  impersonateUserController,
  updateProfileByAdminController,
  getAllProjectsController,
  updateProjectStatusController,
  getAllReviewsController,
  deleteReviewController,
  getSettingsController,
  updateSettingsController,
  getAllPaymentsController,
  overridePaymentController,
  getAnalyticsController,
  getEscrowOverviewController,
  getActiveDisputesController,
  getSystemHealthController,
  getSystemLogsController,
  getSupportTicketsController,
  updateSupportTicketController,
  getWithdrawalRequestsController,
  updateWithdrawalRequestStatusController,
  getWithdrawalAuditTrailController,
  adminCancelWithdrawalController,
  adminResolveWithdrawalController,
  adminReconcilePayoutsController,
  getPayoutStatsController,
  adminRevealBankDetailsController,
  adminRejectWithdrawalController,
  adminRecordCompletionController,
} from "./admin.controller";
import { createUploadMiddleware } from "../../config/upload";
import {
  getContactWarningsController,
  previewBroadcastController,
  sendBroadcastController,
} from "./admin.broadcast";

const PROOF_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const proofUpload = createUploadMiddleware("documents", {
  allowedMimeTypes: PROOF_MIME_TYPES,
  maxFileSize: 5 * 1024 * 1024, // 5 MB
  maxFiles: 1,
});

import { adminTrafficRateLimit } from "../../middlewares/adminRateLimit";
import { t2Limiters } from "../../middlewares/rateLimit";

const router = Router();

router.use(authenticate, authorize("ADMIN"), adminTrafficRateLimit);

router.get("/stats", getAdminStatsController);
router.get("/verifications/pending", getPendingVerificationsController);
router.patch("/verifications/:profileId", updateVerificationController);

router.get("/users/lookup", lookupUserController);
router.get("/bans", getAllBansController);
router.post("/bans/:userId", banUserController);
router.delete("/bans/:userId", unbanUserController);

router.get("/conversations", getAllConversationsController);
router.get(
  "/conversations/:conversationId/messages",
  getConversationMessagesController,
);

router.get("/contact-warnings", getContactWarningsController);

// Messaging center: announcements to engineers / clients (email + in-app)
router.post("/broadcast/preview", previewBroadcastController);
router.post("/broadcast", ...t2Limiters, sendBroadcastController);

router.post("/impersonate/:userId", impersonateUserController);
router.patch("/profiles/:userId", updateProfileByAdminController);

router.get("/projects", getAllProjectsController);
router.patch("/projects/:projectId/status", updateProjectStatusController);

router.get("/reviews", getAllReviewsController);
router.delete("/reviews/:reviewId", deleteReviewController);

router.get("/settings", getSettingsController);
router.patch("/settings", updateSettingsController);

router.get("/payments", getAllPaymentsController);
router.patch("/payments/:paymentId/override", ...t2Limiters, overridePaymentController);

router.get("/analytics", getAnalyticsController);
router.get("/escrow-overview", getEscrowOverviewController);
router.get("/disputes", getActiveDisputesController);
router.get("/system-health", getSystemHealthController);
router.get("/logs", getSystemLogsController);

router.get("/support-tickets", getSupportTicketsController);
router.patch("/support-tickets/:ticketId", updateSupportTicketController);

router.get("/withdrawals", getWithdrawalRequestsController);
router.get("/withdrawals/stats", getPayoutStatsController);
router.get("/withdrawals/:withdrawalId/audit", getWithdrawalAuditTrailController);
router.patch("/withdrawals/:withdrawalId", ...t2Limiters, updateWithdrawalRequestStatusController);
router.post("/withdrawals/:withdrawalId/cancel", ...t2Limiters, adminCancelWithdrawalController);
router.post("/withdrawals/:withdrawalId/resolve", ...t2Limiters, adminResolveWithdrawalController);
router.post("/withdrawals/:withdrawalId/reveal-bank-details", ...t2Limiters, adminRevealBankDetailsController);
router.post("/withdrawals/:withdrawalId/reject", ...t2Limiters, adminRejectWithdrawalController);
router.post("/withdrawals/:withdrawalId/record-completion", ...t2Limiters, proofUpload.single("proof"), adminRecordCompletionController);
router.post("/payouts/reconcile", ...t2Limiters, adminReconcilePayoutsController);

export default router;
