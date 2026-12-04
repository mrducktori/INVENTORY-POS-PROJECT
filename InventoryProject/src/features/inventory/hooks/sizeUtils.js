export const NO_SIZE_SENTINEL = '__NO_SIZE__';

export const isStandaloneNoSize = (hiddenSizes = []) =>
  Array.isArray(hiddenSizes) &&
  hiddenSizes.some((n) => String(n || '').trim().toLowerCase() === NO_SIZE_SENTINEL.toLowerCase());

// Own sizes if the product has any, else the category's sizes.
export const getEffectiveSizes = (ownSizes, categorySettings, categoryName) => {
  if (Array.isArray(ownSizes) && ownSizes.length > 0) return ownSizes;
  const target = String(categoryName || '').trim().toUpperCase();
  const cs = (categorySettings || []).find((c) => String(c?.category || '').trim().toUpperCase() === target);
  return Array.isArray(cs?.sizes) ? cs.sizes : [];
};

export const isBaseSize = (sizes, idx) =>
  sizes[idx]?.is_base || (!sizes.some((s) => s.is_base) && idx === 0);

const WORD_SIZE_RANKS = {
  xs: 1,
  mini: 1,
  solo: 1,
  small: 2,
  short: 2,
  reg: 2,
  regular: 2,
  medium: 3,
  med: 3,
  tall: 3,
  large: 4,
  grande: 4,
  xl: 5,
  venti: 5,
  jumbo: 5,
  xxl: 6
};

export const getSizeVolumeRank = (sizeName) => {
  const text = String(sizeName || '').trim().toLowerCase();
  if (!text) return null;

  const volMatch = text.match(/(\d+(?:\.\d+)?)\s*(fl\s*oz|oz|ml|l)\b/);
  if (volMatch) {
    const num = parseFloat(volMatch[1]);
    if (!Number.isFinite(num) || num <= 0) return null;
    const unit = volMatch[2].replace(/\s+/g, '');
    if (unit === 'l') return (num * 1000) / 29.5735;
    if (unit === 'ml') return num / 29.5735;
    return num;
  }

  for (const [word, rank] of Object.entries(WORD_SIZE_RANKS)) {
    if (new RegExp(`\\b${word}\\b`).test(text)) return rank;
  }
  return null;
};

// Rejects any larger cup size whose configured quantity is less than a smaller size (or Base).
export const validateMonotonicSizeQuantities = ({
  sizes = [],
  baseQty,
  sizeQuantities = null,
  unit = ''
} = {}) => {
  if (!Array.isArray(sizes) || sizes.length < 2) return null;
  if (!sizeQuantities || typeof sizeQuantities !== 'object' || Array.isArray(sizeQuantities)) return null;

  const parsedBase = Number(baseQty);
  if (!Number.isFinite(parsedBase)) return null;

  const baseIdx = sizes.findIndex((s, i) => isBaseSize(sizes, i));
  const resolvedBaseIdx = baseIdx >= 0 ? baseIdx : 0;

  const configured = [];
  for (let i = 0; i < sizes.length; i += 1) {
    const sizeName = String(sizes[i]?.name || '').trim();
    const rank = getSizeVolumeRank(sizeName);
    if (rank == null) continue;

    const isBase = i === resolvedBaseIdx;
    const overrideKey = Object.keys(sizeQuantities).find(
      (k) => k.trim().toLowerCase() === sizeName.toLowerCase()
    );
    const rawOverride = overrideKey !== undefined ? sizeQuantities[overrideKey] : undefined;
    const hasOverride = rawOverride !== undefined && rawOverride !== null && rawOverride !== '';

    if (!isBase && !hasOverride) continue;

    const qty = isBase ? parsedBase : Number(rawOverride);
    if (!Number.isFinite(qty)) continue;

    configured.push({
      name: sizeName,
      label: isBase ? `Base (${sizeName})` : sizeName,
      rank,
      qty,
      order: i
    });
  }

  if (configured.length < 2) return null;

  configured.sort((a, b) => a.rank - b.rank || a.order - b.order);
  const unitSuffix = unit ? ` ${String(unit).toUpperCase()}` : '';

  for (let i = 1; i < configured.length; i += 1) {
    const larger = configured[i];
    for (let j = i - 1; j >= 0; j -= 1) {
      const smaller = configured[j];
      if (larger.rank > smaller.rank + 1e-6 && larger.qty < smaller.qty) {
        return `${larger.label} quantity (${larger.qty}${unitSuffix}) cannot be smaller than ${smaller.label} (${smaller.qty}${unitSuffix}).`;
      }
    }
  }

  return null;
};
