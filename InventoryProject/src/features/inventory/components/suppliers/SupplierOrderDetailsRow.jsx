import React, { useState } from 'react';
import { formatNum } from '../../../../utils/productUtils';
import { formatDisplayDate, getManilaDateOnly } from '../../../../utils/dateUtils';
import { INPUT_LIMITS } from '../../../../utils/validationUtils';

const LOCKED_EXPIRY_STATUSES = new Set(['delivering', 'in transit', 'received', 'cancelled', 'declined']);

const SupplierOrderDetailsRow = ({ po, onOpenReviewModal, onSaveItemExpiries }) => {
  const todayManila = getManilaDateOnly();
  const canEditExpiries =
    typeof onSaveItemExpiries === 'function' &&
    !LOCKED_EXPIRY_STATUSES.has(String(po.status || '').trim().toLowerCase());

  const [draftExpiries, setDraftExpiries] = useState(() => {
    const map = {};
    (po.purchase_order_items || []).forEach((item) => {
      const lots = Array.isArray(item.expiry_lots) && item.expiry_lots.length > 1
        ? item.expiry_lots.map((l) => ({
          quantity: String(l.quantity ?? ''),
          expiry_date: l.expiry_date ? String(l.expiry_date).split('T')[0] : '',
          batch_code: l.batch_code || ''
        }))
        : null;
      map[item.id] = {
        expiry_date: item.expiry_date ? String(item.expiry_date).split('T')[0] : '',
        batch_code: item.batch_code || '',
        split: Boolean(lots),
        lots: lots || []
      };
    });
    return map;
  });
  const [savingExpiries, setSavingExpiries] = useState(false);
  const [expiryMsg, setExpiryMsg] = useState({ type: '', text: '' });

  const clearMsg = () => { if (expiryMsg.text) setExpiryMsg({ type: '', text: '' }); };

  const handleDraftChange = (itemId, field, value) => {
    setDraftExpiries((prev) => ({
      ...prev,
      [itemId]: { ...(prev[itemId] || {}), [field]: value }
    }));
    clearMsg();
  };

  const remainingQty = (item) => Math.max(0, Number(item.quantity || 0) - Number(item.quantity_received || 0));

  // Start a split with the whole quantity in lot 1 (keeping the current date) and an empty lot 2.
  const handleStartSplit = (item) => {
    setDraftExpiries((prev) => {
      const cur = prev[item.id] || {};
      const total = remainingQty(item);
      const first = Math.max(1, Math.floor(total / 2));
      return {
        ...prev,
        [item.id]: {
          ...cur,
          split: true,
          lots: [
            { quantity: String(first), expiry_date: cur.expiry_date || '', batch_code: cur.batch_code || '' },
            { quantity: String(Math.max(0, total - first)), expiry_date: '', batch_code: '' }
          ]
        }
      };
    });
    clearMsg();
  };

  const handleStopSplit = (itemId) => {
    setDraftExpiries((prev) => {
      const cur = prev[itemId] || {};
      return { ...prev, [itemId]: { ...cur, split: false, expiry_date: cur.lots?.[0]?.expiry_date || cur.expiry_date || '' } };
    });
    clearMsg();
  };

  const updateLots = (itemId, fn) => {
    setDraftExpiries((prev) => ({ ...prev, [itemId]: { ...prev[itemId], lots: fn(prev[itemId]?.lots || []) } }));
    clearMsg();
  };

  const lotsTotal = (lots = []) => lots.reduce((s, l) => s + (Number(l.quantity) || 0), 0);

  const handleSaveExpiries = async () => {
    if (!onSaveItemExpiries) return;
    const activeItems = (po.purchase_order_items || []).filter(
      (item) =>
        item.supplier_response?.status !== 'UNAVAILABLE' &&
        !item.is_received &&
        Number(item.quantity_received || 0) < Number(item.quantity || 0)
    );
    const nameOf = (item) => item.products?.name || item.ingredients?.name || 'item';
    for (const item of activeItems) {
      const d = draftExpiries[item.id] || {};
      if (d.split) {
        const total = lotsTotal(d.lots);
        const need = remainingQty(item);
        if (d.lots.some((l) => !(Number(l.quantity) > 0))) {
          setExpiryMsg({ type: 'error', text: `${nameOf(item)}: every lot needs a quantity.` });
          return;
        }
        if (Math.abs(total - need) > 1e-6) {
          setExpiryMsg({ type: 'error', text: `${nameOf(item)}: lots add up to ${formatNum(total)} but ${formatNum(need)} ${item.purchase_unit || ''} are ordered.` });
          return;
        }
        if (d.lots.some((l) => !l.expiry_date)) {
          setExpiryMsg({ type: 'error', text: `${nameOf(item)}: every lot needs an expiration date.` });
          return;
        }
      }
      const dates = d.split ? d.lots.map((l) => l.expiry_date) : [d.expiry_date];
      if (dates.some((exp) => exp && exp < todayManila)) {
        setExpiryMsg({ type: 'error', text: `Expiration date for ${nameOf(item)} cannot be in the past.` });
        return;
      }
    }
    const payload = activeItems.map((item) => {
      const d = draftExpiries[item.id] || {};
      if (d.split) {
        return {
          item_id: item.id,
          name: nameOf(item),
          lots: d.lots.map((l) => ({
            quantity: Number(l.quantity),
            expiry_date: l.expiry_date,
            batch_code: (l.batch_code || '').trim() || null
          }))
        };
      }
      return {
        item_id: item.id,
        expiry_date: d.expiry_date || null,
        batch_code: (d.batch_code || '').trim() || null
      };
    });
    setSavingExpiries(true);
    setExpiryMsg({ type: '', text: '' });
    try {
      await onSaveItemExpiries(po.id, payload);
      setExpiryMsg({ type: 'success', text: 'Batch expiration dates saved.' });
    } catch (err) {
      setExpiryMsg({ type: 'error', text: err.message || 'Failed to save expiration dates.' });
    } finally {
      setSavingExpiries(false);
    }
  };

  return (
    <tr className="bg-[#fafafa] border-b border-gray-200">
      <td colSpan="6" className="p-0">
        <div className="p-6 md:p-8 flex flex-col gap-6">
          <div className="flex flex-col md:flex-row justify-between gap-4 border-b border-gray-200 pb-6">
            <div>
              <h4 className="m-0 text-sm font-extrabold text-gray-900 tracking-tight">Order Details</h4>
              <p className="m-0 text-xs text-gray-500 mt-1">
                Placed on: {formatDisplayDate(po.created_at)}
                {po.received_at && <> · Received on: {formatDisplayDate(po.received_at)}</>}
              </p>
            </div>
            <div className="flex gap-8">
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Total Items</span>
                <span className="text-lg font-extrabold text-gray-900">{po.purchase_order_items?.length || 0}</span>
              </div>
              <div className="flex flex-col">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Expected Delivery</span>
                <span className="text-sm font-bold text-gray-900 mt-1">{formatDisplayDate(po.expected_date)}</span>
              </div>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h4 className="m-0 text-xs font-bold text-gray-500 uppercase tracking-wider">
                  Items Ordered, Availability & Batch Expiration Dates
                </h4>
                {canEditExpiries && (
                  <p className="m-0 text-[11px] text-gray-500 mt-0.5">
                    Encode batch expiration dates before marking this order for delivery.
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3">
                {po.status === 'Pending' && (
                  <button
                    type="button"
                    onClick={() => onOpenReviewModal(po)}
                    className="text-xs font-bold text-zinc-900 hover:underline cursor-pointer bg-transparent border-none"
                  >
                    <span className="inline-flex items-center gap-1.5">Review / Change Availability <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" /></svg></span>
                  </button>
                )}
                {canEditExpiries && (
                  <button
                    type="button"
                    disabled={savingExpiries}
                    onClick={handleSaveExpiries}
                    className="px-3.5 py-1.5 bg-zinc-900 hover:bg-black text-white rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {savingExpiries ? 'Saving...' : 'Save Expiry Dates'}
                  </button>
                )}
              </div>
            </div>

            {expiryMsg.text && (
              <div className={`mb-3 px-3.5 py-2 rounded-lg text-xs font-bold border ${
                expiryMsg.type === 'error'
                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}>
                {expiryMsg.text}
              </div>
            )}

            <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto shadow-sm">
              <table className="w-full text-left border-collapse">
                <thead className="bg-gray-50/80">
                  <tr>
                    <th className="px-5 py-3 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider">Item Description</th>
                    <th className="px-5 py-3 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider">Availability Status</th>
                    <th className="px-5 py-3 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider">Batch Expiry & Lot #</th>
                    <th className="px-5 py-3 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider text-right">Quantity Ordered</th>
                    <th className="px-5 py-3 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider text-right">Unit Price</th>
                    <th className="px-5 py-3 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {po.purchase_order_items?.map(item => {
                    const resp = item.supplier_response;
                    const dec = item.shop_decision;
                    const isUnavailable = resp?.status === 'UNAVAILABLE';
                    const isFullyReceived = item.is_received || Number(item.quantity_received || 0) >= Number(item.quantity || 0);
                    const isPerishable = item.product_id || item.products
                      ? Number(item.products?.shelf_life_days) > 0
                      : !(item.ingredients?.is_perishable === false || item.ingredients?.is_perishable === 'false');
                    const draft = draftExpiries[item.id] || { expiry_date: '', batch_code: '', split: false, lots: [] };
                    const hasValidExp = Boolean(draft.expiry_date && draft.expiry_date >= todayManila);
                    const itemDisplayName = item.products?.name || item.ingredients?.name || 'Unknown';
                    const itemRefId = String(item.product_id || item.ingredient_id || '').substring(0, 8);

                    return (
                      <tr key={item.id} className="hover:bg-gray-50/50 transition-colors">
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-2">
                            {item.product_id && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-zinc-200 text-zinc-800">
                                Product
                              </span>
                            )}
                            <span className="text-sm font-bold text-gray-900">{itemDisplayName}</span>
                          </div>
                          <div className="text-[10px] text-gray-500 mt-0.5">ID: {itemRefId}</div>
                        </td>
                        <td className="px-5 py-4">
                          {resp ? (
                            <div>
                              {resp.status === 'AVAILABLE' && (
                                <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  Confirmed Available
                                </span>
                              )}
                              {resp.status === 'PROPOSED_DATE' && (
                                <div className="flex flex-col gap-0.5">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                                    Proposed: {formatDisplayDate(resp.proposed_date)}
                                  </span>
                                  {resp.reason && (
                                    <span className="text-[10px] text-zinc-500 font-medium">
                                      Note: {resp.reason}
                                    </span>
                                  )}
                                  {dec ? (
                                    <span className={`text-[10px] font-black uppercase mt-1 ${dec.decision === 'ACCEPTED' ? 'text-emerald-700' : 'text-rose-700'}`}>
                                      Shop Decision: {dec.decision}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-bold text-amber-600 mt-0.5">
                                      Awaiting Shop Approval
                                    </span>
                                  )}
                                </div>
                              )}
                              {resp.status === 'UNAVAILABLE' && (
                                <div className="flex flex-col gap-0.5">
                                  <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                    Unavailable
                                  </span>
                                  {resp.reason && (
                                    <span className="text-[10px] text-zinc-500 font-medium">
                                      Reason: {resp.reason}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-zinc-400 font-medium italic">
                              Awaiting review
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          {isUnavailable ? (
                            <span className="text-xs text-zinc-400 italic">Unavailable</span>
                          ) : isFullyReceived || !canEditExpiries ? (
                            item.expiry_lots?.length > 1 ? (
                              <div className="text-xs text-zinc-700 font-medium space-y-0.5">
                                {item.expiry_lots.map((l, i) => (
                                  <div key={i}>
                                    <span className="font-bold">{formatNum(l.quantity)}</span> × {formatDisplayDate(l.expiry_date)}
                                    {l.batch_code && <span className="text-[10px] text-zinc-500 font-mono"> · Lot {l.batch_code}</span>}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-xs text-zinc-700 font-medium">
                                <div>{item.expiry_date ? formatDisplayDate(item.expiry_date) : (isPerishable ? 'Not encoded' : 'No expiry')}</div>
                                {item.batch_code && <div className="text-[10px] text-zinc-500 font-mono">Lot: {item.batch_code}</div>}
                              </div>
                            )
                          ) : draft.split ? (
                            <div className="flex flex-col gap-1.5 min-w-[260px]">
                              {draft.lots.map((lot, li) => (
                                <div key={li} className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    aria-label={`Lot ${li + 1} quantity`}
                                    value={lot.quantity}
                                    onChange={(e) => updateLots(item.id, (lots) => lots.map((x, j) => (j === li ? { ...x, quantity: e.target.value } : x)))}
                                    className="w-14 px-1.5 py-1 border border-zinc-300 rounded text-xs font-bold text-center bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                                  />
                                  <input
                                    type="date"
                                    min={todayManila}
                                    aria-label={`Lot ${li + 1} expiration date`}
                                    value={lot.expiry_date}
                                    onChange={(e) => updateLots(item.id, (lots) => lots.map((x, j) => (j === li ? { ...x, expiry_date: e.target.value } : x)))}
                                    className="px-1.5 py-1 border border-zinc-300 rounded text-xs font-semibold bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                                  />
                                  <input
                                    type="text"
                                    maxLength={INPUT_LIMITS.BATCH_CODE_MAX_LEN}
                                    aria-label={`Lot ${li + 1} code`}
                                    value={lot.batch_code}
                                    onChange={(e) => updateLots(item.id, (lots) => lots.map((x, j) => (j === li ? { ...x, batch_code: e.target.value } : x)))}
                                    placeholder="Lot #"
                                    className="w-16 px-1.5 py-1 border border-zinc-200 rounded text-[11px] font-mono bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                                  />
                                  {draft.lots.length > 2 && (
                                    <button
                                      type="button"
                                      aria-label={`Remove lot ${li + 1}`}
                                      onClick={() => updateLots(item.id, (lots) => lots.filter((_, j) => j !== li))}
                                      className="px-1 text-zinc-400 hover:text-rose-600 bg-transparent border-none cursor-pointer text-sm leading-none"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              ))}
                              {(() => {
                                const total = lotsTotal(draft.lots);
                                const need = remainingQty(item);
                                const ok = Math.abs(total - need) < 1e-6;
                                return (
                                  <div className="flex items-center gap-2 flex-wrap text-[11px]">
                                    <span className={`font-bold ${ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                                      {formatNum(total)} of {formatNum(need)} assigned{ok ? ' ✓' : ''}
                                    </span>
                                    {draft.lots.length < 20 && (
                                      <button
                                        type="button"
                                        onClick={() => updateLots(item.id, (lots) => [...lots, { quantity: String(Math.max(0, need - total) || ''), expiry_date: '', batch_code: '' }])}
                                        className="font-semibold text-zinc-700 hover:underline bg-transparent border-none p-0 cursor-pointer"
                                      >
                                        + Add lot
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleStopSplit(item.id)}
                                      className="font-medium text-zinc-400 hover:text-zinc-700 hover:underline bg-transparent border-none p-0 cursor-pointer"
                                    >
                                      Use one date for all
                                    </button>
                                  </div>
                                );
                              })()}
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1.5 min-w-[180px]">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="date"
                                  min={todayManila}
                                  value={draft.expiry_date}
                                  onChange={(e) => handleDraftChange(item.id, 'expiry_date', e.target.value)}
                                  className="px-2 py-1 border border-zinc-300 rounded text-xs font-semibold bg-white text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
                                />
                                {isPerishable && (
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    hasValidExp
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                                  }`}>
                                    {hasValidExp ? 'Ready' : 'Required'}
                                  </span>
                                )}
                              </div>
                              <input
                                type="text"
                                maxLength={INPUT_LIMITS.BATCH_CODE_MAX_LEN}
                                value={draft.batch_code}
                                onChange={(e) => handleDraftChange(item.id, 'batch_code', e.target.value)}
                                placeholder="Lot / Batch # (optional)"
                                className="px-2 py-1 border border-zinc-200 rounded text-[11px] font-mono bg-zinc-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-zinc-900"
                              />
                              {remainingQty(item) > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleStartSplit(item)}
                                  className="self-start text-[11px] font-medium text-zinc-500 hover:text-zinc-900 hover:underline bg-transparent border-none p-0 cursor-pointer"
                                >
                                  Different expiry dates? Split into lots
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-4 text-sm font-medium text-gray-600 text-right">
                          <span className="bg-gray-100 text-gray-700 px-2 py-1 rounded font-bold">{formatNum(item.quantity)}</span> <span className="text-xs">{item.purchase_unit}</span>
                        </td>
                        <td className="px-5 py-4 text-sm font-medium text-gray-900 text-right">₱{Number(item.unit_price).toFixed(2)}</td>
                        <td className="px-5 py-4 text-sm font-extrabold text-gray-900 text-right">₱{Number(item.subtotal).toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {po.notes && (
            <div className="bg-orange-50 border border-orange-100 p-4 rounded-xl">
              <h4 className="m-0 text-[10px] font-bold text-orange-800 uppercase tracking-wider mb-2">Special Notes / Instructions</h4>
              <p className="m-0 text-sm text-orange-900">{po.notes}</p>
            </div>
          )}

          {(po.status === 'Declined' || po.status === 'DECLINED') && po.decline_reason && (
            <div className="bg-red-50 border border-red-200 p-4 rounded-xl flex items-start gap-3">
              <svg className="w-5 h-5 text-red-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div>
                <h4 className="m-0 text-xs font-bold text-red-800 uppercase tracking-wider">Decline Reason Recorded</h4>
                <p className="m-0 text-sm font-medium text-red-900 mt-0.5">{po.decline_reason}</p>
              </div>
            </div>
          )}

          {(po.status === 'Cancelled' || po.status === 'CANCELLED') && (
            <div className="bg-rose-50 border border-rose-200 p-4 rounded-xl flex items-start gap-3">
              <svg className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div>
                <h4 className="m-0 text-xs font-bold text-rose-800 uppercase tracking-wider">Cancellation Reason Recorded</h4>
                <p className="m-0 text-sm font-medium text-rose-900 mt-0.5">
                  {po.cancellation_reason || 'This purchase order was cancelled by the café.'}
                </p>
              </div>
            </div>
          )}
        </div>
      </td>
    </tr>
  );
};

export default SupplierOrderDetailsRow;
