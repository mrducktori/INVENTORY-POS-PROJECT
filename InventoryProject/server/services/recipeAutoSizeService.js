// Suggests per-cup-size recipe quantities for a product. Gemini proposes the numbers (it knows a cup/lid
// stays 1 while milk scales); a volume formula fills in when Gemini is unavailable or returns junk.
// Nothing is saved here: the client shows the suggestion and saves it through the normal recipe update.
import { supabase } from "../config/supabaseClient.js";
import { effectiveSizes, isBaseSize, getSizeVolumeRank, validateMonotonicSizeQuantities } from "../utils/sizeUtils.js";
import { getRecipesByProduct, normalizeSizeKey } from "./recipesService.js";
import { callGemini } from "./forecastService.js";

// Units whose amount grows with the cup. Count units (pcs, pump, shot) stay as they are in the formula.
const SCALABLE_UNITS = new Set(["g", "kg", "mg", "ml", "l", "cl", "oz", "floz", "tsp", "tbsp", "cup"]);

/** Cup volume in fl oz only when the size name says it ("16oz", "500 ml"); word sizes return null. */
export const sizeVolumeOz = (name) => {
  const m = String(name || "").toLowerCase().match(/(\d+(?:\.\d+)?)\s*(fl\s*oz|oz|ml|l)\b/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2].replace(/\s+/g, "");
  return unit === "l" ? (n * 1000) / 29.5735 : unit === "ml" ? n / 29.5735 : n;
};

const round = (n) => Math.round(n * 100) / 100;

/**
 * Pure: merges Gemini's answer with the volume formula and makes every line non-decreasing by cup size.
 * sizes: [{ name, is_base }], lines: [{ recipe_id, unit, base_qty }], ai: { [recipe_id]: { [sizeName]: number } } | null
 * Returns { items: [{ recipe_id, suggested: { [sizeName]: qty }, source }], source }.
 */
export const buildSizeSuggestions = ({ sizes, lines, ai = null }) => {
  const baseIdx = Math.max(0, sizes.findIndex((s, i) => isBaseSize(sizes, i)));
  const base = sizes[baseIdx];
  const baseVol = sizeVolumeOz(base?.name);
  const targets = sizes.filter((_, i) => i !== baseIdx);
  // Ordered smallest → largest where the rank is known; the base sits among them.
  const ranked = sizes
    .map((s) => ({ name: s.name, rank: getSizeVolumeRank(s.name) }))
    .filter((s) => s.rank != null)
    .sort((a, b) => a.rank - b.rank);

  const sources = new Set();
  const items = lines.map((line) => {
    const baseQty = Number(line.base_qty) || 0;
    const unit = String(line.unit || "").toLowerCase().replace(/\s+/g, "");
    const aiRow = ai?.[line.recipe_id] || {};
    const aiFor = (name) => {
      const key = Object.keys(aiRow).find((k) => normalizeSizeKey(k) === normalizeSizeKey(name));
      const v = key === undefined ? NaN : Number(aiRow[key]);
      // Reject negatives and wild answers (more than 5x the base amount).
      return Number.isFinite(v) && v >= 0 && (baseQty === 0 ? v <= 1000 : v <= baseQty * 5) ? v : null;
    };
    const formulaFor = (name) => {
      const vol = sizeVolumeOz(name);
      if (!SCALABLE_UNITS.has(unit)) return baseQty; // cups, lids, straws, shots: same count every size
      if (!vol || !baseVol) return null;
      return baseQty * (vol / baseVol);
    };

    const values = { [base.name]: baseQty };
    let lineSource = "ai";
    for (const t of targets) {
      const fromAi = aiFor(t.name);
      if (fromAi != null) { values[t.name] = fromAi; continue; }
      const fromFormula = formulaFor(t.name);
      lineSource = "formula";
      values[t.name] = fromFormula != null ? fromFormula : baseQty;
    }

    // Bigger cup never gets less: walk up from the base taking the max, and down taking the min.
    const at = ranked.findIndex((r) => r.name === base.name);
    if (at >= 0) {
      for (let i = at + 1; i < ranked.length; i += 1) {
        values[ranked[i].name] = Math.max(values[ranked[i].name], values[ranked[i - 1].name]);
      }
      for (let i = at - 1; i >= 0; i -= 1) {
        values[ranked[i].name] = Math.min(values[ranked[i].name], values[ranked[i + 1].name]);
      }
    }

    sources.add(lineSource);
    const suggested = {};
    for (const t of targets) suggested[t.name] = round(values[t.name]);
    return { recipe_id: line.recipe_id, suggested, source: lineSource };
  });

  return { items, source: sources.size === 1 ? [...sources][0] : sources.size ? "mixed" : "formula" };
};

