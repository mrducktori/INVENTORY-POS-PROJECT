import React, { useState, useRef } from 'react';
import { CATEGORIES } from '../../../../utils/constants';
import SearchableIngredientSelect from '../../../../components/shared/SearchableIngredientSelect';
import ProductOptionsEditor, { SizeOfferToggles } from './ProductOptionsEditor';
import { getEffectiveSizes, isBaseSize, isStandaloneNoSize, getSizeVolumeRank } from '../../hooks/sizeUtils';
import ConfirmModal from '../../../../components/shared/ConfirmModal';
import { useEscapeGuard } from '../../../../components/shared/useEscapeGuard';
import UnsavedNotice from '../../../../components/shared/UnsavedNotice';
import { suggestRecipeSizes } from '../../../../api/recipesApi';

const ModifyProductModal = ({
  selectedProduct,
  categories,
  onClose,
  editName,
  setEditName,
  editCategory,
  setEditCategory,
  editPrice,
  setEditPrice,
  editImageUrl,
  setEditImageUrl,
  setEditSizes,
  setEditAddOns,
  categorySettings = [],
  editHiddenSizes = [],
  setEditHiddenSizes,
  uploading,
  onImageUpload,
  editTrackStock,
  setEditTrackStock,
  editStockQty,
  editThreshold,
  setEditThreshold,
  editShelfLife = '',
  setEditShelfLife,
  editSizes = [],
  editAddOns = [],
  onAddSize,
  onRemoveSize,
  onUpdateSize,
  onAddAddOn,
  onRemoveAddOn,
  onUpdateAddOn,
  onUpdateProduct,
  recipe,
  allIngredients,
  newRecipeItem,
  setNewRecipeItem,
  onAddRecipeItem,
  onUpdateRecipeItem,
  onDeleteRecipeItem,
  message = '',
  onClearMessage = null
}) => {
  const [editingRecipeId, setEditingRecipeId] = useState(null);
  const [editRecipeQty, setEditRecipeQty] = useState('');
  const [editRecipeUnit, setEditRecipeUnit] = useState('');
  const [sizeTab, setSizeTab] = useState('');
  const [confirmCopy, setConfirmCopy] = useState(false);
  // Auto-size: { loading, error, data } where data is the server's suggestion awaiting Apply.
  const [autoSize, setAutoSize] = useState({ loading: false, error: '', data: null, applying: false });
  const quantityInputRef = useRef(null);

  const current = {
    name: editName, category: editCategory, price: String(editPrice ?? ''), imageUrl: editImageUrl || '',
    trackStock: Boolean(editTrackStock), threshold: String(editThreshold ?? ''), shelfLife: String(editShelfLife ?? ''), sizes: editSizes, addOns: editAddOns, hiddenSizes: editHiddenSizes
  };
  // Baseline = values at first render (modal mounts fresh each time a product is opened).
  const [base] = useState(current);
  const dirty = JSON.stringify(current) !== JSON.stringify(base);
  const lockTitle = dirty ? 'Save or reset your changes first' : undefined;
  const guardedClose = () => { if (!dirty) onClose(); };
  const escWarn = useEscapeGuard({ active: Boolean(selectedProduct) && !confirmCopy, dirty, onClose });
  const handleReset = () => {
    const b = base;
    setEditName(b.name); setEditCategory(b.category); setEditPrice(b.price); setEditImageUrl(b.imageUrl);
    setEditTrackStock(b.trackStock); setEditThreshold(b.threshold); setEditShelfLife(b.shelfLife); setEditSizes(b.sizes); setEditAddOns(b.addOns); setEditHiddenSizes(b.hiddenSizes);
  };

  if (!selectedProduct) return null;

  // Selected tab: '' = Base. Falls back to Base if the size was removed/renamed.
  const effSizes = getEffectiveSizes(editSizes, categorySettings, editCategory);
  const rawBaseObj = !isStandaloneNoSize(editHiddenSizes)
    ? (effSizes.find((s, i) => isBaseSize(effSizes, i)) || null)
    : null;
  const baseSizeLabel =
    rawBaseObj && !rawBaseObj.is_hidden && !editHiddenSizes.includes(rawBaseObj.name)
      ? `Base (${rawBaseObj.name})`
      : 'Base';
  // The base size IS the Base tab, so it gets no tab of its own.
  const tabSizes = isStandaloneNoSize(editHiddenSizes)
    ? []
    : effSizes.filter((s, i) => !s?.is_hidden && !editHiddenSizes.includes(s.name) && !isBaseSize(effSizes, i));
  const activeSize = tabSizes.find((s) => s.name === sizeTab) || null;
  const matName = (id) => allIngredients.find((i) => i.id === id)?.name;
  const round3 = (n) => Number(Number(n).toFixed(3));
  const overrideKey = (r) =>
    activeSize && r.size_quantities && typeof r.size_quantities === 'object'
      ? Object.keys(r.size_quantities).find((k) => k.trim().toLowerCase() === activeSize.name.trim().toLowerCase())
      : undefined;
  const overrideOf = (r) => {
    const k = overrideKey(r);
    const v = k === undefined ? null : r.size_quantities[k];
    return v === null || v === '' || v === undefined ? null : v;
  };
  const baseQtyOf = (r) => round3(Number(r.quantity_used) || 0);
  // Saves this ingredient's per-size map with the selected size set to `val`
  // (removed when val is null).
  const saveSizeValue = (r, val) => {
    const map = { ...(r.size_quantities && typeof r.size_quantities === 'object' ? r.size_quantities : {}) };
    const k = overrideKey(r);
    if (k !== undefined) delete map[k];
    if (val !== null) map[activeSize.name] = val;
    return onUpdateRecipeItem(r.id, r.quantity_used, r.recipe_unit || r.ingredients?.unit, map);
  };
  const saveEdit = async (r, unitToUse) => {
    const ok = activeSize
      ? await saveSizeValue({ ...r, recipe_unit: unitToUse }, editRecipeQty)
      : await onUpdateRecipeItem(r.id, editRecipeQty, editRecipeUnit, r.size_quantities);
    if (ok !== false) setEditingRecipeId(null);
  };
  const runAutoSize = async () => {
    setAutoSize({ loading: true, error: '', data: null, applying: false });
    try {
      const data = await suggestRecipeSizes(selectedProduct.id);
      setAutoSize({ loading: false, error: '', data, applying: false });
    } catch (err) {
      setAutoSize({ loading: false, error: err.message || 'Auto-size failed.', data: null, applying: false });
    }
  };
  const applyAutoSize = async () => {
    const data = autoSize.data;
    if (!data) return;
    setAutoSize((s) => ({ ...s, applying: true }));
    const failed = [];
    for (const item of data.items) {
      const r = recipe.find((x) => String(x.id) === String(item.recipe_id));
      if (!r) continue;
      // Replace this size's old key whatever its spelling/case, keep any other sizes' values.
      const map = { ...(r.size_quantities && typeof r.size_quantities === 'object' ? r.size_quantities : {}) };
      for (const name of Object.keys(item.suggested)) {
        for (const k of Object.keys(map)) if (k.trim().toLowerCase() === name.trim().toLowerCase()) delete map[k];
        map[name] = item.suggested[name];
      }
      const ok = await onUpdateRecipeItem(r.id, r.quantity_used, r.recipe_unit || r.ingredients?.unit, map);
      if (ok === false) failed.push(item.ingredient);
    }
    setAutoSize(failed.length
      ? { loading: false, data, applying: false, error: `Could not save: ${failed.join(', ')}. The others were saved.` }
      : { loading: false, error: '', data: null, applying: false });
  };
  const copyBaseToSize = async () => {
    setConfirmCopy(false);
    if (!activeSize) return;
    for (const r of recipe) {
      if (overrideOf(r) === null) await saveSizeValue(r, baseQtyOf(r));
    }
  };

  const baseCategories =
    Array.isArray(categories) && categories.length > 0
      ? categories
      : CATEGORIES.filter((c) => c !== 'OTHERS');
  const categoryOptions =
    editCategory && !baseCategories.includes(editCategory)
      ? [editCategory, ...baseCategories]
      : baseCategories;

  return (
    <>
    <ConfirmModal
      isOpen={confirmCopy}
      title="Copy Base amounts?"
      message={`Write the Base amounts as explicit values for ${activeSize?.name} on all ingredients without a custom amount yet?`}
      confirmText="Copy"
      cancelText="Cancel"
      onConfirm={copyBaseToSize}
      onCancel={() => setConfirmCopy(false)}
    />
    <UnsavedNotice show={escWarn} />
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[9999] p-4 flex justify-center items-start pt-6 sm:pt-10 md:pt-14 pb-12 animate-[modalBackdropFadeIn_0.2s_ease-out]" onMouseDown={(e) => { if (e.target === e.currentTarget) guardedClose(); }}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)] flex flex-col max-h-[calc(100vh-5rem)] md:max-h-[calc(100vh-6rem)]" onClick={e => e.stopPropagation()}>
        <div className="bg-gray-900 text-white px-6 py-4 flex justify-between items-center shrink-0">
          <h2 className="m-0 text-lg md:text-xl font-bold tracking-wide">Modify Product: {selectedProduct.name}</h2>
          <button type="button" disabled={dirty} title={lockTitle} className="text-gray-400 hover:text-white transition-colors bg-transparent border-none text-2xl leading-none cursor-pointer p-0 disabled:opacity-40 disabled:cursor-not-allowed" onClick={guardedClose} aria-label="Close"><svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg></button>
        </div>

        <div className="p-6 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-200">
          {message && (
            <div className={`p-3 mb-5 rounded-xl text-xs md:text-sm font-bold flex items-center justify-between shadow-xs ${
              message.includes('success') || message.includes('updated') || message.includes('Added')
                ? 'bg-green-50 text-green-700 border border-green-200'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}>
              <span>{message}</span>
              {onClearMessage && (
                <button
                  type="button"
                  onClick={onClearMessage}
                  className="text-xs font-bold uppercase opacity-75 hover:opacity-100 cursor-pointer ml-3"
                >
                  Dismiss
                </button>
              )}
            </div>
          )}
          <form id="modify-product-form" onSubmit={onUpdateProduct} className="flex flex-col gap-5">
            <div className="flex flex-col sm:flex-row gap-5">
              <div className="flex flex-col gap-1.5 flex-1">
                <label className="text md:text-sm font-bold text-gray-700 uppercase tracking-wider">Product Name</label>
                <input type="text" maxLength={100} className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors" value={editName} onChange={e => setEditName(e.target.value)} required />
              </div>
              <div className="flex flex-col gap-1.5 flex-1">
                <label className="text md:text-sm font-bold text-gray-700 uppercase tracking-wider">Category</label>
                <select className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors cursor-pointer" value={editCategory} onChange={e => { setEditCategory(e.target.value); setEditSizes([]); setEditHiddenSizes([]); }} required>
                  <option value="">Select Category</option>
                  {categoryOptions.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5 sm:w-1/4">
                <label className="text md:text-sm font-bold text-gray-700 uppercase tracking-wider">
                  Price (₱) {!selectedProduct.is_archived && <span className="text text-red-500 font-semibold lowercase">(locked)</span>}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="100000"
                  className={`w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors ${!selectedProduct.is_archived ? 'opacity-60 cursor-not-allowed' : ''}`}
                  value={editPrice}
                  onChange={e => setEditPrice(e.target.value)}
                  disabled={!selectedProduct.is_archived}
                  required
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5 mt-2">
              <label className="text font-semibold text-gray-600 uppercase tracking-wider">Product Image</label>
              <div className="flex items-center gap-4">
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => onImageUpload(e, true)}
                  disabled={uploading}
                  className="text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text file:font-bold file:bg-gray-100 file:text-gray-700 hover:file:bg-gray-200 cursor-pointer"
                />
                {uploading && <span className="text text-blue-600 font-bold animate-pulse">Uploading...</span>}
              </div>
              {editImageUrl && !uploading && (
                <div className="mt-2">
                  <img src={editImageUrl} alt="Preview" className="w-16 h-16 object-cover rounded-lg shadow-sm border border-gray-200" />
                </div>
              )}
            </div>

            <div className="flex items-start gap-4 p-4 bg-gray-50 border border-gray-100 rounded-xl mt-2">
              <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-1">
                <input type="checkbox" className="sr-only peer" checked={editTrackStock} onChange={e => setEditTrackStock(e.target.checked)} />
                <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gray-900"></div>
              </label>
              <div className="flex flex-col">
                <span className="text-sm font-bold text-gray-900">Direct Stock Tracking</span>
                <span className="text text-gray-500 mt-1">Deducts directly from product stock instead of ingredients</span>
              </div>
            </div>

            {editTrackStock && (
              <div className="flex flex-col sm:flex-row gap-5 p-4 bg-orange-50/50 border border-orange-100 rounded-xl">
                <div className="flex flex-col gap-1.5 flex-1">
                  <label className="text font-semibold text-gray-600 uppercase tracking-wider">Current Stock <span className="text-[10px] font-normal text-gray-400 normal-case">(read-only)</span></label>
                  <input
                    type="number"
                    value={editStockQty}
                    readOnly
                    className="w-full px-4 py-2 bg-gray-100 border border-gray-200 rounded-lg text-sm text-gray-500 cursor-not-allowed"
                  />
                  <span className="text text-gray-500 mt-1">
                    Update via <strong className="text-gray-700">Update Stock</strong> module.
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 flex-1">
                  <label className="text font-semibold text-gray-600 uppercase tracking-wider">Low Stock Alert at</label>
                  <input type="number" className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-sm font-medium focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500 transition-colors" value={editThreshold} onChange={e => setEditThreshold(e.target.value)} min="0" max="1000000" required />
                </div>
                <div className="flex flex-col gap-1.5 flex-1">
                  <label className="text font-semibold text-gray-600 uppercase tracking-wider">Shelf life (days)</label>
                  <input type="number" className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-sm font-medium focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500 transition-colors" value={editShelfLife} onChange={e => setEditShelfLife(e.target.value)} min="1" max="365" placeholder="Blank = no limit" />
                </div>
              </div>
            )}
          </form>

          <div className="mt-8 pt-8 border-t border-gray-200">
            <div className="mb-4">
              <h3 className="m-0 text-xl font-extrabold text-gray-900 tracking-tight">Sizes & Add-ons Configuration</h3>
              <p className="m-0 text-xs text-gray-500 font-medium mt-0.5">
                Choose which sizes this product is offered in and configure add-ons. Remember to click Save Changes afterwards.
              </p>
            </div>
            <div className="mb-4">
              <SizeOfferToggles
                sizes={effSizes}
                hiddenSizes={editHiddenSizes}
                onChange={setEditHiddenSizes}
                categoryName={editCategory}
              />
            </div>
            <ProductOptionsEditor
              hideSizes
              allIngredients={allIngredients}
              sizes={editSizes}
              onAddSize={onAddSize}
              onRemoveSize={onRemoveSize}
              onUpdateSize={onUpdateSize}
              addOns={editAddOns}
              onAddAddOn={onAddAddOn}
              onRemoveAddOn={onRemoveAddOn}
              onUpdateAddOn={onUpdateAddOn}
            />
          </div>

          <div className="mt-8 pt-8 border-t border-gray-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="m-0 text-xl font-extrabold text-gray-900 tracking-tight">Recipe Configuration</h3>
                <p className="m-0 text-xs text-gray-500 font-medium mt-0.5">Ingredients automatically deducted from raw materials during POS checkout. <strong className="text-gray-700">Recipe changes save instantly</strong>; you don't need to click Save Changes for them.</p>
              </div>
              {recipe.length > 0 && (
                <span className="text-xs font-bold px-2.5 py-1 bg-gray-100 text-gray-700 rounded-full border border-gray-200 self-start sm:self-auto">
                  {recipe.length} {recipe.length === 1 ? 'ingredient' : 'ingredients'} configured
                </span>
              )}
            </div>

            {message && message.toLowerCase().includes('error') && (
              <div className="p-3 mb-4 rounded-xl text-xs font-bold flex items-center justify-between bg-red-50 text-red-700 border border-red-200">
                <span>{message}</span>
                {onClearMessage && (
                  <button
                    type="button"
                    onClick={onClearMessage}
                    className="text-xs font-bold uppercase opacity-75 hover:opacity-100 cursor-pointer ml-3 bg-transparent border-none p-0 text-red-700"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            )}

            {recipe.length > 0 && (
              <div className="mb-3">
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {[{ name: '' }, ...tabSizes].map((sz) => {
                    const on = (activeSize?.name || '') === sz.name;
                    return (
                      <button
                        key={sz.name || '__base'}
                        type="button"
                        onClick={() => { setSizeTab(sz.name); setEditingRecipeId(null); }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${on ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'}`}
                      >
                        {sz.name || baseSizeLabel}
                      </button>
                    );
                  })}
                </div>
                {activeSize ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-gray-600">
                    <span>
                      <strong className="text-gray-900">Editing: {activeSize.name}</strong>. Set explicit amounts per cup size (uses Base amount if not customized).
                      {matName(activeSize.ingredient_id) && <> Cup: <strong className="text-gray-900">{matName(activeSize.ingredient_id)}</strong>.</>}
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmCopy(true)}
                      className="px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-100 cursor-pointer shrink-0"
                    >
                      Copy Base amounts to this size
                    </button>
                  </div>
                ) : (
                  <p className="m-0 text-xs text-gray-600">
                    <strong className="text-gray-900">Editing: {baseSizeLabel}</strong> amounts. Switch to a cup size tab above to set exact amounts per cup.
                  </p>
                )}

                {tabSizes.length > 0 && (
                  <div className="mt-2.5 p-3 rounded-xl border border-gray-200 bg-gray-50">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="text-xs text-gray-600">
                        <strong className="text-gray-900">Auto-size</strong>: fill every cup size from the {baseSizeLabel} amounts. You review before anything is saved.
                      </span>
                      <button
                        type="button"
                        onClick={runAutoSize}
                        disabled={autoSize.loading || autoSize.applying || dirty}
                        title={dirty ? 'Save your product changes first (sizes must be saved)' : undefined}
                        className="px-3 py-1.5 bg-gray-900 hover:bg-black text-white rounded-lg text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {autoSize.loading ? 'Calculating…' : 'Auto-size all cups'}
                      </button>
                    </div>
                    {autoSize.error && (
                      <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">{autoSize.error}</div>
                    )}
                    {autoSize.data && (
                      <div className="mt-2.5">
                        <div className="mb-1.5 text-[11px] font-semibold text-gray-600">
                          {autoSize.data.source === 'ai'
                            ? 'Suggested by AI (checked: a bigger cup never gets less).'
                            : autoSize.data.source === 'mixed'
                              ? 'Suggested by AI; some amounts calculated from cup volume.'
                              : 'AI unavailable, so amounts are calculated from cup volume. Cups, lids and pcs stay the same.'}
                        </div>
                        <div className="overflow-x-auto border border-gray-200 rounded-lg bg-white">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-gray-100/70 border-b border-gray-200">
                                <th className="px-3 py-2 font-bold text-gray-600">Ingredient</th>
                                <th className="px-3 py-2 font-bold text-gray-600 text-right">{autoSize.data.base_size} (base)</th>
                                {autoSize.data.sizes.map((s) => (
                                  <th key={s} className="px-3 py-2 font-bold text-gray-600 text-right">{s}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {autoSize.data.items.map((item) => {
                                const r = recipe.find((x) => String(x.id) === String(item.recipe_id));
                                return (
                                  <tr key={item.recipe_id}>
                                    <td className="px-3 py-1.5 font-semibold text-gray-900">{item.ingredient}</td>
                                    <td className="px-3 py-1.5 text-right text-gray-500">{item.base_qty} {item.unit}</td>
                                    {autoSize.data.sizes.map((s) => {
                                      const curKey = r?.size_quantities && Object.keys(r.size_quantities).find((k) => k.trim().toLowerCase() === s.trim().toLowerCase());
                                      const cur = curKey !== undefined && curKey !== null ? r.size_quantities[curKey] : null;
                                      const next = item.suggested[s];
                                      const changed = cur === null || cur === '' || Number(cur) !== Number(next);
                                      return (
                                        <td key={s} className="px-3 py-1.5 text-right whitespace-nowrap">
                                          <span className={`font-bold ${changed ? 'text-gray-900' : 'text-gray-400'}`}>{next}</span>
                                          {changed && cur !== null && cur !== '' && (
                                            <span className="ml-1 text-[10px] text-gray-400 line-through">{cur}</span>
                                          )}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div className="mt-2 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setAutoSize({ loading: false, error: '', data: null, applying: false })}
                            disabled={autoSize.applying}
                            className="px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-100 cursor-pointer disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={applyAutoSize}
                            disabled={autoSize.applying}
                            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {autoSize.applying ? 'Saving…' : 'Apply to all sizes'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {recipe.length > 0 ? (
              <div className="overflow-x-auto border border-gray-200 rounded-xl shadow-xs mb-6">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-100/70 border-b border-gray-200">
                      <th className="px-4 py-3 text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Ingredient</th>
                      <th className="px-4 py-3 text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Qty Needed</th>
                      <th className="px-4 py-3 text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {recipe.map(r => {
                      const unitToUse = r.recipe_unit || r.ingredients?.unit;
                      const isEditing = editingRecipeId === r.id;

                      return (
                        <tr key={r.id} className="hover:bg-gray-50/50 transition-colors">
                          <td className="px-4 py-3 text-sm md:text-base font-bold text-gray-900">
                            <div>{r.ingredients?.name || r.ingredient_name}</div>
                            {r.ingredients?.current_stock !== undefined && (
                              <span className="text-xs font-normal text-gray-500">
                                Stock: {r.ingredients.current_stock} {r.ingredients.unit}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <div className="flex flex-col gap-2">
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    step="any"
                                    min="0.001"
                                    max="100000"
                                    value={editRecipeQty}
                                    onChange={(e) => setEditRecipeQty(e.target.value)}
                                    onKeyDown={async (e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        await saveEdit(r, unitToUse);
                                      } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        setEditingRecipeId(null);
                                      }
                                    }}
                                    className="w-24 px-2.5 py-1.5 text-sm font-bold border border-gray-900 rounded-md bg-white focus:outline-none ring-1 ring-gray-900"
                                    autoFocus
                                  />
                                  <span className="text-xs font-bold text-gray-700 px-2 py-1 bg-gray-100 rounded border border-gray-200">
                                    {editRecipeUnit}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => saveEdit(r, unitToUse)}
                                    className="p-1.5 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md border border-emerald-300 transition-colors cursor-pointer"
                                    title="Save quantity"
                                  >
                                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                    </svg>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingRecipeId(null)}
                                    className="p-1.5 text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-md transition-colors cursor-pointer"
                                    title="Cancel"
                                  >
                                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-2">
                                  {activeSize && overrideOf(r) === null ? (
                                    <span className="px-3 py-1 text-sm font-semibold bg-gray-50 text-gray-600 border border-gray-200 rounded-lg">
                                      {baseQtyOf(r)} {unitToUse} <span className="text-[10px] font-bold uppercase ml-1 px-1.5 py-0.5 bg-gray-200 text-gray-600 rounded">Base</span>
                                    </span>
                                  ) : (
                                    <span className="px-3 py-1 text-sm font-bold bg-amber-50 text-amber-900 border border-amber-200/60 rounded-lg">
                                      {activeSize ? round3(overrideOf(r)) : r.quantity_used} {unitToUse}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingRecipeId(r.id);
                                      setEditRecipeQty(String(activeSize ? (overrideOf(r) ?? baseQtyOf(r)) : r.quantity_used));
                                      setEditRecipeUnit(unitToUse || '');
                                    }}
                                    className="p-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded transition-colors cursor-pointer"
                                    title="Edit quantity"
                                  >
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                    </svg>
                                  </button>
                                  {activeSize && (() => {
                                    const diff = round3((overrideOf(r) === null ? baseQtyOf(r) : round3(overrideOf(r))) - Number(r.quantity_used));
                                    const activeRank = getSizeVolumeRank(activeSize.name);
                                    const baseRank = rawBaseObj ? getSizeVolumeRank(rawBaseObj.name) : null;
                                    const invalidDecrease = diff < 0 && activeRank != null && baseRank != null && activeRank > baseRank;
                                    return (
                                      <span className={`text-[11px] font-semibold ${
                                        invalidDecrease
                                          ? 'text-red-700'
                                          : diff === 0
                                          ? 'text-gray-400'
                                          : 'text-emerald-700'
                                      }`}>
                                        {diff === 0 ? '(same as base)' : `(${diff > 0 ? '+' : ''}${diff} ${unitToUse} vs base)`}
                                      </span>
                                    );
                                  })()}
                                  {activeSize && overrideOf(r) !== null && (
                                    <button
                                      type="button"
                                      onClick={() => saveSizeValue(r, null)}
                                      className="text-[11px] font-bold text-gray-600 hover:text-gray-900 underline cursor-pointer bg-transparent border-none p-0"
                                      title="Clear custom size amount and use the Base amount"
                                    >
                                      Use Base
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              className="w-8 h-8 rounded-lg bg-white border border-gray-200 text-gray-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 transition-colors inline-flex items-center justify-center text-sm font-bold cursor-pointer"
                              onClick={() => onDeleteRecipeItem(r.id)}
                              title="Remove from recipe"
                            >
                              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-8 flex flex-col items-center justify-center text-gray-500 bg-gray-50 border border-gray-200 border-dashed rounded-xl mb-6">
                <p className="m-0 text-sm md:text-base font-medium">No recipe configured yet. Add ingredients below to track ingredient usage.</p>
              </div>
            )}

            <div className="bg-gray-50 border border-gray-200 rounded-xl p-5 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                <h4 className="m-0 text-xs md:text-sm font-bold text-gray-900 uppercase tracking-wider">Add Ingredient to Recipe</h4>
                <span className="text-xs text-gray-500">Pick an ingredient, enter qty, then hit Enter</span>
              </div>

              <form onSubmit={onAddRecipeItem} className="flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row gap-3 items-end">
                  <div className="flex flex-col gap-1.5 flex-[2] w-full">
                    <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Select Ingredient</label>
                    <SearchableIngredientSelect
                      ingredients={allIngredients}
                      value={newRecipeItem.ingredient_id}
                      filterExcludedIds={recipe.map(r => r.ingredient_id)}
                      autoFocusNextRef={quantityInputRef}
                      onChange={(id, ing) => {
                        const baseUnit = (ing?.unit || '').toUpperCase();
                        let preferredUnit = baseUnit;
                        if (baseUnit === 'L') preferredUnit = 'ML';
                        if (baseUnit === 'KG') preferredUnit = 'G';
                        setNewRecipeItem({
                          ...newRecipeItem,
                          ingredient_id: id,
                          input_unit: preferredUnit
                        });
                      }}
                      placeholder="Search recipe ingredient (e.g. Syrup, Tea, Cups)..."
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 flex-1 w-full sm:w-auto">
                    <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Base Qty</label>
                    <div className="flex gap-2">
                      <input
                        ref={quantityInputRef}
                        type="number"
                        step="any"
                        min="0.001"
                        max="100000"
                        placeholder="Qty"
                        className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                        value={newRecipeItem.quantity}
                        onChange={e => setNewRecipeItem({ ...newRecipeItem, quantity: e.target.value })}
                        required
                      />
                      {(() => {
                        const selectedIng = allIngredients.find(i => i.id === newRecipeItem.ingredient_id);
                        const baseUnit = (selectedIng?.unit || '').toUpperCase();

                        if (baseUnit === 'L') {
                          return (
                            <select
                              className="w-20 px-2 py-2 bg-gray-100 border border-gray-300 rounded-lg text-sm font-bold text-gray-900 focus:outline-none cursor-pointer"
                              value={newRecipeItem.input_unit || 'ML'}
                              onChange={e => setNewRecipeItem({ ...newRecipeItem, input_unit: e.target.value })}
                            >
                              <option value="ML">ML</option>
                              <option value="L">L</option>
                            </select>
                          );
                        } else if (baseUnit === 'KG') {
                          return (
                            <select
                              className="w-20 px-2 py-2 bg-gray-100 border border-gray-300 rounded-lg text-sm font-bold text-gray-900 focus:outline-none cursor-pointer"
                              value={newRecipeItem.input_unit || 'G'}
                              onChange={e => setNewRecipeItem({ ...newRecipeItem, input_unit: e.target.value })}
                            >
                              <option value="G">G</option>
                              <option value="KG">KG</option>
                            </select>
                          );
                        } else if (baseUnit) {
                          return <span className="flex items-center justify-center px-3 bg-gray-100 border border-gray-300 rounded-lg text-sm font-bold text-gray-900 uppercase shrink-0">{baseUnit}</span>;
                        }
                        return null;
                      })()}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm md:text-base font-bold hover:bg-black transition-colors shadow-sm h-[40px] w-full sm:w-auto cursor-pointer shrink-0"
                  >
                    Add to Recipe
                  </button>
                </div>

                {tabSizes.length > 0 && (
                  <details className="pt-2 border-t border-gray-200/70">
                    <summary className="text-[11px] font-bold text-gray-600 uppercase tracking-wider mb-1.5 cursor-pointer">
                      Different amounts per size (optional)
                    </summary>
                    <p className="m-0 mb-2 text-xs text-gray-500">Enter exact amounts per cup size, or leave blank to use the Base quantity.</p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                      {tabSizes.map((sz) => (
                        <div key={sz.name} className="flex flex-col gap-1">
                          <label className="text-[11px] font-semibold text-gray-600">{sz.name}</label>
                          <input
                            type="number"
                            step="any"
                            min="0.001"
                            max="100000"
                            placeholder={newRecipeItem.quantity || 'Same as base'}
                            value={newRecipeItem.size_quantities?.[sz.name] ?? ''}
                            onChange={(e) =>
                              setNewRecipeItem({
                                ...newRecipeItem,
                                size_quantities: {
                                  ...(newRecipeItem.size_quantities || {}),
                                  [sz.name]: e.target.value
                                }
                              })
                            }
                            className="px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-semibold focus:outline-none focus:border-gray-900"
                          />
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </form>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3 shrink-0">
          {dirty && <span className="text-xs font-bold text-amber-600 mr-auto">Unsaved changes</span>}
          <button
            type="button"
            disabled={dirty}
            title={lockTitle}
            className="px-6 py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm md:text-base font-bold uppercase tracking-wider hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white"
            onClick={guardedClose}
          >
            Cancel
          </button>
          {dirty && (
            <button
              type="button"
              onClick={handleReset}
              className="px-6 py-2.5 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg text-sm md:text-base font-bold uppercase tracking-wider hover:bg-amber-100 transition-colors cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            form="modify-product-form"
            type="submit"
            className="px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm md:text-base font-bold uppercase tracking-wider hover:bg-black hover:shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
    </>
  );
};

export default ModifyProductModal;
