import * as purchasingService from "../services/purchasingService.js";
import { logAudit } from "../utils/auditHelper.js";
import { invalidateAnalyticsCache } from "../routes/analytics.js";
import { LIMITS, validateNumberBound, validatePurchaseUnit } from "../utils/validationHelper.js";
import { syncIngredientCostFromSuppliers } from "../services/inventoryService.js";
import { getManilaDateOnly } from "../utils/dateUtils.js";

export const getSuppliers = async (req, res) => {
  try {
    const data = await purchasingService.getSuppliers();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const createSupplier = async (req, res) => {
  try {
    const { user_id: _userId, ...body } = req.body;
    const data = await purchasingService.createSupplier(body);
    
    await logAudit('SUPPLIER_CREATED', req.user.id, {
      supplier_id: data.id,
      name: data.name
    });

    res.status(201).json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const updateSupplier = async (req, res) => {
  try {
    const { id } = req.params;
    const { user_id: _userId, ...body } = req.body;
    const data = await purchasingService.updateSupplier(id, body);
    
    await logAudit('SUPPLIER_UPDATED', req.user.id, {
      supplier_id: data.id,
      name: data.name
    });

    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const archiveSupplier = async (req, res) => {
  try {
    const { id } = req.params;
    await purchasingService.archiveSupplier(id);
    await logAudit('SUPPLIER_ARCHIVED', req.user?.id || null, {
      supplier_id: id
    });
    res.json({ success: true, message: "Supplier archived successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const restoreSupplier = async (req, res) => {
  try {
    const { id } = req.params;
    await purchasingService.restoreSupplier(id);
    await logAudit('SUPPLIER_RESTORED', req.user?.id || null, {
      supplier_id: id
    });
    res.json({ success: true, message: "Supplier restored successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const deleteSupplier = async (req, res) => {
  try {
    const { id } = req.params;
    await purchasingService.archiveSupplier(id);
    await logAudit('SUPPLIER_ARCHIVED', req.user?.id || null, {
      supplier_id: id,
      source: 'delete_action'
    });
    res.json({ success: true, message: "Supplier archived successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const getPurchaseOrders = async (req, res) => {
  try {
    const data = await purchasingService.getPurchaseOrders();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const createPurchaseOrder = async (req, res) => {
  try {
    const { user_id: _userId, ...body } = req.body;
    if (!body.supplier_id) {
      return res.status(400).json({ error: 'supplier_id is required.' });
    }
    if (!Array.isArray(body.items) || body.items.length === 0) {
      return res.status(400).json({ error: 'Purchase order must include at least one item.' });
    }
    const data = await purchasingService.createPurchaseOrder(body);
    
    await logAudit('PURCHASE_ORDER_CREATED', req.user.id, {
      po_id: data.id,
      supplier_id: data.supplier_id,
      total_amount: data.total_amount,
      ...(data.expected_date ? { expected_date: data.expected_date } : {}),
      ...(data.expected_time ? { expected_time: data.expected_time } : {}),
      notes: body.notes || null
    });

    res.status(201).json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const updatePurchaseOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, items_received, expected_date, expected_time } = req.body;
    const rawReason = req.body.declineReason || req.body.decline_reason || req.body.cancellationReason || req.body.cancellation_reason || req.body.reason || req.body.reschedule_reason;

    const statusUpper = (status || '').toUpperCase();
    if (statusUpper === 'DECLINED') {
      if (!rawReason || typeof rawReason !== 'string' || !rawReason.trim()) {
        return res.status(400).json({ 
          error: 'A declineReason string is required when status is DECLINED.' 
        });
      }
    }

    if (statusUpper === 'CANCELLED') {
      if (!rawReason || typeof rawReason !== 'string' || !rawReason.trim()) {
        return res.status(400).json({ 
          error: 'A cancellation reason string is required when status is CANCELLED.' 
        });
      }
    }

    const reason = rawReason && typeof rawReason === 'string' ? rawReason.trim() : null;
    const authUserId = req.user.id;
    
    const data = await purchasingService.updatePurchaseOrderStatus(id, status, items_received, expected_date, reason, expected_time);
    
    let auditAction = 'PURCHASE_ORDER_STATUS_UPDATED';
    if (statusUpper === 'DECLINED') auditAction = 'SUPPLIER_PO_DECLINED';
    else if (statusUpper === 'CANCELLED') auditAction = 'PURCHASE_ORDER_CANCELLED';
    else if (expected_date && !status) auditAction = 'PURCHASE_ORDER_RESCHEDULED';

    await logAudit(auditAction, authUserId, {
      po_id: data.id,
      new_status: status || data.status,
      ...(expected_date ? { expected_date } : {}),
      ...(data.expected_time ? { expected_time: data.expected_time } : {}),
      ...(reason ? { reason } : {})
    });

    // Log each received item so it appears in Transaction Logs and Stock Movement reports.
    const receiptsToLog = Array.isArray(data?._appliedReceipts)
      ? data._appliedReceipts
      : (items_received || []).filter((item) => (item.ingredient_id || item.product_id) && Number(item.quantity_received_now) > 0);

    if (receiptsToLog.length > 0) {
      const { supabase } = await import("../config/supabaseClient.js");
      const { getIngredientById } = await import("../services/inventoryService.js");
      for (const item of receiptsToLog) {
        const conversion = Number(item.conversion_factor || 1);
        const baseUnitsAdded = Number(item.quantity_received_now) * conversion;

        if (item.product_id) {
          const { data: prod } = await supabase
            .from("products")
            .select("id, name, stock_quantity")
            .eq("id", item.product_id)
            .maybeSingle();
          if (!prod) continue;

          await logAudit('PRODUCT_STOCK_RECEIVED', authUserId, {
            product_id: item.product_id,
            name: prod.name,
            unit: 'pcs',
            quantity_added: baseUnitsAdded,
            new_stock: item.new_stock ?? prod.stock_quantity,
            source: 'purchase_order',
            po_id: id,
            purchase_unit: item.purchase_unit || 'Unit',
            purchase_qty: item.quantity_received_now,
            ...(item.batch_code ? { batch_code: item.batch_code } : {}),
            ...(item.expiry_date ? { expiry_date: item.expiry_date } : {})
          });
          continue;
        }

        if (!item.ingredient_id) continue;
        const ingredient = await getIngredientById(item.ingredient_id);
        if (!ingredient) continue;

        await logAudit('RAW_MATERIAL_STOCK_RECEIVED', authUserId, {
          ingredient_id: item.ingredient_id,
          name: ingredient.name,
          unit: ingredient.unit,
          quantity_added: baseUnitsAdded,
          new_stock: ingredient.stock_quantity,
          source: 'purchase_order',
          po_id: id,
          purchase_unit: item.purchase_unit || 'Unit',
          purchase_qty: item.quantity_received_now,
          ...(item.batch_code ? { batch_code: item.batch_code } : {}),
          ...(item.expiry_date ? { expiry_date: item.expiry_date } : {})
        });
      }
      invalidateAnalyticsCache();
    }

    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

const PO_STATUS_CANON = Object.fromEntries(
  Object.keys(purchasingService.SUPPLIER_TRANSITIONS).map((s) => [s.toLowerCase(), s])
);
const SUPPLIER_ALLOWED_STATUSES =['Accepted', 'Declined', 'To Be Delivered', 'Delivering', 'Postponed'];

export const getSupplierOwnOrders = async (req, res) => {
  try {
    const supplierId = req.user.supplier_id;
    if (!supplierId) {
      const { supabase } = await import("../config/supabaseClient.js");
      const { data: userData } = await supabase
        .from('users')
        .select('supplier_id')
        .eq('id', req.user.id)
        .single();
      
      if (!userData?.supplier_id) {
        return res.status(403).json({ error: 'Your account is not linked to a supplier.' });
      }
      req.user.supplier_id = userData.supplier_id;
    }

    const data = await purchasingService.getPurchaseOrdersBySupplier(req.user.supplier_id);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const updateSupplierOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, expected_date, expected_time } = req.body;
    const rawReason = req.body.declineReason || req.body.decline_reason || req.body.reason;

    // Match the status case-insensitively.
    const matchedStatus = SUPPLIER_ALLOWED_STATUSES.find(
      s => s.toLowerCase() === (status || '').toLowerCase()
    );

    if (!matchedStatus) {
      return res.status(400).json({ 
        error: `Invalid status. Suppliers can only set: ${SUPPLIER_ALLOWED_STATUSES.join(', ')}` 
      });
    }

    if (matchedStatus.toLowerCase() === 'declined') {
      if (!rawReason || typeof rawReason !== 'string' || !rawReason.trim()) {
        return res.status(400).json({
          error: 'A declineReason string is required when status is DECLINED.'
        });
      }
    }

    const declineReason = rawReason && typeof rawReason === 'string' ? rawReason.trim() : null;

    const { supabase } = await import("../config/supabaseClient.js");
    const { data: userData } = await supabase
      .from('users')
      .select('supplier_id')
      .eq('id', req.user.id)
      .single();

    if (!userData?.supplier_id) {
      return res.status(403).json({ error: 'Your account is not linked to a supplier.' });
    }

    // A supplier may only act on its own purchase orders.
    const { data: po } = await supabase
      .from('purchase_orders')
      .select('id, supplier_id, status')
      .eq('id', id)
      .single();

    if (!po || po.supplier_id !== userData.supplier_id) {
      return res.status(403).json({ error: 'You can only update your own purchase orders.' });
    }

    if (['received', 'cancelled', 'declined'].includes(String(po.status || '').toLowerCase())) {
      return res.status(400).json({
        error: `Cannot update purchase order because its status is already ${po.status}.`
      });
    }

    const currentStatus = PO_STATUS_CANON[String(po.status || '').toLowerCase()] || po.status;
    if (!purchasingService.isSupplierTransitionAllowed(currentStatus, matchedStatus)) {
      return res.status(409).json({
        error: `Cannot change purchase order from ${po.status} to ${matchedStatus}.`
      });
    }

    if (expected_date !== undefined && expected_date !== null && expected_date !== '') {
      const validShape = typeof expected_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(expected_date)
        && !Number.isNaN(Date.parse(expected_date));
      if (!validShape) {
        return res.status(400).json({ error: 'expected_date must be a valid YYYY-MM-DD date.' });
      }
      if (expected_date < getManilaDateOnly()) {
        return res.status(400).json({ error: 'expected_date cannot be in the past.' });
      }
    }

    if (matchedStatus === 'To Be Delivered' || matchedStatus === 'Delivering') {
      await purchasingService.validatePoExpiryDatesBeforeDelivery(id);
    }

    const cleanExpectedTime = expected_time !== undefined && expected_time !== null
      ? purchasingService.normalizeExpectedTime(expected_time)
      : undefined;
    const data = await purchasingService.updatePurchaseOrderStatus(id, matchedStatus, [], expected_date, declineReason, cleanExpectedTime);

    await logAudit(matchedStatus.toLowerCase() === 'declined' ? 'SUPPLIER_PO_DECLINED' : 'SUPPLIER_PO_STATUS_UPDATED', req.user.id, {
      po_id: id,
      new_status: matchedStatus,
      supplier_id: userData.supplier_id,
      ...(expected_date ? { expected_date } : {}),
      ...(cleanExpectedTime ? { expected_time: cleanExpectedTime } : {}),
      ...(declineReason ? { decline_reason: declineReason, declineReason } : {})
    });

    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const submitSupplierItemResponses = async (req, res) => {
  try {
    const { id } = req.params;
    const { items } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Items response list is required.' });
    }

    const { supabase } = await import("../config/supabaseClient.js");
    const { data: userData } = await supabase
      .from('users')
      .select('supplier_id')
      .eq('id', req.user.id)
      .single();

    if (!userData?.supplier_id) {
      return res.status(403).json({ error: 'Your account is not linked to a supplier.' });
    }

    const { data: po } = await supabase
      .from('purchase_orders')
      .select('id, supplier_id')
      .eq('id', id)
      .single();

    if (!po || po.supplier_id !== userData.supplier_id) {
      return res.status(403).json({ error: 'You can only update your own purchase orders.' });
    }

    const data = await purchasingService.submitSupplierItemResponses(id, items, req.user.id);
    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const saveSupplierItemExpiries = async (req, res) => {
  try {
    const { id } = req.params;
    const { items } = req.body;

    const { supabase } = await import("../config/supabaseClient.js");
    const { data: userData } = await supabase
      .from('users')
      .select('supplier_id')
      .eq('id', req.user.id)
      .single();

    if (!userData?.supplier_id) {
      return res.status(403).json({ error: 'Your account is not linked to a supplier.' });
    }

    const { data: po } = await supabase
      .from('purchase_orders')
      .select('id, supplier_id')
      .eq('id', id)
      .single();

    if (!po || po.supplier_id !== userData.supplier_id) {
      return res.status(403).json({ error: 'You can only update your own purchase orders.' });
    }

    const result = await purchasingService.saveSupplierItemExpiries(id, items, req.user.id);
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const respondToSupplierProposal = async (req, res) => {
  try {
    const { id } = req.params;
    const { item_id, decision, split_into_backorder } = req.body;

    if (!item_id || !decision) {
      return res.status(400).json({ error: 'item_id and decision are required.' });
    }

    const data = await purchasingService.respondToSupplierProposal(
      id,
      item_id,
      decision,
      split_into_backorder ?? true,
      req.user.id
    );
    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};


export const getSupplierOwnCatalog = async (req, res) => {
  try {
    const data = await purchasingService.getSupplierOwnCatalogForUser(req.user);
    res.json(data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const addSupplierCatalogItem = async (req, res) => {
  try {
    const result = await purchasingService.addSupplierCatalogItemForUser(req.user, req.body || {});
    if (result.pending) {
      await logAudit('SUPPLIER_MATERIAL_REQUESTED', req.user.id, {
        supplier_id: result.supplier_id,
        supplier_name: result.supplier_name,
        request_id: result.request.id,
        item_name: result.request.name,
        price: result.request.price,
        unit: result.request.purchase_unit
      });
      return res.status(202).json(result);
    }
    await logAudit('SUPPLIER_CATALOG_ITEM_ADDED', req.user.id, {
      supplier_id: result.supplier_id,
      supplier_name: result.supplier_name,
      items_count: 1,
      added_items: [result.added_item]
    });
    if (result.is_new_material) invalidateAnalyticsCache();
    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const removeSupplierCatalogItem = async (req, res) => {
  try {
    const { ingredientId } = req.params;
    const itemType = req.query?.type ? String(req.query.type).toLowerCase() : undefined;
    const result = await purchasingService.removeSupplierCatalogItemForUser(req.user, ingredientId, { itemType });
    await logAudit('SUPPLIER_CATALOG_ITEM_REMOVED', req.user.id, {
      supplier_id: result.supplier_id,
      supplier_name: result.supplier_name,
      items_count: 1,
      removed_items: [result.removed_item]
    });
    if (result.removed_item?.product_id) invalidateAnalyticsCache();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

// New raw materials suggested by suppliers wait here for Owner/Admin approval.
export const getMaterialRequests = async (req, res) => {
  try {
    res.json(await purchasingService.listPendingMaterialRequests());
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const approveMaterialRequest = async (req, res) => {
  try {
    const existingId = req.body?.existing_ingredient_id || null;
    if (existingId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(existingId))) {
      return res.status(400).json({ error: 'Invalid existing_ingredient_id format.' });
    }
    // Optional alert level for a brand-new material (suppliers cannot know the shop's threshold; blank = 0 = not set yet).
    const alertRaw = req.body?.low_stock_alert;
    const lowStockAlert = alertRaw === undefined || alertRaw === null || alertRaw === ''
      ? 0
      : validateNumberBound(alertRaw, { label: 'Low stock alert', min: LIMITS.THRESHOLD_MIN, max: LIMITS.THRESHOLD_MAX });
    const result = await purchasingService.approveMaterialRequest(req.params.id, existingId, lowStockAlert);
    await logAudit('SUPPLIER_MATERIAL_APPROVED', req.user.id, {
      supplier_id: result.request.supplier_id,
      supplier_name: result.request.supplier_name,
      item_name: result.request.name,
      ingredient_id: result.ingredient.id,
      linked_existing: Boolean(result.linked_existing)
    });
    invalidateAnalyticsCache();
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const rejectMaterialRequest = async (req, res) => {
  try {
    const request = await purchasingService.rejectMaterialRequest(req.params.id, req.body?.reason);
    await logAudit('SUPPLIER_MATERIAL_REJECTED', req.user.id, {
      supplier_id: request.supplier_id,
      supplier_name: request.supplier_name,
      item_name: request.name,
      reason: request.reject_reason
    });
    res.json({ success: true, request });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

// Close matches from the store catalog while a supplier types a new material name (never the full list).
export const getMaterialSuggestions = async (req, res) => {
  try {
    res.json(await purchasingService.getMaterialSuggestionsForUser(req.user, { name: req.query.name, brand: req.query.brand }));
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const cancelMaterialRequest = async (req, res) => {
  try {
    const result = await purchasingService.cancelMaterialRequestForUser(req.user, req.params.id);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const updateSupplierOwnCatalog = async (req, res) => {
  try {
    const { supabase } = await import("../config/supabaseClient.js");
    let supplierId = req.user.supplier_id;
    if (!supplierId) {
      const { data: userData } = await supabase
        .from('users')
        .select('supplier_id')
        .eq('id', req.user.id)
        .single();
      supplierId = userData?.supplier_id;
    }

    if (!supplierId) {
      return res.status(403).json({ error: 'Your account is not linked to a supplier.' });
    }

    const { items } = req.body;
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'Expected items array.' });
    }

    // Fetch existing supplier_ingredients & supplier_products to validate ownership & detect price changes
    const [{ data: existingRows }, { data: existingProdRows, error: prodRowsErr }] = await Promise.all([
      supabase
        .from('supplier_ingredients')
        .select('ingredient_id, default_price, default_purchase_unit, default_conversion_factor, ingredients(id, name)')
        .eq('supplier_id', supplierId),
      supabase
        .from('supplier_products')
        .select('product_id, default_price, default_purchase_unit, default_conversion_factor, products(id, name)')
        .eq('supplier_id', supplierId)
    ]);

    const existingIngMap = new Map((existingRows || []).map(r => [String(r.ingredient_id), r]));
    const existingProdMap = new Map((!prodRowsErr ? existingProdRows || [] : []).map(r => [String(r.product_id), r]));
    const validatedItems = [];

    for (const item of items) {
      const isProduct = Boolean(item?.product_id && !item?.ingredient_id);
      const itemId = item?.product_id || item?.ingredient_id;
      if (!item || !itemId) {
        return res.status(400).json({ error: 'Each catalog item must include an ingredient_id or product_id.' });
      }
      const existing = isProduct ? existingProdMap.get(String(itemId)) : existingIngMap.get(String(itemId));
      if (!existing) {
        return res.status(403).json({ error: 'You can only update items assigned to your supplier catalog.' });
      }

      const rawPrice = item.default_price ?? item.price ?? existing.default_price ?? 0;
      const newPrice = validateNumberBound(rawPrice, {
        label: 'Catalog item price',
        min: LIMITS.PURCHASE_COST_MIN,
        max: LIMITS.PURCHASE_COST_MAX
      });
      // Only a changed unit is validated, so a legacy bad unit does not block a price update.
      const unitCandidate = String(item.default_purchase_unit || item.purchase_unit || existing.default_purchase_unit || 'Unit').trim();
      if (unitCandidate.toLowerCase() !== String(existing.default_purchase_unit || '').trim().toLowerCase()) validatePurchaseUnit(unitCandidate);

      validatedItems.push({ item, existing, newPrice, isProduct, itemId });
    }

    const priceChanges = [];
    let touchedProducts = false;

    for (const { item, existing, newPrice, isProduct, itemId } of validatedItems) {
      const oldPrice = parseFloat(existing.default_price) || 0;

      const oldUnit = String(existing.default_purchase_unit || '').trim();
      const newUnit = String(item.default_purchase_unit || item.purchase_unit || existing.default_purchase_unit || 'Unit').trim();
      const priceChanged = Math.abs(oldPrice - newPrice) > 0.001;
      const unitChanged = oldUnit.toLowerCase() !== newUnit.toLowerCase();

      if (priceChanged || unitChanged) {
        priceChanges.push({
          ...(isProduct ? { product_id: itemId, item_type: 'PRODUCT' } : { ingredient_id: itemId }),
          ingredient_name: existing.products?.name || existing.ingredients?.name || 'Item',
          old_price: oldPrice,
          new_price: newPrice,
          difference: newPrice - oldPrice,
          ...(unitChanged ? { old_unit: oldUnit, new_unit: newUnit } : {}),
          updated_at: new Date().toISOString()
        });
      }

      if (isProduct) {
        const { error: upProdErr } = await supabase
          .from('supplier_products')
          .update({
            default_price: newPrice,
            default_purchase_unit: newUnit
          })
          .match({ supplier_id: supplierId, product_id: itemId });
        if (upProdErr) throw upProdErr;
        await purchasingService.syncProductCostFromSuppliers(itemId);
        touchedProducts = true;
      } else {
        const { error: upErr } = await supabase
          .from('supplier_ingredients')
          .update({
            default_price: newPrice,
            default_purchase_unit: newUnit
          })
          .match({ supplier_id: supplierId, ingredient_id: itemId });
        if (upErr) throw upErr;

        // The shop's cost follows the cheapest linked supplier price (not just the last supplier to save).
        await syncIngredientCostFromSuppliers(itemId);
      }
    }
    if (touchedProducts) invalidateAnalyticsCache();

    const { data: supplierInfo } = await supabase
      .from('suppliers')
      .select('name')
      .eq('id', supplierId)
      .single();

    const supplierName = supplierInfo?.name || 'Supplier';

    await logAudit('SUPPLIER_CATALOG_PRICES_UPDATED', req.user.id, {
      supplier_id: supplierId,
      supplier_name: supplierName,
      items_count: validatedItems.length,
      price_changes: priceChanges
    });

    res.json({ success: true, count: validatedItems.length, price_changes: priceChanges });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
};

export const getSupplierPriceUpdates = async (req, res) => {
  try {
    const updates = await purchasingService.getUnacknowledgedPriceUpdateLogs();
    res.json(updates);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const acknowledgeSupplierPriceUpdates = async (req, res) => {
  try {
    const { id } = req.params;
    const ingredientId = req.body?.ingredient_id || null;
    const productId = req.body?.product_id || null;
    const itemId = productId || ingredientId || null;
    await logAudit('SUPPLIER_PRICE_UPDATES_READ', req.user.id, {
      supplier_id: id,
      ...(ingredientId ? { ingredient_id: ingredientId } : {}),
      ...(productId ? { product_id: productId } : {}),
      acknowledged_by: req.user.name || req.user.username || 'Admin'
    });
    res.json({ success: true, supplier_id: id, ingredient_id: ingredientId, product_id: productId, item_id: itemId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
