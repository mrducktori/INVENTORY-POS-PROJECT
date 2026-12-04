import crypto from "node:crypto";
import { supabase } from "../config/supabaseClient.js";

export const ALLOWED_CMS_KEYS = new Set([
  "browser_tab",
  "brand_logo",
  "landing_hero",
  "menu_section",
  "promo_section",
  "location_info",
  "social_links",
  "footer_info"
]);

export const INTERNAL_CMS_KEYS = new Set([
  "raw_material_categories",
  "inventory_batches_store",
  "ingredient_perishability_meta",
  "stocktake_history_store",
  "recipe_size_overrides_store",
  "pos_idempotency_store",
  "pos_shifts_store",
  "pos_voids_refunds_store",
  "pos_kds_queue_store",
  "manager_pins_store",
  "pos_sale_metadata_store",
  "category_prep_stations_map",
  "pos_store_settings",
  "disabled_features_store",
  "po_item_expiries_store",
  "po_schedule_times_store",
  "supplier_material_requests_store"
]);

const isPublicCmsKey = (sectionKey) =>
  typeof sectionKey === "string" &&
  !INTERNAL_CMS_KEYS.has(sectionKey) &&
  ALLOWED_CMS_KEYS.has(sectionKey);

const CMS_CACHE_TTL_MS = 60 * 1000; // Server-side cache for public CMS reads
let cmsCache = null;
let cmsCacheAt = 0;
let cmsInFlight = null;

export const invalidateCmsCache = () => {
  cmsCache = null;
  cmsCacheAt = 0;
};

export const getCmsContent = async () => {
  const now = Date.now();
  if (cmsCache && now - cmsCacheAt < CMS_CACHE_TTL_MS) {
    return cmsCache;
  }
  if (cmsInFlight) {
    return cmsInFlight;
  }

  cmsInFlight = supabase
    .from("cms_content")
    .select("*")
    .then(({ data, error }) => {
      if (error) throw error;
      cmsCache = (data || []).filter((row) => row && isPublicCmsKey(row.section_key));
      cmsCacheAt = Date.now();
      return cmsCache;
    })
    .finally(() => {
      cmsInFlight = null;
    });

  return cmsInFlight;
};

export const getCmsSection = async (section_key) => {
  if (!isPublicCmsKey(section_key)) {
    return null;
  }
  if (cmsCache && Date.now() - cmsCacheAt < CMS_CACHE_TTL_MS) {
    return cmsCache.find((s) => s.section_key === section_key) || null;
  }
  const { data, error } = await supabase
    .from("cms_content")
    .select("*")
    .eq("section_key", section_key)
    .maybeSingle();
  if (error) throw error;
  return data;
};

export const updateCmsContent = async (section_key, updates = {}) => {
  if (!isPublicCmsKey(section_key)) {
    const err = new Error(`Invalid or disallowed CMS section key: ${section_key}`);
    err.status = 400;
    throw err;
  }

  const payload = { section_key };
  if (updates.title !== undefined) payload.title = updates.title;
  if (updates.description !== undefined) payload.description = updates.description;
  if (updates.image_url !== undefined) payload.image_url = updates.image_url;

  const { data, error } = await supabase
    .from("cms_content")
    .upsert(payload)
    .select()
    .single();
    
  if (error) throw error;
  invalidateCmsCache();
  return data;
};

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/x-icon",
  "image/vnd.microsoft.icon"
]);
const ALLOWED_IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif", "ico"]);

