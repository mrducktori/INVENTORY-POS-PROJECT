import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { supabase } from "../config/supabaseClient.js";
import { convertToBaseUnit } from "../utils/unitUtils.js";
import { getManilaDateOnly, getManilaISOString, toManilaStartOfDay } from "../utils/dateUtils.js";
import { logAudit } from "../utils/auditHelper.js";
import { LIMITS, validateNumberBound, validateTextLength } from "../utils/validationHelper.js";
import * as recipesService from "./recipesService.js";
import { getSugarScaleMultiplier, resolvePackagingIngredientIds } from "./posService.js";

const IDEMPOTENCY_STORE_KEY = "pos_idempotency_store";
const SHIFTS_STORE_KEY = "pos_shifts_store";
const VOIDS_STORE_KEY = "pos_voids_refunds_store";
const KDS_STORE_KEY = "pos_kds_queue_store";
const MANAGER_PINS_STORE_KEY = "manager_pins_store";
const SALE_METADATA_STORE_KEY = "pos_sale_metadata_store";
const CATEGORY_STATIONS_STORE_KEY = "category_prep_stations_map";
const POS_SETTINGS_STORE_KEY = "pos_store_settings";

const MAX_IDEMPOTENCY_KEYS = 300;
const MAX_KDS_TICKETS = 100;
const MAX_SHIFTS_HISTORY = 200;
const PIN_MAX_ATTEMPTS = 10;
const PIN_WINDOW_MS = 5 * 60 * 1000;

// Ids are fixed by the sale_payments.method DB CHECK; owners only toggle/configure them.
export const PAYMENT_METHOD_IDS = ["CASH", "GCASH", "MAYA", "QRPH", "CARD"];
export const ALLOWED_METHODS = [...PAYMENT_METHOD_IDS, "SPLIT"];
export const PROOF_MODES = ["REFERENCE", "PHOTO", "BOTH", "EITHER", "PAYMONGO"];
const EWALLET_METHODS = ["GCASH", "MAYA", "QRPH"];
const QR_PROVIDERS = ["GCASH"];
const ALLOWED_KDS_STATUSES = ["PENDING", "PREPARING", "READY", "SERVED", "CANCELLED"];

let hasNativeSalePaymentsTable = null;
let hasNativePosShiftsTable = null;
let hasNativeSaleVoidsTable = null;
let hasNativeKdsTicketsTable = null;
let hasNativeUserPinCol = null;

const pinFailureBuckets = new Map();
const storeLocks = new Map();
const inFlightIdempotency = new Map();

const round2 = (val) => Math.round((Number(val) || 0) * 100) / 100;
const round6 = (val) => Math.max(0, Math.round((Number(val) || 0) * 1e6) / 1e6);

const createHttpError = (status, message) => {
  const err = new Error(message);
  err.status = status;
  return err;
};

const withStoreLock = async (key, fn) => {
  const prev = storeLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  storeLocks.set(key, prev.then(() => current, () => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (storeLocks.get(key) === current) {
      storeLocks.delete(key);
    }
  }
};

const isMissingTableError = (err) => {
  if (!err) return false;
  const msg = String(err.message || "");
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /relation .* does not exist/i.test(msg) ||
    /could not find the table/i.test(msg)
  );
};

const isMissingColumnError = (err) => {
  if (!err) return false;
  const msg = String(err.message || "");
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /column .* does not exist/i.test(msg) ||
    /could not find the .* column/i.test(msg)
  );
};

