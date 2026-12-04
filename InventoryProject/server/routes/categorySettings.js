import express from 'express';
import { supabase } from "../config/supabaseClient.js";
import { logAudit } from "../utils/auditHelper.js";
import { requireRole } from "../middleware/authMiddleware.js";
import { requirePermission } from "../middleware/permissionMiddleware.js";
import { invalidateAnalyticsCache } from "./analytics.js";
import { requireFeature } from "../services/featureService.js";

const router = express.Router();

const RESERVED_CATEGORIES = new Set(['ALL', 'OTHERS', 'UNCATEGORIZED']);
const MAX_CATEGORY_LENGTH = 40;
const CATEGORY_STATIONS_STORE_KEY = 'category_prep_stations_map';

const KITCHEN_KEYWORD_PATTERN =
  /PASTRY|PASTRIES|PASTA|SPAGHETTI|CARBONARA|LASAGNA|MACARONI|PENNE|FETTUCCINE|NOODLE|RAMEN|PANCIT|FOOD|MEAL|RICE|SILOG|BREAKFAST|LUNCH|DINNER|SNACK|SANDWICH|BURGER|PIZZA|CAKE|WAFFLE|CROFFLE|BREAD|TOAST|BAGEL|PANINI|COOKIE|BROWNIE|MUFFIN|CUPCAKE|DONUT|CROISSANT|PIE|TART|PUDDING|FRIES|NACHOS|WINGS|CHICKEN|PORK|BEEF|FISH|SEAFOOD|SAUSAGE|HOTDOG|BACON|HAM|EGG|OMELET|SALAD|SOUP|STEAK|RIBS|SISIG|LUMPIA|DIMSUM|SIOMAI|EMPANADA|QUESADILLA|TACO|BURRITO|WRAP|DESSERT|PLATTER|COMBO|SOLO|SIDE|APPETIZER|STARTER|BENTO|BOWL/i;
const DRINK_KEYWORD_PATTERN =
  /COFFEE|ESPRESSO|LATTE|CAPPUCCINO|MACCHIATO|MOCHA|AMERICANO|COLD BREW|BREW|FRAPPE|FRAPPUCCINO|SMOOTHIE|SHAKE|MILKSHAKE|TEA|MILK TEA|MATCHA|HOJICHA|CHAI|FRUIT TEA|ICED TEA|LEMONADE|SODA|SPARKLING|FIZZ|JUICE|DRINK|BEVERAGE|CHOCOLATE|COCOA|MILO|HORCHATA|YOGURT|YAKULT|FLOAT|AFFOGATO|REFRESH|COOLER/i;

const normalizePrepStation = (raw) => {
  const s = String(raw || '').trim().toUpperCase();
  return s === 'BARISTA' || s === 'KITCHEN' ? s : null;
};

const inferDefaultCategoryStation = (catName, sizes = []) => {
  const name = String(catName || '').trim();
  if (KITCHEN_KEYWORD_PATTERN.test(name)) return 'KITCHEN';
  if (DRINK_KEYWORD_PATTERN.test(name)) return 'BARISTA';
  return Array.isArray(sizes) && sizes.length > 0 ? 'BARISTA' : 'KITCHEN';
};

