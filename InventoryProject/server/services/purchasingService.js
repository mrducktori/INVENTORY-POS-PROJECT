import { supabase } from "../config/supabaseClient.js";
import { logAudit } from "../utils/auditHelper.js";
import { getManilaDate, getManilaDateOnly, parseUTCDate } from "../utils/dateUtils.js";
import { LIMITS, validateNumberBound, validateTextLength, validatePurchaseUnit } from "../utils/validationHelper.js";
import { syncIngredientCostFromSuppliers } from "./inventoryService.js";
import { randomUUID } from "node:crypto";
import { findSimilarName, normalizeName } from "../utils/stringHelper.js";
import * as batchService from "./batchService.js";

const PO_EXPIRIES_STORE_KEY = "po_item_expiries_store";
const PO_SCHEDULE_TIMES_STORE_KEY = "po_schedule_times_store";
let hasPoItemExpiryCols = null;

const isMissingSupplierProductSchema = (err) => {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  if (code === "42P01" || code === "PGRST205" || code === "PGRST200") {
    return msg.includes("supplier_products") || msg.includes("product");
  }
  return (code === "42703" || code === "PGRST204") && (msg.includes("product_id") || msg.includes("supplier_products"));
};

const schemaNotMigratedError = () =>
  Object.assign(
    new Error("Product supplier schema is not installed yet. Run docs/database/phase15_supplier_products.sql in Supabase first."),
    { status: 400 }
  );

export const poLineName = (item) => item?.products?.name || item?.ingredients?.name || "Item";

export const poLineIsPerishable = (item) => {
  if (item?.product_id || item?.products) {
    return Number(item?.products?.shelf_life_days) > 0;
  }
  return !(item?.ingredients?.is_perishable === false || item?.ingredients?.is_perishable === "false");
};

/** Keeps a stock-tracked product's estimated_cost synced with its cheapest supplier listing. */
export const syncProductCostFromSuppliers = async (productId) => {
  if (!productId) return;
  try {
    const { data: rows, error } = await supabase
      .from("supplier_products")
      .select("default_price, default_conversion_factor")
      .eq("product_id", productId)
      .gt("default_price", 0);
    if (error) {
      if (isMissingSupplierProductSchema(error)) return;
      throw error;
    }
    const unitCosts = (rows || [])
      .map((r) => {
        const price = Number(r.default_price);
        const factor = Number(r.default_conversion_factor) || 1;
        return price > 0 && factor > 0 ? price / factor : 0;
      })
      .filter((c) => c > 0);
    if (unitCosts.length === 0) return;
    const minCost = Math.round(Math.min(...unitCosts) * 10000) / 10000;
    await supabase.from("products").update({ estimated_cost: minCost }).eq("id", productId);
  } catch (err) {
    console.warn("[syncProductCostFromSuppliers]", err?.message || err);
  }
};

export const normalizeExpectedTime = (raw) => {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = s.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!m) {
    throw Object.assign(new Error("expected_time must be a valid HH:MM time."), { status: 400 });
  }
  return `${m[1]}:${m[2]}`;
};

const getPoScheduleTimesMap = async () => {
  const { data, error } = await supabase
    .from("cms_content")
    .select("description")
    .eq("section_key", PO_SCHEDULE_TIMES_STORE_KEY)
    .maybeSingle();
  if (error) throw error;
  const parsed = JSON.parse(data?.description || "{}");
  return parsed && typeof parsed === "object" ? parsed : {};
};

const savePoScheduleTime = async (poId, expectedTime) => {
  await withPoLock(`store:${PO_SCHEDULE_TIMES_STORE_KEY}`, async () => {
    const map = await getPoScheduleTimesMap();
    if (expectedTime) {
      map[poId] = { expected_time: expectedTime, updated_at: new Date().toISOString() };
    } else {
      delete map[poId];
    }
    const { error } = await supabase
      .from("cms_content")
      .upsert(
        { section_key: PO_SCHEDULE_TIMES_STORE_KEY, title: "PO Schedule Times", description: JSON.stringify(map) },
        { onConflict: "section_key" }
      );
    if (error) throw error;
  });
};

const isMissingPoItemCol = (err) => {
  if (!err) return false;
  const msg = String(err.message || "").toLowerCase();
  return err.code === "42703" || err.code === "PGRST204" || msg.includes("expiry_date") || msg.includes("batch_code");
};

const getPoItemExpiriesMap = async () => {
  const { data, error } = await supabase
    .from("cms_content")
    .select("description")
    .eq("section_key", PO_EXPIRIES_STORE_KEY)
    .maybeSingle();
  // Throw (never return {}): the save path writes this map back and would wipe every expiry.
  if (error) throw error;
  const parsed = JSON.parse(data?.description || "{}");
  return parsed && typeof parsed === "object" ? parsed : {};
};

const savePoItemExpiriesMap = async (map) => {
  const { error } = await supabase
    .from("cms_content")
    .upsert(
      { section_key: PO_EXPIRIES_STORE_KEY, title: "PO Item Expiries", description: JSON.stringify(map || {}) },
      { onConflict: "section_key" }
    );
  if (error) throw error;
};

// Raw materials a supplier asks to add to the shop's inventory wait here until Owner/Admin approves them.
// shortcut: a JSON store row (like the PO expiries), not a table; move to a table if requests ever need querying or reporting.
const MATERIAL_REQUESTS_KEY = "supplier_material_requests_store";
const MAX_MATERIAL_REQUESTS = 200;
const httpErr = (status, message) => Object.assign(new Error(message), { status });

const getMaterialRequests = async () => {
  const { data, error } = await supabase.from("cms_content").select("description").eq("section_key", MATERIAL_REQUESTS_KEY).maybeSingle();
  // Throw (never return []): the save path writes this list back and would wipe every request.
  if (error) throw error;
  const parsed = JSON.parse(data?.description || "[]");
  return Array.isArray(parsed) ? parsed : [];
};

// Read-modify-write under the store lock so two requests/reviews cannot overwrite each other.
const updateMaterialRequests = (fn) => withPoLock(`store:${MATERIAL_REQUESTS_KEY}`, async () => {
  const list = await getMaterialRequests();
  const result = await fn(list);
  const { error } = await supabase
    .from("cms_content")
    .upsert({ section_key: MATERIAL_REQUESTS_KEY, title: "Supplier Material Requests", description: JSON.stringify(list) }, { onConflict: "section_key" });
  if (error) throw error;
  return result;
});

/** Overdue only when expected_date is before Manila today AND at least 24h after creation. */
export const isPurchaseOrderOverdue = (po, nowMs = Date.now()) => {
  if (!po) return false;
  const isTerminal = ["Received", "Cancelled", "Declined", "DECLINED"].includes(po.status);
  if (isTerminal || !po.expected_date) return false;
  const todayManila = getManilaDateOnly();
  const expectedStr = String(po.expected_date).split("T")[0];
  if (expectedStr >= todayManila) return false;
  if (po.created_at) {
    const createdMs = parseUTCDate(po.created_at)?.getTime();
    if (Number.isFinite(createdMs) && nowMs - createdMs < 24 * 60 * 60 * 1000) {
      return false;
    }
  }
  return true;
};

const safeParseAuditDetails = (rawDetails) => {
  if (!rawDetails) return {};
  if (typeof rawDetails !== 'string') return rawDetails;
  try {
    return JSON.parse(rawDetails);
  } catch {
    return {};
  }
};

export const getUnacknowledgedPriceUpdateLogs = async () => {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: auditRows, error } = await supabase
    .from('audit_logs')
    .select('id, created_at, action, details')
    .in('action', [
      'SUPPLIER_CATALOG_PRICES_UPDATED',
      'SUPPLIER_CATALOG_ITEM_ADDED',
      'SUPPLIER_CATALOG_ITEM_REMOVED',
      'SUPPLIER_PRICE_UPDATES_READ'
    ])
    .gte('created_at', thirtyDaysAgo)
    .order('created_at', { ascending: false });

  if (error) throw error;

  const parsedRows = (auditRows || []).map((row) => ({
    ...row,
    parsedDetails: safeParseAuditDetails(row.details),
    timestampMs: new Date(row.created_at).getTime()
  }));

  const lastReadSupplierAt = {};
  const lastReadItemAt = {};

  for (const row of parsedRows) {
    if (row.action !== 'SUPPLIER_PRICE_UPDATES_READ') continue;
    const suppId = row.parsedDetails?.supplier_id ? String(row.parsedDetails.supplier_id) : null;
    if (!suppId) continue;

    const itemId = row.parsedDetails?.product_id || row.parsedDetails?.ingredient_id
      ? String(row.parsedDetails?.product_id || row.parsedDetails?.ingredient_id)
      : null;
    if (itemId) {
      const itemKey = `${suppId}_${itemId}`;
      if (!lastReadItemAt[itemKey] || row.timestampMs > lastReadItemAt[itemKey]) {
        lastReadItemAt[itemKey] = row.timestampMs;
      }
    } else if (!lastReadSupplierAt[suppId] || row.timestampMs > lastReadSupplierAt[suppId]) {
      lastReadSupplierAt[suppId] = row.timestampMs;
    }
  }

  const unacknowledgedLogs = [];
  for (const row of parsedRows) {
    if (
      row.action !== 'SUPPLIER_CATALOG_PRICES_UPDATED' &&
      row.action !== 'SUPPLIER_CATALOG_ITEM_ADDED' &&
      row.action !== 'SUPPLIER_CATALOG_ITEM_REMOVED'
    ) {
      continue;
    }
    const details = row.parsedDetails;
    const suppId = details?.supplier_id ? String(details.supplier_id) : null;
    if (!suppId) continue;

    const supplierReadAt = lastReadSupplierAt[suppId] || 0;
    if (row.timestampMs <= supplierReadAt) continue;

    const unreadFilter = (list) =>
      (Array.isArray(list) ? list : []).filter((ch) => {
        const targetId = ch?.product_id || ch?.ingredient_id;
        if (!ch || !targetId) return false;
        const itemReadAt = lastReadItemAt[`${suppId}_${String(targetId)}`] || 0;
        return row.timestampMs > itemReadAt;
      });

    const priceChanges = row.action === 'SUPPLIER_CATALOG_PRICES_UPDATED' ? unreadFilter(details.price_changes) : [];
    const addedItems = row.action === 'SUPPLIER_CATALOG_ITEM_ADDED' ? unreadFilter(details.added_items) : [];
    const removedItems = row.action === 'SUPPLIER_CATALOG_ITEM_REMOVED' ? unreadFilter(details.removed_items) : [];

    if (priceChanges.length === 0 && addedItems.length === 0 && removedItems.length === 0) continue;

    const eventType =
      row.action === 'SUPPLIER_CATALOG_ITEM_ADDED'
        ? 'ADDED'
        : row.action === 'SUPPLIER_CATALOG_ITEM_REMOVED'
          ? 'REMOVED'
          : 'PRICE';

    unacknowledgedLogs.push({
      id: row.id,
      created_at: row.created_at,
      supplier_id: details.supplier_id,
      supplier_name: details.supplier_name || 'Supplier',
      items_count: details.items_count || priceChanges.length || addedItems.length || removedItems.length || 0,
      event_type: eventType,
      price_changes: priceChanges,
      added_items: addedItems,
      removed_items: removedItems
    });
  }

  return unacknowledgedLogs;
};