const readCmsStore = async (sectionKey, fallback) => {
  const { data, error } = await supabase
    .from("cms_content")
    .select("description")
    .eq("section_key", sectionKey)
    .maybeSingle();

  if (error) throw error;
  if (!data?.description) return fallback;
  try {
    const parsed = JSON.parse(data.description);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
};

const writeCmsStore = async (sectionKey, title, payload) => {
  const { error } = await supabase
    .from("cms_content")
    .upsert(
      {
        section_key: sectionKey,
        title,
        description: JSON.stringify(payload)
      },
      { onConflict: "section_key" }
    );
  if (error) throw error;
};

const normalizeCategoryKey = (cat) =>
  String(cat || "").trim().replace(/\s+/g, " ").toUpperCase();

const parseAddOnEntry = (raw) => {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

export const DEFAULT_DISCOUNT_TYPES = [
  { id: "SENIOR", label: "Senior Citizen", rate_percent: 20, requires_id: true, vat_exempt: true, active: true },
  { id: "PWD", label: "PWD", rate_percent: 20, requires_id: true, vat_exempt: true, active: true },
  { id: "STUDENT", label: "Student", rate_percent: 10, requires_id: false, vat_exempt: false, active: true },
  { id: "STAFF", label: "Employee / Staff", rate_percent: 15, requires_id: false, vat_exempt: false, active: true }
];

const RESERVED_DISCOUNT_IDS = new Set(["NONE", "PROMO", "PROMO_CODE", "CUSTOM"]);

export const DEFAULT_POS_SETTINGS = {
  promo_codes: [
    { code: "COFTEA10", type: "PERCENT", value: 10, min_subtotal: 0, active: true, description: "10% off order" },
    { code: "COFTEA20", type: "PERCENT", value: 20, min_subtotal: 0, active: true, description: "20% off order" },
    { code: "WELCOME50", type: "FIXED", value: 50, min_subtotal: 200, active: true, description: "₱50 off min ₱200" },
    { code: "B1T1", type: "B1T1", value: 0, min_subtotal: 0, active: true, description: "Buy 1 Take 1 (free lowest item)" }
  ],
  discount_presets: {
    senior_rate: 0.20,
    pwd_rate: 0.20,
    student_rate: 0.10,
    staff_rate: 0.15
  },
  discount_types: DEFAULT_DISCOUNT_TYPES,
  ewallet_accounts: {
    GCASH: {
      account_name: "CofTea Cafe",
      account_number: "",
      qr_image_url: "",
      instructions: "Scan QR or send to GCash number and enter the Reference #."
    },
    MAYA: {
      account_name: "CofTea Cafe",
      account_number: "",
      qr_image_url: "",
      instructions: "Scan QR or send to Maya number and enter the Reference #."
    },
    QRPH: {
      account_name: "CofTea Cafe",
      account_number: "",
      qr_image_url: "",
      instructions: "Scan QRPH code and enter the Reference #."
    }
  },
  takeout_packaging: {
    carrier_ingredient_id: null,
    carrier_qty_per_order: 1,
    apply_to_takeout: true,
    apply_to_delivery: true
  },
  payment_methods: [
    { id: "CASH", label: "Cash", type: "CASH", enabled: true, requires_reference: false, proof_mode: "REFERENCE", ref_min: 4, ref_max: 60, ref_numeric: false, account_name: "", account_number: "", qr_image_url: "", instructions: "" },
    { id: "GCASH", label: "GCash", type: "EWALLET", enabled: true, requires_reference: true, proof_mode: "REFERENCE", ref_min: 13, ref_max: 13, ref_numeric: true, account_name: "CofTea Cafe", account_number: "", qr_image_url: "", instructions: "Scan QR or send to GCash number and verify via the configured proof option." },
    { id: "MAYA", label: "Maya", type: "EWALLET", enabled: false, requires_reference: true, proof_mode: "REFERENCE", ref_min: 4, ref_max: 60, ref_numeric: false, account_name: "CofTea Cafe", account_number: "", qr_image_url: "", instructions: "Scan QR or send to Maya number and verify via the configured proof option." },
    { id: "QRPH", label: "QR Ph", type: "EWALLET", enabled: false, requires_reference: true, proof_mode: "REFERENCE", ref_min: 4, ref_max: 60, ref_numeric: false, account_name: "CofTea Cafe", account_number: "", qr_image_url: "", instructions: "Scan QRPH code and verify via the configured proof option." },
    { id: "CARD", label: "Card", type: "CARD", enabled: false, requires_reference: true, proof_mode: "REFERENCE", ref_min: 4, ref_max: 60, ref_numeric: false, account_name: "", account_number: "", qr_image_url: "", instructions: "Enter the card approval code." }
  ],
  allow_split: true,
  max_split_legs: 2
};

const isSafeOptionalUrl = (val) => {
  if (!val) return true;
  const s = String(val).trim();
  if (!s) return true;
  return s.startsWith("https://") || s.startsWith("http://") || s.startsWith("/");
};

export const normalizePosSettings = (raw = {}, { strict = false } = {}) => {
  const src = raw && typeof raw === "object" ? raw : {};

  const rawPromos = Array.isArray(src.promo_codes) ? src.promo_codes : DEFAULT_POS_SETTINGS.promo_codes;
  const seenCodes = new Set();
  const promo_codes = [];

  for (const entry of rawPromos.slice(0, 50)) {
    const code = String(entry?.code || "").trim().toUpperCase();
    if (!code) {
      if (strict) throw createHttpError(400, "Each promo entry must have a code.");
      continue;
    }
    if (!/^[A-Z0-9_-]{2,30}$/.test(code)) {
      if (strict) throw createHttpError(400, `Promo code "${code}" must be 2-30 alphanumeric characters (A-Z, 0-9, -, _).`);
      continue;
    }
    if (seenCodes.has(code)) {
      if (strict) throw createHttpError(400, `Duplicate promo code "${code}" is not allowed.`);
      continue;
    }
    seenCodes.add(code);

    const pType = String(entry?.type || "PERCENT").trim().toUpperCase();
    if (!["PERCENT", "FIXED", "B1T1"].includes(pType)) {
      if (strict) throw createHttpError(400, `Invalid promo type "${entry?.type}" for ${code}.`);
      continue;
    }

    let pVal = Number(entry?.value ?? 0);
    if (pType === "B1T1") {
      pVal = 0;
    } else if (pType === "PERCENT") {
      if (!Number.isFinite(pVal) || pVal <= 0 || pVal > 100) {
        if (strict) throw createHttpError(400, `Percentage for promo "${code}" must be between 1 and 100.`);
        pVal = Math.min(100, Math.max(1, Number.isFinite(pVal) ? pVal : 10));
      }
      pVal = round2(pVal);
    } else {
      if (!Number.isFinite(pVal) || pVal <= 0 || pVal > 100000) {
        if (strict) throw createHttpError(400, `Fixed amount for promo "${code}" must be between ₱1 and ₱100,000.`);
        pVal = Math.min(100000, Math.max(1, Number.isFinite(pVal) ? pVal : 50));
      }
      pVal = round2(pVal);
    }

    let minSub = Number(entry?.min_subtotal ?? 0);
    if (!Number.isFinite(minSub) || minSub < 0 || minSub > 100000) {
      if (strict) throw createHttpError(400, `Minimum subtotal for promo "${code}" must be between 0 and 100,000.`);
      minSub = 0;
    }

    promo_codes.push({
      code,
      type: pType,
      value: pVal,
      min_subtotal: round2(minSub),
      active: entry?.active !== false,
      description: String(entry?.description || "").trim().slice(0, 120)
    });
  }

  const rawPresets = src.discount_presets && typeof src.discount_presets === "object"
    ? src.discount_presets
    : {};
  const clampRate = (val, fallback, label) => {
    const n = Number(val);
    if (val === undefined || val === null || val === "") return fallback;
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      if (strict) throw createHttpError(400, `${label} rate must be between 0% and 100%.`);
      return fallback;
    }
    return Math.round(n * 10000) / 10000;
  };
  const legacyPresets = {
    senior_rate: clampRate(rawPresets.senior_rate, DEFAULT_POS_SETTINGS.discount_presets.senior_rate, "Senior Citizen"),
    pwd_rate: clampRate(rawPresets.pwd_rate, DEFAULT_POS_SETTINGS.discount_presets.pwd_rate, "PWD"),
    student_rate: clampRate(rawPresets.student_rate, DEFAULT_POS_SETTINGS.discount_presets.student_rate, "Student"),
    staff_rate: clampRate(rawPresets.staff_rate, DEFAULT_POS_SETTINGS.discount_presets.staff_rate, "Staff")
  };

  let discount_types = [];
  if (Array.isArray(src.discount_types)) {
    const seenDiscIds = new Set();
    for (const entry of src.discount_types.slice(0, 30)) {
      const rawId = String(entry?.id || entry?.label || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (!rawId) {
        if (strict) throw createHttpError(400, "Each discount type must have a valid identifier or name.");
        continue;
      }
      if (RESERVED_DISCOUNT_IDS.has(rawId)) {
        if (strict) throw createHttpError(400, `Discount ID "${rawId}" is reserved.`);
        continue;
      }
      if (!/^[A-Z0-9_-]{2,30}$/.test(rawId)) {
        if (strict) throw createHttpError(400, `Discount ID "${rawId}" must be 2-30 alphanumeric characters.`);
        continue;
      }
      if (seenDiscIds.has(rawId)) {
        if (strict) throw createHttpError(400, `Duplicate discount ID "${rawId}" is not allowed.`);
        continue;
      }
      seenDiscIds.add(rawId);

      const label = String(entry?.label || rawId).trim().slice(0, 60);
      if (!label) {
        if (strict) throw createHttpError(400, `Discount "${rawId}" requires a label.`);
        continue;
      }
      let ratePct = Number(entry?.rate_percent);
      if (!Number.isFinite(ratePct) || ratePct <= 0 || ratePct > 100) {
        if (strict) throw createHttpError(400, `Discount "${label}" percentage must be between 0.1% and 100%.`);
        ratePct = Math.min(100, Math.max(0.1, Number.isFinite(ratePct) ? ratePct : 10));
      }

      discount_types.push({
        id: rawId,
        label,
        rate_percent: round2(ratePct),
        requires_id: Boolean(entry?.requires_id),
        vat_exempt: Boolean(entry?.vat_exempt),
        active: entry?.active !== false
      });
    }
  } else {
    discount_types = DEFAULT_DISCOUNT_TYPES.map((def) => {
      const ratePct =
        def.id === "SENIOR"
          ? round2(legacyPresets.senior_rate * 100)
          : def.id === "PWD"
          ? round2(legacyPresets.pwd_rate * 100)
          : def.id === "STUDENT"
          ? round2(legacyPresets.student_rate * 100)
          : def.id === "STAFF"
          ? round2(legacyPresets.staff_rate * 100)
          : def.rate_percent;
      return { ...def, rate_percent: ratePct };
    });
  }

  // Senior (RA 9994) and PWD (RA 10754) discounts are required by law: they cannot be turned off or
  // re-rated, whatever the saved settings say. Only the label stays editable. An Owner can unlock them
  // (updatePosSettings) if the law changes; `statutory_unlocked` is the saved flag for that.
  const statutory_unlocked = src.statutory_unlocked === true;
  for (const def of DEFAULT_DISCOUNT_TYPES.filter((d) => !statutory_unlocked && (d.id === "SENIOR" || d.id === "PWD"))) {
    const i = discount_types.findIndex((d) => d.id === def.id);
    const locked = { ...def, label: i >= 0 ? discount_types[i].label : def.label };
    if (i >= 0) discount_types[i] = locked;
    else discount_types.unshift(locked);
  }

  const findTypeRate = (id, fallback) => {
    const match = discount_types.find((d) => d.id === id);
    return match ? Math.round((match.rate_percent / 100) * 10000) / 10000 : fallback;
  };
  const discount_presets = {
    senior_rate: findTypeRate("SENIOR", legacyPresets.senior_rate),
    pwd_rate: findTypeRate("PWD", legacyPresets.pwd_rate),
    student_rate: findTypeRate("STUDENT", legacyPresets.student_rate),
    staff_rate: findTypeRate("STAFF", legacyPresets.staff_rate)
  };

  const rawWallets = src.ewallet_accounts && typeof src.ewallet_accounts === "object"
    ? src.ewallet_accounts
    : {};
  const cleanUrl = (val, label) => {
    const qrUrl = String(val ?? "").trim().slice(0, 500);
    if (strict && !isSafeOptionalUrl(qrUrl)) {
      throw createHttpError(400, `Invalid QR image URL for ${label}. Use an uploaded image or http(s) URL.`);
    }
    return isSafeOptionalUrl(qrUrl) ? qrUrl : "";
  };

  // payment_methods is authoritative; when absent (old saved data) seed e-wallets from the legacy keys.
  const rawMethods = Array.isArray(src.payment_methods) ? src.payment_methods : null;
  const payment_methods = DEFAULT_POS_SETTINGS.payment_methods.map((def) => {
    const legacy = !rawMethods && rawWallets[def.id] && typeof rawWallets[def.id] === "object" ? rawWallets[def.id] : {};
    const m = { ...legacy, ...(rawMethods?.find((x) => x && String(x.id).toUpperCase() === def.id) || {}) };
    let refMin = Math.trunc(Number(m.ref_min ?? def.ref_min));
    let refMax = Math.trunc(Number(m.ref_max ?? def.ref_max));
    if (!Number.isFinite(refMin) || refMin < 1) refMin = def.ref_min;
    if (!Number.isFinite(refMax) || refMax > 60 || refMax < 1) refMax = def.ref_max;
    if (refMin > refMax) {
      if (strict) throw createHttpError(400, `${def.id}: minimum reference length cannot exceed the maximum.`);
      refMin = refMax;
    }
    const isCash = def.id === "CASH";
    const rawProofMode = String(m.proof_mode ?? def.proof_mode ?? "REFERENCE").trim().toUpperCase();
    if (strict && !isCash && m.proof_mode !== undefined && !PROOF_MODES.includes(rawProofMode)) {
      throw createHttpError(400, `${def.id}: invalid proof_mode "${m.proof_mode}".`);
    }
    const proof_mode = isCash
      ? "REFERENCE"
      : (PROOF_MODES.includes(rawProofMode) ? rawProofMode : "REFERENCE");
    const requires_reference = isCash
      ? false
      : proof_mode === "BOTH"
        ? true
        : (proof_mode === "PHOTO" || proof_mode === "EITHER" || proof_mode === "PAYMONGO")
          ? false
          : (typeof m.requires_reference === "boolean" ? m.requires_reference : def.requires_reference);
    return {
      id: def.id,
      label: String(m.label ?? def.label).trim().slice(0, 30) || def.label,
      type: def.type,
      enabled: isCash ? true : (typeof m.enabled === "boolean" ? m.enabled : def.enabled),
      requires_reference,
      proof_mode,
      ref_min: refMin,
      ref_max: refMax,
      ref_numeric: typeof m.ref_numeric === "boolean" ? m.ref_numeric : def.ref_numeric,
      account_name: String(m.account_name ?? def.account_name).trim().slice(0, 100),
      account_number: String(m.account_number ?? def.account_number).trim().slice(0, 40),
      qr_image_url: cleanUrl(m.qr_image_url ?? def.qr_image_url, def.id),
      instructions: String(m.instructions ?? def.instructions).trim().slice(0, 250)
    };
  });
  const allow_split = typeof src.allow_split === "boolean" ? src.allow_split : DEFAULT_POS_SETTINGS.allow_split;
  const legs = Math.trunc(Number(src.max_split_legs ?? DEFAULT_POS_SETTINGS.max_split_legs));
  const max_split_legs = Number.isFinite(legs) ? Math.min(5, Math.max(2, legs)) : DEFAULT_POS_SETTINGS.max_split_legs;

  // Legacy mirror for the current client; payment_methods wins.
  const ewallet_accounts = {};
  for (const prov of QR_PROVIDERS) {
    const { account_name, account_number, qr_image_url, instructions } = payment_methods.find((p) => p.id === prov);
    ewallet_accounts[prov] = { account_name, account_number, qr_image_url, instructions };
  }

  const rawPkg = src.takeout_packaging && typeof src.takeout_packaging === "object"
    ? src.takeout_packaging
    : {};
  let carrierQty = Number(rawPkg.carrier_qty_per_order ?? 1);
  if (!Number.isFinite(carrierQty) || carrierQty < 0 || carrierQty > 100) {
    if (strict) throw createHttpError(400, "Take-out carrier quantity per order must be between 0 and 100.");
    carrierQty = 1;
  }
  const takeout_packaging = {
    carrier_ingredient_id: rawPkg.carrier_ingredient_id ? String(rawPkg.carrier_ingredient_id).trim() : null,
    carrier_qty_per_order: round2(carrierQty),
    apply_to_takeout: rawPkg.apply_to_takeout !== false,
    apply_to_delivery: rawPkg.apply_to_delivery !== false
  };

  return {
    promo_codes,
    discount_presets,
    discount_types,
    statutory_unlocked,
    ewallet_accounts,
    takeout_packaging,
    payment_methods,
    allow_split,
    max_split_legs
  };
};

export const getPosSettings = async () => {
  const stored = await readCmsStore(POS_SETTINGS_STORE_KEY, null);
  return normalizePosSettings(stored || {});
};

const STATUTORY_IDS = new Set(["SENIOR", "PWD"]);
const statutoryRows = (types) => (Array.isArray(types) ? types : []).filter((d) => STATUTORY_IDS.has(d?.id));
// Renaming a row is not a legal change, so the label is left out of the comparison.
const legalFields = (types) => statutoryRows(types).map((d) => [d.id, d.rate_percent, d.requires_id, d.vat_exempt, d.active]);
const sameStatutory = (a, b) => JSON.stringify(legalFields(a)) === JSON.stringify(legalFields(b));

const verifyOwnPassword = async (userId, password) => {
  if (!password) {
    throw Object.assign(createHttpError(400, "Re-enter your password to confirm this change."), { code: "CONFIRM_PASSWORD_REQUIRED" });
  }
  const { data, error } = await supabase.from("users").select("password_hash").eq("id", userId).maybeSingle();
  if (error) throw error;
  if (!data?.password_hash || !(await bcrypt.compare(String(password), data.password_hash))) {
    throw Object.assign(createHttpError(403, "Incorrect password."), { code: "CONFIRM_PASSWORD_INVALID" });
  }
};

export const updatePosSettings = async (payload, actingUser) => {
  const isOwner = actingUser?.role === "Owner";
  return withStoreLock(POS_SETTINGS_STORE_KEY, async () => {
    const current = await getPosSettings();
    const body = { ...(payload && typeof payload === "object" ? payload : {}) };
    delete body.confirm_password;

    // Only an Owner can unlock the Senior/PWD discounts or edit them once unlocked. Anyone else's
    // changes to those rows (including case variants, omitted statutory rows, or discount_presets)
    // are discarded in favour of what is already saved.
    const unlocked = isOwner && typeof body.statutory_unlocked === "boolean" ? body.statutory_unlocked : current.statutory_unlocked;
    body.statutory_unlocked = unlocked;

    // An older client does not send payment_methods: keep the saved ones, applying its GCash edits.
    if (!Array.isArray(body.payment_methods)) {
      const g = body.ewallet_accounts?.GCASH;
      body.payment_methods = current.payment_methods.map((m) => (m.id === "GCASH" && g && typeof g === "object" ? { ...m, ...g } : m));
    } else {
      // A partial list must not reset the methods it omits back to defaults.
      const sent = new Map(body.payment_methods.map((m) => [m?.id, m]));
      body.payment_methods = current.payment_methods.map((m) => (sent.has(m.id) ? { ...m, ...sent.get(m.id) } : m));
    }
    if (typeof body.allow_split !== "boolean") body.allow_split = current.allow_split;
    if (body.max_split_legs === undefined) body.max_split_legs = current.max_split_legs;
    // Owner decision: only the Owner turns payment methods and split rules on or off.
    if (!isOwner) {
      body.payment_methods = current.payment_methods;
      body.allow_split = current.allow_split;
      body.max_split_legs = current.max_split_legs;
    }

    const normalized = normalizePosSettings(body, { strict: true });
    if (!isOwner) {
      const currentStatMap = new Map(statutoryRows(current.discount_types).map((r) => [r.id, r]));
      const nonStat = normalized.discount_types.filter((d) => !STATUTORY_IDS.has(d.id));
      const preservedStat = ["SENIOR", "PWD"]
        .map((id) => currentStatMap.get(id))
        .filter(Boolean);
      normalized.discount_types = [...preservedStat, ...nonStat];
      for (const id of ["SENIOR", "PWD"]) {
        const row = currentStatMap.get(id);
        if (row) {
          normalized.discount_presets[`${id.toLowerCase()}_rate`] = Math.round((row.rate_percent / 100) * 10000) / 10000;
        }
      }
    }

    const statutoryChanged =
      normalized.statutory_unlocked !== current.statutory_unlocked ||
      !sameStatutory(normalized.discount_types, current.discount_types);
    if (statutoryChanged) {
      await verifyOwnPassword(actingUser?.id, payload?.confirm_password);
    }

    await writeCmsStore(POS_SETTINGS_STORE_KEY, "POS Store Settings", normalized);

    await logAudit("POS_SETTINGS_UPDATED", actingUser?.id || null, {
      promo_count: normalized.promo_codes.length,
      updated_by: actingUser?.name || "Admin"
    });
    if (statutoryChanged) {
      await logAudit("POS_STATUTORY_DISCOUNT_CHANGED", actingUser?.id || null, {
        unlocked: normalized.statutory_unlocked,
        before: statutoryRows(current.discount_types),
        after: statutoryRows(normalized.discount_types)
      });
    }

    return normalized;
  });
};

/**
 * Validated per-item modifier resolution: ensures any cashier-selected straw override is
 * actually allowed by the size default or one of the item's selected add-ons' suggested straws.
 */
const resolveValidatedItemModifiers = (item, productName, catalogSizeObj, catalogAddOnsForItem = [], catSetting = null) => {
  const rawMods = item?.modifiers && typeof item.modifiers === "object" && !Array.isArray(item.modifiers)
    ? item.modifiers
    : null;
  if (!rawMods) return rawMods;

  const { straw_ingredient_id: rawStrawId, straw_name: _ignoredClientName, ...rest } = rawMods;
  if (rawMods.no_straw === true) {
    return rest;
  }
  const requestedStrawId = rawStrawId !== undefined && rawStrawId !== null ? String(rawStrawId).trim() : "";
  if (!requestedStrawId) {
    return rest;
  }

  const defaultStrawId = catalogSizeObj?.straw_ingredient_id ? String(catalogSizeObj.straw_ingredient_id).trim() : null;
  const allowedStraws = new Set();
  if (defaultStrawId) allowedStraws.add(defaultStrawId);

  const catAddOns = Array.isArray(catSetting?.add_ons) ? catSetting.add_ons : [];
  for (const ao of catalogAddOnsForItem) {
    const directSuggested = ao?.suggested_straw_ingredient_id;
    let suggestedId = directSuggested;
    if (!suggestedId && ao?.name) {
      const catMatch = catAddOns.find(
        (ca) => String(ca?.name || "").trim().toLowerCase() === String(ao.name).trim().toLowerCase()
      );
      suggestedId = catMatch?.suggested_straw_ingredient_id || null;
    }
    if (suggestedId) allowedStraws.add(String(suggestedId).trim());
  }

  if (!allowedStraws.has(requestedStrawId)) {
    throw createHttpError(400, `Selected straw option is not valid for ${productName || "this item"}.`);
  }

  if (defaultStrawId && requestedStrawId === defaultStrawId) {
    return rest;
  }

  return {
    ...rest,
    straw_ingredient_id: requestedStrawId
  };
};

/**
 * Pure authoritative pricing calculator from catalog maps (testable without DB).
 */
export const calculateCartPricingFromCatalog = (cart = [], productMap = new Map(), categorySettingsMap = new Map()) => {
  let subtotal = 0;
  const itemPrices = [];

  for (const item of cart) {
    const product = productMap.get(String(item.id));
    if (!product) {
      throw createHttpError(400, `Product not found or archived: ${item.name || item.id}`);
    }

    const qty = Number(item.qty ?? item.quantity) || 0;
    let unitPrice = Math.max(0, parseFloat(product.price) || 0);

    const catSetting = categorySettingsMap.get(normalizeCategoryKey(product.category));
    const rawHidden = Array.isArray(product.hidden_sizes) ? product.hidden_sizes : [];
    const hiddenSet = new Set(rawHidden.map((n) => String(n).trim().toLowerCase()));
    const isStandaloneNoSize = hiddenSet.has("__no_size__");
    const baseSizes = Array.isArray(product.sizes) && product.sizes.length > 0
      ? product.sizes
      : (Array.isArray(catSetting?.sizes) ? catSetting.sizes : []);
    const visibleSizes = isStandaloneNoSize
      ? []
      : baseSizes.filter((s) => !s?.is_hidden && !hiddenSet.has(String(s?.name || "").trim().toLowerCase()));
    const catalogSizes = isStandaloneNoSize ? [] : (visibleSizes.length > 0 ? visibleSizes : baseSizes);
    const catalogAddons = Array.isArray(product.add_ons) && product.add_ons.length > 0
      ? product.add_ons
      : (Array.isArray(catSetting?.add_ons) ? catSetting.add_ons : []);

    // Server-side size/add-on objects replace client ones so stock deduction never trusts the payload.
    let catalogSizeObj = null;
    const catalogAddOnsForItem = [];

    const cupSizeName = item.cup_size || item.cup_size_obj?.name || "";
    if (cupSizeName && !isStandaloneNoSize) {
      const normTarget = String(cupSizeName).trim().toLowerCase();
      const matchedSize = catalogSizes.find(
        (s) => String(s?.name || "").trim().toLowerCase() === normTarget
      );
      if (matchedSize) {
        catalogSizeObj = matchedSize;
        unitPrice += Math.max(0, parseFloat(matchedSize.price_add) || 0);
      } else if (catalogSizes.length === 0) {
        if (normTarget === "16 oz") unitPrice += 10;
        else if (normTarget === "22 oz") unitPrice += 20;
      }
    }

    if (Array.isArray(item.add_ons)) {
      for (const rawAo of item.add_ons) {
        const ao = parseAddOnEntry(rawAo);
        if (!ao) continue;
        const aoQty = Math.max(0, parseInt(ao.customer_qty ?? ao.quantity ?? 1, 10) || 0);
        if (aoQty <= 0) continue;

        const normAddonName = String(ao.name || "").trim().toLowerCase();
        const matchedAddon = catalogAddons.find(
          (a) => String(a?.name || "").trim().toLowerCase() === normAddonName
        );
        if (matchedAddon) {
          unitPrice += Math.max(0, parseFloat(matchedAddon.price) || 0) * aoQty;
          catalogAddOnsForItem.push({ ...matchedAddon, customer_qty: aoQty });
        } else if ((parseFloat(ao.price) || 0) > 0 || ao.ingredient_id) {
          throw createHttpError(400, `Add-on "${ao.name || "unknown"}" is not available for ${product.name}.`);
        } else {
          // Legacy free label add-on (POS DEFAULT_ADDONS): no price, no inventory link.
          catalogAddOnsForItem.push({ name: String(ao.name || "Add-on").slice(0, 100), price: 0, customer_qty: aoQty });
        }
      }
    }

    const validatedModifiers = resolveValidatedItemModifiers(
      item,
      product.name,
      catalogSizeObj,
      catalogAddOnsForItem,
      catSetting
    );

    // Client item.discount_percent is ignored; discounts come only from server-configured types.
    const netUnitPrice = round2(unitPrice);
    const lineTotal = round2(netUnitPrice * qty);

    subtotal = round2(subtotal + lineTotal);
    itemPrices.push({
      id: item.id,
      qty,
      unit_price: netUnitPrice,
      line_total: lineTotal,
      cup_size_obj: catalogSizeObj,
      add_ons: catalogAddOnsForItem,
      ...(validatedModifiers !== undefined ? { modifiers: validatedModifiers } : {})
    });
  }

  return { subtotal: round2(subtotal), itemPrices };
};

export const computeAuthoritativeSubtotal = async (cart = []) => {
  const productIds = [...new Set(cart.map((i) => i?.id).filter(Boolean))];
  if (productIds.length === 0) {
    throw createHttpError(400, "Cart cannot be empty.");
  }

  const fetchProductsForCart = async () => {
    const first = await supabase
      .from("products")
      .select("id, name, category, price, sizes, hidden_sizes, add_ons")
      .eq("is_archived", false)
      .in("id", productIds);
    if (!first.error) return first;
    if (isMissingColumnError(first.error)) {
      const fallback = await supabase
        .from("products")
        .select("id, name, category, price, sizes, add_ons")
        .eq("is_archived", false)
        .in("id", productIds);
      return fallback;
    }
    return first;
  };

  const [{ data: products, error: prodErr }, { data: catSettings, error: catErr }] = await Promise.all([
    fetchProductsForCart(),
    supabase.from("category_settings").select("category, sizes, add_ons")
  ]);

  if (prodErr) throw prodErr;
  if (catErr) throw catErr;

  const productMap = new Map((products || []).map((p) => [String(p.id), p]));
  const categorySettingsMap = new Map(
    (catSettings || []).map((c) => [normalizeCategoryKey(c.category), c])
  );

  const pricing = calculateCartPricingFromCatalog(cart, productMap, categorySettingsMap);
  const strawIds = [
    ...new Set(
      pricing.itemPrices
        .map((ip) => ip.modifiers?.straw_ingredient_id)
        .filter(Boolean)
    )
  ];
  if (strawIds.length > 0) {
    const { data: strawRows } = await supabase
      .from("ingredients")
      .select("id, name")
      .in("id", strawIds);
    const strawNameMap = new Map((strawRows || []).map((r) => [String(r.id), r.name]));
    for (const ip of pricing.itemPrices) {
      const sid = ip.modifiers?.straw_ingredient_id;
      if (sid && strawNameMap.has(String(sid))) {
        ip.modifiers = { ...ip.modifiers, straw_name: strawNameMap.get(String(sid)) };
      }
    }
  }
  return pricing;
};

/**
 * RA 9994 / RA 10754 Senior/PWD discount: VAT removed + rate x VAT-exclusive price.
 * computeVatExemptDiscount(112, 0.2) === 32 (final 80.00).
 */
export const computeVatExemptDiscount = (subtotal, rate) => {
  const vatExclusive = subtotal / 1.12;
  return round2(vatExclusive * rate + (subtotal - vatExclusive));
};

/**
 * Authoritative discount computation and validation.
 */
// Only paths generated by uploadPosProof() are accepted, never URLs.
export const isValidProofPath = (v) => /^\d{13}_[0-9a-f-]{36}\.(png|jpe?g|webp)$/i.test(v);

export const validateBeneficiaryFullName = (raw) => {
  const clean = String(raw || "").trim().replace(/\s+/g, " ");
  if (!clean || clean.length < 5 || clean.length > 100) {
    throw createHttpError(400, "Customer full name (first and last name, 5-100 characters) is required.");
  }
  if (!/^[\p{L}\s.'-]+$/u.test(clean)) {
    throw createHttpError(400, "Customer full name must use letters only.");
  }
  const parts = clean.split(" ");
  const letters = clean.replace(/[^\p{L}]/gu, "").toLowerCase();
  if (parts.length < 2 || !parts.every((p) => /\p{L}/u.test(p)) || letters.length < 4 || new Set(letters).size < 2 || parts.some((p) => /(.)\1{3,}/iu.test(p) || (/^(.)\1{2,}$/iu.test(p) && !/^[ivx]+$/i.test(p)))) {
    throw createHttpError(400, "Enter the customer's full name (at least first and last name).");
  }
  return clean;
};

export const validateBeneficiaryIdNumber = (raw, label = "Discount") => {
  const clean = String(raw || "").trim().replace(/\s+/g, " ");
  if (!clean || clean.length < 4 || clean.length > 25) {
    throw createHttpError(400, `${label} ID number must be 4 to 25 characters.`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9\-\s/]*[A-Za-z0-9]$/.test(clean)) {
    throw createHttpError(400, `${label} ID number may only use letters, numbers, hyphens, spaces, or slashes.`);
  }
  const alnum = clean.replace(/[^A-Za-z0-9]/g, "");
  if (alnum.length < 4 || !/\d/.test(alnum) || new Set(alnum.toUpperCase()).size < 2) {
    throw createHttpError(400, `Enter a valid ${label} ID number.`);
  }
  return clean;
};

export const validateAndComputeDiscount = ({
  subtotal,
  cart = [],
  itemPrices = [],
  discount_type = "NONE",
  discount_id_number = "",
  discount_id_photo_url = "",
  customer_name = "",
  promo_code = "",
  custom_discount_mode = "PERCENT",
  custom_discount_value = 0,
  posSettings = null
}) => {
  const settings = normalizePosSettings(posSettings || DEFAULT_POS_SETTINGS);
  const safeSubtotal = Math.max(0, round2(subtotal));
  let type = String(discount_type || "NONE").trim().toUpperCase();
  if (type === "PROMO") type = "PROMO_CODE";

  let discountAmount = 0;
  let discountLabel = "";
  const discountDetails = {
    discount_type: type
  };

  if (type === "NONE") {
    discountAmount = 0;
    discountLabel = "";
  } else if (type === "PROMO_CODE") {
    const code = String(promo_code || "").trim().toUpperCase();
    if (!code) {
      throw createHttpError(400, "Promo code is required.");
    }
    const matchedPromo = (settings.promo_codes || []).find(
      (p) => String(p.code || "").trim().toUpperCase() === code && p.active !== false
    );
    if (!matchedPromo) {
      throw createHttpError(400, `Invalid or inactive promo code "${code}".`);
    }
    if (matchedPromo.min_subtotal > 0 && safeSubtotal < matchedPromo.min_subtotal) {
      throw createHttpError(
        400,
        `Promo code ${code} requires a minimum subtotal of ₱${Number(matchedPromo.min_subtotal).toFixed(2)}.`
      );
    }

    if (matchedPromo.type === "PERCENT") {
      discountAmount = round2(safeSubtotal * (Number(matchedPromo.value || 0) / 100));
      discountLabel = `Promo ${code} (${matchedPromo.value}%)`;
    } else if (matchedPromo.type === "FIXED") {
      discountAmount = round2(Number(matchedPromo.value || 0));
      discountLabel = `Promo ${code} (-₱${discountAmount.toFixed(2)})`;
    } else if (matchedPromo.type === "B1T1") {
      const totalQty = (cart || []).reduce((sum, i) => sum + (Number(i?.qty ?? i?.quantity) || 0), 0);
      if (totalQty < 2) {
        throw createHttpError(400, `Promo code ${code} requires at least 2 items in the cart.`);
      }
      const candidateUnitPrices = (itemPrices.length > 0 ? itemPrices : cart)
        .filter((i) => (Number(i?.qty ?? i?.quantity) || 0) > 0)
        .map((i) => parseFloat(i?.unit_price ?? i?.price) || 0)
        .filter((p) => p > 0);
      if (candidateUnitPrices.length === 0) {
        throw createHttpError(400, `No eligible priced items found for ${code}.`);
      }
      discountAmount = round2(Math.min(...candidateUnitPrices));
      discountLabel = `Promo ${code} (Free Cheapest Item)`;
    }
    discountDetails.promo_code = code;
  } else if (type === "CUSTOM") {
    const mode = String(custom_discount_mode || "PERCENT").trim().toUpperCase();
    const val = Number(custom_discount_value);
    if (!Number.isFinite(val) || val <= 0) {
      throw createHttpError(400, "Custom discount value must be greater than 0.");
    }
    if (mode === "PERCENT") {
      if (val > 100) {
        throw createHttpError(400, "Custom discount percentage cannot exceed 100%.");
      }
      discountAmount = round2(safeSubtotal * (val / 100));
      discountLabel = `Custom (${val}%)`;
    } else if (mode === "AMOUNT") {
      if (val > safeSubtotal) {
        throw createHttpError(400, "Custom discount amount cannot exceed the subtotal.");
      }
      discountAmount = round2(val);
      discountLabel = `Custom (-₱${discountAmount.toFixed(2)})`;
    } else {
      throw createHttpError(400, "Invalid custom_discount_mode. Must be PERCENT or AMOUNT.");
    }
    discountDetails.custom_discount_mode = mode;
    discountDetails.custom_discount_value = val;
  } else {
    const matchedDiscount = (settings.discount_types || []).find(
      (d) => String(d.id || "").trim().toUpperCase() === type && d.active !== false
    );
    if (!matchedDiscount) {
      throw createHttpError(400, `Unsupported or inactive discount type "${discount_type}".`);
    }

    if (matchedDiscount.requires_id) {
      const cleanName = validateBeneficiaryFullName(customer_name);
      const cleanId = validateBeneficiaryIdNumber(discount_id_number, matchedDiscount.label);
      const rawPhoto = String(discount_id_photo_url || "").trim();
      if (!isValidProofPath(rawPhoto)) {
        throw createHttpError(400, `Uploaded photo of the ${matchedDiscount.label} ID is required.`);
      }
      discountDetails.customer_name = cleanName;
      discountDetails.discount_id_number = cleanId;
      discountDetails.id_photo_path = rawPhoto;
    }

    const rate = Number(matchedDiscount.rate_percent || 0) / 100;
    discountAmount = matchedDiscount.vat_exempt
      ? computeVatExemptDiscount(safeSubtotal, rate)
      : round2(safeSubtotal * rate);
    if (matchedDiscount.vat_exempt) {
      const vatExemptSales = round2(safeSubtotal / 1.12);
      const vatDeducted = round2(safeSubtotal - vatExemptSales);
      discountDetails.vat_exempt_sales = vatExemptSales;
      discountDetails.vat_deducted = vatDeducted;
    }
    discountLabel = `${matchedDiscount.label} (${matchedDiscount.rate_percent}%)`;
  }

  discountAmount = Math.min(safeSubtotal, Math.max(0, round2(discountAmount)));
  const finalTotal = Math.max(0, round2(safeSubtotal - discountAmount));
  discountDetails.discount_label = discountLabel;
  discountDetails.discount_amount = discountAmount;
  discountDetails.subtotal = safeSubtotal;
  discountDetails.final_total = finalTotal;

  return {
    discount_type: type,
    discount_amount: discountAmount,
    discount_label: discountLabel,
    subtotal: safeSubtotal,
    final_total: finalTotal,
    discount_details: discountDetails
  };
};

/**
 * Validates single or split payments and computes change / reference metadata.
 */
export const validateAndNormalizePayments = ({
  payment_method = "CASH",
  amount_received = 0,
  transaction_reference = "",
  payment_proof_path = "",
  payments = null,
  finalTotal = 0,
  posSettings = null
}) => {
  const settings = normalizePosSettings(posSettings || DEFAULT_POS_SETTINGS);
  const cfg = Object.fromEntries(settings.payment_methods.map((m) => [m.id, m]));
  const method = String(payment_method || "CASH").trim().toUpperCase();
  if (!ALLOWED_METHODS.includes(method)) {
    throw createHttpError(400, `Unsupported payment method "${payment_method}".`);
  }
  const assertEnabled = (id) => {
    if (!cfg[id]?.enabled) throw createHttpError(400, `${cfg[id]?.label || id} payments are not accepted.`);
  };
  // Reference rules come from the owner's settings for that method.
  const cleanReference = (id, raw) => {
    const c = cfg[id];
    const label = `${c.label} reference number`;
    // GCash shows references as "0012 345 678901"; strip spaces before the digit and length rules.
    const input = c.ref_numeric ? String(raw ?? "").replace(/\s+/g, "") : raw ?? "";
    const ref = validateTextLength(input, { label, min: c.ref_min, max: c.ref_max, required: true });
    if (c.ref_numeric && !/^\d+$/.test(ref)) throw createHttpError(400, `${label} must contain digits only.`);
    return ref;
  };
  const validateNonCashProof = (id, rawRef, rawProof) => {
    const c = cfg[id];
    const mode = c.proof_mode || "REFERENCE";
    const proofStr = String(rawProof ?? "").trim();
    let proof_path = null;
    if (proofStr) {
      if (!isValidProofPath(proofStr)) {
        throw createHttpError(400, `${c.label} payment proof must be a valid uploaded photo.`);
      }
      proof_path = proofStr;
    }

    const rawTrimmed = String(rawRef ?? "").trim();
    const hasRef = rawTrimmed.length > 0;
    let reference_number = null;

    if (mode === "BOTH") {
      reference_number = cleanReference(id, rawRef);
      if (!proof_path) {
        throw createHttpError(400, `${c.label} requires both a reference number and a payment proof photo.`);
      }
    } else if (mode === "PHOTO") {
      if (!proof_path) {
        throw createHttpError(400, `${c.label} payment proof photo is required.`);
      }
      reference_number = rawTrimmed.slice(0, 60) || null;
    } else if (mode === "EITHER") {
      if (!hasRef && !proof_path) {
        throw createHttpError(400, `${c.label} requires either a reference number or a payment proof photo.`);
      }
      if (hasRef) {
        reference_number = cleanReference(id, rawRef);
      }
    } else if (mode === "PAYMONGO") {
      // PayMongo gateway is not connected yet; accept optional manual ref/photo honestly.
      reference_number = rawTrimmed.slice(0, 60) || null;
    } else {
      reference_number = c.requires_reference
        ? cleanReference(id, rawRef)
        : (rawTrimmed.slice(0, 60) || null);
    }

    return { reference_number, proof_path };
  };

  const targetTotal = Math.max(0, round2(finalTotal));

  if (method === "SPLIT") {
    if (!settings.allow_split) throw createHttpError(400, "Split payments are not accepted.");
    if (!Array.isArray(payments) || payments.length < 2 || payments.length > settings.max_split_legs) {
      throw createHttpError(400, `Split payment requires between 2 and ${settings.max_split_legs} payment legs.`);
    }

    const normalizedLegs = [];
    let nonCashSum = 0;
    let totalPaid = 0;

    for (const leg of payments) {
      const legMethod = String(leg?.method || "").trim().toUpperCase();
      if (!PAYMENT_METHOD_IDS.includes(legMethod)) {
        throw createHttpError(400, `Invalid split payment leg method "${leg?.method}".`);
      }
      assertEnabled(legMethod);

      const legAmount = validateNumberBound(leg?.amount, {
        label: `${legMethod} split amount`,
        min: 0.01,
        max: 1000000,
        allowZero: false
      });

      let ref = null;
      let proofPath = null;
      if (legMethod !== "CASH") {
        const raw = leg?.reference_number ?? leg?.reference ?? "";
        const proof = validateNonCashProof(legMethod, raw, leg?.proof_path);
        ref = proof.reference_number;
        proofPath = proof.proof_path;
        nonCashSum = round2(nonCashSum + legAmount);
      }

      totalPaid = round2(totalPaid + legAmount);
      normalizedLegs.push({
        method: legMethod,
        amount: round2(legAmount),
        reference_number: ref,
        proof_path: proofPath
      });
    }

    if (nonCashSum > targetTotal + 0.01) {
      throw createHttpError(400, "Non-cash split payment legs cannot exceed the final order total.");
    }
    if (totalPaid + 0.01 < targetTotal) {
      throw createHttpError(400, `Split payment total (₱${totalPaid.toFixed(2)}) is less than final total (₱${targetTotal.toFixed(2)}).`);
    }

    const changeAmount = Math.max(0, round2(totalPaid - targetTotal));
    const joinedRef = normalizedLegs.map((l) => l.reference_number).filter(Boolean).join(", ");

    return {
      payment_method: "SPLIT",
      amount_received: totalPaid,
      change_amount: changeAmount,
      transaction_reference: joinedRef,
      payments: normalizedLegs
    };
  }

  assertEnabled(method);
  if (method !== "CASH") {
    const rawProof = payment_proof_path || (Array.isArray(payments) ? payments[0]?.proof_path : "");
    const { reference_number: cleanRef, proof_path: proofPath } = validateNonCashProof(method, transaction_reference, rawProof);
    return {
      payment_method: method,
      amount_received: targetTotal,
      change_amount: 0,
      transaction_reference: cleanRef || "",
      payments: [{ method, amount: targetTotal, reference_number: cleanRef || null, proof_path: proofPath }]
    };
  }

  const received = validateNumberBound(amount_received, {
    label: "Cash received",
    min: 0,
    max: 1000000
  });
  const maxCash = Math.min(1000000, Math.max(targetTotal + 5000, 50000));
  if (received + 0.01 < targetTotal) {
    throw createHttpError(400, "Cash received must be greater than or equal to total.");
  }
  if (received > maxCash) {
    throw createHttpError(400, `Cash received exceeds allowable maximum of ₱${maxCash.toLocaleString()}.`);
  }

  const changeAmount = Math.max(0, round2(received - targetTotal));
  return {
    payment_method: "CASH",
    amount_received: round2(received),
    change_amount: changeAmount,
    transaction_reference: "",
    payments: [{ method: "CASH", amount: round2(received), reference_number: null, proof_path: null }]
  };
};

// Stable sha256 of the checkout fields that decide what is sold and paid, so a reused key
// cannot replay a changed cart.
export const hashCheckoutPayload = (body = {}) => {
  const canon = {
    cart: (Array.isArray(body.cart) ? body.cart : []).map((i) => ({
      id: i?.id,
      qty: i?.qty,
      size: i?.cup_size || i?.cup_size_obj?.name || null,
      straw: i?.modifiers?.no_straw ? "__NO_STRAW__" : (i?.modifiers?.straw_ingredient_id || null),
      no_lid: Boolean(i?.modifiers?.no_lid),
      add_ons: (Array.isArray(i?.add_ons) ? i.add_ons : [])
        .map((a) => [a?.id ?? a?.name ?? null, Number(a?.customer_qty ?? a?.quantity ?? 1)])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    })),
    discount: [
      body.discount_type ?? null,
      body.promo_code || null,
      body.custom_discount_mode || null,
      Number(body.custom_discount_value) || null,
      body.discount_id_number || null
    ],
    payment: [
      body.payment_method ?? null,
      Number(body.amount_received) || 0,
      body.payment_proof_path || null,
      Array.isArray(body.payments)
        ? body.payments.map((p) => [p?.method, Number(p?.amount) || 0, p?.reference_number || null, p?.proof_path || null])
        : null
    ]
  };
  return crypto.createHash("sha256").update(JSON.stringify(canon)).digest("hex");
};

// Rejects an e-wallet (GCash/Maya/QRPH, not card) reference already used by a non-voided sale. Call after validateAndNormalizePayments, before createSale.
export const assertEwalletReferencesUnused = async (payments = []) => {
  const refs = [...new Set(payments.filter((p) => EWALLET_METHODS.includes(p?.method) && p.reference_number).map((p) => p.reference_number))];
  const dead = ["VOIDED", "REFUNDED", "RETURNED"];
  for (const ref of refs) {
    const [{ data: pays, error: pErr }, { data: direct, error: dErr }] = await Promise.all([
      supabase.from("sale_payments").select("sale_id").eq("reference_number", ref),
      supabase.from("sales").select("id, status").eq("transaction_reference", ref)
    ]);
    if (pErr && !isMissingTableError(pErr)) throw pErr;
    if (dErr) throw dErr;
    const ids = [...new Set((pays || []).map((r) => r.sale_id))];
    const { data: linked, error: lErr } = ids.length
      ? await supabase.from("sales").select("id, status").in("id", ids)
      : { data: [], error: null };
    if (lErr) throw lErr;
    if ([...(direct || []), ...(linked || [])].some((s) => !dead.includes(String(s.status || "").toUpperCase()))) {
      throw createHttpError(409, `Reference "${ref}" was already used on another sale.`);
    }
  }
};

// Serializes e-wallet checkouts so two cashiers can't both pass the reference check with the same
// reference. shortcut: in-process lock, single server instance only; a DB unique index is the multi-instance fix.
export const withEwalletLock = (body, fn) => {
  const methods = [body?.payment_method, ...(Array.isArray(body?.payments) ? body.payments.map((p) => p?.method) : [])];
  return methods.some((m) => EWALLET_METHODS.includes(String(m ?? "").toUpperCase()))
    ? withStoreLock("ewallet_checkout_lock", fn)
    : fn();
};

const idempotencyMismatch = () => createHttpError(409, "This checkout changed; please submit again.");

const findIdempotencyEntry = async (key, userId) => {
  if (!key || typeof key !== "string" || !key.trim()) return null;
  const compositeKey = `${userId || "anon"}:${key.trim()}`;
  const store = await readCmsStore(IDEMPOTENCY_STORE_KEY, { entries: [] });
  const entries = Array.isArray(store.entries) ? store.entries : [];
  return entries.find((e) => e.key === compositeKey) || null;
};

export const checkIdempotencyKey = async (key, userId) => (await findIdempotencyEntry(key, userId))?.sale ?? null;

export const recordIdempotencyKey = async (key, userId, sale, payloadHash = null) => {
  if (!key || typeof key !== "string" || !key.trim() || !sale) return;
  const compositeKey = `${userId || "anon"}:${key.trim()}`;
  await withStoreLock(IDEMPOTENCY_STORE_KEY, async () => {
    const store = await readCmsStore(IDEMPOTENCY_STORE_KEY, { entries: [] });
    const entries = Array.isArray(store.entries) ? store.entries : [];
    const filtered = entries.filter((e) => e.key !== compositeKey);
    const updated = [{ key: compositeKey, sale, hash: payloadHash, created_at: getManilaISOString() }, ...filtered].slice(
      0,
      MAX_IDEMPOTENCY_KEYS
    );
    await writeCmsStore(IDEMPOTENCY_STORE_KEY, "POS Idempotency Store", { entries: updated });
  });
};

export const runWithIdempotency = async (key, userId, executor, payloadHash = null) => {
  const cleanKey = typeof key === "string" ? key.trim() : "";
  if (!cleanKey) {
    return { sale: await executor(), deduplicated: false };
  }

  // Entries stored before hashing existed have no hash and are treated as matching.
  const sameHash = (stored) => !payloadHash || !stored || stored === payloadHash;

  const existing = await findIdempotencyEntry(cleanKey, userId);
  if (existing) {
    if (!sameHash(existing.hash)) throw idempotencyMismatch();
    return { sale: existing.sale, deduplicated: true };
  }

  const compositeKey = `${userId || "anon"}:${cleanKey}`;
  if (inFlightIdempotency.has(compositeKey)) {
    const inflight = inFlightIdempotency.get(compositeKey);
    const sale = await inflight;
    if (!sameHash(inflight.payloadHash)) throw idempotencyMismatch();
    return { sale, deduplicated: true };
  }

  const pendingPromise = (async () => {
    const again = await findIdempotencyEntry(cleanKey, userId);
    if (again) {
      if (!sameHash(again.hash)) throw idempotencyMismatch();
      return again.sale;
    }
    const sale = await executor();
    try {
      await recordIdempotencyKey(cleanKey, userId, sale, payloadHash);
    } catch (recErr) {
      // The sale is committed; returning success stops the client retrying. shortcut: a retry after this
      // failure is not deduplicated, upgrade by storing the key on the sales row once a column exists.
      console.error("[POS] Idempotency record failed for committed sale", sale?.id, recErr);
    }
    return sale;
  })();

  pendingPromise.payloadHash = payloadHash;
  inFlightIdempotency.set(compositeKey, pendingPromise);
  try {
    const sale = await pendingPromise;
    return { sale, deduplicated: false };
  } finally {
    inFlightIdempotency.delete(compositeKey);
  }
};

export const saveSaleMetadata = async (saleId, { payments = [], discount_details = null, order_type = "DINE_IN" }) => {
  if (!saleId) return;
  await withStoreLock(SALE_METADATA_STORE_KEY, async () => {
    const map = await readCmsStore(SALE_METADATA_STORE_KEY, {});
    map[saleId] = {
      payments: Array.isArray(payments) ? payments : [],
      discount_details: discount_details || null,
      order_type: order_type || "DINE_IN",
      recorded_at: getManilaISOString()
    };
    await writeCmsStore(SALE_METADATA_STORE_KEY, "POS Sale Metadata Store", map);
  });

  if (hasNativeSalePaymentsTable !== false && Array.isArray(payments) && payments.length > 0) {
    try {
      const rows = payments.map((leg) => ({
        sale_id: saleId,
        method: leg.method,
        amount: leg.amount,
        reference_number: leg.reference_number || null
      }));
      const { error } = await supabase.from("sale_payments").insert(rows);
      if (error) {
        if (isMissingTableError(error)) hasNativeSalePaymentsTable = false;
      } else {
        hasNativeSalePaymentsTable = true;
      }
    } catch (err) {
      if (isMissingTableError(err)) hasNativeSalePaymentsTable = false;
    }
  }
};

export const getSaleMetadataMap = async () => {
  const store = await readCmsStore(SALE_METADATA_STORE_KEY, {});
  return store && typeof store === "object" && !Array.isArray(store) ? store : {};
};

export const getVoidRefundMap = async () => {
  const store = await readCmsStore(VOIDS_STORE_KEY, {});
  return store && typeof store === "object" && !Array.isArray(store) ? store : {};
};

export const checkPinRateLimit = (rateKey = "global", now = Date.now()) => {
  const bucket = pinFailureBuckets.get(rateKey);
  if (!bucket) return;
  if (now - bucket.firstAttemptAt > PIN_WINDOW_MS) {
    pinFailureBuckets.delete(rateKey);
    return;
  }
  if (bucket.count >= PIN_MAX_ATTEMPTS) {
    throw createHttpError(429, "Too many invalid Manager PIN attempts. Please try again in 5 minutes.");
  }
};

export const recordPinFailure = (rateKey = "global", now = Date.now()) => {
  if (pinFailureBuckets.size > 1000) {
    for (const [k, b] of pinFailureBuckets) if (now - b.firstAttemptAt > PIN_WINDOW_MS) pinFailureBuckets.delete(k);
  }
  const bucket = pinFailureBuckets.get(rateKey);
  if (!bucket || now - bucket.firstAttemptAt > PIN_WINDOW_MS) {
    pinFailureBuckets.set(rateKey, { count: 1, firstAttemptAt: now });
  } else {
    bucket.count += 1;
  }
};

export const clearPinFailures = (rateKey = "global") => {
  pinFailureBuckets.delete(rateKey);
};

export const getManagerPinStatus = async () => {
  const [{ data: managers, error }, pinsMap] = await Promise.all([
    supabase
      .from("users")
      .select("id, name, username, role, status")
      .in("role", ["Owner", "Admin"])
      .eq("status", "ACTIVE")
      .order("role", { ascending: false }),
    readCmsStore(MANAGER_PINS_STORE_KEY, {})
  ]);
  if (error) throw error;

  const list = (managers || []).map((u) => {
    const entry = pinsMap?.[u.id];
    return {
      id: u.id,
      name: u.name,
      username: u.username,
      role: u.role,
      has_custom_pin: Boolean(entry?.hash),
      pin_updated_at: entry?.updated_at || null
    };
  });

  return {
    has_any_custom_pin: list.some((m) => m.has_custom_pin),
    managers: list
  };
};

export const setManagerPin = async ({ targetUserId, pin, actingUser, confirmPassword }) => {
  await verifyOwnPassword(actingUser?.id, confirmPassword);
  const pinStr = String(pin ?? "").trim();
  if (!/^\d{6,8}$/.test(pinStr)) {
    throw createHttpError(400, "Manager PIN must be 6 to 8 numeric digits.");
  }

  const effectiveTargetId = targetUserId || actingUser?.id;
  if (!effectiveTargetId) {
    throw createHttpError(400, "Target user ID is required.");
  }

  const { data: targetUser } = await supabase
    .from("users")
    .select("id, role, status")
    .eq("id", effectiveTargetId)
    .maybeSingle();

  if (!targetUser) {
    throw createHttpError(404, "Target manager user not found.");
  }
  if (targetUser.status !== "ACTIVE" || !["Owner", "Admin"].includes(targetUser.role)) {
    throw createHttpError(400, "Manager PINs can only be set for active Owner or Admin accounts.");
  }
  if (actingUser?.role === "Admin" && String(targetUser.id) !== String(actingUser.id)) {
    throw createHttpError(403, "Admins can only set or update their own Manager PIN.");
  }

  const hash = await bcrypt.hash(pinStr, 10);

  await withStoreLock(MANAGER_PINS_STORE_KEY, async () => {
    const map = await readCmsStore(MANAGER_PINS_STORE_KEY, {});
    map[effectiveTargetId] = {
      hash,
      updated_at: getManilaISOString(),
      updated_by: actingUser?.id || null
    };
    await writeCmsStore(MANAGER_PINS_STORE_KEY, "Manager PINs Store", map);
  });

  if (hasNativeUserPinCol !== false) {
    try {
      const { error } = await supabase
        .from("users")
        .update({ pin_hash: hash })
        .eq("id", effectiveTargetId);
      if (error) {
        if (isMissingColumnError(error)) hasNativeUserPinCol = false;
      } else {
        hasNativeUserPinCol = true;
      }
    } catch (err) {
      if (isMissingColumnError(err)) hasNativeUserPinCol = false;
    }
  }

  await logAudit("MANAGER_PIN_UPDATED", actingUser?.id || null, {
    target_user_id: effectiveTargetId,
    updated_by: actingUser?.name || "Admin"
  });

  return { success: true, target_user_id: effectiveTargetId };
};

/**
 * Re-authenticates the signed-in Owner before a sensitive Owner-only change, so a screen left open cannot be used.
 * Their own Manager PIN is the main way; their account password is the alternative. Shares the PIN attempt limit.
 */
export const verifyActingOwner = async (user, { pin, password } = {}) => {
  if (user?.role !== "Owner") throw createHttpError(403, "Only the Owner can do this.");
  const rateKey = `owner:${user.id}`;
  if (String(pin ?? "").trim()) {
    const approval = await verifyManagerPin(pin, rateKey);
    if (String(approval.approved_by_id) !== String(user.id)) {
      throw createHttpError(403, "That PIN belongs to someone else. Enter your own Manager PIN.");
    }
    return;
  }
  if (!password) throw createHttpError(403, "Enter your Manager PIN or your password to confirm.");
  checkPinRateLimit(rateKey);
  recordPinFailure(rateKey); // reserved before the slow compare, like verifyManagerPin
  const { data, error } = await supabase.from("users").select("password_hash").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!data?.password_hash || !(await bcrypt.compare(String(password), data.password_hash))) {
    throw createHttpError(403, "Incorrect password.");
  }
  clearPinFailures(rateKey);
};

export const verifyManagerPin = async (pin, rateKey = "global") => {
  // Reserve this attempt BEFORE any `await`. checkPinRateLimit+recordPinFailure both run
  // synchronously back-to-back, so a burst of parallel guesses can't all read a stale count
  // and slip through together (the old bug: the count only went up after the slow bcrypt
  // compare below, so N parallel requests all saw "0 attempts so far"). A guess that turns
  // out correct un-reserves it via clearPinFailures.
  checkPinRateLimit(rateKey);
  recordPinFailure(rateKey);

  const pinStr = String(pin ?? "").trim();
  if (!pinStr) {
    throw createHttpError(403, "Manager PIN is required.");
  }
  if (!/^\d{6,8}$/.test(pinStr)) {
    throw createHttpError(403, "Manager PIN must be 6 to 8 digits. If yours is shorter, set a new one in Accounts.");
  }

  const pinsMap = await readCmsStore(MANAGER_PINS_STORE_KEY, {});
  const configuredEntries = Object.entries(pinsMap || {}).filter(([, v]) => v && v.hash);
  if (configuredEntries.length === 0) {
    throw createHttpError(400, "No Manager PIN is configured. Set a Manager PIN in POS Settings first.");
  }

  for (const [uid, entry] of configuredEntries) {
    const matched = await bcrypt.compare(pinStr, entry.hash);
    if (matched) {
      const { data: userRow } = await supabase
        .from("users")
        .select("id, name, role, status")
        .eq("id", uid)
        .maybeSingle();
      // A PIN belongs to its owner's current standing: a deactivated account or one demoted
      // out of Owner/Admin loses its PIN's authority immediately, with no separate revoke step.
      if (!userRow || userRow.status !== "ACTIVE" || !["Owner", "Admin"].includes(userRow.role)) {
        throw createHttpError(403, "This Manager PIN's account is no longer an active Owner/Admin.");
      }
      clearPinFailures(rateKey);
      return {
        approved_by_id: userRow.id,
        approved_by_name: userRow.name || "Manager",
        approved_by_role: userRow.role
      };
    }
  }

  throw createHttpError(403, "Invalid Manager PIN.");
};

const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 10);

export const verifyManagerCredentials = async ({ username, password, rateKey = "global" }) => {
  checkPinRateLimit(rateKey);
  recordPinFailure(rateKey);

  const cleanUsername = String(username ?? "").trim();
  const cleanPassword = String(password ?? "");
  if (!cleanUsername || !cleanPassword) {
    throw createHttpError(403, "Manager username and password are required.");
  }

  const { data: userRow, error } = await supabase
    .from("users")
    .select("id, name, username, role, status, password_hash")
    .eq("username", cleanUsername)
    .maybeSingle();

  if (error) throw error;

  const hashOk = Boolean(userRow && typeof userRow.password_hash === "string" && userRow.password_hash.startsWith("$2"));
  const matched = await bcrypt.compare(cleanPassword, hashOk ? userRow.password_hash : DUMMY_PASSWORD_HASH);
  if (!userRow || !hashOk || !matched) {
    throw createHttpError(403, "Invalid manager username or password.");
  }
  if (userRow.status !== "ACTIVE" || !["Owner", "Admin"].includes(userRow.role)) {
    throw createHttpError(403, "Authorization requires an active Owner or Admin account.");
  }

  clearPinFailures(rateKey);
  return {
    approved_by_id: userRow.id,
    approved_by_name: userRow.name || userRow.username || "Manager",
    approved_by_role: userRow.role
  };
};

const parseModifiersFromItem = (saleItem) => {
  if (saleItem?.modifiers && typeof saleItem.modifiers === "object") {
    return saleItem.modifiers;
  }
  const notes = String(saleItem?.notes || "");
  const out = {};
  const sugarMatch = notes.match(/Sugar:\s*(\d+%)/i);
  if (sugarMatch) out.sugar_level = sugarMatch[1];
  if (/\bno\s+lid\b/i.test(notes)) out.no_lid = true;
  if (/\bno\s+straw\b/i.test(notes)) out.no_straw = true;
  return Object.keys(out).length > 0 ? out : null;
};

const parseOrderTypeFromSale = (sale, saleMeta) => {
  if (sale?.order_type) return String(sale.order_type).toUpperCase();
  if (saleMeta?.order_type) return String(saleMeta.order_type).toUpperCase();
  const notes = String(sale?.notes || "");
  if (/\[TAKE-OUT\]|\[TAKE_OUT\]/i.test(notes)) return "TAKE_OUT";
  if (/\[DELIVERY\]/i.test(notes)) return "DELIVERY";
  return "DINE_IN";
};

const computeEstimatedCostForIngredient = (ing, qty) => {
  const explicitUnitCost = parseFloat(ing?.unit_cost) || 0;
  if (explicitUnitCost > 0) return round2(explicitUnitCost * qty);
  const purchaseCost = parseFloat(ing?.cost_per_purchase_unit) || 0;
  const conv = parseFloat(ing?.conversion_factor) || 1;
  if (purchaseCost > 0 && conv > 0) return round2((purchaseCost / conv) * qty);
  const unit = String(ing?.unit || "").toUpperCase();
  const fallback = unit === "KG" || unit === "L" ? 180 : unit === "PCS" ? 2.5 : unit === "G" || unit === "ML" ? 0.22 : 1;
  return round2(qty * fallback);
};

export const voidOrRefundSale = async ({
  sale_id,
  action_type = "VOID",
  reason,
  manager_pin,
  manager_username,
  manager_password,
  requested_by_user
}) => {
  const actionType = "VOID";
  void action_type;

  const cleanReason = validateTextLength(reason, {
    label: "Void reason",
    min: 3,
    max: 300,
    required: true
  });

  // Voided completed sales always log their consumed ingredients to Wastage (never restocked).
  const policy = "WASTAGE";

  // A manager PIN is the main way to authorize; the manager's username + password still works as the alternative.
  const voidRateKey = `void:${requested_by_user?.id || "global"}`;
  const approval = String(manager_pin ?? "").trim()
    ? await verifyManagerPin(manager_pin, voidRateKey)
    : await verifyManagerCredentials({ username: manager_username, password: manager_password, rateKey: voidRateKey });

  const { data: sale, error: saleErr } = await supabase
    .from("sales")
    .select("*, sale_items(*, products(id, name, category, track_stock, stock_quantity, sizes, add_ons))")
    .eq("id", sale_id)
    .single();

  if (saleErr || !sale) {
    throw createHttpError(404, "Sale transaction not found.");
  }

  const [voidsMap, metaMap] = await Promise.all([getVoidRefundMap(), getSaleMetadataMap()]);
  const statusUpper = String(sale.status || "").toUpperCase();
  if (voidsMap[sale.id] || ["VOIDED", "REFUNDED", "RETURNED"].includes(statusUpper)) {
    throw createHttpError(409, "This transaction has already been voided or refunded.");
  }

  // Atomically claim the sale so concurrent voids cannot both restock.
  const claimedStatus = actionType === "VOID" ? "VOIDED" : actionType === "REFUND" ? "REFUNDED" : "RETURNED";
  let claimQuery = supabase.from("sales").update({ status: claimedStatus }).eq("id", sale.id);
  claimQuery = sale.status == null ? claimQuery.is("status", null) : claimQuery.eq("status", sale.status);
  const { data: claimed, error: claimErr } = await claimQuery.select("id");
  if (claimErr) throw claimErr;
  if (!claimed || claimed.length === 0) {
    throw createHttpError(409, "This transaction has already been voided or refunded.");
  }

  let voidUnrestocked;
  try {
  const saleItems = sale.sale_items || [];
  const productIds = [...new Set(saleItems.map((si) => si.product_id).filter(Boolean))];
  const orderType = parseOrderTypeFromSale(sale, metaMap[sale.id]);

  const [{ data: recipesRows }, { data: catSettings }, overridesMap] = await Promise.all([
    productIds.length > 0
      ? supabase.from("recipes").select("*, ingredients(*)").in("product_id", productIds)
      : Promise.resolve({ data: [] }),
    supabase.from("category_settings").select("category, sizes"),
    recipesService.getRecipeSizeOverridesMap()
  ]);

  const catSizesMap = new Map((catSettings || []).map((c) => [normalizeCategoryKey(c.category), c.sizes || []]));
  const recipesByProd = new Map();
  for (const r of recipesRows || []) {
    const ov = overridesMap[r.id];
    const enriched = {
      ...r,
      size_name: ov?.size_name ?? r.size_name ?? null,
      size_quantities: ov?.size_quantities ?? r.size_quantities ?? null
    };
    if (!recipesByProd.has(r.product_id)) recipesByProd.set(r.product_id, []);
    recipesByProd.get(r.product_id).push(enriched);
  }

  const productRestocks = {};
  const ingredientAmounts = {};
  const pendingAddonsByIng = {};

  for (const si of saleItems) {
    const prod = si.products;
    const itemQty = Number(si.quantity) || 0;
    if (!prod || itemQty <= 0) continue;

    if (prod.track_stock) {
      productRestocks[prod.id] = (productRestocks[prod.id] || 0) + itemQty;
      continue;
    }

    const sizesList = Array.isArray(prod.sizes) && prod.sizes.length > 0
      ? prod.sizes
      : (catSizesMap.get(normalizeCategoryKey(prod.category)) || []);
    const cupSizeObj = si.cup_size
      ? sizesList.find((s) => String(s?.name || "").trim().toLowerCase() === String(si.cup_size).trim().toLowerCase())
      : null;

    const modifiers = parseModifiersFromItem(si);
    if (cupSizeObj || (modifiers?.straw_ingredient_id && modifiers?.no_straw !== true)) {
      for (const pkg of resolvePackagingIngredientIds(cupSizeObj, orderType, {
        noLid: modifiers?.no_lid === true,
        noStraw: modifiers?.no_straw === true,
        strawOverrideId: modifiers?.straw_ingredient_id || null
      })) {
        ingredientAmounts[pkg.ingredient_id] = (ingredientAmounts[pkg.ingredient_id] || 0) + itemQty;
      }
    }

    // Mirrors createSale: a product without a recipe had its own stock deducted.
    if ((recipesByProd.get(prod.id) || []).length === 0) {
      productRestocks[prod.id] = (productRestocks[prod.id] || 0) + itemQty;
    }

    for (const recipe of recipesByProd.get(prod.id) || []) {
      const ing = recipe.ingredients;
      if (!ing) continue;
      const baseQty = recipesService.resolveRecipeQuantityForSize(recipe, si.cup_size, cupSizeObj);
      if (baseQty <= 0) continue;
      const scaled = baseQty * getSugarScaleMultiplier(modifiers, ing);
      if (scaled <= 0) continue;
      const baseUnitQty = convertToBaseUnit(scaled, recipe.recipe_unit || ing.unit, ing.unit);
      ingredientAmounts[ing.id] = (ingredientAmounts[ing.id] || 0) + baseUnitQty * itemQty;
    }

    if (Array.isArray(si.add_ons)) {
      for (const rawAo of si.add_ons) {
        const ao = parseAddOnEntry(rawAo);
        if (!ao?.ingredient_id) continue;
        const perAddonQty = Math.max(0, Number(ao.quantity) || 0);
        const aoQty = Math.max(0, parseInt(ao.customer_qty ?? ao.quantity ?? 1, 10) || 0);
        if (perAddonQty * aoQty <= 0) continue;
        if (!pendingAddonsByIng[ao.ingredient_id]) {
          pendingAddonsByIng[ao.ingredient_id] = [];
        }
        pendingAddonsByIng[ao.ingredient_id].push({ perAddonQty, aoQty, itemQty, unit: ao.unit });
      }
    }
  }

  const allIngIds = [...new Set([...Object.keys(ingredientAmounts), ...Object.keys(pendingAddonsByIng)])];
  const ingLookup = new Map();
  for (const r of recipesRows || []) {
    if (r.ingredients?.id) ingLookup.set(r.ingredients.id, r.ingredients);
  }
  if (allIngIds.length > 0) {
    const { data: fetchedIngs } = await supabase.from("ingredients").select("*").in("id", allIngIds);
    for (const ing of fetchedIngs || []) {
      ingLookup.set(ing.id, ing);
    }
  }

  // Resolve numeric ingredient amounts including add-on unit conversions
  const resolvedIngredients = {};
  for (const iid of allIngIds) {
    const ing = ingLookup.get(iid);
    if (!ing) continue;
    let qty = Number(ingredientAmounts[iid]) || 0;
    for (const a of pendingAddonsByIng[iid] || []) {
      const perUnit = convertToBaseUnit(a.perAddonQty, a.unit || ing.unit, ing.unit);
      qty += perUnit * a.itemQty * a.aoQty;
    }
    const rounded = round6(qty);
    if (rounded > 0) {
      resolvedIngredients[iid] = { ing, qty: rounded };
    }
  }

  // Wastage policy: record wastage entries without restoring usable stock.
  const wastageRows = Object.entries(resolvedIngredients).map(([iid, entry]) => ({
    ingredient_id: iid,
    quantity: entry.qty,
    reason: `[${actionType}] ${cleanReason}`,
    reported_by: requested_by_user?.id || null,
    estimated_cost: computeEstimatedCostForIngredient(entry.ing, entry.qty)
  }));
  if (wastageRows.length > 0) {
    const { error: wasteErr } = await supabase.from("wastage").insert(wastageRows);
    if (wasteErr) throw wasteErr;
  }

  // Finished goods and the carrier bag are NOT restocked on void; record them for manual review.
  const productNames = new Map(saleItems.map((si) => [si.product_id, si.products?.name || null]));
  const unrestocked = {
    products: Object.entries(productRestocks).map(([product_id, qty]) => ({
      product_id,
      name: productNames.get(product_id) || null,
      qty
    })),
    carrier: null
  };
  const takeoutCfg = (await getPosSettings().catch(() => null))?.takeout_packaging;
  if (
    takeoutCfg?.carrier_ingredient_id &&
    ((orderType === "TAKE_OUT" && takeoutCfg.apply_to_takeout) || (orderType === "DELIVERY" && takeoutCfg.apply_to_delivery))
  ) {
    // shortcut: uses current settings, not the settings at sale time; upgrade if packaging config changes often.
    unrestocked.carrier = { ingredient_id: takeoutCfg.carrier_ingredient_id, qty: Number(takeoutCfg.carrier_qty_per_order) || 1 };
  }
  voidUnrestocked = unrestocked;
  } catch (restockErr) {
    // Release the claim so the void can be retried.
    const { error: revertErr } = await supabase
      .from("sales")
      .update({ status: sale.status })
      .eq("id", sale.id)
      .eq("status", claimedStatus);
    if (revertErr) console.error("[POS Void] Failed to revert claimed status for sale", sale.id, revertErr);
    throw restockErr;
  }

  const nextSaleStatus = actionType === "VOID" ? "VOIDED" : actionType === "REFUND" ? "REFUNDED" : "RETURNED";
  const voidRecord = {
    id: crypto.randomUUID(),
    sale_id: sale.id,
    receipt_number: sale.receipt_number || null,
    action_type: actionType,
    status: nextSaleStatus,
    reason: cleanReason,
    restock_policy: policy,
    unrestocked: voidUnrestocked,
    amount_voided: round2(sale.total_amount),
    approved_by_id: approval.approved_by_id,
    approved_by_name: approval.approved_by_name,
    approved_by_role: approval.approved_by_role,
    requested_by_id: requested_by_user?.id || null,
    requested_by_name: requested_by_user?.name || "Staff",
    created_at: getManilaISOString()
  };

  try {
    await withStoreLock(VOIDS_STORE_KEY, async () => {
      const map = await readCmsStore(VOIDS_STORE_KEY, {});
      map[sale.id] = voidRecord;
      await writeCmsStore(VOIDS_STORE_KEY, "POS Voids and Refunds Store", map);
    });
  } catch (storeErr) {
    // Sale is already voided and wastage recorded; don't fail the request now.
    console.error("[POS Void] Failed to write voids store for sale", sale.id, storeErr);
  }

  if (hasNativeSaleVoidsTable !== false) {
    try {
      const { error } = await supabase.from("sale_voids").insert([
        {
          id: voidRecord.id,
          sale_id: voidRecord.sale_id,
          action_type: voidRecord.action_type,
          reason: voidRecord.reason,
          restock_policy: voidRecord.restock_policy,
          amount_voided: voidRecord.amount_voided,
          approved_by_id: voidRecord.approved_by_id,
          approved_by_name: voidRecord.approved_by_name,
          requested_by_id: voidRecord.requested_by_id,
          requested_by_name: voidRecord.requested_by_name,
          created_at: voidRecord.created_at
        }
      ]);
      if (error) {
        if (isMissingTableError(error)) hasNativeSaleVoidsTable = false;
        else console.error("[POS Void] sale_voids insert failed after sale was voided", sale.id, error);
      } else {
        hasNativeSaleVoidsTable = true;
      }
    } catch (err) {
      if (isMissingTableError(err)) hasNativeSaleVoidsTable = false;
      else console.error("[POS Void] sale_voids insert failed after sale was voided", sale.id, err);
    }
  }

  // Cancel any matching KDS ticket; non-fatal because the sale is already voided.
  try {
  await withStoreLock(KDS_STORE_KEY, async () => {
    const store = await readCmsStore(KDS_STORE_KEY, { tickets: [] });
    const tickets = Array.isArray(store.tickets) ? store.tickets : [];
    let changed = false;
    for (const t of tickets) {
      if (String(t.sale_id) === String(sale.id) && t.status !== "CANCELLED") {
        t.status = "CANCELLED";
        t.updated_at = getManilaISOString();
        changed = true;
      }
    }
    if (changed) {
      await writeCmsStore(KDS_STORE_KEY, "POS KDS Queue Store", { tickets });
    }
  });
  } catch (kdsErr) {
    console.error("Failed to cancel KDS ticket for voided sale", sale.id, kdsErr);
  }

  const auditAction = actionType === "VOID" ? "SALE_VOIDED" : "SALE_REFUNDED";
  await Promise.all([
    logAudit(auditAction, requested_by_user?.id || null, {
      sale_id: sale.id,
      receipt_number: sale.receipt_number || null,
      action_type: actionType,
      restock_policy: policy,
      unrestocked: voidUnrestocked,
      reason: cleanReason,
      amount_voided: voidRecord.amount_voided,
      approved_by_id: approval.approved_by_id,
      approved_by_name: approval.approved_by_name
    }),
    logAudit("PIN_OVERRIDE_APPROVED", requested_by_user?.id || null, {
      sale_id: sale.id,
      action_type: actionType,
      approved_by_id: approval.approved_by_id,
      approved_by_name: approval.approved_by_name,
      approved_by_role: approval.approved_by_role
    })
  ]);

  return voidRecord;
};

/**
 * Pure X-Reading / Z-Reading aggregator (testable without DB).
 */
export const aggregateShiftReading = ({
  shift = null,
  sales = [],
  voidsMap = {},
  metaMap = {},
  windowStart = null,
  windowEnd = null
}) => {
  const openingCash = round2(shift?.opening_cash || 0);
  let grossSales = 0;
  let netSales = 0;
  let totalDiscounts = 0;
  let cashSales = 0;
  let gcashSales = 0;
  let mayaSales = 0;
  let cardSales = 0;
  let qrphSales = 0;
  let transactionCount = 0;
  let voidedCount = 0;
  let voidedAmount = 0;

  for (const sale of sales || []) {
    const amount = round2(sale.total_amount || 0);
    const discount = round2(sale.discount_amount || 0);
    const statusUpper = String(sale.status || "").toUpperCase();
    const isVoided = Boolean(voidsMap[sale.id]) || ["VOIDED", "REFUNDED", "RETURNED"].includes(statusUpper);

    if (isVoided) {
      voidedCount += 1;
      voidedAmount = round2(voidedAmount + amount);
      continue;
    }

    transactionCount += 1;
    netSales = round2(netSales + amount);
    totalDiscounts = round2(totalDiscounts + discount);
    grossSales = round2(grossSales + amount + discount);

    const meta = metaMap[sale.id];
    let remainingChange = round2(sale.change_amount || 0);
    if (Array.isArray(meta?.payments) && meta.payments.length > 0) {
      for (const leg of meta.payments) {
        const m = String(leg.method || "").toUpperCase();
        const legAmt = round2(leg.amount || 0);
        if (m === "CASH") {
          const appliedChange = Math.min(legAmt, remainingChange);
          remainingChange = round2(remainingChange - appliedChange);
          cashSales = round2(cashSales + Math.max(0, round2(legAmt - appliedChange)));
        } else if (m === "GCASH") {
          gcashSales = round2(gcashSales + legAmt);
        } else if (m === "MAYA") {
          mayaSales = round2(mayaSales + legAmt);
        } else if (m === "CARD") {
          cardSales = round2(cardSales + legAmt);
        } else if (m === "QRPH") {
          qrphSales = round2(qrphSales + legAmt);
        }
      }
    } else {
      const m = String(sale.payment_method || "CASH").toUpperCase();
      if (m === "CASH") cashSales = round2(cashSales + amount);
      else if (m === "GCASH") gcashSales = round2(gcashSales + amount);
      else if (m === "MAYA") mayaSales = round2(mayaSales + amount);
      else if (m === "CARD") cardSales = round2(cardSales + amount);
      else if (m === "QRPH") qrphSales = round2(qrphSales + amount);
    }
  }

  const expectedDrawerCash = round2(openingCash + cashSales);
  return {
    shift_id: shift?.id || null,
    shift_status: shift?.status || "NO_ACTIVE_SHIFT",
    cashier_name: shift?.cashier_name || null,
    opened_at: shift?.opened_at || windowStart,
    closed_at: shift?.closed_at || windowEnd || null,
    opening_cash: openingCash,
    transaction_count: transactionCount,
    gross_sales: grossSales,
    total_discounts: totalDiscounts,
    net_sales: netSales,
    cash_sales: cashSales,
    gcash_sales: gcashSales,
    maya_sales: mayaSales,
    card_sales: cardSales,
    qrph_sales: qrphSales,
    voided_count: voidedCount,
    voided_amount: voidedAmount,
    expected_drawer_cash: expectedDrawerCash
  };
};

export const getCurrentShift = async (userId) => {
  const store = await readCmsStore(SHIFTS_STORE_KEY, { shifts: [] });
  const shifts = Array.isArray(store.shifts) ? store.shifts : [];
  return shifts.find((s) => s.status === "OPEN" && (!userId || String(s.cashier_id) === String(userId))) || null;
};

export const getShiftHistory = async (user = null) => {
  const store = await readCmsStore(SHIFTS_STORE_KEY, { shifts: [] });
  const shifts = Array.isArray(store.shifts) ? store.shifts : [];
  if (!user || isShiftManager(user)) return shifts;
  return shifts.filter((s) => String(s.cashier_id) === String(user.id));
};

export const openShift = async ({ opening_cash = 0, notes = "", user }) => {
  const openingCash = round2(
    validateNumberBound(opening_cash, {
      label: "Opening cash",
      min: 0,
      max: 1000000
    })
  );
  const cleanNotes = validateTextLength(notes, {
    label: "Shift notes",
    min: 0,
    max: 300,
    required: false
  });

  const shift = await withStoreLock(SHIFTS_STORE_KEY, async () => {
    const store = await readCmsStore(SHIFTS_STORE_KEY, { shifts: [] });
    const shifts = Array.isArray(store.shifts) ? store.shifts : [];
    const existingOpen = shifts.find((s) => s.status === "OPEN" && String(s.cashier_id) === String(user?.id));
    if (existingOpen) {
      throw createHttpError(409, "You already have an open shift. Close it before opening a new one.");
    }

    const newShift = {
      id: crypto.randomUUID(),
      cashier_id: user?.id || null,
      cashier_name: user?.name || "Staff",
      status: "OPEN",
      opening_cash: openingCash,
      notes: cleanNotes || "",
      opened_at: getManilaISOString(),
      closed_at: null
    };
    const updated = [newShift, ...shifts].slice(0, MAX_SHIFTS_HISTORY);
    await writeCmsStore(SHIFTS_STORE_KEY, "POS Shifts Store", { shifts: updated });
    return newShift;
  });

  if (hasNativePosShiftsTable !== false) {
    try {
      const { error } = await supabase.from("pos_shifts").insert([
        {
          id: shift.id,
          cashier_id: shift.cashier_id,
          cashier_name: shift.cashier_name,
          status: shift.status,
          opening_cash: shift.opening_cash,
          notes: shift.notes || null,
          opened_at: shift.opened_at
        }
      ]);
      if (error) {
        if (isMissingTableError(error)) hasNativePosShiftsTable = false;
      } else {
        hasNativePosShiftsTable = true;
      }
    } catch (err) {
      if (isMissingTableError(err)) hasNativePosShiftsTable = false;
    }
  }

  await logAudit("SHIFT_OPENED", user?.id || null, {
    shift_id: shift.id,
    opening_cash: shift.opening_cash,
    cashier_name: shift.cashier_name
  });

  return shift;
};

const SHIFT_MANAGER_ROLES = ["Admin", "Owner"];
const isShiftManager = (user) => SHIFT_MANAGER_ROLES.includes(user?.role);

// Only the shift's own cashier, or Admin/Owner, may read or close it.
export const assertCanAccessShift = (shift, user) => {
  if (shift && !isShiftManager(user) && String(shift.cashier_id) !== String(user?.id)) {
    throw createHttpError(403, "You can only access your own shift.");
  }
};

export const computeXReading = async ({ shift_id = null, user = null } = {}) => {
  const store = await readCmsStore(SHIFTS_STORE_KEY, { shifts: [] });
  const shifts = Array.isArray(store.shifts) ? store.shifts : [];

  let targetShift = null;
  if (shift_id) {
    targetShift = shifts.find((s) => String(s.id) === String(shift_id)) || null;
  } else if (user?.id) {
    targetShift = shifts.find((s) => s.status === "OPEN" && String(s.cashier_id) === String(user.id)) || null;
  }
  if (!targetShift && !shift_id && isShiftManager(user)) {
    targetShift = shifts.find((s) => s.status === "OPEN") || null;
  }
  assertCanAccessShift(targetShift, user);

  const windowStart = targetShift?.opened_at || toManilaStartOfDay(getManilaDateOnly());
  const windowEnd = targetShift?.closed_at || null;

  let query = supabase
    .from("sales")
    .select("id, total_amount, discount_amount, payment_method, change_amount, status, created_at")
    .gte("created_at", windowStart);
  if (windowEnd) {
    query = query.lte("created_at", windowEnd);
  }
  // A reading covers only its cashier's sales (sales.staff_id is set by createSale); managers
  // without a shift see the whole store.
  const staffFilter = targetShift?.cashier_id || (isShiftManager(user) ? null : user?.id);
  if (staffFilter) {
    query = query.eq("staff_id", staffFilter);
  }

  const [{ data: sales, error }, voidsMap, metaMap] = await Promise.all([
    query,
    getVoidRefundMap(),
    getSaleMetadataMap()
  ]);
  if (error) throw error;

  return aggregateShiftReading({
    shift: targetShift,
    sales: sales || [],
    voidsMap,
    metaMap,
    windowStart,
    windowEnd
  });
};

export const closeShiftZReading = async ({ shift_id = null, actual_cash_counted, notes = "", user }) => {
  const counted = round2(
    validateNumberBound(actual_cash_counted, {
      label: "Actual cash counted",
      min: 0,
      max: 1000000
    })
  );
  const cleanNotes = validateTextLength(notes, {
    label: "Shift closing notes",
    min: 0,
    max: 300,
    required: false
  });

  const store = await readCmsStore(SHIFTS_STORE_KEY, { shifts: [] });
  const shifts = Array.isArray(store.shifts) ? store.shifts : [];

  const targetShift = shift_id
    ? shifts.find((s) => String(s.id) === String(shift_id))
    : shifts.find((s) => s.status === "OPEN" && String(s.cashier_id) === String(user?.id)) ||
      (isShiftManager(user) ? shifts.find((s) => s.status === "OPEN") : null);

  if (!targetShift) {
    throw createHttpError(404, "No open shift found to close.");
  }
  assertCanAccessShift(targetShift, user);
  if (targetShift.status === "CLOSED") {
    throw createHttpError(409, "This shift has already been closed.");
  }

  const xReading = await computeXReading({ shift_id: targetShift.id, user });
  const shortOver = round2(counted - xReading.expected_drawer_cash);
  const closedAt = getManilaISOString();

  const closedShift = await withStoreLock(SHIFTS_STORE_KEY, async () => {
    const latestStore = await readCmsStore(SHIFTS_STORE_KEY, { shifts: [] });
    const latestShifts = Array.isArray(latestStore.shifts) ? latestStore.shifts : [];
    const idx = latestShifts.findIndex((s) => String(s.id) === String(targetShift.id));
    if (idx === -1) throw createHttpError(404, "Shift not found.");
    // Re-check under the lock so two concurrent Z-closes cannot both close (and overwrite) the shift.
    if (latestShifts[idx].status !== "OPEN") {
      throw createHttpError(409, "This shift has already been closed.");
    }

    const updatedShift = {
      ...latestShifts[idx],
      status: "CLOSED",
      closed_at: closedAt,
      closed_by: user?.id || null,
      closed_by_name: user?.name || "Staff",
      actual_cash_counted: counted,
      expected_drawer_cash: xReading.expected_drawer_cash,
      short_over: shortOver,
      closing_notes: cleanNotes || "",
      summary: {
        ...xReading,
        closed_at: closedAt,
        actual_cash_counted: counted,
        short_over: shortOver
      }
    };
    latestShifts[idx] = updatedShift;
    await writeCmsStore(SHIFTS_STORE_KEY, "POS Shifts Store", { shifts: latestShifts });
    return updatedShift;
  });

  if (hasNativePosShiftsTable !== false) {
    try {
      const { error } = await supabase
        .from("pos_shifts")
        .update({
          status: "CLOSED",
          closed_at: closedAt,
          closed_by: user?.id || null,
          actual_cash_counted: counted,
          expected_drawer_cash: xReading.expected_drawer_cash,
          short_over: shortOver,
          summary: closedShift.summary
        })
        .eq("id", closedShift.id)
        .eq("status", "OPEN");
      if (error && isMissingTableError(error)) {
        hasNativePosShiftsTable = false;
      }
    } catch (err) {
      if (isMissingTableError(err)) hasNativePosShiftsTable = false;
    }
  }

  await logAudit("SHIFT_Z_READING_CLOSED", user?.id || null, {
    shift_id: closedShift.id,
    expected_drawer_cash: xReading.expected_drawer_cash,
    actual_cash_counted: counted,
    short_over: shortOver,
    net_sales: xReading.net_sales,
    voided_count: xReading.voided_count
  });

  return closedShift;
};

const KITCHEN_STATION_PATTERN =
  /PASTRY|PASTRIES|PASTA|SPAGHETTI|CARBONARA|LASAGNA|MACARONI|PENNE|FETTUCCINE|NOODLE|RAMEN|PANCIT|FOOD|MEAL|RICE|SILOG|BREAKFAST|LUNCH|DINNER|SNACK|SANDWICH|BURGER|PIZZA|CAKE|WAFFLE|CROFFLE|BREAD|TOAST|BAGEL|PANINI|COOKIE|BROWNIE|MUFFIN|CUPCAKE|DONUT|CROISSANT|PIE|TART|PUDDING|FRIES|NACHOS|WINGS|CHICKEN|PORK|BEEF|FISH|SEAFOOD|SAUSAGE|HOTDOG|BACON|HAM|EGG|OMELET|SALAD|SOUP|STEAK|RIBS|SISIG|LUMPIA|DIMSUM|SIOMAI|EMPANADA|QUESADILLA|TACO|BURRITO|WRAP|DESSERT|PLATTER|COMBO|SOLO|SIDE|APPETIZER|STARTER|BENTO|BOWL/i;
const BARISTA_STATION_PATTERN =
  /COFFEE|ESPRESSO|LATTE|CAPPUCCINO|MACCHIATO|MOCHA|AMERICANO|COLD BREW|BREW|FRAPPE|FRAPPUCCINO|SMOOTHIE|SHAKE|MILKSHAKE|TEA|MILK TEA|MATCHA|HOJICHA|CHAI|FRUIT TEA|ICED TEA|LEMONADE|SODA|SPARKLING|FIZZ|JUICE|DRINK|BEVERAGE|CHOCOLATE|COCOA|MILO|HORCHATA|YOGURT|YAKULT|FLOAT|AFFOGATO|REFRESH|COOLER/i;

export const classifyKdsStation = (input = "", maybeName = "") => {
  const opts =
    input && typeof input === "object" && !Array.isArray(input)
      ? input
      : { category: input, name: maybeName };

  const explicit = String(opts.prep_station || "").trim().toUpperCase();
  if (explicit === "BARISTA" || explicit === "KITCHEN") {
    return explicit;
  }

  const catStr = String(opts.category || "").trim();
  const catKey = normalizeCategoryKey(catStr);
  if (catKey && opts.categoryStationMap) {
    const mapped =
      opts.categoryStationMap instanceof Map
        ? opts.categoryStationMap.get(catKey)
        : opts.categoryStationMap[catKey];
    const mappedUpper = String(mapped || "").trim().toUpperCase();
    if (mappedUpper === "BARISTA" || mappedUpper === "KITCHEN") {
      return mappedUpper;
    }
  }

  const nameStr = String(opts.name || "").trim();
  if (KITCHEN_STATION_PATTERN.test(catStr)) return "KITCHEN";
  if (BARISTA_STATION_PATTERN.test(catStr)) return "BARISTA";
  if (KITCHEN_STATION_PATTERN.test(nameStr)) return "KITCHEN";
  if (BARISTA_STATION_PATTERN.test(nameStr)) return "BARISTA";

  if (opts.cup_size || (Array.isArray(opts.sizes) && opts.sizes.length > 0)) {
    return "BARISTA";
  }
  if (opts.track_stock === true) {
    return "KITCHEN";
  }
  return catStr && !opts.name ? "BARISTA" : "KITCHEN";
};

export const buildKdsTicketFromOrder = ({
  sale,
  cart = [],
  order_type = "DINE_IN",
  productCategoryMap = new Map(),
  productMetaMap = new Map(),
  categoryStationMap = null
}) => {
  const items = (cart || []).map((item) => {
    const prodMeta = productMetaMap.get(String(item.id)) || null;
    const category = item.category || prodMeta?.category || productCategoryMap.get(String(item.id)) || "";
    const sizes = Array.isArray(item.sizes) && item.sizes.length > 0 ? item.sizes : prodMeta?.sizes;
    const trackStock = item.track_stock ?? prodMeta?.track_stock;
    return {
      product_id: item.id,
      name: item.name || "Item",
      category: category || null,
      qty: Number(item.qty ?? item.quantity) || 1,
      cup_size: item.cup_size || null,
      modifiers: item.modifiers || null,
      add_ons: Array.isArray(item.add_ons)
        ? item.add_ons.map((ao) => ({ name: ao?.name || ao, customer_qty: ao?.customer_qty ?? ao?.quantity ?? 1 }))
        : [],
      station: classifyKdsStation({
        category,
        name: item.name,
        prep_station: item.prep_station || prodMeta?.prep_station,
        cup_size: item.cup_size,
        sizes,
        track_stock: trackStock,
        categoryStationMap
      })
    };
  });

  const stations = [...new Set(items.map((i) => i.station))];
  const nowIso = getManilaISOString();

  return {
    id: crypto.randomUUID(),
    sale_id: sale?.id || null,
    receipt_number: sale?.receipt_number || null,
    order_type: order_type || "DINE_IN",
    status: "PENDING",
    items,
    stations,
    created_at: nowIso,
    updated_at: nowIso
  };
};

export const enqueueKdsOrder = async ({ sale, cart = [], order_type = "DINE_IN" }) => {
  const productIds = [...new Set((cart || []).map((i) => i?.id).filter(Boolean))];
  const productCategoryMap = new Map();
  const productMetaMap = new Map();

  const [prodsRes, categoryStationMap] = await Promise.all([
    productIds.length > 0
      ? supabase.from("products").select("id, category, sizes, track_stock").in("id", productIds)
      : Promise.resolve({ data: [] }),
    readCmsStore(CATEGORY_STATIONS_STORE_KEY, {})
  ]);

  for (const p of prodsRes?.data || []) {
    productCategoryMap.set(String(p.id), p.category);
    productMetaMap.set(String(p.id), p);
  }

  const ticket = buildKdsTicketFromOrder({
    sale,
    cart,
    order_type,
    productCategoryMap,
    productMetaMap,
    categoryStationMap
  });

  await withStoreLock(KDS_STORE_KEY, async () => {
    const store = await readCmsStore(KDS_STORE_KEY, { tickets: [] });
    const tickets = Array.isArray(store.tickets) ? store.tickets : [];
    const updated = [ticket, ...tickets].slice(0, MAX_KDS_TICKETS);
    await writeCmsStore(KDS_STORE_KEY, "POS KDS Queue Store", { tickets: updated });
  });

  if (hasNativeKdsTicketsTable !== false) {
    try {
      const { error } = await supabase.from("kds_tickets").insert([
        {
          id: ticket.id,
          sale_id: ticket.sale_id,
          receipt_number: ticket.receipt_number,
          order_type: ticket.order_type,
          status: ticket.status,
          items: ticket.items,
          created_at: ticket.created_at,
          updated_at: ticket.updated_at
        }
      ]);
      if (error) {
        if (isMissingTableError(error)) hasNativeKdsTicketsTable = false;
      } else {
        hasNativeKdsTicketsTable = true;
      }
    } catch (err) {
      if (isMissingTableError(err)) hasNativeKdsTicketsTable = false;
    }
  }

  return ticket;
};

export const getKdsQueue = async ({ station = "ALL", includeServed = false } = {}) => {
  const [store, categoryStationMap] = await Promise.all([
    readCmsStore(KDS_STORE_KEY, { tickets: [] }),
    readCmsStore(CATEGORY_STATIONS_STORE_KEY, {})
  ]);
  let tickets = Array.isArray(store.tickets) ? store.tickets : [];

  const referencedProductIds = [
    ...new Set(
      tickets.flatMap((t) =>
        Array.isArray(t.items) ? t.items.map((it) => it?.product_id).filter(Boolean) : []
      )
    )
  ];

  const productMetaMap = new Map();
  if (referencedProductIds.length > 0) {
    const { data: prods } = await supabase
      .from("products")
      .select("id, category, sizes, track_stock")
      .in("id", referencedProductIds);
    for (const p of prods || []) {
      productMetaMap.set(String(p.id), p);
    }
  }

  let anyReclassified = false;
  const normalizedTickets = tickets.map((t) => {
    const rawItems = Array.isArray(t.items) ? t.items : [];
    let ticketChanged = false;
    const updatedItems = rawItems.map((it) => {
      const prodMeta = it?.product_id ? productMetaMap.get(String(it.product_id)) : null;
      const category = it.category || prodMeta?.category || "";
      const nextStation = classifyKdsStation({
        category,
        name: it.name,
        prep_station: it.prep_station || prodMeta?.prep_station,
        cup_size: it.cup_size,
        sizes: prodMeta?.sizes,
        track_stock: prodMeta?.track_stock,
        categoryStationMap
      });
      if (nextStation !== it.station || (category && !it.category)) {
        ticketChanged = true;
        anyReclassified = true;
        return {
          ...it,
          ...(category ? { category } : {}),
          station: nextStation
        };
      }
      return it;
    });

    if (!ticketChanged) return t;
    return {
      ...t,
      items: updatedItems,
      stations: [...new Set(updatedItems.map((i) => i.station))]
    };
  });

  if (anyReclassified) {
    await withStoreLock(KDS_STORE_KEY, async () => {
      const latestStore = await readCmsStore(KDS_STORE_KEY, { tickets: [] });
      const latestTickets = Array.isArray(latestStore.tickets) ? latestStore.tickets : [];
      const reclassifiedLatest = latestTickets.map((t) => {
        const match = normalizedTickets.find((nt) => nt.id === t.id);
        return match ? { ...t, items: match.items, stations: match.stations } : t;
      });
      await writeCmsStore(KDS_STORE_KEY, "POS KDS Queue Store", { tickets: reclassifiedLatest });
    });
  }

  tickets = normalizedTickets;
  if (!includeServed) {
    tickets = tickets.filter((t) => !["SERVED", "CANCELLED"].includes(String(t.status || "").toUpperCase()));
  }

  const stUpper = String(station || "ALL").trim().toUpperCase();
  if (stUpper === "BARISTA" || stUpper === "KITCHEN") {
    tickets = tickets
      .filter((t) => Array.isArray(t.items) && t.items.some((i) => i.station === stUpper))
      .map((t) => ({
        ...t,
        items: t.items.filter((i) => i.station === stUpper)
      }));
  }

  return tickets;
};

export const updateKdsTicketStatus = async (ticketId, status, user) => {
  const nextStatus = String(status || "").trim().toUpperCase();
  if (!ALLOWED_KDS_STATUSES.includes(nextStatus)) {
    throw createHttpError(400, `Invalid KDS status. Must be one of: ${ALLOWED_KDS_STATUSES.join(", ")}.`);
  }

  const updatedTicket = await withStoreLock(KDS_STORE_KEY, async () => {
    const store = await readCmsStore(KDS_STORE_KEY, { tickets: [] });
    const tickets = Array.isArray(store.tickets) ? store.tickets : [];
    const idx = tickets.findIndex((t) => String(t.id) === String(ticketId));
    if (idx === -1) {
      throw createHttpError(404, "KDS ticket not found.");
    }
    const next = {
      ...tickets[idx],
      status: nextStatus,
      updated_at: getManilaISOString(),
      updated_by: user?.id || null
    };
    tickets[idx] = next;
    await writeCmsStore(KDS_STORE_KEY, "POS KDS Queue Store", { tickets });
    return next;
  });

  if (hasNativeKdsTicketsTable !== false) {
    try {
      const { error } = await supabase
        .from("kds_tickets")
        .update({ status: nextStatus, updated_at: updatedTicket.updated_at })
        .eq("id", ticketId);
      if (error && isMissingTableError(error)) {
        hasNativeKdsTicketsTable = false;
      }
    } catch (err) {
      if (isMissingTableError(err)) hasNativeKdsTicketsTable = false;
    }
  }

  return updatedTicket;
};
