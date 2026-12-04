const VOID_WASTAGE_TAG_RE = /^\[(VOID|REFUND|RETURN)\]\s*/i;

export const getVoidDirectionLabel = (actionType = 'VOID') => {
  const act = String(actionType || 'VOID').trim().toUpperCase();
  if (act === 'REFUND') return 'Refund (Wastage)';
  if (act === 'RETURN') return 'Return (Wastage)';
  return 'Void (Wastage)';
};

export const extractVoidTagAction = (reason = '') => {
  const m = String(reason || '').match(VOID_WASTAGE_TAG_RE);
  return m ? m[1].toUpperCase() : null;
};

/**
 * Prevents voided sales from being counted twice in the Stock Movement Report
 * (once as POS `Stock Out` and again as a `[VOID]` wastage write-off):
 * - If a voided sale ingredient audit deduction already has a matching `[VOID]`/`[REFUND]` wastage row
 *   in the period, that wastage row replaces the `Stock Out` row and carries the receipt label.
 * - Otherwise (e.g. finished `track_stock` products with no wastage table row, or voids logged
 *   outside the window), the original `Stock Out` row is reclassified/renamed to `Void (Wastage)`.
 */
export const reconcileStockMovementsWithVoids = ({
  directWastageMovements = [],
  parsedAuditMovements = [],
  voidedSalesById = new Map()
} = {}) => {
  const wastageRows = (directWastageMovements || []).map((w) => ({ ...w }));

  const findMatchingVoidWastage = (auditMove, voidInfo) => {
    if (!auditMove.ingredientId) return null;
    const expectedAction = String(voidInfo?.action_type || 'VOID').trim().toUpperCase();
    const expectedReason = String(voidInfo?.reason || '').trim().toLowerCase();
    const voidTime = voidInfo?.created_at ? new Date(voidInfo.created_at).getTime() : NaN;

    return (
      wastageRows.find((w) => {
        if (w._matchedSaleDeduction) return false;
        if (String(w.ingredientId || '') !== String(auditMove.ingredientId || '')) return false;
        const tag = extractVoidTagAction(w.rawReason || w.reason);
        if (!tag || tag !== expectedAction) return false;
        if (expectedReason && String(w.rawReason || '').trim().toLowerCase().includes(expectedReason)) {
          if (!Number.isFinite(voidTime)) return true;
          const wTime = w.timestamp ? new Date(w.timestamp).getTime() : NaN;
          if (!Number.isFinite(wTime) || Math.abs(wTime - voidTime) <= 5 * 60 * 1000) {
            return true;
          }
        }
        return false;
      }) || null
    );
  };

  const reconciledAudits = [];
  for (const move of parsedAuditMovements || []) {
    const isSaleDeduction =
      move.movementType === 'OUT' &&
      (move.action === 'INGREDIENT_DEDUCTED' || move.action === 'PRODUCT_DEDUCTED') &&
      move.saleId;

    if (!isSaleDeduction) {
      reconciledAudits.push(move);
      continue;
    }

    const voidSale = voidedSalesById instanceof Map
      ? voidedSalesById.get(String(move.saleId))
      : voidedSalesById?.[String(move.saleId)];

    if (!voidSale) {
      reconciledAudits.push(move);
      continue;
    }

    const voidInfo = voidSale.void_info || {};
    const actionType = voidInfo.action_type || (voidSale.status === 'REFUNDED' ? 'REFUND' : 'VOID');
    const dirLabel = getVoidDirectionLabel(actionType);
    const receiptLabel =
      voidSale.receipt_number || `POS #${String(move.saleId).slice(0, 8)}`;

    const matchedWastage = findMatchingVoidWastage(move, voidInfo);
    if (matchedWastage) {
      matchedWastage._matchedSaleDeduction = true;
      const reasonPart = voidInfo.reason ? ` — ${voidInfo.reason}` : '';
      const costMatch = String(matchedWastage.reason || '').match(/\s+\(Est\.\s+₱[^)]+\)$/);
      const costSuffix = costMatch ? costMatch[0] : '';
      matchedWastage.reason = `Voided Sale ${receiptLabel}${reasonPart}${costSuffix}`;
      // Replace the original sale deduction with the wastage row instead of double-subtracting it.
      continue;
    }

    // Reclassify original deduction in place (e.g. finished products or voids outside window).
    const reasonText = voidInfo.reason ? ` — ${voidInfo.reason}` : '';
    reconciledAudits.push({
      ...move,
      movementType: 'WASTAGE',
      directionLabel: dirLabel,
      reason: `Voided Sale ${receiptLabel}${reasonText}`,
      recordedBy: voidInfo.approved_by_name || move.recordedBy
    });
  }

  const directWastageKeys = new Set();
  const finalMovements = [];

  for (const w of wastageRows) {
    const timeMinute = w.timestamp ? new Date(w.timestamp).toISOString().slice(0, 16) : '';
    directWastageKeys.add(`${timeMinute}_${String(w.name || '').toLowerCase()}_${w.qtyChange}`);
    const { _matchedSaleDeduction: _ignore, ...clean } = w;
    finalMovements.push(clean);
  }

  for (const m of reconciledAudits) {
    if (m.action === 'WASTAGE') {
      const timeMinute = m.timestamp ? new Date(m.timestamp).toISOString().slice(0, 16) : '';
      const key = `${timeMinute}_${String(m.name || '').toLowerCase()}_${m.qtyChange}`;
      if (directWastageKeys.has(key)) continue;
      directWastageKeys.add(key);
    }
    finalMovements.push(m);
  }

  finalMovements.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  return finalMovements;
};