export const askGeminiForSizes = async ({ product, sizes, lines }) => {
  if (!process.env.GEMINI_API_KEY && !process.env.GEMINI_API_KEY_BACKUP) return null;
  const prompt = `You set recipe quantities per cup size for a Philippine cafe drink.
Product: ${product.name} (category: ${product.category || "n/a"})
Cup sizes (base = the size the base quantities are for): ${JSON.stringify(
    sizes.map((s, i) => ({ name: s.name, base: isBaseSize(sizes, i), volume_oz: sizeVolumeOz(s.name) }))
  )}
Recipe lines at the base size: ${JSON.stringify(
    lines.map((l) => ({ recipe_id: l.recipe_id, ingredient: l.ingredient, category: l.category, unit: l.unit, base_qty: l.base_qty }))
  )}
Rules:
- Liquids, powders, syrups, ice, tea, milk scale roughly with cup volume (if sizes have no volume, assume typical cafe cups e.g. Small 12oz, Medium 16oz, Large 22oz).
- Packaging (cups, lids, straws, sleeves) and count items (pcs) stay the same for every size; a size-specific cup is already handled elsewhere.
- Toppings/add-ins (pearls, jelly, cream cheese) scale less than liquids.
- A bigger size never uses less than a smaller one. Use realistic, slightly rounded numbers in the given unit.
Return ONLY JSON: {"items":[{"recipe_id":"...","sizes":{"<size name>": number}}]} covering every recipe line and every non-base size.`;

  const parse = (text) => {
    const parsed = JSON.parse(text.replace(/```json|```/gi, "").trim());
    // Models sometimes drop the {"items": ...} wrapper and return the array itself.
    const items = Array.isArray(parsed) ? parsed : parsed?.items;
    if (!Array.isArray(items)) throw new Error("bad shape");
    return items;
  };
  // Time budget so the owner is not left waiting on a busy model; the formula takes over after it.
  const result = await callGemini(prompt, { parse, deadline: Date.now() + 35000 });
  if (!result?.value) return null;
  const map = {};
  for (const row of result.value) {
    if (row?.recipe_id && row.sizes && typeof row.sizes === "object") map[String(row.recipe_id)] = row.sizes;
  }
  return map;
};

const httpErr = (status, message) => Object.assign(new Error(message), { status });

/** Loads the product's sizes + recipe and returns per-size suggestions (not saved). */
export const suggestRecipeSizes = async (productId) => {
  const { data: product, error } = await supabase
    .from("products")
    .select("id, name, category, sizes, hidden_sizes")
    .eq("id", productId)
    .maybeSingle();
  if (error) throw error;
  if (!product) throw httpErr(404, "Product not found.");

  let catSizes = [];
  if ((!Array.isArray(product.sizes) || product.sizes.length === 0) && product.category) {
    const { data: catRows, error: catErr } = await supabase.from("category_settings").select("category, sizes");
    if (catErr) throw catErr;
    const target = String(product.category).trim().toUpperCase();
    catSizes = (catRows || []).find((c) => String(c.category || "").trim().toUpperCase() === target)?.sizes || [];
  }
  const sizes = effectiveSizes(product, catSizes).filter((s) => s?.name);
  if (sizes.length < 2) throw httpErr(400, "This product has only one cup size, so there is nothing to auto-size.");

  const recipes = await getRecipesByProduct(productId);
  // Lines tied to one size (e.g. the 22oz cup) are already size-specific; leave them alone.
  const lines = recipes
    .filter((r) => !r.size_name || normalizeSizeKey(r.size_name) === "all")
    .map((r) => ({
      recipe_id: String(r.id),
      ingredient: r.ingredients?.name || "Ingredient",
      category: r.ingredients?.category || "",
      unit: r.recipe_unit || r.ingredients?.unit || "",
      base_qty: Number(r.quantity_used) || 0
    }));
  if (lines.length === 0) throw httpErr(400, "Add recipe ingredients first, then auto-size them.");

  const ai = await askGeminiForSizes({ product, sizes, lines });
  const { items, source } = buildSizeSuggestions({ sizes, lines, ai });

  // Same rule the save path enforces, checked here so Apply never fails halfway.
  for (const item of items) {
    const line = lines.find((l) => l.recipe_id === item.recipe_id);
    const err = validateMonotonicSizeQuantities({ sizes, baseQty: line.base_qty, sizeQuantities: item.suggested, unit: line.unit });
    if (err) throw httpErr(500, `Auto-size produced an invalid result for ${line.ingredient}: ${err}`);
  }

  const baseName = sizes[Math.max(0, sizes.findIndex((s, i) => isBaseSize(sizes, i)))].name;
  return {
    source, // "ai" | "formula" | "mixed"
    base_size: baseName,
    sizes: sizes.map((s) => s.name).filter((n) => n !== baseName),
    items: items.map((item) => {
      const line = lines.find((l) => l.recipe_id === item.recipe_id);
      return { ...item, ingredient: line.ingredient, unit: line.unit, base_qty: line.base_qty };
    })
  };
};
