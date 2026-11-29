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
