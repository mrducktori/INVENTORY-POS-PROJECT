// Client mirror of the server's default payment methods; used when settings are missing or old.
const base = { requires_reference: true, ref_min: 4, ref_max: 60, ref_numeric: false, account_name: '', account_number: '', qr_image_url: '', instructions: '' };

export const DEFAULT_PAYMENT_METHODS = [
  { ...base, id: 'CASH', label: 'Cash', type: 'CASH', enabled: true, requires_reference: false },
  { ...base, id: 'GCASH', label: 'GCash', type: 'EWALLET', enabled: true, ref_min: 13, ref_max: 13, ref_numeric: true, account_name: 'CofTea Cafe', instructions: 'Scan QR or send to GCash number and enter the Reference #.' },
  { ...base, id: 'MAYA', label: 'Maya', type: 'EWALLET', enabled: false, account_name: 'CofTea Cafe', instructions: 'Scan QR or send to Maya number and enter the Reference #.' },
  { ...base, id: 'QRPH', label: 'QR Ph', type: 'EWALLET', enabled: false, account_name: 'CofTea Cafe', instructions: 'Scan QRPH code and enter the Reference #.' },
  { ...base, id: 'CARD', label: 'Card', type: 'CARD', enabled: false, instructions: 'Enter the card approval code.' }
];

// Merge saved methods over defaults so all 5 ids always exist.
export const resolvePaymentMethods = (list) =>
  DEFAULT_PAYMENT_METHODS.map((def) => {
    const saved = Array.isArray(list) ? list.find((m) => m?.id === def.id) : null;
    return saved ? { ...def, ...saved, id: def.id, type: def.type } : def;
  });

// Returns an error message for a bad reference, or '' when valid.
export const validateReference = (pm, value) => {
  if (!pm || pm.type === 'CASH' || !pm.requires_reference) return '';
  const v = String(value || '').trim();
  const len = pm.ref_min === pm.ref_max ? `exactly ${pm.ref_min}` : `${pm.ref_min}-${pm.ref_max}`;
  if (pm.ref_numeric && !/^\d+$/.test(v)) return `${pm.label} reference must be ${len} digits (numbers only).`;
  if (v.length < pm.ref_min || v.length > pm.ref_max) return `${pm.label} reference must be ${len} ${pm.ref_numeric ? 'digits' : 'characters'}.`;
  return '';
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