export const validateCmsImageUpload = ({ fileName, mimeType, base64Data }) => {
  if (!base64Data || typeof base64Data !== "string") {
    const err = new Error("Missing image data.");
    err.status = 400;
    throw err;
  }

  const trimmedData = base64Data.trim();
  if (trimmedData.startsWith("data:")) {
    const dataUriMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,/i.exec(trimmedData);
    if (!dataUriMatch || !ALLOWED_IMAGE_MIME_TYPES.has(dataUriMatch[1].trim().toLowerCase())) {
      const err = new Error("Unsupported image MIME type. Only JPG, PNG, WEBP, GIF, or ICO images are allowed.");
      err.status = 400;
      throw err;
    }
  }

  const claimedMime = String(mimeType || "image/png").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(claimedMime)) {
    const err = new Error("Unsupported image MIME type. Only JPG, PNG, WEBP, GIF, or ICO images are allowed.");
    err.status = 400;
    throw err;
  }

  const rawName = String(fileName || "image.png").trim();
  const ext = rawName.includes(".") ? rawName.split(".").pop().toLowerCase() : "";
  if (!ext || !ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    const err = new Error("Unsupported image file extension. Only .jpg, .jpeg, .png, .webp, .gif, or .ico files are allowed.");
    err.status = 400;
    throw err;
  }

  const cleanedBase64 = trimmedData.replace(/^data:[^;]+;base64,/i, "");
  const buffer = Buffer.from(cleanedBase64, "base64");
  if (!buffer || buffer.length === 0) {
    const err = new Error("Invalid or empty image payload.");
    err.status = 400;
    throw err;
  }

  if (buffer.length > 8 * 1024 * 1024) {
    const err = new Error("Image exceeds the 8MB maximum.");
    err.status = 400;
    throw err;
  }

  // The real type comes from the file's magic bytes; the client's MIME/extension are not trusted.
  const ascii = (from, to) => buffer.toString("ascii", from, to);
  const detectedMime =
    buffer[0] === 0x89 && ascii(1, 4) === "PNG" ? "image/png"
    : buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff ? "image/jpeg"
    : ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" ? "image/webp"
    : ascii(0, 4) === "GIF8" ? "image/gif"
    : buffer[0] === 0 && buffer[1] === 0 && buffer[2] === 1 && buffer[3] === 0 ? "image/x-icon"
    : null;
  if (!detectedMime) {
    const err = new Error("File is not a valid PNG, JPEG, WEBP, GIF or ICO image.");
    err.status = 400;
    throw err;
  }
  const resolvedMime = detectedMime;

  return { resolvedMime, buffer };
};

export const uploadCmsImageToStorage = async ({ fileName, mimeType, base64Data }) => {
  const { resolvedMime, buffer } = validateCmsImageUpload({ fileName, mimeType, base64Data });

  const safeName = String(fileName || 'upload.png')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(-80);
  const storagePath = `cms_${Date.now()}_${safeName}`;

  const { error: uploadError } = await supabase.storage
    .from("cms-images")
    .upload(storagePath, buffer, {
      contentType: resolvedMime,
      cacheControl: '3600',
      upsert: true
    });

  if (uploadError) {
    throw new Error(uploadError.message || "Supabase storage upload failed.");
  }

  const { data } = supabase.storage.from("cms-images").getPublicUrl(storagePath);
  return data?.publicUrl || null;
};

let posProofsBucketReady = false;

const isBucketMissingError = (err) => {
  const msg = String(err?.message || "").toLowerCase();
  return msg.includes("bucket not found") || msg.includes("does not exist");
};

const ensurePosProofsBucket = async () => {
  if (posProofsBucketReady) return;
  const { data: existing, error: getErr } = await supabase.storage.getBucket("pos-proofs");
  if (!getErr && existing) {
    posProofsBucketReady = true;
    return;
  }
  const { error: createErr } = await supabase.storage.createBucket("pos-proofs", {
    public: false,
    fileSizeLimit: 8 * 1024 * 1024,
    allowedMimeTypes: ["image/png", "image/jpeg", "image/webp"]
  });
  if (createErr && !String(createErr.message || "").toLowerCase().includes("already exists")) {
    throw new Error(createErr.message || "Failed to initialize private pos-proofs bucket.");
  }
  posProofsBucketReady = true;
};

// Private bucket: returns the storage path only; use signPosProof() to view.
export const uploadPosProof = async ({ fileName, mimeType, base64Data }) => {
  const { resolvedMime, buffer } = validateCmsImageUpload({ fileName, mimeType, base64Data });
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[resolvedMime];
  if (!ext) {
    const err = new Error("Only PNG, JPEG or WebP ID photos are allowed.");
    err.status = 400;
    throw err;
  }
  await ensurePosProofsBucket();
  const storagePath = `${Date.now()}_${crypto.randomUUID()}.${ext}`;
  let { error } = await supabase.storage
    .from("pos-proofs")
    .upload(storagePath, buffer, { contentType: resolvedMime, upsert: false });
  if (error && isBucketMissingError(error)) {
    posProofsBucketReady = false;
    await ensurePosProofsBucket();
    ({ error } = await supabase.storage
      .from("pos-proofs")
      .upload(storagePath, buffer, { contentType: resolvedMime, upsert: false }));
  }
  if (error) throw new Error(error.message || "Supabase storage upload failed.");
  return storagePath;
};

export const signPosProof = async (path) => {
  try {
    const { data, error } = await supabase.storage.from("pos-proofs").createSignedUrl(path, 300);
    return error ? null : data?.signedUrl || null;
  } catch {
    return null;
  }
};
