import express from "express";
import { requireFeature } from "../services/featureService.js";
import * as posController from "../controllers/posController.js";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import { createLimiter } from "../middleware/rateLimiter.js";

const router = express.Router();
// Role alone is not enough: a Custom user must also hold the POS page permission.
const requireCafeRole = [requireRole("Owner", "Admin", "Staff", "Custom"), requirePermission("POS")];

// Public route for the landing page visual menu
router.get("/products", posController.getProducts);

// Manager PIN management lives in Account Manager (not tied to the POS Register feature switch)
router.get("/pins", requireAuth, requireRole("Owner", "Admin"), posController.getManagerPinStatus);
router.post("/pin", requireAuth, requireRole("Owner", "Admin"), posController.setManagerPin);

// Everything below is the POS app itself; requireAuth runs before requireFeature so
// unauthenticated requests still receive 401 instead of 403.
router.use(requireAuth, requireFeature("POS"));

// Protected routes — only logged-in cafe staff/admins can access full POS catalog or process sales
router.get("/catalog", requireCafeRole, posController.getPosCatalog);
router.post("/sale", requireCafeRole, posController.createSale);
router.post("/ocr-gcash", requireFeature("POS.GCashOCR"), createLimiter, requireCafeRole, posController.scanGcashReceipt);
router.post("/upload-proof", createLimiter, requireCafeRole, posController.uploadPosProofImage);

router.get("/settings", requireCafeRole, posController.getPosSettings);
router.put("/settings", requireRole("Owner", "Admin"), posController.updatePosSettings);

// Void / Return / Refund
router.post("/sales/:id/void", requireFeature("POS.Voids"), requireCafeRole, posController.voidOrRefundSale);

// Shift Management (X-Reading & Z-Reading)
router.use("/shifts", requireFeature("POS.Shifts"));
router.get("/shifts/current", requireAuth, requireCafeRole, posController.getCurrentShift);
router.post("/shifts/open", requireAuth, requireCafeRole, posController.openShift);
router.get("/shifts/x-reading", requireAuth, requireCafeRole, posController.getXReading);
router.post("/shifts/close-z", requireAuth, requireCafeRole, posController.closeShiftZReading);
router.get("/shifts/history", requireAuth, requireCafeRole, posController.getShiftHistory);

// Extra supplies (e.g. replacement straw): stock-only, not part of a sale
router.use("/extra-supplies", requireFeature("POS.ExtraSupplies"));
router.get("/extra-supplies", requireAuth, requireCafeRole, posController.getExtraSupplies);
router.post("/extra-supplies/use", requireAuth, requireCafeRole, posController.useExtraSupply);

// Kitchen / Barista Display System (KDS)
router.use("/kds", requireFeature("POS.KDS"));
router.get("/kds", requireAuth, requireCafeRole, posController.getKdsQueue);
router.put("/kds/:id/status", requireAuth, requireCafeRole, posController.updateKdsTicketStatus);
router.patch("/kds/:id/status", requireAuth, requireCafeRole, posController.updateKdsTicketStatus);

export default router;