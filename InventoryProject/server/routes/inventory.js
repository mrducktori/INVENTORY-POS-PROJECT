import express from "express";
import * as inventoryController from "../controllers/inventoryController.js";
import { requireRole } from "../middleware/authMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import { createLimiter } from "../middleware/rateLimiter.js";
import { requireFeature, requireOwnSwitch } from "../services/featureService.js";

const router = express.Router();
router.use(requireRole("Owner", "Admin", "Staff", "Custom"));

// Read access follows the pages that actually load each endpoint (Owner/Admin always pass).
const readIngredients = requirePermission("RawMaterialTracker", "ManageRawMaterials", "ManageProducts", "StockReceived", "ManageSuppliers", "PurchaseOrders", "ReportWastage", "LowStockAlerts", "Forecasting", "Dashboard", "Reports");
const readAlerts = requirePermission("LowStockAlerts", "RawMaterialTracker", "Dashboard", "Reports");
const readPlans = requirePermission("Forecasting", "PurchaseOrders", "Dashboard");
const readProductPlans = requirePermission("Forecasting", "PurchaseOrders", "Dashboard", "ProductStockTracker");
const readBatches = requirePermission("RawMaterialTracker", "LowStockAlerts", "StockReceived");

router.get("/ingredients", readIngredients, inventoryController.getIngredients);
router.get("/ingredients/:id", readIngredients, inventoryController.getIngredientById);
router.post("/ingredients", requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.createIngredient);
router.put("/ingredients/:id", requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.updateIngredient);
router.delete("/ingredients/:id", requireFeature("ManageRawMaterials"), requireRole("Owner", "Admin"), inventoryController.deleteIngredient);
router.post("/ingredients/:id/receive", requireFeature("StockReceived"), requirePermission("StockReceived"), inventoryController.receiveStock);
router.get("/low-stock-alerts", readAlerts, inventoryController.getLowStockAlerts);
router.get("/alerts", readAlerts, inventoryController.getLowStockAlerts);
router.get("/reorder-plan", readPlans, inventoryController.getReorderPlan);
router.get("/product-reorder-plan", readProductPlans, inventoryController.getProductReorderPlan);
router.put("/ingredients/:id/archive", requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.archiveIngredient);
router.put("/ingredients/:id/restore", requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.restoreIngredient);

router.get("/batches", readBatches, inventoryController.getBatches);
router.get("/expiry-alerts", readAlerts, inventoryController.getExpiryAlerts);
router.get("/stocktake", requireFeature("RawMaterialTracker"), requireFeature("Inventory.Stocktake"), inventoryController.getStocktakeHistory);
router.post("/stocktake", requireRole("Owner", "Admin", "Custom"), requireFeature("RawMaterialTracker"), requireFeature("Inventory.Stocktake"), requirePermission("RawMaterialTracker"), inventoryController.performStocktake);
router.post("/ocr-scan", createLimiter, requireRole("Owner", "Admin", "Custom"), requireFeature("StockReceived", "PurchaseOrders"), requireOwnSwitch("Inventory.DocumentOCR"), requirePermission("StockReceived", "PurchaseOrders"), inventoryController.scanOcrDocument);

router.get("/categories", requireFeature("ManageRawMaterials"), inventoryController.getCategories);
router.post("/categories", requireRole("Owner", "Admin", "Custom"), requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.createCategory);
router.put("/categories/:name", requireRole("Owner", "Admin", "Custom"), requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.renameCategory);
router.delete("/categories/:name", requireRole("Owner", "Admin", "Custom"), requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.deleteCategory);
router.get("/categories/shelf-life", requireFeature("ManageRawMaterials"), inventoryController.getCategoryShelfLife);
router.put("/categories/:category/shelf-life", requireRole("Owner", "Admin", "Custom"), requireFeature("ManageRawMaterials"), requirePermission("ManageRawMaterials"), inventoryController.setCategoryShelfLife);

export default router;