export const getSuppliers = async () => {
  const fullSelect = `
      *,
      supplier_ingredients (
        ingredient_id,
        default_purchase_unit,
        default_conversion_factor,
        default_price,
        ingredients ( name, unit )
      ),
      supplier_products (
        product_id,
        default_purchase_unit,
        default_conversion_factor,
        default_price,
        products ( id, name, category, estimated_cost, track_stock, shelf_life_days )
      )
    `;
  const legacySelect = `
      *,
      supplier_ingredients (
        ingredient_id,
        default_purchase_unit,
        default_conversion_factor,
        default_price,
        ingredients ( name, unit )
      )
    `;

  let { data, error } = await supabase.from("suppliers").select(fullSelect).order("name");
  if (error && isMissingSupplierProductSchema(error)) {
    const fallback = await supabase.from("suppliers").select(legacySelect).order("name");
    data = (fallback.data || []).map((s) => ({ ...s, supplier_products: [] }));
    error = fallback.error;
  }

  if (error) throw error;
  if (!data || data.length === 0) return [];

  try {
    const priceLogs = await getUnacknowledgedPriceUpdateLogs();
    const offeredIdsBySupplier = new Map(
      data.map((supp) => [
        String(supp.id),
        new Set([
          ...(supp.supplier_ingredients || []).map((si) => String(si.ingredient_id)),
          ...(supp.supplier_products || []).map((sp) => String(sp.product_id))
        ])
      ])
    );

    const updatesBySupplier = {};
    const seenBySupplier = {};
    for (const log of priceLogs) {
      const suppId = log.supplier_id;
      if (!suppId) continue;

      if (!updatesBySupplier[suppId]) {
        updatesBySupplier[suppId] = {
          last_updated_at: log.created_at,
          changes_count: 0,
          price_count: 0,
          added_count: 0,
          removed_count: 0,
          items: {},
          removed_items: []
        };
        seenBySupplier[suppId] = new Set();
      }

      const seen = seenBySupplier[suppId];
      const offeredSet = offeredIdsBySupplier.get(String(suppId)) || new Set();

      for (const ch of log.price_changes || []) {
        const key = String(ch.product_id || ch.ingredient_id);
        if (seen.has(key) || !offeredSet.has(key)) continue;
        seen.add(key);
        updatesBySupplier[suppId].items[key] = { ...ch, change_type: 'PRICE_UPDATED' };
        updatesBySupplier[suppId].price_count += 1;
        updatesBySupplier[suppId].changes_count += 1;
      }

      for (const ch of log.added_items || []) {
        const key = String(ch.product_id || ch.ingredient_id);
        if (seen.has(key) || !offeredSet.has(key)) continue;
        seen.add(key);
        updatesBySupplier[suppId].items[key] = {
          ...ch,
          change_type: 'ADDED',
          updated_at: ch.updated_at || log.created_at
        };
        updatesBySupplier[suppId].added_count += 1;
        updatesBySupplier[suppId].changes_count += 1;
      }

      for (const ch of log.removed_items || []) {
        const key = String(ch.product_id || ch.ingredient_id);
        if (seen.has(key) || offeredSet.has(key)) continue;
        seen.add(key);
        updatesBySupplier[suppId].removed_items.push({
          ...ch,
          change_type: 'REMOVED',
          updated_at: ch.updated_at || log.created_at
        });
        updatesBySupplier[suppId].removed_count += 1;
        updatesBySupplier[suppId].changes_count += 1;
      }
    }

    return data.map(supp => ({
      is_archived: Boolean(supp.is_archived || (supp.description && supp.description.startsWith('[ARCHIVED]'))),
      ...supp,
      recent_price_updates: updatesBySupplier[supp.id]?.changes_count > 0 ? updatesBySupplier[supp.id] : null
    }));
  } catch (err) {
    console.warn('Failed to attach recent price updates to suppliers:', err);
    return data;
  }
};

// Builds validated supplier catalog rows (shared by supplier_ingredients and supplier_products).
const buildSupplierCatalogMappings = async ({
  supplierId,
  items,
  ids,
  idKey,
  sourceTable,
  sourceSelect,
  defaultPriceCol = 'cost_per_purchase_unit',
  existingPriceMap = new Map()
}) => {
  if (Array.isArray(items) && items.length > 0) {
    const missingIds = items
      .filter((i) => (i.default_conversion_factor ?? i.conversion_factor ?? '') === '')
      .map((i) => i[idKey]);
    const defaultsById = new Map();
    if (missingIds.length > 0) {
      const { data: defs } = await supabase.from(sourceTable).select(sourceSelect).in('id', missingIds);
      (defs || []).forEach((d) => defaultsById.set(String(d.id), d));
    }
    return items.map((item) => {
      const itemId = item[idKey];
      const def = defaultsById.get(String(itemId));
      const rawFactor = item.default_conversion_factor ?? item.conversion_factor ?? def?.conversion_factor;
      const hasFactor = rawFactor !== undefined && rawFactor !== null && rawFactor !== '';
      const conversionFactor = hasFactor
        ? validateNumberBound(rawFactor, {
            label: 'Conversion factor',
            min: LIMITS.CONVERSION_FACTOR_MIN,
            max: LIMITS.CONVERSION_FACTOR_MAX,
            allowZero: false
          })
        : 1;

      let finalPrice;
      if (existingPriceMap.has(itemId)) {
        finalPrice = parseFloat(existingPriceMap.get(itemId)) || 0;
      } else {
        const rawPrice = item.default_price ?? item.price ?? item.unit_price;
        const hasPrice = rawPrice !== undefined && rawPrice !== null && rawPrice !== '';
        finalPrice = hasPrice
          ? validateNumberBound(rawPrice, {
              label: 'Supplier item price',
              min: LIMITS.PURCHASE_COST_MIN,
              max: LIMITS.PURCHASE_COST_MAX
            })
          : 0;
      }

      return {
        supplier_id: supplierId,
        [idKey]: itemId,
        default_purchase_unit: item.default_purchase_unit || item.purchase_unit || def?.purchase_unit || 'Unit',
        default_conversion_factor: conversionFactor,
        default_price: finalPrice
      };
    });
  }

  if (Array.isArray(ids) && ids.length > 0) {
    const { data: defs } = await supabase.from(sourceTable).select(sourceSelect).in('id', ids);
    const defMap = Object.fromEntries((defs || []).map((row) => [row.id, row]));
    return ids.map((id) => {
      const def = defMap[id] || {};
      return {
        supplier_id: supplierId,
        [idKey]: id,
        default_purchase_unit: def.purchase_unit || 'Unit',
        default_conversion_factor: parseFloat(def.conversion_factor) || 1,
        default_price: parseFloat(def[defaultPriceCol]) || 0
      };
    });
  }

  return [];
};

const buildSupplierIngredientMappings = (supplierId, ingredientItems, ingredientIds, existingPriceMap = new Map()) =>
  buildSupplierCatalogMappings({
    supplierId,
    items: ingredientItems,
    ids: ingredientIds,
    idKey: 'ingredient_id',
    sourceTable: 'ingredients',
    sourceSelect: 'id, purchase_unit, conversion_factor, cost_per_purchase_unit',
    defaultPriceCol: 'cost_per_purchase_unit',
    existingPriceMap
  });

const buildSupplierProductMappings = (supplierId, productItems, productIds, existingPriceMap = new Map()) =>
  buildSupplierCatalogMappings({
    supplierId,
    items: productItems,
    ids: productIds,
    idKey: 'product_id',
    sourceTable: 'products',
    sourceSelect: 'id, estimated_cost',
    defaultPriceCol: 'estimated_cost',
    existingPriceMap
  });

export const sanitizeSupplierDetails = (details = {}) => {
  const payload = { ...details };
  payload.name = validateTextLength(payload.name, {
    label: 'Supplier name',
    min: 1,
    max: LIMITS.NAME_MAX_LEN,
    required: true
  });

  if (payload.contact_person !== undefined && payload.contact_person !== null) {
    payload.contact_person = validateTextLength(payload.contact_person, {
      label: 'Contact person',
      min: 1,
      max: 100,
      required: false
    });
  }

  if (payload.email !== undefined && payload.email !== null) {
    payload.email = validateTextLength(payload.email, {
      label: 'Email',
      min: 1,
      max: 120,
      required: false
    });
  }

  if (payload.address !== undefined && payload.address !== null) {
    payload.address = validateTextLength(payload.address, {
      label: 'Address',
      min: 1,
      max: 250,
      required: false
    });
  }

  if (payload.lead_time_days !== undefined && payload.lead_time_days !== null && payload.lead_time_days !== '') {
    const days = validateNumberBound(payload.lead_time_days, { label: 'Delivery lead time (days)', min: 0, max: 60 });
    if (!Number.isInteger(days)) {
      const err = new Error('Delivery lead time (days) must be a whole number between 0 and 60.');
      err.status = 400;
      throw err;
    }
    payload.lead_time_days = days;
  } else {
    delete payload.lead_time_days;
  }

  if (!payload.contact_info && (payload.contact_person || payload.contact_number || payload.email)) {
    payload.contact_info = [payload.contact_person, payload.contact_number, payload.email].filter(Boolean).join(' | ');
  }
  return payload;
};

export const createSupplier = async (supplierData) => {
  const { ingredient_ids, ingredient_items, product_ids, product_items, ...details } = supplierData;
  const payload = sanitizeSupplierDetails(details);
  const [prebuiltMappings, prebuiltProdMappings] = await Promise.all([
    buildSupplierIngredientMappings(null, ingredient_items, ingredient_ids),
    buildSupplierProductMappings(null, product_items, product_ids)
  ]);

  let res = await supabase.from("suppliers").insert([payload]).select().single();
  if (res.error && res.error.message && res.error.message.includes('description')) {
    delete payload.description;
    res = await supabase.from("suppliers").insert([payload]).select().single();
  }
  if (res.error) throw res.error;
  const data = res.data;

  const mappings = prebuiltMappings.map(m => ({ ...m, supplier_id: data.id }));
  if (mappings.length > 0) {
    const { error: mappingError } = await supabase
      .from("supplier_ingredients")
      .insert(mappings);
    if (mappingError) throw mappingError;
  }

  const prodMappings = prebuiltProdMappings.map(m => ({ ...m, supplier_id: data.id }));
  if (prodMappings.length > 0) {
    const { error: prodMapErr } = await supabase
      .from("supplier_products")
      .insert(prodMappings);
    if (prodMapErr) {
      if (isMissingSupplierProductSchema(prodMapErr)) throw schemaNotMigratedError();
      throw prodMapErr;
    }
  }

  return data;
};

