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

const STORE_KEY = "disabled_features_store"; // also listed in INTERNAL_CMS_KEYS
const CACHE_MS = 10 * 1000;
let cache = null;
let cacheAt = 0;

export const getDisabledFeatures = async () => {
  if (cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const { data, error } = await supabase
    .from("cms_content")
    .select("description")
    .eq("section_key", STORE_KEY)
    .maybeSingle();
  if (error) throw error;
  let list = [];
  try {
    const parsed = JSON.parse(data?.description || "[]");
    if (Array.isArray(parsed)) list = parsed.filter((k) => SWITCHABLE_FEATURES.includes(k));
  } catch { /* corrupt value = nothing disabled */ }
  cache = list;
  cacheAt = Date.now();
  return list;
};

export const setDisabledFeatures = async (keys) => {
  if (!Array.isArray(keys) || keys.some((k) => !SWITCHABLE_FEATURES.includes(k))) {
    const err = new Error("Invalid feature list.");
    err.status = 400;
    throw err;
  }
  const list = [...new Set(keys)];
  const { error } = await supabase
    .from("cms_content")
    .upsert(
      { section_key: STORE_KEY, title: "Disabled Features", description: JSON.stringify(list) },
      { onConflict: "section_key" }
    );
  if (error) throw error;
  cache = list;
  cacheAt = Date.now();
  return list;
};

/** Blocks the route with 403 while the owner has the feature switched off. */
export const requireFeature = (...keys) => async (req, res, next) => {
  try {
    const off = await getDisabledFeatures();
    // Shared routes list several keys and stay open while any one of them is on.
    if (keys.some((k) => !off.includes(k))) return next();
    return res.status(403).json({ error: "This feature has been turned off by the owner.", featureDisabled: keys.join(",") });
  } catch (err) {
    return next(err);
  }
};
