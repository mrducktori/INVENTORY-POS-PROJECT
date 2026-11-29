import { apiCall } from "./client.js";

/**
 * Fetch all available products (public landing page)
 * @returns {Promise<Array>} Array of product objects
 */
export async function getProducts() {
  return apiCall("/pos/products", {
    method: "GET"
  });
}

/**
 * Fetch full authenticated POS catalog (products, recipes, ingredients)
 * @returns {Promise<{ products: Array, recipes: Array, ingredients: Array }>}
 */
export async function getPosCatalog() {
  return apiCall("/pos/catalog", {
    method: "GET"
  });
}

/**
 * Create a new sale/transaction
 * @param {Object} saleData Sale information (items, total, etc.)
 * @returns {Promise<Object>} Sale confirmation object
 */
export async function createSale(saleData) {
  try {
    return await apiCall("/pos/sale", {
      method: "POST",
      body: JSON.stringify(saleData)
    });
  } catch (err) {
    if (err?.message?.startsWith("Network problem.")) {
      throw new Error("Network problem. Check the connection and tap Pay again — the same receipt will be used.", { cause: err });
    }
    throw err;
  }
}

export async function createPaymentIntent({ provider, amount }) {
  return apiCall("/pos/payment-intent", {
    method: "POST",
    body: JSON.stringify({ provider, amount })
  });
}

export async function voidOrRefundSale(saleId, payload) {
  return apiCall(`/pos/sales/${encodeURIComponent(saleId)}/void`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function getManagerPinStatus() {
  return apiCall("/pos/pins", {
    method: "GET"
  });
}

export async function setManagerPin(payload) {
  return apiCall("/pos/pin", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function getPosSettings() {
  return apiCall("/pos/settings", {
    method: "GET"
  });
}

export async function updatePosSettings(payload) {
  return apiCall("/pos/settings", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export async function getCurrentShift() {
  return apiCall("/pos/shifts/current", {
    method: "GET"
  });
}

export async function openShift(payload) {
  return apiCall("/pos/shifts/open", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function getXReading(shiftId = "") {
  const query = shiftId ? `?shift_id=${encodeURIComponent(shiftId)}` : "";
  return apiCall(`/pos/shifts/x-reading${query}`, {
    method: "GET"
  });
}

export async function closeShiftZReading(payload) {
  return apiCall("/pos/shifts/close-z", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function getShiftHistory() {
  return apiCall("/pos/shifts/history", {
    method: "GET"
  });
}

export async function getKdsQueue({ station = "ALL", includeServed = false } = {}) {
  const params = new URLSearchParams();
  if (station && station !== "ALL") params.append("station", station);
  if (includeServed) params.append("include_served", "true");
  const qs = params.toString();
  return apiCall(`/pos/kds${qs ? `?${qs}` : ""}`, {
    method: "GET"
  });
}

export async function updateKdsTicketStatus(ticketId, status) {
  return apiCall(`/pos/kds/${encodeURIComponent(ticketId)}/status`, {
    method: "PUT",
    body: JSON.stringify({ status })
  });
}

/**
 * Get inventory items (raw materials)
 * @returns {Promise<Array>} Array of inventory items
 */
export async function getInventory() {
  return apiCall("/inventory/ingredients", {
    method: "GET"
  });
}

/**
 * Receive/add inventory item quantity
 * @param {string} itemId Ingredient ID
 * @param {number} quantity Quantity to add
 * @returns {Promise<Object>} Updated item object
 */
export async function updateInventory(itemId, quantity) {
  return apiCall(`/inventory/ingredients/${itemId}/receive`, {
    method: "POST",
    body: JSON.stringify({ quantity })
  });
}

/** Straw-type extra supplies for the quick action */
export async function getExtraSupplies() {
  return apiCall("/pos/extra-supplies", { method: "GET" });
}

/** Give one extra supply (not a sale) */
export async function useExtraSupply({ ingredient_id, quantity = 1, note }) {
  return apiCall("/pos/extra-supplies/use", {
    method: "POST",
    body: JSON.stringify({ ingredient_id, quantity, note })
  });
}

async function fileToBase64Payload(file, { maxDim = 1400, quality = 0.85 } = {}) {
  if (!file) throw new Error("Please select an image file.");
  const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Only PNG, JPG, and WEBP images are supported.");
  }

  const rawDataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });

  // Resize oversized camera/screenshot uploads so base64 JSON stays well under limit
  if (file.size > 900 * 1024 && typeof document !== "undefined") {
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Invalid image."));
        el.src = rawDataUrl;
      });
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round((img.width || 1) * scale));
      const height = Math.max(1, Math.round((img.height || 1) * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      const outMime = file.type === "image/png" ? "image/png" : "image/jpeg";
      const outUrl = canvas.toDataURL(outMime, quality);
      return { dataUrl: outUrl, mimeType: outMime, fileName: file.name || "proof.jpg" };
    } catch {
      // Fallback to raw Data URL if canvas compression fails
    }
  }

  return {
    dataUrl: rawDataUrl,
    mimeType: file.type === "image/jpg" ? "image/jpeg" : file.type,
    fileName: file.name || "proof.png"
  };
}

/** Run OCR on a GCash receipt screenshot to extract the reference number */
export async function scanGcashReceipt({ image_base64, mime_type }) {
  return apiCall("/pos/ocr-gcash", {
    method: "POST",
    body: JSON.stringify({ image_base64, mime_type })
  });
}

/** Read & compress a File then run GCash receipt OCR */
export async function scanGcashReceiptFile(file) {
  const { dataUrl, mimeType } = await fileToBase64Payload(file, { maxDim: 1600, quality: 0.9 });
  return scanGcashReceipt({ image_base64: dataUrl, mime_type: mimeType });
}

/** Upload Senior/PWD ID proof photo to private pos-proofs bucket; returns { path, signedUrl } */
export async function uploadPosProofImage(file) {
  const { dataUrl, mimeType, fileName } = await fileToBase64Payload(file, { maxDim: 1400, quality: 0.85 });
  return apiCall("/pos/upload-proof", {
    method: "POST",
    body: JSON.stringify({
      fileName,
      mimeType,
      base64Data: dataUrl
    })
  });
}