export const updateSupplier = async (id, supplierData) => {
  const { ingredient_ids, ingredient_items, product_ids, product_items, ...details } = supplierData;
  const payload = sanitizeSupplierDetails(details);

  // Keep existing supplier prices so admin edits do not overwrite prices set by the supplier.
  const [{ data: existingSupplierItems }, prodExistingRes] = await Promise.all([
    supabase
      .from("supplier_ingredients")
      .select("ingredient_id, default_price")
      .eq("supplier_id", id),
    supabase
      .from("supplier_products")
      .select("product_id, default_price")
      .eq("supplier_id", id)
  ]);
  const existingPriceMap = new Map((existingSupplierItems || []).map(r => [r.ingredient_id, r.default_price]));
  const hasSupplierProductsTable = !prodExistingRes.error || !isMissingSupplierProductSchema(prodExistingRes.error);
  const existingProductPriceMap = new Map(
    (hasSupplierProductsTable ? prodExistingRes.data || [] : []).map(r => [r.product_id, r.default_price])
  );

  // Validate and build new mappings before mutating the supplier or deleting old mappings
  const [mappings, prodMappings] = await Promise.all([
    buildSupplierIngredientMappings(id, ingredient_items, ingredient_ids, existingPriceMap),
    buildSupplierProductMappings(id, product_items, product_ids, existingProductPriceMap)
  ]);
  if (prodMappings.length > 0 && !hasSupplierProductsTable) {
    throw schemaNotMigratedError();
  }

  let res = await supabase.from("suppliers").update(payload).eq("id", id).select().single();
  if (res.error && res.error.message && res.error.message.includes('description')) {
    delete payload.description;
    res = await supabase.from("suppliers").update(payload).eq("id", id).select().single();
  }
  if (res.error) throw res.error;
  const data = res.data;

  await supabase
    .from("supplier_ingredients")
    .delete()
    .eq("supplier_id", id);

  if (mappings.length > 0) {
    const { error: mappingError } = await supabase
      .from("supplier_ingredients")
      .insert(mappings);
    if (mappingError) throw mappingError;
  }

  if (hasSupplierProductsTable && (product_items !== undefined || product_ids !== undefined)) {
    const { error: delProdErr } = await supabase
      .from("supplier_products")
      .delete()
      .eq("supplier_id", id);
    if (delProdErr) throw delProdErr;

    if (prodMappings.length > 0) {
      const { error: prodMapErr } = await supabase
        .from("supplier_products")
        .insert(prodMappings);
      if (prodMapErr) throw prodMapErr;
    }
  }

  return data;
};

export const archiveSupplier = async (id) => {
  let { error } = await supabase.from("suppliers").update({ is_archived: true }).eq("id", id);
  if (error && (error.message.includes('is_archived') || error.code === '42703')) {
    const { data: s } = await supabase.from("suppliers").select("description").eq("id", id).single();
    const currentDesc = s?.description || '';
    const newDesc = currentDesc.startsWith('[ARCHIVED]') ? currentDesc : `[ARCHIVED] ${currentDesc}`.trim();
    const fallback = await supabase.from("suppliers").update({ description: newDesc }).eq("id", id);
    if (fallback.error) throw fallback.error;
  } else if (error) {
    throw error;
  }
  return { success: true };
};

export const restoreSupplier = async (id) => {
  let { error } = await supabase.from("suppliers").update({ is_archived: false }).eq("id", id);
  if (error && (error.message.includes('is_archived') || error.code === '42703')) {
    const { data: s } = await supabase.from("suppliers").select("description").eq("id", id).single();
    const currentDesc = s?.description || '';
    const newDesc = currentDesc.replace(/^\[ARCHIVED\]\s*/, '').trim();
    const fallback = await supabase.from("suppliers").update({ description: newDesc || null }).eq("id", id);
    if (fallback.error) throw fallback.error;
  } else if (error) {
    throw error;
  }
  return { success: true };
};

export const deleteSupplier = async (id) => {
  return archiveSupplier(id);
};

// Schema capability flags are cached so failed fallback queries are not repeated on every request.
let hasPoReceiptHistoryCol = true;
let hasPoProductIdCol = true;

const PO_AUDIT_ACTIONS = [
  'RAW_MATERIAL_STOCK_RECEIVED',
  'PRODUCT_STOCK_RECEIVED',
  'SUPPLIER_PO_ITEM_RESPONSE',
  'SHOP_PO_PROPOSAL_RESPONSE',
  'PURCHASE_ORDER_CREATED',
  'SUPPLIER_PO_DECLINED',
  'PURCHASE_ORDER_STATUS_UPDATED',
  'PURCHASE_ORDER_CANCELLED',
  'PURCHASE_ORDER_RESCHEDULED'
];

