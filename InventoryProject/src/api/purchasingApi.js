import { apiCall } from "./client.js";

export async function getSuppliers() {
  return apiCall("/purchasing/suppliers", {
    method: "GET"
  });
}

export async function createSupplier(supplierData) {
  return apiCall("/purchasing/suppliers", {
    method: "POST",
    body: JSON.stringify(supplierData)
  });
}

export async function archiveSupplier(id) {
  return apiCall(`/purchasing/suppliers/${id}/archive`, {
    method: "PUT"
  });
}

export async function restoreSupplier(id) {
  return apiCall(`/purchasing/suppliers/${id}/restore`, {
    method: "PUT"
  });
}

export async function deleteSupplier(id) {
  return apiCall(`/purchasing/suppliers/${id}/archive`, {
    method: "PUT"
  });
}

export async function updateSupplier(id, supplierData) {
  return apiCall(`/purchasing/suppliers/${id}`, {
    method: "PUT",
    body: JSON.stringify(supplierData)
  });
}

export async function getPurchaseOrders() {
  return apiCall("/purchasing", {
    method: "GET"
  });
}

export async function createPurchaseOrder(poData) {
  return apiCall("/purchasing", {
    method: "POST",
    body: JSON.stringify(poData)
  });
}

export async function updatePurchaseOrderStatus(id, status, items_received = [], expected_date = null, reason = null) {
  return apiCall(`/purchasing/purchase-orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ 
      status, 
      items_received, 
      expected_date, 
      reason,
      declineReason: reason, 
      decline_reason: reason,
      cancellationReason: reason,
      cancellation_reason: reason
    })
  });
}

export async function reschedulePurchaseOrder(id, newExpectedDate, reason = null, expectedTime = null) {
  return apiCall(`/purchasing/purchase-orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify({
      expected_date: newExpectedDate,
      ...(expectedTime ? { expected_time: expectedTime } : {}),
      reschedule_reason: reason,
      reason
    })
  });
}

export async function patchPurchaseOrder(id, payload) {
  return apiCall(`/purchasing/purchase-orders/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export async function getSupplierOwnOrders() {
  return apiCall("/purchasing/my-orders", {
    method: "GET"
  });
}

export async function updateSupplierOrderStatus(id, status, expected_date = null, declineReason = null, expected_time = null) {
  return apiCall(`/purchasing/my-orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ 
      status, 
      expected_date, 
      ...(expected_time ? { expected_time } : {}),
      declineReason, 
      decline_reason: declineReason 
    })
  });
}

export async function submitSupplierItemResponses(id, items) {
  return apiCall(`/purchasing/my-orders/${id}/item-responses`, {
    method: "PUT",
    body: JSON.stringify({ items })
  });
}

export async function saveSupplierItemExpiries(id, items) {
  return apiCall(`/purchasing/my-orders/${id}/item-expiries`, {
    method: "PUT",
    body: JSON.stringify({ items })
  });
}

export async function respondToSupplierProposal(id, itemId, decision, splitIntoBackorder = true) {
  return apiCall(`/purchasing/${id}/proposals/respond`, {
    method: "PUT",
    body: JSON.stringify({ item_id: itemId, decision, split_into_backorder: splitIntoBackorder })
  });
}


export async function getSupplierOwnCatalog() {
  return apiCall("/purchasing/my-catalog", {
    method: "GET"
  });
}

export async function updateSupplierOwnCatalog(items) {
  return apiCall("/purchasing/my-catalog/prices", {
    method: "PUT",
    body: JSON.stringify({ items })
  });
}

export async function addSupplierCatalogItem(payload) {
  return apiCall("/purchasing/my-catalog/items", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

/** Supplier: withdraw (or dismiss) one of their own new-product requests. */
export async function cancelMaterialRequest(id) {
  return apiCall(`/purchasing/my-catalog/requests/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Shop: new raw materials suppliers asked to add, waiting for approval. */
export async function getMaterialRequests() {
  return apiCall("/purchasing/material-requests", { method: "GET" });
}

/** existingIngredientId: link the supplier to a raw material the shop already has instead of creating a new one. */
export async function approveMaterialRequest(id, existingIngredientId = null, lowStockAlert = '') {
  return apiCall(`/purchasing/material-requests/${encodeURIComponent(id)}/approve`, {
    method: "POST",
    body: JSON.stringify({ existing_ingredient_id: existingIngredientId, ...(lowStockAlert !== '' && { low_stock_alert: Number(lowStockAlert) }) })
  });
}

/** Supplier: up to 5 close matches from the store catalog while typing a new product name. */
export async function getMaterialSuggestions(name, brand = "") {
  const qs = new URLSearchParams({ name, brand }).toString();
  return apiCall(`/purchasing/my-catalog/suggestions?${qs}`, { method: "GET" });
}

export async function rejectMaterialRequest(id, reason) {
  return apiCall(`/purchasing/material-requests/${encodeURIComponent(id)}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason })
  });
}

export async function removeSupplierCatalogItem(itemId, itemType = null) {
  const qs = itemType ? `?type=${encodeURIComponent(itemType)}` : "";
  return apiCall(`/purchasing/my-catalog/items/${encodeURIComponent(itemId)}${qs}`, {
    method: "DELETE"
  });
}


export async function getSupplierPriceUpdates() {
  return apiCall("/purchasing/price-updates", {
    method: "GET"
  });
}

export async function acknowledgeSupplierPriceUpdates(supplierId, itemId = null, itemType = null) {
  const payload = !itemId
    ? {}
    : itemType === "product"
      ? { product_id: itemId }
      : { ingredient_id: itemId };
  return apiCall(`/purchasing/suppliers/${supplierId}/acknowledge-prices`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
}
