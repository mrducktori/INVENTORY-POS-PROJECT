// Client mirror of the server's default payment methods; used when settings are missing or old.
export const PROOF_MODES = [
  { id: 'REFERENCE', label: 'Reference #', description: 'Verify payment using a transaction reference code.' },
  { id: 'PHOTO', label: 'Proof Photo', description: 'Cashier uploads a payment screenshot or photo (reference # optional).' },
  { id: 'BOTH', label: 'Both (Ref # + Photo)', description: 'Require both a reference code and a proof photo.' },
  { id: 'EITHER', label: 'Either (Ref # or Photo)', description: 'Accept either a valid reference code or a proof photo.' },
  { id: 'PAYMONGO', label: 'PayMongo (Future Setup)', description: 'Placeholder for future gateway setup; currently allows optional manual reference or photo.' }
];

const PROOF_MODE_IDS = new Set(PROOF_MODES.map((m) => m.id));

const base = {
  requires_reference: true,
  proof_mode: 'REFERENCE',
  ref_min: 4,
  ref_max: 60,
  ref_numeric: false,
  account_name: '',
  account_number: '',
  qr_image_url: '',
  instructions: ''
};

export const DEFAULT_PAYMENT_METHODS = [
  { ...base, id: 'CASH', label: 'Cash', type: 'CASH', enabled: true, requires_reference: false },
  { ...base, id: 'GCASH', label: 'GCash', type: 'EWALLET', enabled: true, ref_min: 13, ref_max: 13, ref_numeric: true, account_name: 'CofTea Cafe', instructions: 'Scan QR or send to GCash number and verify via the configured proof option.' },
  { ...base, id: 'MAYA', label: 'Maya', type: 'EWALLET', enabled: false, account_name: 'CofTea Cafe', instructions: 'Scan QR or send to Maya number and verify via the configured proof option.' },
  { ...base, id: 'QRPH', label: 'QR Ph', type: 'EWALLET', enabled: false, account_name: 'CofTea Cafe', instructions: 'Scan QRPH code and verify via the configured proof option.' },
  { ...base, id: 'CARD', label: 'Card', type: 'CARD', enabled: false, instructions: 'Enter the card approval code.' }
];

// Merge saved methods over defaults so all 5 ids always exist.
export const resolvePaymentMethods = (list) =>
  DEFAULT_PAYMENT_METHODS.map((def) => {
    const saved = Array.isArray(list) ? list.find((m) => m?.id === def.id) : null;
    const merged = saved ? { ...def, ...saved, id: def.id, type: def.type } : { ...def };
    if (merged.id === 'CASH') {
      merged.proof_mode = 'REFERENCE';
      merged.requires_reference = false;
    } else if (!PROOF_MODE_IDS.has(merged.proof_mode)) {
      merged.proof_mode = 'REFERENCE';
    }
    return merged;
  });

// Returns an error message for a bad reference, or '' when valid.
export const validateReference = (pm, value) => {
  if (!pm || pm.type === 'CASH') return '';
  const mode = pm.proof_mode || 'REFERENCE';
  const raw = String(value || '').trim();
  const v = pm.ref_numeric ? raw.replace(/\s+/g, '') : raw;

  if (mode === 'PHOTO' || mode === 'PAYMONGO') return '';
  if (mode === 'REFERENCE' && !pm.requires_reference) return '';
  if (mode === 'EITHER' && !v) return '';

  const len = pm.ref_min === pm.ref_max ? `exactly ${pm.ref_min}` : `${pm.ref_min}-${pm.ref_max}`;
  if (pm.ref_numeric && !/^\d+$/.test(v)) return `${pm.label} reference must be ${len} digits (numbers only).`;
  if (v.length < pm.ref_min || v.length > pm.ref_max) return `${pm.label} reference must be ${len} ${pm.ref_numeric ? 'digits' : 'characters'}.`;
  return '';
};

// Validates combined reference # and uploaded proof photo against proof_mode.
export const validatePaymentProofInput = (pm, { reference = '', proofPath = '' } = {}) => {
  if (!pm || pm.type === 'CASH') return '';
  const mode = pm.proof_mode || 'REFERENCE';
  const refTrim = String(reference || '').trim();
  const hasProof = Boolean(String(proofPath || '').trim());

  if (mode === 'PHOTO') {
    return hasProof ? '' : `${pm.label} payment proof photo is required.`;
  }
  if (mode === 'BOTH') {
    const refErr = validateReference(pm, refTrim);
    if (refErr) return refErr;
    return hasProof ? '' : `${pm.label} requires a payment proof photo as well as a reference #.`;
  }
  if (mode === 'EITHER') {
    if (!refTrim && !hasProof) {
      return `${pm.label} requires either a reference # or a payment proof photo.`;
    }
    return refTrim ? validateReference(pm, refTrim) : '';
  }
  if (mode === 'PAYMONGO') {
    return '';
  }
  return validateReference(pm, refTrim);
};

export const validateBeneficiaryFullName = (raw) => {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean.length < 5 || clean.length > 100) {
    return 'Enter full name (first and last name, 5-100 characters).';
  }
  if (!/^[\p{L}\s.'-]+$/u.test(clean)) {
    return 'Full name must use letters only.';
  }
  const parts = clean.split(' ');
  const letters = clean.replace(/[^\p{L}]/gu, '').toLowerCase();
  if (parts.length < 2 || !parts.every((p) => /\p{L}/u.test(p)) || letters.length < 4 || new Set(letters).size < 2 || parts.some((p) => /(.)\1{3,}/iu.test(p) || (/^(.)\1{2,}$/iu.test(p) && !/^[ivx]+$/i.test(p)))) {
    return 'Enter first and last name.';
  }
  return '';
};

export const validateBeneficiaryIdNumber = (raw, label = 'Discount') => {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean.length < 4 || clean.length > 25) {
    return `${label} ID # must be 4-25 characters.`;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9\-\s/]*[A-Za-z0-9]$/.test(clean)) {
    return `${label} ID # may only use letters, numbers, spaces, hyphens, or slashes.`;
  }
  const alnum = clean.replace(/[^A-Za-z0-9]/g, '');
  if (alnum.length < 4 || !/\d/.test(alnum) || new Set(alnum.toUpperCase()).size < 2) {
    return `Enter a valid ${label} ID # (with digits, not repeated characters).`;
  }
  return '';
};
