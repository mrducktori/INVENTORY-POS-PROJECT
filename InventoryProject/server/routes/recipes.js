import express from "express";
import * as recipesService from "../services/recipesService.js";
import { suggestRecipeSizes } from "../services/recipeAutoSizeService.js";
import { logAudit } from "../utils/auditHelper.js";
import { invalidateAnalyticsCache } from "./analytics.js";
import { requireRole } from "../middleware/authMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import { requireFeature } from "../services/featureService.js";

const router = express.Router();
router.use(requireRole("Owner", "Admin", "Staff", "Custom"));

// Writes need the edit permission; 'Products' only lets a user view the page.
const requireRecipeWriteAccess = [requireFeature("ManageProducts"), requirePermission("ManageProducts")];

router.get("/", async (req, res) => {
  try {
    const recipes = await recipesService.getRecipes();
    res.json(recipes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/product/:product_id", async (req, res) => {
  try {
    const recipes = await recipesService.getRecipesByProduct(req.params.product_id);
    res.json(recipes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Suggest per-cup-size quantities (Gemini, volume formula as fallback). Read-only: nothing is saved.
router.post("/product/:product_id/auto-size", requireRecipeWriteAccess, async (req, res) => {
  try {
    const result = await suggestRecipeSizes(req.params.product_id);
    await logAudit("RECIPE_AUTOSIZE_SUGGESTED", req.user.id, {
      product_id: req.params.product_id,
      source: result.source,
      lines: result.items.length
    });
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post("/", requireRecipeWriteAccess, async (req, res) => {
  try {
    const recipe = await recipesService.createRecipe(req.body);
    invalidateAnalyticsCache();
    await logAudit("RECIPE_CREATED", req.user.id, {
      recipe_id: recipe.id,
      product_id: recipe.product_id,
      ingredient_id: recipe.ingredient_id,
      quantity_used: recipe.quantity_used,
      recipe_unit: recipe.recipe_unit,
      ...(recipe.size_name ? { size_name: recipe.size_name } : {}),
      ...(recipe.size_quantities ? { size_quantities: recipe.size_quantities } : {})
    });
    res.status(201).json(recipe);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.put("/:id", requireRecipeWriteAccess, async (req, res) => {
  try {
    const recipe = await recipesService.updateRecipe(req.params.id, req.body);
    invalidateAnalyticsCache();
    await logAudit("RECIPE_UPDATED", req.user.id, {
      recipe_id: recipe.id,
      product_id: recipe.product_id,
      ingredient_id: recipe.ingredient_id,
      quantity_used: recipe.quantity_used,
      recipe_unit: recipe.recipe_unit,
      ...(recipe.size_name ? { size_name: recipe.size_name } : {}),
      ...(recipe.size_quantities ? { size_quantities: recipe.size_quantities } : {})
    });
    res.json(recipe);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.delete("/:id", requireRecipeWriteAccess, async (req, res) => {
  try {
    const result = await recipesService.deleteRecipe(req.params.id);
    invalidateAnalyticsCache();
    await logAudit("RECIPE_DELETED", req.user.id, {
      recipe_id: req.params.id,
      ...(result?.deleted || {})
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
