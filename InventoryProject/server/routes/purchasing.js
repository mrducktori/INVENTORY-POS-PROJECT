import express from "express";
import * as purchasingController from "../controllers/purchasingController.js";
import { requireAuth, requireRole } from "../middleware/authMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import { requireFeature } from "../services/featureService.js";

const router = express.Router();
const requireCafeRole = requireRole("Owner", "Admin", "Staff", "Custom");
const requirePoFeature = requireFeature("PurchaseOrders");

router.get("/suppliers", requireAuth, requireCafeRole, requirePermission("ManageSuppliers", "PurchaseOrders", "Forecasting"), purchasingController.getSuppliers);
router.get("/price-updates", requireAuth, requireCafeRole, requirePermission("ManageSuppliers", "PurchaseOrders", "Dashboard"), purchasingController.getSupplierPriceUpdates);
router.post("/suppliers", requireAuth, requireCafeRole, requireFeature("ManageSuppliers"), requirePermission("ManageSuppliers"), purchasingController.createSupplier);
router.post("/suppliers/:id/acknowledge-prices", requireAuth, requireRole("Owner", "Admin", "Custom"), requireFeature("ManageSuppliers"), requirePermission("ManageSuppliers"), purchasingController.acknowledgeSupplierPriceUpdates);
router.put("/suppliers/:id", requireAuth, requireCafeRole, requireFeature("ManageSuppliers"), requirePermission("ManageSuppliers"), purchasingController.updateSupplier);
router.put("/suppliers/:id/archive", requireAuth, requireRole("Owner", "Admin", "Custom"), requireFeature("ManageSuppliers"), requirePermission("ManageSuppliers"), purchasingController.archiveSupplier);
router.put("/suppliers/:id/restore", requireAuth, requireRole("Owner", "Admin", "Custom"), requireFeature("ManageSuppliers"), requirePermission("ManageSuppliers"), purchasingController.restoreSupplier);
router.delete("/suppliers/:id", requireAuth, requireRole("Admin", "Owner"), requireFeature("ManageSuppliers"), purchasingController.deleteSupplier);

router.get("/", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders", "Dashboard", "Forecasting"), purchasingController.getPurchaseOrders);
router.post("/", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders", "Forecasting"), purchasingController.createPurchaseOrder);
router.put("/:id/status", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders"), purchasingController.updatePurchaseOrderStatus);
router.patch("/:id/status", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders"), purchasingController.updatePurchaseOrderStatus);
router.patch("/:id", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders"), purchasingController.updatePurchaseOrderStatus);
router.patch("/purchase-orders/:id", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders"), purchasingController.updatePurchaseOrderStatus);
router.put("/:id/proposals/respond", requireAuth, requireCafeRole, requirePoFeature, requirePermission("PurchaseOrders"), purchasingController.respondToSupplierProposal);

// Suppliers can only see their own POs
router.get("/my-orders", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.getSupplierOwnOrders);
// Suppliers can update the status of their own POs (Accept, Decline, To Be Delivered)
router.put("/my-orders/:id/status", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.updateSupplierOrderStatus);
router.patch("/my-orders/:id/status", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.updateSupplierOrderStatus);
router.patch("/my-orders/:id", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.updateSupplierOrderStatus);
// Suppliers submit item-by-item availability, proposed dates, and reasons
router.put("/my-orders/:id/item-responses", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.submitSupplierItemResponses);
// Suppliers encode batch expiration dates prior to dispatch
router.put("/my-orders/:id/item-expiries", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.saveSupplierItemExpiries);
// Suppliers can view and manage their own catalog pricing and offered items
router.get("/my-catalog", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.getSupplierOwnCatalog);
router.put("/my-catalog/prices", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.updateSupplierOwnCatalog);
router.post("/my-catalog/items", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.addSupplierCatalogItem);
router.delete("/my-catalog/items/:ingredientId", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.removeSupplierCatalogItem);
router.get("/my-catalog/suggestions", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.getMaterialSuggestions);
// A supplier can withdraw their own raw-material request (pending or rejected).
router.delete("/my-catalog/requests/:id", requireAuth, requireRole('Supplier'), requirePoFeature, purchasingController.cancelMaterialRequest);

// Shop side: review raw materials suppliers asked to add (approving creates the raw material).
const requireMaterialReviewer = [requireAuth, requireRole("Owner", "Admin", "Custom"), requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials")];
router.get("/material-requests", ...requireMaterialReviewer, purchasingController.getMaterialRequests);
router.post("/material-requests/:id/approve", ...requireMaterialReviewer, purchasingController.approveMaterialRequest);
router.post("/material-requests/:id/reject", ...requireMaterialReviewer, purchasingController.rejectMaterialRequest);

export default router;