// Fetch all PO-related audit logs in pages to get past PostgREST's 1,000-row cap.
const fetchPoAuditLogs = async () => {
  try {
    const PAGE_SIZE = 1000;
    const allLogs = [];
    let offset = 0;
    while (true) {
      const { data: logs, error } = await supabase
        .from('audit_logs')
        .select('created_at, action, details')
        .in('action', PO_AUDIT_ACTIONS)
        .order('created_at', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;
      if (!logs || logs.length === 0) break;
      allLogs.push(...logs);
      if (logs.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return allLogs;
  } catch (err) {
    console.error('Error fetching PO audit logs:', err);
    return [];
  }
};

// Enriches PO items with the actual multi-receive batch events from audit logs.
const enrichPOsWithReceiptHistory = async (pos, preloadedLogs = null) => {
  if (!pos || pos.length === 0) return pos;

  try {
    const logs = preloadedLogs
      ? preloadedLogs.filter(l => l.action === 'RAW_MATERIAL_STOCK_RECEIVED' || l.action === 'PRODUCT_STOCK_RECEIVED')
      : (await supabase
          .from('audit_logs')
          .select('created_at, details')
          .in('action', ['RAW_MATERIAL_STOCK_RECEIVED', 'PRODUCT_STOCK_RECEIVED'])
          .order('created_at', { ascending: true })).data;

    if (!logs || logs.length === 0) return pos;

    const receiptMap = {}; // key: `${po_id}_${item_id}` -> [ { date, quantity } ]
    for (const log of logs) {
      try {
        const d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
        const targetId = d?.product_id || d?.ingredient_id;
        if (d?.po_id && targetId) {
          const key = `${d.po_id}_${targetId}`;
          if (!receiptMap[key]) receiptMap[key] = [];
          receiptMap[key].push({
            date: log.created_at,
            quantity: Number(d.purchase_qty || d.quantity_added || 1)
          });
        }
      } catch {
        // Ignore malformed audit JSON details
      }
    }

    // Attach to items if they don't already have multi-batch receipt_history
    for (const po of pos) {
      if (po.purchase_order_items) {
        for (const item of po.purchase_order_items) {
          const targetId = item.product_id || item.ingredient_id;
          const key = `${po.id}_${targetId}`;
          if (receiptMap[key] && receiptMap[key].length > 0) {
            item.receipt_history = receiptMap[key];
          }
        }
      }
    }
  } catch (err) {
    console.error('Error enriching POs with receipt history from audit logs:', err);
  }

  return pos;
};

// Enriches POs with decline reasons, cancellation reasons and overdue metrics.
const enrichPOsWithMetadata = async (pos, preloadedLogs = null) => {
  if (!pos || pos.length === 0) return pos;

  const todayManila = getManilaDateOnly();
  const metadataActions = new Set([
    'PURCHASE_ORDER_CREATED',
    'SUPPLIER_PO_DECLINED',
    'PURCHASE_ORDER_STATUS_UPDATED',
    'PURCHASE_ORDER_CANCELLED',
    'PURCHASE_ORDER_RESCHEDULED'
  ]);

  try {
    const logs = preloadedLogs
      ? [...preloadedLogs].filter(l => metadataActions.has(l.action)).reverse()
      : (await supabase
          .from('audit_logs')
          .select('created_at, details, action')
          .in('action', Array.from(metadataActions))
          .order('created_at', { ascending: false })).data;

    const declineMap = {};
    const cancellationMap = {};
    const rescheduleMap = {};
    const notesMap = {};

    if (logs) {
      for (const log of logs) {
        try {
          const d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
          const poId = d?.po_id;
          if (!poId) continue;

          const decReason = d?.decline_reason || d?.declineReason;
          if (decReason && !declineMap[poId]) {
            declineMap[poId] = decReason;
          }

          const canReason = d?.cancellation_reason || d?.cancellationReason || (log.action === 'PURCHASE_ORDER_CANCELLED' ? d?.reason : null);
          if (canReason && !cancellationMap[poId]) {
            cancellationMap[poId] = canReason;
          }

          if (log.action === 'PURCHASE_ORDER_RESCHEDULED' || (d?.expected_date && d?.reschedule_reason)) {
            if (!rescheduleMap[poId]) rescheduleMap[poId] = [];
            rescheduleMap[poId].push({
              date: log.created_at,
              new_expected_date: d.expected_date,
              new_expected_time: d.expected_time || null,
              reason: d.reschedule_reason || d.reason || null
            });
          }

          if (log.action === 'PURCHASE_ORDER_CREATED' && d?.notes && !notesMap[poId]) {
            notesMap[poId] = d.notes;
          }
        } catch {
        // Ignore malformed audit JSON details
      }
      }
    }

    for (const po of pos) {
      if (!po.decline_reason && declineMap[po.id]) {
        po.decline_reason = declineMap[po.id];
      }
      if (po.decline_reason) {
        po.declineReason = po.decline_reason;
      }

      if (!po.cancellation_reason && cancellationMap[po.id]) {
        po.cancellation_reason = cancellationMap[po.id];
      }
      if (po.cancellation_reason) {
        po.cancellationReason = po.cancellation_reason;
      }

      if (rescheduleMap[po.id]) {
        po.reschedule_history = rescheduleMap[po.id];
      }

      if (!po.notes && notesMap[po.id]) {
        po.notes = notesMap[po.id];
      }

      const isOverdue = isPurchaseOrderOverdue(po);
      let daysOverdue = 0;
      if (isOverdue) {
        const diffMs = new Date(todayManila + 'T00:00:00') - new Date(String(po.expected_date).split('T')[0] + 'T00:00:00');
        daysOverdue = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));
      }
      po.is_overdue = isOverdue;
      po.days_overdue = daysOverdue;
    }
  } catch (err) {
    console.error('Error enriching POs with metadata from audit logs:', err);
  }

  return pos;
};

// Enriches PO items with supplier proposals and shop decisions from audit logs.
const enrichPOsWithSupplierProposals = async (pos, preloadedLogs = null) => {
  if (!pos || pos.length === 0) return pos;

  try {
    const logs = preloadedLogs
      ? preloadedLogs.filter(l => l.action === 'SUPPLIER_PO_ITEM_RESPONSE' || l.action === 'SHOP_PO_PROPOSAL_RESPONSE')
      : (await supabase
          .from('audit_logs')
          .select('created_at, action, details')
          .in('action', ['SUPPLIER_PO_ITEM_RESPONSE', 'SHOP_PO_PROPOSAL_RESPONSE'])
          .order('created_at', { ascending: true })).data;

    if (!logs || logs.length === 0) return pos;

    const poItemResponses = {}; // po_id -> { item_id -> { status, proposed_date, reason, responded_at } }
    const poShopDecisions = {}; // po_id -> { item_id -> { decision, decided_at, split_into_backorder } }

    for (const log of logs) {
      try {
        const d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
        if (log.action === 'SUPPLIER_PO_ITEM_RESPONSE' && d?.po_id && Array.isArray(d.items)) {
          if (!poItemResponses[d.po_id]) poItemResponses[d.po_id] = {};
          d.items.forEach(item => {
            poItemResponses[d.po_id][item.item_id] = {
              status: item.status, // 'AVAILABLE' | 'PROPOSED_DATE' | 'UNAVAILABLE'
              proposed_date: item.proposed_date || null,
              reason: item.reason || null,
              responded_at: log.created_at
            };
          });
        } else if (log.action === 'SHOP_PO_PROPOSAL_RESPONSE' && d?.po_id && d?.item_id) {
          if (!poShopDecisions[d.po_id]) poShopDecisions[d.po_id] = {};
          poShopDecisions[d.po_id][d.item_id] = {
            decision: d.decision, // 'ACCEPTED' | 'DECLINED'
            decided_at: log.created_at,
            split_into_backorder: d.split_into_backorder
          };
        }
      } catch {
        // Ignore malformed audit JSON details
      }
    }

    for (const po of pos) {
      const itemRespMap = poItemResponses[po.id] || {};
      const decisionMap = poShopDecisions[po.id] || {};
      let totalProposalsCount = 0;
      let pendingProposalsCount = 0;
      let unavailableCount = 0;

      if (po.purchase_order_items) {
        for (const item of po.purchase_order_items) {
          const resp = itemRespMap[item.id];
          const dec = decisionMap[item.id];

          if (resp) {
            item.supplier_response = resp;
            if (resp.status === 'PROPOSED_DATE') {
              totalProposalsCount++;
              if (!dec) {
                pendingProposalsCount++;
              }
            } else if (resp.status === 'UNAVAILABLE') {
              unavailableCount++;
            }
          }
          if (dec) {
            item.shop_decision = dec;
          }
        }
      }

      po.has_proposals = totalProposalsCount > 0;
      po.pending_proposals_count = pendingProposalsCount;
      po.has_unavailable_items = unavailableCount > 0;
    }
  } catch (err) {
    console.error('Error enriching POs with supplier proposals from audit logs:', err);
  }

  return pos;
};

const getPoSelectColumns = () => `
  *,
  suppliers ( name ),
  purchase_order_items (
    id,
    ingredient_id,
    ${hasPoProductIdCol ? 'product_id,' : ''}
    quantity,
    quantity_received,
    is_received,
    unit_price,
    subtotal,
    purchase_unit,
    conversion_factor,
    ${hasPoReceiptHistoryCol ? 'receipt_history,' : ''}
    ${hasPoProductIdCol ? 'products ( id, name, category, stock_quantity, track_stock, shelf_life_days ),' : ''}
    ingredients ( id, name, category, unit, is_perishable, default_shelf_life_days )
  )
`;

const enrichPOsWithIngredientPerishability = (pos = [], metaMap = {}, expiryMap = {}, scheduleMap = {}) =>
  (pos || []).map((po) => ({
    ...po,
    expected_time: scheduleMap?.[po.id]?.expected_time || null,
    purchase_order_items: (po.purchase_order_items || []).map((item) => {
      const storedExp = expiryMap?.[item.id];
      const resolvedExpiry = item.expiry_date || storedExp?.expiry_date || null;
      const resolvedBatch = item.batch_code || storedExp?.batch_code || null;
      // Supplier split of this line into lots with different expiries (null = one expiry for all).
      const expiryLots = Array.isArray(storedExp?.lots) && storedExp.lots.length > 1 ? storedExp.lots : null;
      item = { ...item, expiry_lots: expiryLots };
      if (item?.products) {
        const shelfDays = Number(item.products.shelf_life_days) > 0 ? Number(item.products.shelf_life_days) : null;
        return {
          ...item,
          expiry_date: resolvedExpiry,
          batch_code: resolvedBatch,
          products: {
            ...item.products,
            is_perishable: Boolean(shelfDays),
            default_shelf_life_days: shelfDays,
            shelf_life_source: shelfDays ? 'ITEM' : 'NONE'
          }
        };
      }
      if (!item?.ingredients) {
        return { ...item, expiry_date: resolvedExpiry, batch_code: resolvedBatch };
      }
      const perishability = batchService.getIngredientPerishability(item.ingredients, metaMap);
      return {
        ...item,
        expiry_date: resolvedExpiry,
        batch_code: resolvedBatch,
        ingredients: {
          ...item.ingredients,
          is_perishable: perishability.is_perishable,
          default_shelf_life_days: perishability.default_shelf_life_days,
          shelf_life_source: perishability.source
        }
      };
    })
  }));

const fetchPurchaseOrders = async (supplierId = null) => {
  const buildQuery = () => {
    let query = supabase
      .from("purchase_orders")
      .select(getPoSelectColumns());
    if (supplierId !== null && supplierId !== undefined) {
      query = query.eq("supplier_id", supplierId);
    }
    return query.order("created_at", { ascending: false });
  };

  const [poRes, auditLogs, metaMap, expiryMap, scheduleMap] = await Promise.all([
    buildQuery(),
    fetchPoAuditLogs(),
    batchService.getPerishabilityMetaMap().catch(() => ({})),
    getPoItemExpiriesMap().catch(() => ({})),
    getPoScheduleTimesMap().catch(() => ({}))
  ]);

  let { data, error } = poRes;

  // Retry cleanly without optional columns that do not exist yet in Postgres.
  for (let attempt = 0; attempt < 2 && error; attempt++) {
    let retried = false;
    const msg = String(error.message || "").toLowerCase();
    if (hasPoReceiptHistoryCol && (error.code === '42703' || msg.includes('receipt_history'))) {
      hasPoReceiptHistoryCol = false;
      retried = true;
    }
    if (hasPoProductIdCol && isMissingSupplierProductSchema(error)) {
      hasPoProductIdCol = false;
      retried = true;
    }
    if (!retried) break;
    const fallback = await buildQuery();
    data = fallback.data;
    error = fallback.error;
  }
  if (error) throw error;

  const withReceipts = await enrichPOsWithReceiptHistory(data, auditLogs);
  const withProposals = await enrichPOsWithSupplierProposals(withReceipts, auditLogs);
  const withMeta = await enrichPOsWithMetadata(withProposals, auditLogs);
  return enrichPOsWithIngredientPerishability(withMeta, metaMap, expiryMap, scheduleMap);
};

export const getPurchaseOrders = async () => fetchPurchaseOrders(null);

export const getPurchaseOrdersBySupplier = async (supplierId) => fetchPurchaseOrders(supplierId);

export const createPurchaseOrder = async (poData) => {
  // poData should look like: { supplier_id, expected_date, notes, items: [{ ingredient_id, quantity, unit_price }] }
  const { items, notes, ...poDetails } = poData;
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error('Purchase order must include at least one item.');
    err.status = 400;
    throw err;
  }

  const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

  const { data: supplier, error: supplierErr } = await supabase
    .from('suppliers').select('id').eq('id', poDetails.supplier_id ?? null).maybeSingle();
  if (supplierErr) throw supplierErr;
  if (!supplier) throw badRequest('Supplier not found.');

  if (items.some((i) => (!i?.ingredient_id && !i?.product_id) || (i?.ingredient_id && i?.product_id))) {
    throw badRequest('Every item must include either an ingredient_id or a product_id.');
  }
  const ingredientIds = [...new Set(items.filter((i) => i.ingredient_id).map((i) => i.ingredient_id))];
  const productIds = [...new Set(items.filter((i) => i.product_id).map((i) => i.product_id))];

  const [ingRes, ingCatRes, prodRes, prodCatRes] = await Promise.all([
    ingredientIds.length > 0 ? supabase.from('ingredients').select('id').in('id', ingredientIds) : Promise.resolve({ data: [], error: null }),
    ingredientIds.length > 0
      ? supabase.from('supplier_ingredients').select('ingredient_id, default_price').eq('supplier_id', supplier.id).in('ingredient_id', ingredientIds)
      : Promise.resolve({ data: [], error: null }),
    productIds.length > 0 ? supabase.from('products').select('id, track_stock, is_archived').in('id', productIds) : Promise.resolve({ data: [], error: null }),
    productIds.length > 0
      ? supabase.from('supplier_products').select('product_id, default_price').eq('supplier_id', supplier.id).in('product_id', productIds)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (ingRes.error) throw ingRes.error;
  if (ingCatRes.error) throw ingCatRes.error;
  if (prodRes.error) throw prodRes.error;
  if (prodCatRes.error) {
    if (isMissingSupplierProductSchema(prodCatRes.error)) throw schemaNotMigratedError();
    throw prodCatRes.error;
  }

  const knownIngredients = new Set((ingRes.data || []).map((r) => String(r.id)));
  if (ingredientIds.some((id) => !knownIngredients.has(String(id)))) {
    throw badRequest('One or more ingredients do not exist.');
  }
  const knownProducts = new Set((prodRes.data || []).filter((r) => r.track_stock && !r.is_archived).map((r) => String(r.id)));
  if (productIds.some((id) => !knownProducts.has(String(id)))) {
    throw badRequest('One or more stock-tracked products do not exist or are archived.');
  }

  const ingCatalogPrice = new Map((ingCatRes.data || []).map((r) => [String(r.ingredient_id), r.default_price]));
  const prodCatalogPrice = new Map((prodCatRes.data || []).map((r) => [String(r.product_id), r.default_price]));

  const validatedItems = items.map((item) => {
    const quantity = validateNumberBound(item?.quantity, {
      label: 'Purchase order item quantity',
      min: LIMITS.PO_QTY_MIN,
      max: LIMITS.PO_QTY_MAX,
      allowZero: false
    });
    // Catalog price wins over the client value when the supplier lists this item.
    const catalog = item.product_id
      ? prodCatalogPrice.get(String(item.product_id))
      : ingCatalogPrice.get(String(item.ingredient_id));
    const unit_price = validateNumberBound(catalog ?? item?.unit_price, {
      label: 'Purchase order unit price',
      min: LIMITS.PURCHASE_COST_MIN,
      max: LIMITS.PURCHASE_COST_MAX
    });
    const hasConv = item?.conversion_factor !== undefined && item?.conversion_factor !== null && item?.conversion_factor !== '';
    const conversion_factor = hasConv
      ? validateNumberBound(item.conversion_factor, {
          label: 'Conversion factor',
          min: LIMITS.CONVERSION_FACTOR_MIN,
          max: LIMITS.CONVERSION_FACTOR_MAX,
          allowZero: false
        })
      : 1;

    return {
      ...item,
      quantity,
      unit_price,
      conversion_factor
    };
  });

  // Sum in integer centavos to avoid float drift.
  const total_amount = validatedItems.reduce((sum, item) => sum + Math.round(item.quantity * item.unit_price * 100), 0) / 100;
  const expected_time = normalizeExpectedTime(poDetails.expected_time);
  
  // Base PO payload with guaranteed existing columns
  const basePo = {
    supplier_id: poDetails.supplier_id,
    expected_date: poDetails.expected_date || null,
    total_amount,
    status: 'Pending'
  };

  // Notes are optional: retry without them if the column is missing from the schema cache.
  let po;
  let poError;

  if (notes) {
    const resWithNotes = await supabase
      .from("purchase_orders")
      .insert([{ ...basePo, notes }])
      .select()
      .single();

    if (resWithNotes.error && (resWithNotes.error.code === '42703' || resWithNotes.error.code === 'PGRST204' || resWithNotes.error.message?.toLowerCase().includes('notes'))) {
      const fallbackRes = await supabase
        .from("purchase_orders")
        .insert([basePo])
        .select()
        .single();
      po = fallbackRes.data;
      poError = fallbackRes.error;
    } else {
      po = resWithNotes.data;
      poError = resWithNotes.error;
    }
  } else {
    const res = await supabase
      .from("purchase_orders")
      .insert([basePo])
      .select()
      .single();
    po = res.data;
    poError = res.error;
  }

  if (poError) throw poError;

  const hasProductLines = validatedItems.some((i) => Boolean(i.product_id));
  const itemsToInsert = validatedItems.map(item => ({
    purchase_order_id: po.id,
    ingredient_id: item.ingredient_id || null,
    ...(hasProductLines ? { product_id: item.product_id || null } : {}),
    quantity: item.quantity,
    unit_price: item.unit_price,
    subtotal: Math.round(item.quantity * item.unit_price * 100) / 100,
    purchase_unit: item.purchase_unit || 'Unit',
    conversion_factor: item.conversion_factor
  }));

  const { error: itemsError } = await supabase
    .from("purchase_order_items")
    .insert(itemsToInsert);

  if (itemsError) {
    await supabase.from("purchase_orders").delete().eq("id", po.id); // no orphan PO
    throw itemsError;
  }

  if (expected_time) {
    await savePoScheduleTime(po.id, expected_time);
    po.expected_time = expected_time;
  } else {
    po.expected_time = null;
  }

  return po;
};

// Same promise-mutex pattern as batchService/posOperationsService: serializes read-check-write per PO.
// shortcut: in-process only; multi-instance deploys rely on the conditional status write below.
const poLocks = new Map();
const withPoLock = async (key, fn) => {
  const prev = poLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  poLocks.set(key, prev.then(() => current, () => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (poLocks.get(key) === current) {
      poLocks.delete(key);
    }
  }
};

// Every PO status the app writes (staff UI, supplier portal, supplier item responses).
const PO_STATUSES = [
  'Pending', 'Proposal Pending', 'Partially Accepted', 'Accepted', 'To Be Delivered',
  'Delivering', 'Postponed', 'Partial', 'Received', 'Declined', 'Cancelled'
];
const SUPPLIER_RESPONSE_STATUSES = ['Pending', 'Proposal Pending'];

// Statuses a supplier may move a PO to, keyed by current status (anything else is a 409).
// Proposal Pending/Partially Accepted can't be Accepted by the supplier: the shop resolves proposals.
export const SUPPLIER_TRANSITIONS = {
  Pending: ['Accepted', 'Declined', 'Postponed'],
  'Proposal Pending': ['Declined'],
  'Partially Accepted': ['Declined'],
  Accepted: ['To Be Delivered', 'Delivering', 'Postponed', 'Declined'],
  'To Be Delivered': ['Delivering', 'Postponed', 'Declined'],
  Delivering: ['Postponed', 'Declined'],
  Postponed: ['Accepted', 'To Be Delivered', 'Delivering', 'Declined'],
  Partial: ['To Be Delivered', 'Delivering', 'Postponed']
};
export const isSupplierTransitionAllowed = (from, to) =>
  (SUPPLIER_TRANSITIONS[from] || []).includes(to);

/** 'Received' when every item is fully in, 'Partial' when some stock arrived, null when none did. */
export const derivePoReceiptStatus = (items) => {
  const list = items || [];
  if (!list.some((i) => Number(i.quantity_received || 0) > 0)) return null;
  return list.every((i) => Number(i.quantity_received || 0) >= Number(i.quantity || 0)) ? 'Received' : 'Partial';
};

export const updatePurchaseOrderStatus = (id, status = null, ...rest) => {
  let canonicalStatus = null;
  if (status) {
    canonicalStatus = PO_STATUSES.find((s) => s.toLowerCase() === String(status).toLowerCase());
    if (!canonicalStatus) {
      const err = new Error(`Invalid status. Allowed: ${PO_STATUSES.join(', ')}`);
      err.status = 400;
      return Promise.reject(err);
    }
  }
  return withPoLock(String(id), () => updatePurchaseOrderStatusUnlocked(id, canonicalStatus, ...rest));
};

const updatePurchaseOrderStatusUnlocked = async (id, status = null, items_received = [], expected_date = null, reason = null, expected_time = undefined) => {
  const hasExpectedTimeInput = expected_time !== undefined && expected_time !== null;
  const normalizedExpectedTime = hasExpectedTimeInput ? normalizeExpectedTime(expected_time) : undefined;
  const { data: existingPO, error: existingErr } = await supabase
    .from("purchase_orders")
    .select("id, status")
    .eq("id", id)
    .single();

  if (existingErr || !existingPO) {
    const err = new Error("Purchase order not found.");
    err.status = 404;
    throw err;
  }

  const currentStatusLower = String(existingPO.status || "").toLowerCase();
  const isTerminalStatus = ["received", "cancelled", "declined"].includes(currentStatusLower);
  if (isTerminalStatus) {
    const err = new Error(`Cannot update purchase order because its status is already ${existingPO.status}.`);
    err.status = 400;
    throw err;
  }

  if (Array.isArray(items_received) && items_received.length > 0) {
    for (const item of items_received) {
      validateNumberBound(item?.quantity_received_now, {
        label: 'Quantity received',
        min: LIMITS.PO_QTY_MIN,
        max: LIMITS.PO_QTY_MAX,
        allowZero: false
      });
      batchService.validateOptionalExpiryDate(item?.expiry_date, { rejectPast: true });
      batchService.validateOptionalBatchCode(item?.batch_code);
    }
  }

  // Each line is received by one Postgres function (batch + stock + quantity_received in one
  // transaction, capped at the remaining quantity), so a retried click can never double-count stock.
  const appliedReceipts = [];
  let receiveError = null;
  if (items_received && items_received.length > 0 && ['pending', 'proposal pending', 'partially accepted'].includes(currentStatusLower)) {
    const err = new Error(`This order is still "${existingPO.status}"; the supplier must accept it before stock can be received.`);
    err.status = 409;
    throw err;
  }
  // Stock can only be received once the supplier has actually sent it (Delivering) or part of it is in (Partial).
  if (items_received && items_received.length > 0 && ['accepted', 'to be delivered', 'postponed'].includes(currentStatusLower)) {
    const err = new Error(`This order is "${existingPO.status}", so it has not been sent yet. Receive it once the supplier marks it Delivering.`);
    err.status = 409;
    throw err;
  }
  if (items_received && items_received.length > 0 && !isTerminalStatus) {
    for (const item of items_received) {
      try {
      const rawQtyNow = validateNumberBound(item.quantity_received_now, {
        label: 'Quantity received',
        min: LIMITS.PO_QTY_MIN,
        max: LIMITS.PO_QTY_MAX,
        allowZero: false
      });

      const received = await batchService.receivePurchaseOrderItem({
        po_id: id,
        po_item_id: item.id,
        quantity: rawQtyNow,
        batch_code: item.batch_code || null,
        expiry_date: item.expiry_date || null,
        purchase_unit: item.purchase_unit || 'Unit'
      });
      if (!received) continue; // not on this PO, or nothing left to receive

      appliedReceipts.push({
        ingredient_id: received.ingredient_id || null,
        product_id: received.product_id || null,
        new_stock: received.new_stock ?? null,
        quantity_received_now: Number(received.quantity_received_now),
        conversion_factor: Number(received.conversion_factor),
        purchase_unit: item.purchase_unit || 'Unit',
        batch_code: received.batch?.batch_code || null,
        expiry_date: received.batch?.expiry_date || null
      });
      } catch (err) {
        // Earlier lines are already in stock; stop here, record them, then report the failure.
        if (appliedReceipts.length === 0) throw err;
        receiveError = err;
        break;
      }
    }
    if (receiveError && !status) status = 'Partial';
  }

  // Received/Partial must reflect what was actually received, not what the caller claims;
  // otherwise a bare status call could close the PO without adding any stock.
  if (status === 'Received' || status === 'Partial') {
    const { data: poItems, error: poItemsErr } = await supabase
      .from("purchase_order_items")
      .select("quantity, quantity_received")
      .eq("purchase_order_id", id);
    if (poItemsErr) throw poItemsErr;
    status = derivePoReceiptStatus(poItems);
    if (!status) {
      const err = new Error("Record the received quantities before marking this order Received.");
      err.status = 400;
      throw err;
    }
  }

  const updates = {};
  if (status) {
    updates.status = status;
    if (status === 'Received' || status === 'Partial') {
      updates.received_at = new Date().toISOString();
    }
  }
  if (expected_date) {
    updates.expected_date = expected_date;
  }
  if (reason) {
    const sUpper = (status || '').toUpperCase();
    if (sUpper === 'DECLINED') {
      updates.decline_reason = reason;
    } else if (sUpper === 'CANCELLED') {
      updates.cancellation_reason = reason;
    }
  }

  // Conditional on the status we read: a concurrent writer (e.g. another server instance) that
  // already moved the PO makes this match zero rows instead of silently overwriting it.
  const writeStatus = (u) => {
    let q = supabase.from("purchase_orders").update(u).eq("id", id);
    q = existingPO.status == null ? q.is("status", null) : q.eq("status", existingPO.status);
    return q.select().single();
  };

  let data;
  let result = await writeStatus(updates);

  if (result.error && (result.error.code === '42703' || result.error.message?.includes('decline_reason') || result.error.message?.includes('cancellation_reason'))) {
    // If decline_reason or cancellation_reason column doesn't exist yet, retry without custom columns
    delete updates.decline_reason;
    delete updates.cancellation_reason;
    result = await writeStatus(updates);
    if (!result.error) {
      data = result.data;
      if (reason) {
        const sUpper = (status || '').toUpperCase();
        if (sUpper === 'DECLINED') {
          data.decline_reason = reason;
          data.declineReason = reason;
        } else if (sUpper === 'CANCELLED') {
          data.cancellation_reason = reason;
          data.cancellationReason = reason;
        }
      }
    }
  }

  if (result.error) {
    if (result.error.code === 'PGRST116') {
      const err = new Error("Purchase order status changed while this update was in progress. Refresh and try again.");
      err.status = 409;
      throw err;
    }
    throw result.error;
  }
  data = data || result.data;
  if (hasExpectedTimeInput) {
    await savePoScheduleTime(id, normalizedExpectedTime);
    if (data && typeof data === 'object') data.expected_time = normalizedExpectedTime;
  }
  if (receiveError) {
    receiveError.message = `${appliedReceipts.length} line(s) were received and saved; the rest failed: ${receiveError.message}`;
    throw receiveError;
  }

  if (data && typeof data === 'object') {
    Object.defineProperty(data, '_appliedReceipts', {
      value: appliedReceipts,
      enumerable: false
    });
  }

  return data;
};

// Supplier submits item availability, proposed dates, or reasons for unavailable items
export const submitSupplierItemResponses = async (poId, items, supplierUserId) => {
  // items: [{ item_id, status: 'AVAILABLE' | 'PROPOSED_DATE' | 'UNAVAILABLE', proposed_date, reason }]
  const hasProposed = items.some(i => i.status === 'PROPOSED_DATE');
  const hasAvailable = items.some(i => i.status === 'AVAILABLE');
  const allUnavailable = items.length > 0 && items.every(i => i.status === 'UNAVAILABLE');

  let newPOStatus = 'Accepted';
  if (allUnavailable) {
    newPOStatus = 'Declined';
  } else if (hasProposed) {
    newPOStatus = 'Proposal Pending';
  } else if (hasAvailable && items.some(i => i.status === 'UNAVAILABLE')) {
    newPOStatus = 'Partially Accepted';
  }

  // Conditional write: a Received/Cancelled/in-delivery PO can't be reopened by a late supplier response.
  const { data: updatedPO, error: poErr } = await withPoLock(String(poId), () => supabase
    .from('purchase_orders')
    .update({ status: newPOStatus })
    .eq('id', poId)
    .in('status', SUPPLIER_RESPONSE_STATUSES)
    .select()
    .single());

  if (poErr?.code === 'PGRST116') {
    const err = new Error(`Item responses can only be submitted while the order is ${SUPPLIER_RESPONSE_STATUSES.join(' or ')}.`);
    err.status = 409;
    throw err;
  }
  if (poErr) throw poErr;

  await logAudit('SUPPLIER_PO_ITEM_RESPONSE', supplierUserId, {
    po_id: poId,
    items,
    new_status: newPOStatus
  });

  return updatedPO;
};

const EXPIRY_EDIT_LOCKED_STATUSES = new Set(["delivering", "in transit", "received", "cancelled", "declined"]);

/** Returns true when a supplier can still encode/edit batch expiry dates for a PO status. */
export const isSupplierExpiryEditable = (status) =>
  !EXPIRY_EDIT_LOCKED_STATUSES.has(String(status || "").trim().toLowerCase());

const MAX_EXPIRY_LOTS = 20;

/**
 * Validates a supplier's split of one PO line into lots with different expiry dates.
 * Returns null when the line is not split (fewer than 2 lots); otherwise the lots sorted
 * earliest-expiry first. Lot quantities must add up exactly to what is still to be delivered.
 */
export const cleanExpiryLots = (lots, lineRemaining, label = "item") => {
  if (!Array.isArray(lots) || lots.length < 2) return null;
  const bad = (msg) => Object.assign(new Error(`${label}: ${msg}`), { status: 400 });
  if (lots.length > MAX_EXPIRY_LOTS) throw bad(`at most ${MAX_EXPIRY_LOTS} lots per item.`);

  const seenCodes = new Set();
  let total = 0;
  const cleaned = lots.map((lot, i) => {
    const quantity = Number(lot?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) throw bad(`lot ${i + 1} quantity must be more than 0.`);
    if (!lot?.expiry_date) throw bad(`lot ${i + 1} needs an expiration date.`);
    const expiry_date = batchService.validateOptionalExpiryDate(lot.expiry_date, { rejectPast: true });
    const batch_code = batchService.validateOptionalBatchCode(lot?.batch_code);
    if (batch_code) {
      const key = batch_code.toLowerCase();
      if (seenCodes.has(key)) throw bad(`lot code "${batch_code}" is used twice.`);
      seenCodes.add(key);
    }
    total += quantity;
    return { quantity, expiry_date, batch_code };
  });

  if (Math.abs(total - Number(lineRemaining)) > 1e-6) {
    throw bad(`lot quantities add up to ${total} but ${Number(lineRemaining)} are being delivered.`);
  }
  return cleaned.sort((a, b) => String(a.expiry_date).localeCompare(String(b.expiry_date)));
};

/** Saves supplier-encoded batch expiry dates / lot codes for a PO's items. */
export const saveSupplierItemExpiries = async (poId, items = [], supplierUserId = null) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw Object.assign(new Error("Items expiry list is required."), { status: 400 });
  }

  const { data: po, error: poErr } = await supabase
    .from("purchase_orders")
    .select("id, status, supplier_id, purchase_order_items(id, ingredient_id, quantity, quantity_received)")
    .eq("id", poId)
    .single();
  if (poErr || !po) {
    throw Object.assign(new Error("Purchase order not found."), { status: 404 });
  }
  if (!isSupplierExpiryEditable(po.status)) {
    throw Object.assign(new Error(`Cannot edit expiry dates for a ${po.status} purchase order.`), { status: 409 });
  }

  const poItemsById = new Map((po.purchase_order_items || []).map((i) => [String(i.id), i]));
  const cleaned = [];
  for (const entry of items) {
    const itemId = String(entry?.item_id || entry?.id || "");
    const poItem = poItemsById.get(itemId);
    if (!poItem) {
      throw Object.assign(new Error("One or more items do not belong to this purchase order."), { status: 400 });
    }
    const remaining = Math.max(0, Number(poItem.quantity || 0) - Number(poItem.quantity_received || 0));
    const lots = cleanExpiryLots(entry?.lots, remaining, entry?.name ? String(entry.name).slice(0, 80) : "Item");
    if (lots) {
      // The line-level date is the earliest lot, so the "all expiries set" checks keep working.
      cleaned.push({ item_id: itemId, expiry_date: lots[0].expiry_date, batch_code: null, lots });
      continue;
    }
    const expiry_date = entry?.expiry_date
      ? batchService.validateOptionalExpiryDate(entry.expiry_date, { rejectPast: true })
      : null;
    const batch_code = batchService.validateOptionalBatchCode(entry?.batch_code);
    cleaned.push({ item_id: itemId, expiry_date, batch_code, lots: null });
  }

  // Store-wide lock: all POs share one cms_content row. Distinct key; nothing inside takes a PO lock.
  await withPoLock(`store:${PO_EXPIRIES_STORE_KEY}`, async () => {
    const map = await getPoItemExpiriesMap();
    for (const c of cleaned) {
      if (c.expiry_date || c.batch_code) {
        map[c.item_id] = {
          expiry_date: c.expiry_date || null,
          batch_code: c.batch_code || null,
          ...(c.lots ? { lots: c.lots } : {}),
          updated_at: new Date().toISOString()
        };
      } else {
        delete map[c.item_id];
      }
    }
    await savePoItemExpiriesMap(map);

    if (hasPoItemExpiryCols !== false) {
      for (const c of cleaned) {
        const { error: upErr } = await supabase
          .from("purchase_order_items")
          .update({ expiry_date: c.expiry_date, batch_code: c.batch_code })
          .eq("id", c.item_id)
          .eq("purchase_order_id", poId);
        if (upErr) {
          if (isMissingPoItemCol(upErr)) {
            hasPoItemExpiryCols = false;
            break;
          }
          throw upErr;
        }
        hasPoItemExpiryCols = true;
      }
    }
  });

  if (supplierUserId) {
    await logAudit("SUPPLIER_PO_EXPIRIES_SAVED", supplierUserId, {
      po_id: poId,
      items_count: cleaned.length
    });
  }

  return { success: true, items: cleaned };
};

/** Blocks dispatch until every active perishable item on the PO has a valid future expiry date. */
export const validatePoExpiryDatesBeforeDelivery = async (poId) => {
  const [allPOs] = await Promise.all([fetchPurchaseOrders(null)]);
  const po = (allPOs || []).find((p) => String(p.id) === String(poId));
  if (!po) {
    throw Object.assign(new Error("Purchase order not found."), { status: 404 });
  }

  const todayManila = getManilaDateOnly();
  const missing = [];
  for (const item of po.purchase_order_items || []) {
    if (item.supplier_response?.status === "UNAVAILABLE") continue;
    if (item.is_received || Number(item.quantity_received || 0) >= Number(item.quantity || 0)) continue;
    if (!poLineIsPerishable(item)) continue;
    const exp = item.expiry_date ? String(item.expiry_date).split("T")[0] : "";
    if (!exp || exp < todayManila) {
      missing.push(poLineName(item));
    }
  }

  if (missing.length > 0) {
    throw Object.assign(
      new Error(`Enter valid future expiration dates for all items before marking for delivery: ${missing.join(", ")}.`),
      { status: 400 }
    );
  }
};

// Shop accepts or declines proposed delivery date for an unavailable item
export const respondToSupplierProposal = async (poId, itemId, decision, splitIntoBackorder, userId) => {
  if (!['ACCEPTED', 'DECLINED'].includes(decision)) {
    throw Object.assign(new Error("decision must be 'ACCEPTED' or 'DECLINED'."), { status: 400 });
  }

  const { data: statusPO, error: statusErr } = await supabase
    .from('purchase_orders')
    .select('status')
    .eq('id', poId)
    .maybeSingle();
  if (statusErr) throw statusErr;
  if (!statusPO) throw Object.assign(new Error('Purchase order not found.'), { status: 404 });
  if (statusPO.status !== 'Proposal Pending') {
    throw Object.assign(new Error(`Purchase order has no pending proposals (status: ${statusPO.status}).`), { status: 409 });
  }

  let backorderPO = null;

  if (decision === 'ACCEPTED') {
    const { data: origPO } = await supabase
      .from('purchase_orders')
      .select('*, purchase_order_items(*)')
      .eq('id', poId)
      .single();

    const targetItem = origPO?.purchase_order_items?.find(i => i.id === itemId);

    // shortcut: bounded to the newest 500 proposal logs (no DB-side JSON filter), raise if POs outlive that window
    const { data: recentLogs } = await supabase
      .from('audit_logs')
      .select('details')
      .eq('action', 'SUPPLIER_PO_ITEM_RESPONSE')
      .order('created_at', { ascending: false })
      .limit(500);

    let proposedDate = origPO?.expected_date;
    for (const log of (recentLogs || [])) {
      try {
        const d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
        if (String(d?.po_id) === String(poId) && Array.isArray(d.items)) {
          const match = d.items.find(it => String(it.item_id) === String(itemId));
          if (match?.proposed_date) {
            proposedDate = match.proposed_date;
            break;
          }
        }
      } catch {
        // Ignore malformed audit JSON details
      }
    }

    const todayManila = getManilaDateOnly();
    const manilaHour = getManilaDate().getHours();
    const minBackorderDate = (() => {
      if (manilaHour >= 17) {
        const d = new Date(`${todayManila}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 1);
        return d.toISOString().split('T')[0];
      }
      return todayManila;
    })();
    if (!proposedDate || String(proposedDate).split('T')[0] < minBackorderDate) {
      proposedDate = minBackorderDate;
    }

    if (splitIntoBackorder && targetItem && origPO) {
      const boTotal = Number(targetItem.quantity) * Number(targetItem.unit_price);
      const { data: createdPO, error: boErr } = await supabase
        .from('purchase_orders')
        .insert([{
          supplier_id: origPO.supplier_id,
          expected_date: proposedDate,
          total_amount: boTotal,
          status: 'Accepted'
        }])
        .select()
        .single();

      if (boErr) throw boErr;

      if (createdPO) {
        backorderPO = createdPO;
        const { error: boItemError } = await supabase
          .from('purchase_order_items')
          .insert([{
            purchase_order_id: createdPO.id,
            ingredient_id: targetItem.ingredient_id || null,
            ...(targetItem.product_id ? { product_id: targetItem.product_id } : {}),
            quantity: targetItem.quantity,
            unit_price: targetItem.unit_price,
            subtotal: targetItem.subtotal,
            purchase_unit: targetItem.purchase_unit,
            conversion_factor: targetItem.conversion_factor
          }]);

        if (boItemError) {
          await supabase.from('purchase_orders').delete().eq('id', createdPO.id);
          throw boItemError;
        }

        const { error: deleteOrigItemErr } = await supabase
          .from('purchase_order_items')
          .delete()
          .eq('id', targetItem.id)
          .eq('purchase_order_id', poId);

        if (deleteOrigItemErr) throw deleteOrigItemErr;

        const updatedOrigTotal = Math.max(
          0,
          Math.round(((Number(origPO.total_amount) || 0) - boTotal) * 100) / 100
        );
        const { error: updateOrigPoErr } = await supabase
          .from('purchase_orders')
          .update({ total_amount: updatedOrigTotal })
          .eq('id', poId);

        if (updateOrigPoErr) throw updateOrigPoErr;

        await logAudit('BACKORDER_PO_CREATED', userId, {
          parent_po_id: poId,
          backorder_po_id: createdPO.id,
          ...(targetItem.product_id ? { product_id: targetItem.product_id } : { ingredient_id: targetItem.ingredient_id })
        });
      }
    }
  }

  // Audit only after the action succeeded
  await logAudit('SHOP_PO_PROPOSAL_RESPONSE', userId, {
    po_id: poId,
    item_id: itemId,
    decision,
    split_into_backorder: splitIntoBackorder
  });

  const { data: checkPO } = await supabase
    .from('purchase_orders')
    .select('*, purchase_order_items(*)')
    .eq('id', poId)
    .single();

  if (checkPO && checkPO.status === 'Proposal Pending') {
    const [enriched] = await enrichPOsWithSupplierProposals([checkPO]);
    if (enriched && enriched.pending_proposals_count === 0) {
      await supabase
        .from('purchase_orders')
        .update({ status: 'Accepted' })
        .eq('id', poId)
        .eq('status', 'Proposal Pending');
    }
  }

  return { success: true, backorderPO };
};

export const resolveSupplierIdForUser = async (user) => {
  let supplierId = user?.supplier_id || null;
  if (!supplierId && user?.id) {
    const { data: userData } = await supabase
      .from('users')
      .select('supplier_id')
      .eq('id', user.id)
      .single();
    supplierId = userData?.supplier_id || null;
  }
  if (!supplierId) {
    const err = new Error('Your account is not linked to a supplier.');
    err.status = 403;
    throw err;
  }
  return supplierId;
};

export const getSupplierOwnCatalogForUser = async (user) => {
  const supplierId = await resolveSupplierIdForUser(user);
  const fullSupplierQuery = () =>
    supabase
      .from('suppliers')
      .select(`
        id,
        name,
        contact_person,
        contact_number,
        email,
        address,
        supplier_ingredients (
          ingredient_id,
          default_purchase_unit,
          default_conversion_factor,
          default_price,
          ingredients ( id, name, brand, unit, category )
        ),
        supplier_products (
          product_id,
          default_purchase_unit,
          default_conversion_factor,
          default_price,
          products ( id, name, category, estimated_cost, track_stock, shelf_life_days )
        )
      `)
      .eq('id', supplierId)
      .single();

  let [supRes, ingRes, prodRes] = await Promise.all([
    fullSupplierQuery(),
    supabase
      .from('ingredients')
      .select('id, name, brand, unit, category, purchase_unit, conversion_factor')
      .eq('is_archived', false)
      .order('name'),
    supabase
      .from('products')
      .select('id, name, category, estimated_cost, shelf_life_days, track_stock')
      .eq('track_stock', true)
      .eq('is_archived', false)
      .order('name')
  ]);

  if (supRes.error && isMissingSupplierProductSchema(supRes.error)) {
    const fallbackSup = await supabase
      .from('suppliers')
      .select(`
        id,
        name,
        contact_person,
        contact_number,
        email,
        address,
        supplier_ingredients (
          ingredient_id,
          default_purchase_unit,
          default_conversion_factor,
          default_price,
          ingredients ( id, name, brand, unit, category )
        )
      `)
      .eq('id', supplierId)
      .single();
    supRes = { data: fallbackSup.data ? { ...fallbackSup.data, supplier_products: [] } : null, error: fallbackSup.error };
  }

  if (supRes.error) throw supRes.error;
  if (ingRes.error) throw ingRes.error;
  if (prodRes.error) throw prodRes.error;

  const data = supRes.data;
  const offeredIngIds = new Set((data?.supplier_ingredients || []).map((si) => String(si.ingredient_id)));
  const available_ingredients = (ingRes.data || []).filter((ing) => !offeredIngIds.has(String(ing.id)));
  const offeredProdIds = new Set((data?.supplier_products || []).map((sp) => String(sp.product_id)));
  const available_products = (prodRes.data || []).filter((p) => !offeredProdIds.has(String(p.id)));
  const material_requests = (await getMaterialRequests().catch(() => []))
    .filter((r) => String(r.supplier_id) === String(supplierId));
  return { ...data, available_ingredients, available_products, material_requests };
};

const sameText = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() === String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();

// Same name AND same brand ("" = no brand): a different brand is a different raw material.
const findActiveIngredient = async (cleanName, brand) => {
  const { data, error } = await supabase.from('ingredients').select('id, name, brand').eq('is_archived', false);
  if (error) throw error;
  return (data || []).find((x) => sameText(x.name, cleanName) && sameText(x.brand, brand));
};

const describeItem = (x) => (x.brand ? `${x.name} (${x.brand})` : x.name);

const insertIngredientRow = async (f, lowStockAlert = 0) => {
  const unitCost = f.price > 0 ? Math.round((f.price / f.conversion_factor) * 10000) / 10000 : 0;
  const { data, error } = await supabase
    .from('ingredients')
    .insert([{
      name: f.name,
      brand: f.brand || null,
      category: f.category,
      unit: f.unit,
      stock_quantity: 0,
      low_stock_alert: lowStockAlert,
      purchase_unit: f.purchase_unit,
      conversion_factor: f.conversion_factor,
      cost_per_purchase_unit: f.price,
      unit_cost: unitCost,
      is_archived: false
    }])
    .select('id, name, brand, unit, category, purchase_unit, conversion_factor')
    .single();
  if (error) {
    if (error.code === '23505') throw httpErr(409, `"${describeItem(f)}" already exists in the store catalog.`);
    throw error;
  }
  return data;
};

export const addSupplierCatalogItemForUser = async (user, body = {}) => {
  const supplierId = await resolveSupplierIdForUser(user);
  const { ingredient_id, product_id, default_price, default_purchase_unit, default_conversion_factor, new_ingredient } = body || {};

  const price = validateNumberBound(default_price ?? 0, {
    label: 'Catalog item price',
    min: LIMITS.PURCHASE_COST_MIN,
    max: LIMITS.PURCHASE_COST_MAX
  });

  const { data: supplierInfo, error: supErr } = await supabase
    .from('suppliers')
    .select('id, name')
    .eq('id', supplierId)
    .single();
  if (supErr || !supplierInfo) throw httpErr(404, 'Supplier profile not found.');

  // Add an existing stock-tracked finished product to the supplier's catalog.
  if (product_id) {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID_RE.test(String(product_id))) throw httpErr(400, 'Invalid product_id format.');
    const { data: targetProduct, error: prodErr } = await supabase
      .from('products')
      .select('id, name, category, estimated_cost, shelf_life_days, track_stock, is_archived')
      .eq('id', product_id)
      .single();
    if (prodErr || !targetProduct || targetProduct.is_archived || !targetProduct.track_stock) {
      throw httpErr(404, 'Selected stock-tracked product was not found or is archived.');
    }

    const { data: existingProdRow, error: exProdErr } = await supabase
      .from('supplier_products')
      .select('product_id')
      .match({ supplier_id: supplierId, product_id: targetProduct.id })
      .maybeSingle();
    if (exProdErr) {
      if (isMissingSupplierProductSchema(exProdErr)) throw schemaNotMigratedError();
      throw exProdErr;
    }
    if (existingProdRow) throw httpErr(409, `"${targetProduct.name}" is already in your catalog.`);

    const cleanPurchaseUnit = validatePurchaseUnit(default_purchase_unit || 'Piece');
    const rawConv = Number(default_conversion_factor);
    const convFactor = Number.isFinite(rawConv) && rawConv > 0 ? rawConv : 1;

    const { data: insertedProd, error: insProdErr } = await supabase
      .from('supplier_products')
      .insert([{
        supplier_id: supplierId,
        product_id: targetProduct.id,
        default_purchase_unit: cleanPurchaseUnit,
        default_conversion_factor: convFactor,
        default_price: price
      }])
      .select(`
        product_id,
        default_purchase_unit,
        default_conversion_factor,
        default_price,
        products ( id, name, category, estimated_cost, track_stock, shelf_life_days )
      `)
      .single();
    if (insProdErr) throw insProdErr;

    await syncProductCostFromSuppliers(targetProduct.id);

    return {
      item: insertedProd,
      supplier_id: supplierId,
      supplier_name: supplierInfo.name || 'Supplier',
      is_new_material: false,
      added_item: {
        product_id: targetProduct.id,
        ingredient_name: targetProduct.name,
        item_type: 'PRODUCT',
        new_price: price,
        new_unit: cleanPurchaseUnit,
        is_new_material: false,
        updated_at: new Date().toISOString()
      }
    };
  }

  // A brand-new raw material is only a request: the shop approves it before it enters the inventory.
  if (!ingredient_id && new_ingredient && typeof new_ingredient === 'object') {
    const name = validateTextLength(new_ingredient.name, { label: 'Item name', min: 2, max: 100, required: true }).replace(/\s+/g, ' ');
    const fields = {
      name,
      brand: validateTextLength(new_ingredient.brand, { label: 'Brand', min: 0, max: 60, required: false }) || null,
      category: String(new_ingredient.category || 'GENERAL').trim().toUpperCase().slice(0, 60) || 'GENERAL',
      unit: validateTextLength(new_ingredient.unit || 'G', { label: 'Base unit', min: 1, max: 20, required: true }).toUpperCase(),
      conversion_factor: validateNumberBound(new_ingredient.conversion_factor ?? default_conversion_factor ?? 1, {
        label: 'Conversion factor',
        min: LIMITS.CONVERSION_FACTOR_MIN,
        max: LIMITS.CONVERSION_FACTOR_MAX,
        allowZero: false
      }),
      purchase_unit: validatePurchaseUnit(default_purchase_unit || new_ingredient.purchase_unit || 'Pack'),
      price
    };
    const existing = await findActiveIngredient(fields.name, fields.brand);
    if (existing) throw httpErr(409, `"${describeItem(existing)}" already exists in the store catalog. Select it under Store Catalog instead.`);

    const request = await updateMaterialRequests((list) => {
      if (list.some((r) => r.status === 'PENDING' && sameText(r.name, fields.name) && sameText(r.brand, fields.brand))) {
        throw httpErr(409, `"${describeItem(fields)}" is already waiting for the shop's approval.`);
      }
      // Reviewed (rejected) requests are only history: make room by dropping the oldest of them.
      while (list.length >= MAX_MATERIAL_REQUESTS) {
        const old = list.findIndex((r) => r.status !== 'PENDING');
        if (old < 0) throw httpErr(429, 'Too many requests are waiting for approval. Ask the shop to review them first.');
        list.splice(old, 1);
      }
      const created = { id: randomUUID(), supplier_id: supplierId, supplier_name: supplierInfo.name || 'Supplier', ...fields, status: 'PENDING', requested_at: new Date().toISOString() };
      list.push(created);
      return created;
    });
    return { pending: true, request, supplier_id: supplierId, supplier_name: supplierInfo.name || 'Supplier' };
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!ingredient_id) throw httpErr(400, 'Select an existing raw material or provide new_ingredient details.');
  if (!UUID_RE.test(String(ingredient_id))) throw httpErr(400, 'Invalid ingredient_id format.');
  const { data: targetIngredient, error: ingErr } = await supabase
    .from('ingredients')
    .select('id, name, brand, unit, category, purchase_unit, conversion_factor, cost_per_purchase_unit, is_archived')
    .eq('id', ingredient_id)
    .single();
  if (ingErr || !targetIngredient || targetIngredient.is_archived) {
    throw httpErr(404, 'Selected raw material was not found or is archived.');
  }

  const { data: existingRow } = await supabase
    .from('supplier_ingredients')
    .select('ingredient_id')
    .match({ supplier_id: supplierId, ingredient_id: targetIngredient.id })
    .maybeSingle();
  if (existingRow) throw httpErr(409, `"${targetIngredient.name}" is already in your catalog.`);

  const cleanPurchaseUnit = validatePurchaseUnit(default_purchase_unit || targetIngredient.unit || 'Unit');
  const convFactor = Number(targetIngredient.conversion_factor) > 0
    ? Number(targetIngredient.conversion_factor)
    : (Number(default_conversion_factor) > 0 ? Number(default_conversion_factor) : 1);

  const { data: inserted, error: insertErr } = await supabase
    .from('supplier_ingredients')
    .insert([{
      supplier_id: supplierId,
      ingredient_id: targetIngredient.id,
      default_purchase_unit: cleanPurchaseUnit,
      default_conversion_factor: convFactor,
      default_price: price
    }])
    .select(`
      ingredient_id,
      default_purchase_unit,
      default_conversion_factor,
      default_price,
      ingredients ( id, name, brand, unit, category )
    `)
    .single();
  if (insertErr) throw insertErr;

  // The shop's cost follows the cheapest linked supplier price, so one supplier cannot overwrite the others.
  await syncIngredientCostFromSuppliers(targetIngredient.id);

  return {
    item: inserted,
    supplier_id: supplierId,
    supplier_name: supplierInfo.name || 'Supplier',
    is_new_material: false,
    added_item: {
      ingredient_id: targetIngredient.id,
      ingredient_name: describeItem(targetIngredient),
      new_price: price,
      new_unit: cleanPurchaseUnit,
      is_new_material: false,
      updated_at: new Date().toISOString()
    }
  };
};

/**
 * Supplier typing a new material name: up to 5 close matches from the store catalog, so duplicates are caught
 * before submitting. Never returns the whole catalog, other suppliers' names, or prices.
 */
export const getMaterialSuggestionsForUser = async (user, { name = '', brand = '' } = {}) => {
  const supplierId = await resolveSupplierIdForUser(user);
  const query = String(name).trim().slice(0, 100);
  const q = normalizeName(query);
  if (q.length < 2) return [];
  const [{ data: ings, error }, { data: mine, error: mineErr }] = await Promise.all([
    supabase.from('ingredients').select('id, name, brand, category, unit').eq('is_archived', false),
    supabase.from('supplier_ingredients').select('ingredient_id').eq('supplier_id', supplierId)
  ]);
  if (error) throw error;
  if (mineErr) throw mineErr;
  const mineIds = new Set((mine || []).map((r) => String(r.ingredient_id)));
  const rank = { exact: 0, same_name: 1, similar: 2 };
  return (ings || [])
    .map((i) => {
      const n = normalizeName(i.name);
      let match = null;
      if (n === q) match = sameText(i.brand, brand) ? 'exact' : 'same_name';
      else if ((n.length >= 3 && q.includes(n)) || (q.length >= 3 && n.includes(q)) || findSimilarName(query, [i.name])) match = 'similar';
      return match && { id: i.id, name: i.name, brand: i.brand || null, category: i.category, unit: i.unit, match, in_catalog: mineIds.has(String(i.id)) };
    })
    .filter(Boolean)
    .sort((a, b) => rank[a.match] - rank[b.match])
    .slice(0, 5);
};

/** Shop side: requests still waiting for a decision. */
export const listPendingMaterialRequests = async () =>
  (await getMaterialRequests()).filter((r) => r.status === 'PENDING');

/** Owner/Admin approves: the raw material is created and linked to the requesting supplier. */
export const approveMaterialRequest = async (requestId, existingIngredientId = null, lowStockAlert = 0) => updateMaterialRequests(async (list) => {
  const idx = list.findIndex((r) => r.id === requestId && r.status === 'PENDING');
  if (idx < 0) throw httpErr(404, 'Request not found or already reviewed.');
  const req = list[idx];

  // "Approve as existing": link the supplier to a raw material the shop already has instead of creating a duplicate.
  if (existingIngredientId) {
    const { data: target, error: tErr } = await supabase
      .from('ingredients')
      .select('id, name, brand, unit, is_archived')
      .eq('id', existingIngredientId)
      .maybeSingle();
    if (tErr) throw tErr;
    if (!target || target.is_archived) throw httpErr(404, 'That raw material was not found or is archived.');
    if (!sameText(target.unit, req.unit)) {
      throw httpErr(409, `"${describeItem(target)}" is counted in ${target.unit}, but this request is in ${req.unit}. Reject it and ask the supplier to re-request with the right unit.`);
    }
    const { data: linked } = await supabase.from('supplier_ingredients').select('ingredient_id')
      .match({ supplier_id: req.supplier_id, ingredient_id: target.id }).maybeSingle();
    if (linked) throw httpErr(409, `"${describeItem(target)}" is already in this supplier's catalog. Reject the request instead.`);
    const { error: linkErr } = await supabase.from('supplier_ingredients').insert([{
      supplier_id: req.supplier_id,
      ingredient_id: target.id,
      default_purchase_unit: req.purchase_unit,
      default_conversion_factor: req.conversion_factor,
      default_price: req.price
    }]);
    if (linkErr) throw linkErr;
    await syncIngredientCostFromSuppliers(target.id);
    list.splice(idx, 1);
    return { request: req, ingredient: target, linked_existing: true };
  }

  const existing = await findActiveIngredient(req.name, req.brand);
  if (existing) throw httpErr(409, `"${describeItem(existing)}" already exists in the inventory. Use "Approve as existing" to link the supplier to it, or reject this request.`);

  const ingredient = await insertIngredientRow(req, lowStockAlert);
  const { error: linkErr } = await supabase.from('supplier_ingredients').insert([{
    supplier_id: req.supplier_id,
    ingredient_id: ingredient.id,
    default_purchase_unit: req.purchase_unit,
    default_conversion_factor: req.conversion_factor,
    default_price: req.price
  }]);
  if (linkErr) {
    await supabase.from('ingredients').delete().eq('id', ingredient.id); // nothing references it yet
    throw linkErr;
  }
  list.splice(idx, 1);
  return { request: req, ingredient };
});

export const rejectMaterialRequest = async (requestId, reason) => updateMaterialRequests((list) => {
  const req = list.find((r) => r.id === requestId && r.status === 'PENDING');
  if (!req) throw httpErr(404, 'Request not found or already reviewed.');
  req.status = 'REJECTED';
  req.reviewed_at = new Date().toISOString();
  req.reject_reason = String(reason || '').trim().slice(0, 200) || null;
  return req;
});

/** Supplier withdraws one of their own requests (pending or already rejected). */
export const cancelMaterialRequestForUser = async (user, requestId) => {
  const supplierId = await resolveSupplierIdForUser(user);
  return updateMaterialRequests((list) => {
    const idx = list.findIndex((r) => r.id === requestId && String(r.supplier_id) === String(supplierId));
    if (idx < 0) throw httpErr(404, 'Request not found.');
    const [removed] = list.splice(idx, 1);
    return { supplier_id: supplierId, supplier_name: removed.supplier_name, request: removed };
  });
};

export const removeSupplierCatalogItemForUser = async (user, itemId, { itemType } = {}) => {
  const supplierId = await resolveSupplierIdForUser(user);
  if (!itemId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(itemId))) {
    const err = new Error('Valid catalog item ID is required.');
    err.status = 400;
    throw err;
  }

  const [{ data: existingIng, error: exErr }, prodLookupRes, { data: supplierInfo }] = await Promise.all([
    itemType === 'product'
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from('supplier_ingredients')
          .select('ingredient_id, default_price, default_purchase_unit, ingredients ( id, name )')
          .match({ supplier_id: supplierId, ingredient_id: itemId })
          .maybeSingle(),
    itemType === 'ingredient'
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from('supplier_products')
          .select('product_id, default_price, default_purchase_unit, products ( id, name )')
          .match({ supplier_id: supplierId, product_id: itemId })
          .maybeSingle(),
    supabase.from('suppliers').select('name').eq('id', supplierId).single()
  ]);
  if (exErr) throw exErr;
  if (prodLookupRes.error && !isMissingSupplierProductSchema(prodLookupRes.error)) throw prodLookupRes.error;

  const existingProd = prodLookupRes.data || null;
  if (!existingIng && !existingProd) {
    const err = new Error('Item not found in your catalog.');
    err.status = 404;
    throw err;
  }

  if (existingProd && (!existingIng || itemType === 'product')) {
    const { error: delProdErr } = await supabase
      .from('supplier_products')
      .delete()
      .match({ supplier_id: supplierId, product_id: itemId });
    if (delProdErr) throw delProdErr;
    await syncProductCostFromSuppliers(itemId);

    return {
      supplier_id: supplierId,
      supplier_name: supplierInfo?.name || 'Supplier',
      removed_item: {
        product_id: itemId,
        ingredient_name: existingProd.products?.name || 'Product',
        item_type: 'PRODUCT',
        old_price: parseFloat(existingProd.default_price) || 0,
        old_unit: existingProd.default_purchase_unit || 'Unit',
        updated_at: new Date().toISOString()
      }
    };
  }

  const { error: delErr } = await supabase
    .from('supplier_ingredients')
    .delete()
    .match({ supplier_id: supplierId, ingredient_id: itemId });
  if (delErr) throw delErr;
  await syncIngredientCostFromSuppliers(itemId);

  return {
    supplier_id: supplierId,
    supplier_name: supplierInfo?.name || 'Supplier',
    removed_item: {
      ingredient_id: itemId,
      ingredient_name: existingIng.ingredients?.name || 'Raw Material',
      old_price: parseFloat(existingIng.default_price) || 0,
      old_unit: existingIng.default_purchase_unit || 'Unit',
      updated_at: new Date().toISOString()
    }
  };
};

