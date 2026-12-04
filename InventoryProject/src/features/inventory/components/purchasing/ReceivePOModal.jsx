import React, { useState, useMemo } from 'react';
import { formatNum } from '../../../../utils/productUtils';
import InfoTip from '../../../../components/shared/InfoTip';
import OcrScannerPanel from '../../../../components/shared/OcrScannerPanel';
import { formatDisplayDate, getManilaDateOnly, addDaysManila } from '../../../../utils/dateUtils';
import { INPUT_LIMITS } from '../../../../utils/validationUtils';
import { useEscapeGuard } from '../../../../components/shared/useEscapeGuard';
import UnsavedNotice from '../../../../components/shared/UnsavedNotice';
import { canUseFeature } from '../../../../utils/permissions';

const ReceivePOModal = ({ po, onClose, onSubmit }) => {
  const [initialItems] = useState(() => {
    const todayManila = getManilaDateOnly();
    return (po.purchase_order_items || []).map(item => {
      const isFullyReceivedAlready = item.is_received || (item.quantity_received || 0) >= (item.quantity || 0);
      const isProduct = Boolean(item.product_id || item.products);
      const itemMeta = item.products || item.ingredients;
      const rawPerishable = itemMeta?.is_perishable;
      const isPerishable = isProduct
        ? Number(itemMeta?.shelf_life_days) > 0
        : (rawPerishable === false || rawPerishable === 'false' ? false : true);
      const supplierExpiry = item.expiry_date ? String(item.expiry_date).split('T')[0] : '';
      const shelfDays = Number(itemMeta?.default_shelf_life_days || itemMeta?.shelf_life_days) || 0;
      const defaultExpiry = supplierExpiry || (isPerishable && shelfDays > 0 ? addDaysManila(todayManila, shelfDays) : '');
      const remaining = Math.max(0, (item.quantity || 0) - (item.quantity_received || 0));
      // Supplier split this line into lots with different expiries: receive each lot as its own batch.
      let lots = null;
      if (!isFullyReceivedAlready && Array.isArray(item.expiry_lots) && item.expiry_lots.length > 1) {
        let left = remaining;
        lots = item.expiry_lots.map((l) => {
          const qty = Math.min(Number(l.quantity) || 0, left);
          left -= qty;
          return {
            supplier_qty: Number(l.quantity) || 0,
            received: qty,
            expiry_date: l.expiry_date ? String(l.expiry_date).split('T')[0] : '',
            batch_code: l.batch_code || ''
          };
        });
      }
      return {
        ...item,
        lots,
        received_now: isFullyReceivedAlready
          ? 0
          : lots
            ? lots.reduce((s, l) => s + l.received, 0)
            : Math.max(1, remaining),
        expiry_date: defaultExpiry,
        batch_code: item.batch_code || '',
        has_supplier_expiry: Boolean(supplierExpiry),
        expiry_verified: false,
        editing_supplier_expiry: false
      };
    });
  });
  const [items, setItems] = useState(initialItems);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [isReviewStep, setIsReviewStep] = useState(false);
  const [ocrFeedback, setOcrFeedback] = useState('');

  const poIngredients = useMemo(() => {
    const seen = new Set();
    return (po.purchase_order_items || [])
      .map((item) => {
        const meta = item.products || item.ingredients;
        return {
          id: item.product_id || item.ingredient_id || meta?.id,
          name: meta?.name || 'Item',
          unit: item.products ? 'pcs' : (item.ingredients?.unit || item.purchase_unit || ''),
          purchase_unit: item.purchase_unit || item.ingredients?.purchase_unit || ''
        };
      })
      .filter((entry) => {
        if (!entry.id || seen.has(String(entry.id))) return false;
        seen.add(String(entry.id));
        return true;
      });
  }, [po.purchase_order_items]);

  const handleApplyOcrToPo = (validatedItems = []) => {
    if (!validatedItems.length) return;
    let updatedCount = 0;

    setItems((prev) =>
      prev.map((poItem) => {
        const isFullyReceivedAlready = poItem.is_received || poItem.quantity_received >= poItem.quantity;
        // Lot-split lines keep the supplier's per-lot dates; a single scanned date would flatten them.
        if (isFullyReceivedAlready || poItem.lots) return poItem;

        const maxRemaining = Math.max(0, (poItem.quantity || 0) - (poItem.quantity_received || 0));
        const meta = poItem.products || poItem.ingredients;
        const poItemId = String(poItem.product_id || poItem.ingredient_id || meta?.id || '');
        const poItemName = String(meta?.name || '').trim().toLowerCase();

        const match = validatedItems.find(
          (v) =>
            (poItemId && String(v.matched_ingredient_id) === poItemId) ||
            (poItemName && String(v.matched_ingredient_name || '').trim().toLowerCase() === poItemName)
        );
        if (!match) return poItem;

        updatedCount += 1;
        const parsedQty = parseFloat(match.quantity);
        const clampedQty =
          Number.isFinite(parsedQty) && parsedQty > 0
            ? Math.min(maxRemaining, parsedQty)
            : poItem.received_now;

        return {
          ...poItem,
          received_now: clampedQty,
          expiry_date: match.expiry_date || poItem.expiry_date,
          batch_code: match.batch_code
            ? String(match.batch_code).slice(0, INPUT_LIMITS.BATCH_CODE_MAX_LEN)
            : poItem.batch_code
        };
      })
    );

    setOcrFeedback(
      updatedCount > 0
        ? `Mapped OCR delivery data onto ${updatedCount} PO line item${updatedCount === 1 ? '' : 's'}.`
        : 'No scanned rows matched pending items on this Purchase Order.'
    );
  };

  const handleQuantityChange = (id, val) => {
    const parsed = parseFloat(val);
    setItems(prev => prev.map(item => {
      if (item.id !== id) return item;
      const maxRemaining = Math.max(0, (item.quantity || 0) - (item.quantity_received || 0));
      const clamped = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, maxRemaining) : 0;
      return { ...item, received_now: clamped };
    }));
  };
  
  const setMaxQuantity = (id, fullQuantity) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, received_now: fullQuantity } : item));
  };

  const handleExpiryChange = (id, val) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, expiry_date: val } : item));
  };

  const handleBatchCodeChange = (id, val) => {
    setItems(prev => prev.map(item => item.id === id ? { ...item, batch_code: val } : item));
  };

  // Edit one lot of a lot-split line; the line's received_now is always the sum of its lots.
  const handleLotChange = (id, lotIndex, field, val) => {
    setItems(prev => prev.map(item => {
      if (item.id !== id || !item.lots) return item;
      const lots = item.lots.map((lot, i) => {
        if (i !== lotIndex) return lot;
        if (field !== 'received') return { ...lot, [field]: val };
        const maxRemaining = Math.max(0, (item.quantity || 0) - (item.quantity_received || 0));
        const others = item.lots.reduce((s, l, j) => (j === lotIndex ? s : s + l.received), 0);
        const parsed = parseFloat(val);
        return { ...lot, received: Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, Math.max(0, maxRemaining - others)) : 0 };
      });
      return { ...item, lots, received_now: lots.reduce((s, l) => s + l.received, 0) };
    }));
  };

  const todayManila = getManilaDateOnly();
  const isPerishableItem = (item) => {
    if (item.product_id || item.products) {
      return Number(item.products?.shelf_life_days) > 0;
    }
    return !(item.ingredients?.is_perishable === false || item.ingredients?.is_perishable === 'false');
  };
  // One entry per batch: a lot-split line sends one entry per lot (same PO line id, its own qty/expiry).
  const itemsToSubmit = items
    .filter(item => !(item.is_received || (item.quantity_received || 0) >= (item.quantity || 0)) && item.received_now > 0)
    .flatMap(item => (item.lots
      ? item.lots
        .map((lot, i) => ({ lot, i }))
        .filter(({ lot }) => lot.received > 0)
        .map(({ lot, i }) => ({
          ...item,
          _key: `${item.id}-lot${i}`,
          _lot_label: `Lot ${i + 1}`,
          quantity_received_now: lot.received,
          expiry_date: lot.expiry_date || null,
          batch_code: lot.batch_code?.trim() || null
        }))
      : [{
        ...item,
        _key: String(item.id),
        quantity_received_now: item.received_now,
        expiry_date: item.expiry_date || null,
        batch_code: item.batch_code?.trim() || null
      }]));
  const linesToSubmit = new Set(itemsToSubmit.map((i) => i.id)).size;

  const isComplete = items.every(item => item.is_received || ((item.quantity_received || 0) + (item.received_now || 0)) >= item.quantity);
  const newStatus = isComplete ? 'Received' : 'Partial';

  const expiryError = (item) => {
    if (!isPerishableItem(item)) return '';
    const dates = item.lots ? item.lots.filter((l) => l.received > 0).map((l) => l.expiry_date) : [item.expiry_date];
    if (dates.some((d) => !d)) return 'Expiration date is required for perishable items.';
    if (dates.some((d) => d < todayManila)) return 'Expiration date cannot be in the past.';
    if (item.has_supplier_expiry && !item.editing_supplier_expiry && !item.expiry_verified) {
      return 'Confirm supplier-encoded expiration date matches physical stock.';
    }
    return '';
  };
  const hasExpiryErrors = itemsToSubmit.some(expiryError);

  const handleProceedToReview = (e) => {
    e.preventDefault();
    if (itemsToSubmit.length === 0 || hasExpiryErrors) return;
    setSubmitError('');
    setIsReviewStep(true);
  };

  const handleFinalSubmit = async () => {
    setSaving(true);
    setSubmitError('');
    try {
      await onSubmit(po.id, newStatus, itemsToSubmit);
    } catch (err) {
      setSubmitError(err?.message || 'Failed to receive stock.');
    } finally {
      setSaving(false);
    }
  };

  const poRef = po.id ? po.id.substring(0, 8).toUpperCase() : '';

  const isDirty = items.some((item, i) => {
    const init = initialItems[i];
    return item.received_now !== init.received_now
      || (item.expiry_date || '') !== (init.expiry_date || '')
      || (item.batch_code || '') !== (init.batch_code || '')
      || (item.lots !== init.lots && JSON.stringify(item.lots) !== JSON.stringify(init.lots));
  });
  const closeBlocked = saving || isDirty;
  const handleReset = () => { setItems(initialItems); setOcrFeedback(''); };

  const escWarn = useEscapeGuard({ active: !saving, dirty: isDirty, onClose });

  return (
    <>
    <UnsavedNotice show={escWarn} />
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[9999] p-4 flex justify-center items-start pt-6 sm:pt-10 md:pt-14 pb-12 animate-[modalBackdropFadeIn_0.2s_ease-out]" onMouseDown={(e) => { if (e.target === e.currentTarget && !closeBlocked) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[calc(100vh-5rem)] md:max-h-[calc(100vh-6rem)] overflow-hidden flex flex-col animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)]" onClick={e => e.stopPropagation()}>
        <div className="bg-zinc-900 text-white px-6 py-4 flex justify-between items-center shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <div>
              <h2 className="m-0 text-base md:text-lg font-bold tracking-wide">
                Receive Stock • PO #{poRef}
              </h2>
              <div className="flex items-center gap-1.5 mt-0.5">
                <p className="m-0 text-xs text-zinc-400 font-medium">
                  {isReviewStep ? 'Verify stock additions' : 'Enter received quantities'}
                </p>
                <InfoTip text={`Verify delivered counts from ${po.suppliers?.name || 'the supplier'}. Quantities less than ordered will mark the order as Partial.`} />
              </div>
            </div>
          </div>
          <button className="text-zinc-400 hover:text-white transition-colors bg-transparent border-none text-xl leading-none cursor-pointer p-0 disabled:opacity-40 disabled:cursor-not-allowed" onClick={onClose} disabled={closeBlocked} title={isDirty ? 'Save or reset your changes first' : undefined} aria-label="Close"><svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg></button>
        </div>

        {!isReviewStep ? (
          <form onSubmit={handleProceedToReview} className="flex flex-col overflow-hidden min-h-0 flex-1">
            <div className="p-6 overflow-y-auto flex-1 flex flex-col gap-4">
              {canUseFeature('Inventory.DocumentOCR') && (
                <OcrScannerPanel
                  compact
                  ingredients={poIngredients}
                  scanMode="PO_RECEIPT"
                  onApplyItems={handleApplyOcrToPo}
                />
              )}

              {ocrFeedback && (
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                  {ocrFeedback}
                </div>
              )}

              <div className="flex flex-col gap-3">
                {items.map(item => {
                  const maxRemaining = Math.max(0, item.quantity - (item.quantity_received || 0));
                  const isFullyReceivedAlready = item.is_received || item.quantity_received >= item.quantity;

                  return (
                    <div key={item.id} className={`flex flex-col gap-3 p-4 border rounded-xl transition-all ${isFullyReceivedAlready ? 'bg-zinc-50 border-zinc-200 opacity-70' : 'bg-white border-zinc-200 hover:border-zinc-300 shadow-2xs'}`}>
                      <div className="flex flex-col md:flex-row md:items-center gap-4">
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            {item.product_id && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-zinc-200 text-zinc-800">
                                Product
                              </span>
                            )}
                            <span className="text-sm md:text-base font-bold text-zinc-900">
                              {item.products?.name || item.ingredients?.name || 'Item'}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-zinc-500 mt-0.5">
                            Ordered: {formatNum(item.quantity)} {item.purchase_unit} • Previously Received: {formatNum(item.quantity_received || 0)}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {isFullyReceivedAlready ? (
                            <div className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                              <svg className="w-3.5 h-3.5 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                              </svg>
                              Fully Received
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden bg-white shadow-xs focus-within:ring-2 focus-within:ring-zinc-900 focus-within:border-transparent transition-all">
                                <input
                                  type="number"
                                  min="0"
                                  max={maxRemaining}
                                  step="any"
                                  className="w-20 px-3 py-2 text-sm md:text-base font-bold text-zinc-900 text-center border-none focus:outline-none"
                                  value={item.received_now === 0 ? '' : item.received_now}
                                  onChange={(e) => handleQuantityChange(item.id, e.target.value)}
                                  readOnly={Boolean(item.lots)}
                                  title={item.lots ? 'Total of the lots below' : undefined}
                                  placeholder="0"
                                />
                                <div className="px-3 py-2 bg-zinc-50 border-l border-zinc-200 text-xs md:text-sm font-semibold text-zinc-700">
                                  {item.purchase_unit}
                                </div>
                                {!item.lots && (
                                  <button
                                    type="button"
                                    className="px-3 py-2 bg-zinc-100 hover:bg-zinc-200 border-l border-zinc-200 text-xs font-bold text-zinc-700 transition-colors uppercase tracking-wider cursor-pointer"
                                    onClick={() => setMaxQuantity(item.id, maxRemaining)}
                                  >
                                    Max
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {!isFullyReceivedAlready && item.lots && (
                        <div className="flex flex-col gap-2 pt-3 border-t border-zinc-100">
                          <div className="flex items-center justify-between">
                            <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                              Supplier lots ({item.lots.length}) · different expiry dates
                            </label>
                            {isPerishableItem(item) && (
                              <button
                                type="button"
                                onClick={() => setItems(prev => prev.map(x => x.id === item.id ? { ...x, editing_supplier_expiry: !x.editing_supplier_expiry } : x))}
                                className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer bg-transparent border-none p-0"
                              >
                                {item.editing_supplier_expiry ? 'Done adjusting' : 'Adjust dates'}
                              </button>
                            )}
                          </div>
                          {item.lots.map((lot, li) => (
                            <div key={li} className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200">
                              <span className="text-[11px] font-bold text-zinc-500 w-10">Lot {li + 1}</span>
                              <div className="flex items-center border border-zinc-300 rounded-lg overflow-hidden bg-white">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`Lot ${li + 1} received quantity`}
                                  value={lot.received === 0 ? '' : lot.received}
                                  onChange={(e) => handleLotChange(item.id, li, 'received', e.target.value)}
                                  placeholder="0"
                                  className="w-14 px-2 py-1 text-xs font-bold text-center border-none focus:outline-none"
                                />
                                <span className="px-2 py-1 bg-zinc-50 border-l border-zinc-200 text-[11px] text-zinc-500">of {formatNum(lot.supplier_qty)}</span>
                              </div>
                              {item.editing_supplier_expiry ? (
                                <input
                                  type="date"
                                  min={todayManila}
                                  aria-label={`Lot ${li + 1} expiration date`}
                                  value={lot.expiry_date || ''}
                                  onChange={(e) => handleLotChange(item.id, li, 'expiry_date', e.target.value)}
                                  className="px-2 py-1 border border-zinc-300 rounded-lg text-xs font-semibold bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                                />
                              ) : (
                                <span className="px-2 py-1 rounded-lg bg-white border border-zinc-200 text-xs font-bold text-zinc-900">
                                  Exp {lot.expiry_date ? formatDisplayDate(lot.expiry_date) : '—'}
                                </span>
                              )}
                              <input
                                type="text"
                                maxLength={INPUT_LIMITS.BATCH_CODE_MAX_LEN}
                                aria-label={`Lot ${li + 1} code`}
                                value={lot.batch_code || ''}
                                onChange={(e) => handleLotChange(item.id, li, 'batch_code', e.target.value)}
                                placeholder="Lot # (auto)"
                                className="w-28 px-2 py-1 border border-zinc-300 rounded-lg text-[11px] font-mono bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                              />
                            </div>
                          ))}
                          {isPerishableItem(item) && item.received_now > 0 && !item.editing_supplier_expiry && (
                            <label className="flex items-center gap-2 text-xs font-semibold text-zinc-800 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(item.expiry_verified)}
                                onChange={(e) => setItems(prev => prev.map(x => x.id === item.id ? { ...x, expiry_verified: e.target.checked } : x))}
                                className="w-3.5 h-3.5 accent-zinc-900 rounded cursor-pointer"
                              />
                              <span>Verify each lot's count and expiry match the physical delivery</span>
                            </label>
                          )}
                          {item.received_now > 0 && expiryError(item) && (
                            <span className="text-[11px] text-red-600 font-semibold">{expiryError(item)}</span>
                          )}
                        </div>
                      )}

                      {!isFullyReceivedAlready && !item.lots && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-zinc-100">
                          <div className="flex flex-col gap-1.5">
                            <div className="flex items-center justify-between">
                              <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                                {item.has_supplier_expiry && !item.editing_supplier_expiry ? 'Supplier-Encoded Expiration' : 'Expiration Date'}
                              </label>
                              {item.has_supplier_expiry && isPerishableItem(item) && (
                                <button
                                  type="button"
                                  onClick={() => setItems(prev => prev.map(x => x.id === item.id ? { ...x, editing_supplier_expiry: !x.editing_supplier_expiry } : x))}
                                  className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer bg-transparent border-none p-0"
                                >
                                  {item.editing_supplier_expiry ? 'Use supplier date' : 'Adjust date'}
                                </button>
                              )}
                              {item.expiry_date && !isPerishableItem(item) && (
                                <button
                                  type="button"
                                  onClick={() => handleExpiryChange(item.id, '')}
                                  className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            {item.has_supplier_expiry && !item.editing_supplier_expiry ? (
                              <div className="space-y-1.5">
                                <div className="px-3 py-1.5 rounded-lg bg-zinc-100 border border-zinc-200 text-xs font-bold text-zinc-900 flex items-center justify-between">
                                  <span>{formatDisplayDate(item.expiry_date)}</span>
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Supplier</span>
                                </div>
                                {isPerishableItem(item) && item.received_now > 0 && (
                                  <label className="flex items-center gap-2 text-xs font-semibold text-zinc-800 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(item.expiry_verified)}
                                      onChange={(e) => setItems(prev => prev.map(x => x.id === item.id ? { ...x, expiry_verified: e.target.checked } : x))}
                                      className="w-3.5 h-3.5 accent-zinc-900 rounded cursor-pointer"
                                    />
                                    <span>Verify expiry matches physical delivery</span>
                                  </label>
                                )}
                              </div>
                            ) : (
                              <input
                                type="date"
                                min={todayManila}
                                required={isPerishableItem(item) && item.received_now > 0}
                                disabled={!isPerishableItem(item)}
                                value={item.expiry_date || ''}
                                onChange={(e) => handleExpiryChange(item.id, e.target.value)}
                                className="px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900 disabled:bg-zinc-100 disabled:text-zinc-400"
                              />
                            )}

                            {!isPerishableItem(item) ? (
                              <span className="text-[11px] text-zinc-500 font-medium">Does not expire</span>
                            ) : item.received_now > 0 && expiryError(item) ? (
                              <span className="text-[11px] text-red-600 font-semibold">{expiryError(item)}</span>
                            ) : (item.ingredients?.default_shelf_life_days > 0 || item.products?.shelf_life_days > 0) ? (
                              <span className="text-[11px] text-zinc-500 font-medium">
                                {item.products?.shelf_life_days > 0
                                  ? `Product shelf life: ${item.products.shelf_life_days} days`
                                  : `${({ ITEM: 'Item setting', CATEGORY: 'Default from category' }[item.ingredients?.shelf_life_source] || 'Default shelf life')}: ${item.ingredients.default_shelf_life_days} days`}
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-col gap-1">
                            <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-wider">Batch / Lot Code</label>
                            <input
                              type="text"
                              maxLength={INPUT_LIMITS.BATCH_CODE_MAX_LEN}
                              value={item.batch_code || ''}
                              onChange={(e) => handleBatchCodeChange(item.id, e.target.value)}
                              placeholder="Auto-generated"
                              className="px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold text-zinc-900 bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            
            <div className="px-6 py-4 border-t border-zinc-100 bg-zinc-50 flex justify-end gap-3 shrink-0">
              {isDirty && (
                <>
                  <span className="mr-auto text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">Unsaved changes</span>
                  <button type="button" className="px-5 py-2.5 bg-zinc-100 text-zinc-700 rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-zinc-200 transition-colors cursor-pointer" onClick={handleReset} disabled={saving}>Reset</button>
                </>
              )}
              <button type="button" className="px-5 py-2.5 bg-white border border-zinc-300 text-zinc-700 rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-zinc-100 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white" onClick={onClose} disabled={closeBlocked} title={isDirty ? 'Save or reset your changes first' : undefined}>Cancel</button>
              <button 
                type="submit" 
                disabled={itemsToSubmit.length === 0 || hasExpiryErrors}
                className={`px-5 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all shadow-xs ${
                  itemsToSubmit.length > 0 && !hasExpiryErrors
                    ? 'bg-zinc-900 hover:bg-black text-white cursor-pointer' 
                    : 'bg-zinc-200 text-zinc-400 cursor-not-allowed border border-zinc-300'
                }`}
              >
                <span className="inline-flex items-center gap-1">Review Receipt ({linesToSubmit} items) <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" /></svg></span>
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col overflow-hidden min-h-0 flex-1">
            <div className="p-6 overflow-y-auto flex-1 flex flex-col gap-4">
              {submitError && (
                <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">
                  {submitError}
                </div>
              )}
              <div className={`px-4 py-3 rounded-xl border flex items-center justify-between ${
                newStatus === 'Received'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}>
                <div className="flex items-center gap-2">
                  {newStatus === 'Received' ? (
                    <svg className="w-4 h-4 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4 text-amber-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                  )}
                  <span className="text-xs font-bold uppercase tracking-wider">
                    {newStatus === 'Received' ? 'Full Order Received' : 'Partial Delivery'}
                  </span>
                  <InfoTip text={newStatus === 'Received'
                    ? 'All ordered items are fully accounted for. PO status will be set to Received.'
                    : 'Some items remain unreceived. PO status will be set to Partial until fulfilled.'
                  } />
                </div>
                <span className="text-xs font-semibold text-zinc-500">
                  {linesToSubmit} item{linesToSubmit === 1 ? "" : "s"} updating
                </span>
              </div>

              <div className="bg-zinc-50 border border-zinc-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-zinc-200 text-xs font-bold text-zinc-600 uppercase tracking-wider">
                  Live Stock Additions
                </div>
                <div className="divide-y divide-zinc-200">
                  {itemsToSubmit.map(item => {
                    const conv = Number(item.conversion_factor || 1);
                    const baseUnits = Number(item.quantity_received_now) * conv;
                    // received_now is the whole line's total (sum of lots), so this stays right for split lines.
                    const remainingAfter = item.quantity - ((item.quantity_received || 0) + item.received_now);

                    return (
                      <div key={item._key} className="p-3.5 flex items-center justify-between text-xs md:text-sm">
                        <div>
                          <div className="font-bold text-zinc-900">
                            {item.products?.name || item.ingredients?.name}
                            {item._lot_label && <span className="ml-1.5 text-[11px] font-semibold text-zinc-500">· {item._lot_label}</span>}
                          </div>
                          <div className="text-zinc-500 font-medium">
                            Receiving: {item.quantity_received_now} {item.purchase_unit}
                            {conv > 1 && ` (+${baseUnits.toLocaleString()} ${item.products ? 'pcs' : (item.ingredients?.unit || 'base units')})`}
                          </div>
                          <div className="text-[11px] text-zinc-500 font-medium mt-0.5">
                            Batch: <span className="font-semibold text-zinc-700">{item.batch_code || 'Auto-generated'}</span>
                            {' • '}
                            Expiry: <span className="font-semibold text-zinc-700">{item.expiry_date || 'No expiry'}</span>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-black text-emerald-800 bg-emerald-100 border border-emerald-300">
                            +{item.quantity_received_now} {item.purchase_unit}
                          </span>
                          {remainingAfter > 0 && (
                            <div className="text-[11px] text-amber-700 font-semibold mt-0.5">
                              {remainingAfter} {item.purchase_unit} pending
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-zinc-100 bg-zinc-50 flex justify-between items-center gap-3 shrink-0">
              <button 
                type="button" 
                className="px-4 py-2.5 bg-white border border-zinc-300 text-zinc-700 rounded-xl text-xs font-bold uppercase tracking-wider hover:bg-zinc-100 transition-colors cursor-pointer" 
                onClick={() => setIsReviewStep(false)}
                disabled={saving}
              >
                <span className="inline-flex items-center gap-1"><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg> Back to Edit</span>
              </button>
              <button 
                type="button" 
                onClick={handleFinalSubmit}
                disabled={saving}
                className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-xs cursor-pointer"
              >
                {saving ? 'Committing Stock...' : 'Verify & Add to Inventory Stock'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
    </>
  );
};

export default ReceivePOModal;