const readCategoryStationsMap = async () => {
  try {
    const { data, error } = await supabase
      .from('cms_content')
      .select('description')
      .eq('section_key', CATEGORY_STATIONS_STORE_KEY)
      .maybeSingle();
    if (error || !data?.description) return {};
    const parsed = JSON.parse(data.description);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const writeCategoryStationsMap = async (map) => {
  const { error } = await supabase
    .from('cms_content')
    .upsert(
      {
        section_key: CATEGORY_STATIONS_STORE_KEY,
        title: 'Category Prep Stations Map',
        description: JSON.stringify(map || {})
      },
      { onConflict: 'section_key' }
    );
  if (error) throw error;
};

// Writes need the edit permission; 'Products' only lets a user view the page.
const requireCategoryWriteAccess = [requireFeature('ManageProducts'), requireFeature('ManageProducts.Categories'), requirePermission('ManageProducts')];

const sanitizeOptionalId = (val) => {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  return s ? s.slice(0, 64) : null;
};

const sanitizeCategorySizes = (sizes) =>
  (Array.isArray(sizes) ? sizes : [])
    .filter((s) => s && typeof s === 'object' && !Array.isArray(s) && String(s.name || '').trim())
    .map((s) => ({
      ...s,
      name: String(s.name).trim().slice(0, 40),
      price_add: Number.isFinite(Number(s.price_add)) ? Math.max(0, Number(s.price_add)) : 0,
      recipe_multiplier:
        Number.isFinite(Number(s.recipe_multiplier)) && Number(s.recipe_multiplier) > 0
          ? Number(s.recipe_multiplier)
          : 1,
      ingredient_id: sanitizeOptionalId(s.ingredient_id),
      lid_ingredient_id: sanitizeOptionalId(s.lid_ingredient_id),
      straw_ingredient_id: sanitizeOptionalId(s.straw_ingredient_id),
      dine_in_no_cup: Boolean(s.dine_in_no_cup),
      is_hidden: Boolean(s.is_hidden)
    }));

const sanitizeCategoryAddOns = (addOns) =>
  (Array.isArray(addOns) ? addOns : [])
    .filter((a) => a && typeof a === 'object' && !Array.isArray(a) && String(a.name || '').trim())
    .map((a) => ({
      ...a,
      name: String(a.name).trim().slice(0, 40),
      price: Number.isFinite(Number(a.price)) ? Math.max(0, Number(a.price)) : 0,
      ingredient_id: sanitizeOptionalId(a.ingredient_id),
      quantity: Number.isFinite(Number(a.quantity)) ? Math.max(0, Number(a.quantity)) : 0,
      unit: a.unit ? String(a.unit).trim().toUpperCase().slice(0, 20) : '',
      suggested_straw_ingredient_id: sanitizeOptionalId(a.suggested_straw_ingredient_id)
    }));

const normalizeCategoryName = (raw) =>
  String(raw || '').trim().replace(/\s+/g, ' ').toUpperCase();

const hasInvalidChars = (str) => {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return /[\\/%]/.test(str);
};

const validateCategoryName = (raw) => {
  const value = normalizeCategoryName(raw);
  if (!value) {
    return { ok: false, value, error: 'Category name is required.' };
  }
  if (value.length > MAX_CATEGORY_LENGTH) {
    return { ok: false, value, error: `Category name must be ${MAX_CATEGORY_LENGTH} characters or less.` };
  }
  if (hasInvalidChars(value)) {
    return { ok: false, value, error: 'Category name cannot contain /, \\, %, or control characters.' };
  }
  if (RESERVED_CATEGORIES.has(value)) {
    return { ok: false, value, error: `"${value}" is a reserved category name.` };
  }
  return { ok: true, value };
};

// Get all category settings merged with distinct product categories & counts
router.get('/', requireRole('Owner', 'Admin', 'Staff', 'Custom'), async (req, res) => {
  try {
    const [settingsRes, productsRes, stationMap] = await Promise.all([
      supabase.from('category_settings').select('*'),
      supabase.from('products').select('category'),
      readCategoryStationsMap()
    ]);

    if (settingsRes.error) throw settingsRes.error;
    if (productsRes.error) throw productsRes.error;

    const mergedMap = new Map();

    (settingsRes.data || []).forEach((row) => {
      const key = normalizeCategoryName(row.category);
      if (!key) return;
      const cleanSizes = Array.isArray(row.sizes) ? row.sizes : [];
      mergedMap.set(key, {
        category: key,
        sizes: cleanSizes,
        add_ons: Array.isArray(row.add_ons) ? row.add_ons : [],
        prep_station: normalizePrepStation(stationMap[key]) || inferDefaultCategoryStation(key, cleanSizes),
        product_count: 0
      });
    });

    (productsRes.data || []).forEach((prod) => {
      const key = normalizeCategoryName(prod.category);
      if (!key) return;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, {
          category: key,
          sizes: [],
          add_ons: [],
          prep_station: normalizePrepStation(stationMap[key]) || inferDefaultCategoryStation(key, []),
          product_count: 0
        });
      }
      mergedMap.get(key).product_count += 1;
    });

    const result = Array.from(mergedMap.values()).sort((a, b) =>
      a.category.localeCompare(b.category)
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireCategoryWriteAccess, async (req, res) => {
  try {
    const { category, sizes, add_ons, prep_station } = req.body;
    const validation = validateCategoryName(category);
    if (!validation.ok) {
      return res.status(400).json({ error: validation.error });
    }
    const name = validation.value;

    const [settingsRes, productsRes] = await Promise.all([
      supabase.from('category_settings').select('category'),
      supabase.from('products').select('category')
    ]);
    if (settingsRes.error) throw settingsRes.error;
    if (productsRes.error) throw productsRes.error;

    const existsInSettings = (settingsRes.data || []).some(
      (r) => normalizeCategoryName(r.category) === name
    );
    const existsInProducts = (productsRes.data || []).some(
      (p) => normalizeCategoryName(p.category) === name
    );

    if (existsInSettings || existsInProducts) {
      return res.status(409).json({ error: `Category "${name}" already exists.` });
    }

    const cleanSizes = sanitizeCategorySizes(sizes);
    const cleanAddOns = sanitizeCategoryAddOns(add_ons);
    const resolvedStation = normalizePrepStation(prep_station) || inferDefaultCategoryStation(name, cleanSizes);

    const { data, error } = await supabase
      .from('category_settings')
      .insert({
        category: name,
        sizes: cleanSizes,
        add_ons: cleanAddOns
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: `Category "${name}" already exists.` });
      }
      throw error;
    }

    const stationMap = await readCategoryStationsMap();
    stationMap[name] = resolvedStation;
    await writeCategoryStationsMap(stationMap);

    invalidateAnalyticsCache();

    await logAudit('CATEGORY_CREATED', req.user.id, {
      category: name,
      prep_station: resolvedStation,
      sizes_count: cleanSizes.length,
      addons_count: cleanAddOns.length
    });

    res.status(201).json({ ...data, prep_station: resolvedStation, product_count: 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Rename an existing category across category_settings and all products (active + archived)
router.patch('/:category/rename', requireCategoryWriteAccess, async (req, res) => {
  try {
    const oldCategory = normalizeCategoryName(req.params.category);
    const validation = validateCategoryName(req.body?.newCategory);

    if (!oldCategory || RESERVED_CATEGORIES.has(oldCategory)) {
      return res.status(400).json({ error: 'Invalid source category name.' });
    }
    if (!validation.ok) {
      return res.status(400).json({ error: validation.error });
    }
    const newCategory = validation.value;

    if (oldCategory === newCategory) {
      return res.status(400).json({ error: 'New category name must differ from the current name.' });
    }

    const [settingsRes, productsRes] = await Promise.all([
      supabase.from('category_settings').select('*'),
      supabase.from('products').select('id, category')
    ]);
    if (settingsRes.error) throw settingsRes.error;
    if (productsRes.error) throw productsRes.error;

    const allSettings = settingsRes.data || [];
    const allProducts = productsRes.data || [];

    const oldSettingsRow = allSettings.find(
      (r) => normalizeCategoryName(r.category) === oldCategory
    );
    const matchedProducts = allProducts.filter(
      (p) => normalizeCategoryName(p.category) === oldCategory
    );

    if (!oldSettingsRow && matchedProducts.length === 0) {
      return res.status(404).json({ error: `Category "${oldCategory}" not found.` });
    }

    const targetInSettings = allSettings.some(
      (r) => normalizeCategoryName(r.category) === newCategory
    );
    const targetInProducts = allProducts.some(
      (p) => normalizeCategoryName(p.category) === newCategory
    );
    if (targetInSettings || targetInProducts) {
      return res.status(409).json({ error: `Category "${newCategory}" already exists.` });
    }

    // 1. Insert new category_settings row copying sizes & add_ons
    const { error: insertErr } = await supabase
      .from('category_settings')
      .insert({
        category: newCategory,
        sizes: oldSettingsRow?.sizes || [],
        add_ons: oldSettingsRow?.add_ons || []
      });
    if (insertErr) {
      if (insertErr.code === '23505') {
        return res.status(409).json({ error: `Category "${newCategory}" already exists.` });
      }
      throw insertErr;
    }

    // 2. Reassign all matching products (active + archived)
    if (matchedProducts.length > 0) {
      const { error: updateErr } = await supabase
        .from('products')
        .update({ category: newCategory })
        .in('id', matchedProducts.map((p) => p.id));

      if (updateErr) {
        // Best-effort undo of Step 1
        await supabase.from('category_settings').delete().eq('category', newCategory);
        throw updateErr;
      }
    }

    // 3. Remove old category_settings row if it existed
    if (oldSettingsRow) {
      const { error: deleteErr } = await supabase
        .from('category_settings')
        .delete()
        .eq('category', oldSettingsRow.category);

      if (deleteErr) {
        console.warn(`Warning: failed to remove old category_settings row "${oldSettingsRow.category}":`, deleteErr.message);
      }
    }

    // Carry over explicit prep_station mapping if configured
    const stationMap = await readCategoryStationsMap();
    if (stationMap[oldCategory]) {
      stationMap[newCategory] = stationMap[oldCategory];
      delete stationMap[oldCategory];
      await writeCategoryStationsMap(stationMap);
    }

    invalidateAnalyticsCache();

    await logAudit('CATEGORY_RENAMED', req.user.id, {
      old_category: oldCategory,
      new_category: newCategory,
      moved_count: matchedProducts.length
    });

    res.json({
      old_category: oldCategory,
      category: newCategory,
      moved_count: matchedProducts.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:category', requireCategoryWriteAccess, async (req, res) => {
  try {
    const target = normalizeCategoryName(req.params.category);
    if (!target || RESERVED_CATEGORIES.has(target)) {
      return res.status(400).json({ error: 'Invalid or reserved category name.' });
    }

    const [settingsRes, productsRes] = await Promise.all([
      supabase.from('category_settings').select('category'),
      supabase.from('products').select('id, category')
    ]);
    if (settingsRes.error) throw settingsRes.error;
    if (productsRes.error) throw productsRes.error;

    const productCount = (productsRes.data || []).filter(
      (p) => normalizeCategoryName(p.category) === target
    ).length;

    if (productCount > 0) {
      return res.status(409).json({
        error: `Cannot delete "${target}" because ${productCount} product(s) still use it (including archived items). Reassign or remove them first.`,
        product_count: productCount
      });
    }

    const existingRow = (settingsRes.data || []).find(
      (r) => normalizeCategoryName(r.category) === target
    );
    if (!existingRow) {
      return res.status(404).json({ error: `Category "${target}" not found.` });
    }

    const { error: delErr } = await supabase
      .from('category_settings')
      .delete()
      .eq('category', existingRow.category);
    if (delErr) throw delErr;

    const stationMap = await readCategoryStationsMap();
    if (stationMap[target]) {
      delete stationMap[target];
      await writeCategoryStationsMap(stationMap);
    }

    invalidateAnalyticsCache();

    await logAudit('CATEGORY_DELETED', req.user.id, {
      category: target
    });

    res.json({ deleted: target });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:category', requireCategoryWriteAccess, async (req, res) => {
  try {
    const validation = validateCategoryName(req.params.category);
    if (!validation.ok) {
      return res.status(400).json({ error: validation.error });
    }
    const name = validation.value;
    const { sizes, add_ons, prep_station } = req.body;
    const cleanSizes = sanitizeCategorySizes(sizes);
    const cleanAddOns = sanitizeCategoryAddOns(add_ons);

    const upsertPayload = {
      category: name,
      sizes: cleanSizes,
      add_ons: cleanAddOns
    };

    const { data, error } = await supabase
      .from('category_settings')
      .upsert(upsertPayload, { onConflict: 'category' })
      .select()
      .single();

    if (error) throw error;

    const stationMap = await readCategoryStationsMap();
    const resolvedStation =
      normalizePrepStation(prep_station) ||
      normalizePrepStation(stationMap[name]) ||
      inferDefaultCategoryStation(name, cleanSizes);
    stationMap[name] = resolvedStation;
    await writeCategoryStationsMap(stationMap);

    invalidateAnalyticsCache();

    await logAudit('CATEGORY_SETTINGS_UPDATED', req.user.id, {
      category: name,
      prep_station: resolvedStation,
      sizes_count: cleanSizes.length,
      addons_count: cleanAddOns.length
    });

    res.json({ ...data, prep_station: resolvedStation });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
