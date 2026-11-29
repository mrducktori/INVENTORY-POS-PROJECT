import { supabase } from "../config/supabaseClient.js";

// Owner-switchable features. Keys match the dashboard tab / page-permission keys in
// src/utils/permissions.js. Dashboard is excluded so the app always has a landing page.
export const SWITCHABLE_FEATURES = [
  "POS",
  "Products",
  "ManageProducts",
  "RawMaterialTracker",
  "LowStockAlerts",
  "StockReceived",
  "ManageRawMaterials",
  "ProductStockTracker",
  "ReportWastage",
  "PurchaseOrders",
  "ManageSuppliers",
  "Forecasting",
  "SalesSummaryReport",
  "Reports",
  "SalesReceiptJournal",
  "AuditLogs",
];

// Dotted sub-feature keys ("Parent.Sub") are off when they or their parent are switched off.
export const SUB_FEATURES = {
  "POS.KDS": "POS",
  "POS.Voids": "POS",
  "POS.Shifts": "POS",
  "POS.ExtraSupplies": "POS",
  "POS.Promos": "POS",
  "POS.CustomDiscount": "POS",
  "POS.GCashOCR": "POS",
  "Inventory.Stocktake": "RawMaterialTracker",
  "Inventory.DocumentOCR": "StockReceived",
  "Forecasting.SpecialDates": "Forecasting",
  "ManageProducts.Categories": "ManageProducts"
};
export const isFeatureOff = (off, key) => off.includes(key) || (SUB_FEATURES[key] !== undefined && off.includes(SUB_FEATURES[key]));

const STORE_KEY = "disabled_features_store"; // also listed in INTERNAL_CMS_KEYS
const CACHE_MS = 10 * 1000;
// Roles whose sidebar the owner can hide features from (Supplier has its own portal).
export const HIDEABLE_ROLES = ["Owner", "Admin", "Staff", "Custom"];
// Never switchable off or hideable, even though the owner may hide others from Admin/Staff.
const PROTECTED_KEYS = ["FeatureSwitches", "Dashboard", "Accounts"];
const VALID_KEYS = [...SWITCHABLE_FEATURES, ...Object.keys(SUB_FEATURES)];
let cache = null;
let cacheAt = 0;

const emptyHidden = () => Object.fromEntries(HIDEABLE_ROLES.map((r) => [r, []]));
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

const readConfig = async () => {
  if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const { data, error } = await supabase
    .from("cms_content")
    .select("description")
    .eq("section_key", STORE_KEY)
    .maybeSingle();
  if (error) throw error;
  let cfg = { disabled: [], hidden: emptyHidden() };
  if (data?.description) { // missing row = nothing disabled; corrupt value fails closed
    try {
      const p = JSON.parse(data.description);
      const obj = Array.isArray(p) ? { disabled: p } : p;
      if (!obj || typeof obj !== "object" || !Array.isArray(obj.disabled)) throw new Error("bad shape");
      const hidden = emptyHidden();
      for (const r of HIDEABLE_ROLES) if (Array.isArray(obj.hidden?.[r])) hidden[r] = obj.hidden[r].filter((k) => VALID_KEYS.includes(k));
      cfg = { disabled: obj.disabled.filter((k) => VALID_KEYS.includes(k)), hidden };
    } catch (e) {
      console.warn("[features] stored feature config is corrupt; failing closed:", e.message);
      throw new Error("Feature configuration is unreadable.", { cause: e });
    }
  }
  cache = cfg;
  cacheAt = Date.now();
  return cfg;
};

export const getFeatureConfig = readConfig;
export const getDisabledFeatures = async () => (await readConfig()).disabled;

const cleanKeys = (keys, what) => {
  if (!Array.isArray(keys) || keys.some((k) => !VALID_KEYS.includes(k) || PROTECTED_KEYS.includes(k))) throw bad(`Invalid ${what} list.`);
  return [...new Set(keys)];
};

/** hidden omitted/undefined = leave the stored hidden map unchanged. */
export const setFeatureConfig = async ({ disabled, hidden } = {}) => {
  const list = cleanKeys(disabled, "feature");
  let nextHidden;
  if (hidden === undefined) {
    nextHidden = (await readConfig()).hidden;
  } else {
    if (!hidden || typeof hidden !== "object" || Array.isArray(hidden)) throw bad("Invalid hidden map.");
    for (const r of Object.keys(hidden)) {
      if (!HIDEABLE_ROLES.includes(r)) throw bad(`Unknown role: ${r}`);
      if (r === "Owner" && hidden[r]?.length) throw bad("Features cannot be hidden from the Owner.");
    }
    nextHidden = emptyHidden();
    for (const r of HIDEABLE_ROLES) if (hidden[r] !== undefined) nextHidden[r] = cleanKeys(hidden[r], "hidden");
  }
  const cfg = { disabled: list, hidden: nextHidden };
  const { error } = await supabase
    .from("cms_content")
    .upsert(
      { section_key: STORE_KEY, title: "Disabled Features", description: JSON.stringify(cfg) },
      { onConflict: "section_key" }
    );
  if (error) throw error;
  cache = null; // invalidate; next read refetches
  return cfg;
};

export const setDisabledFeatures = async (keys) => (await setFeatureConfig({ disabled: keys })).disabled;

/** Like requireFeature, but only the key's own switch counts (not its parent's). */
export const requireOwnSwitch = (key) => async (req, res, next) => {
  try {
    if (!(await getDisabledFeatures()).includes(key)) return next();
    return res.status(403).json({ error: "This feature has been turned off by the owner.", featureDisabled: key });
  } catch (err) {
    return next(err);
  }
};

/** Blocks the route with 403 while the owner has the feature switched off. */
export const requireFeature = (...keys) => async (req, res, next) => {
  try {
    const off = await getDisabledFeatures();
    // Shared routes list several keys and stay open while any one of them is on.
    if (keys.some((k) => !isFeatureOff(off, k))) return next();
    return res.status(403).json({ error: "This feature has been turned off by the owner.", featureDisabled: keys.join(",") });
  } catch (err) {
    return next(err);
  }
};
