import React, { useState, useMemo } from 'react';
import { INPUT_LIMITS, validateAmountInput } from '../../../../utils/validationUtils';
import { useEscapeGuard } from '../../../../components/shared/useEscapeGuard';
import UnsavedNotice from '../../../../components/shared/UnsavedNotice';

const CATEGORIES = ['All', 'Coffee & Tea', 'Dairy', 'Syrups & Powders', 'Packaging', 'Stocked Products'];

const classifyIngredient = (name) => {
  const upper = (name || '').toUpperCase();
  if (upper.includes('CUP') || upper.includes('STRAW') || upper.includes('LID') || upper.includes('NAPKIN') || upper.includes('CARRIER')) {
    return 'Packaging';
  }
  if (upper.includes('MILK') || upper.includes('CREAM') || upper.includes('YAKULT')) {
    return 'Dairy';
  }
  if (upper.includes('COFFEE') || upper.includes('BEANS') || upper.includes('BREW') || upper.includes('ESPRESSO') || upper.includes('TEA')) {
    return 'Coffee & Tea';
  }
  return 'Syrups & Powders';
};

const SupplierFormModal = ({
  isOpen,
  editingSupplier,
  ingredients,
  products = [],
  onClose,
  onSave
}) => {
  const [formData, setFormData] = useState(() => {
    if (editingSupplier) {
      // Map both supplier_ingredients (ing:<id>) and supplier_products (prod:<id>) into unified state.
      const itemsMap = {};
      (editingSupplier.supplier_ingredients || []).forEach((si) => {
        itemsMap[`ing:${si.ingredient_id}`] = {
          selected: true,
          itemType: 'ingredient',
          rawId: si.ingredient_id,
          price: si.default_price != null ? si.default_price : '',
          purchase_unit: si.default_purchase_unit || '',
          conversion_factor: si.default_conversion_factor != null ? si.default_conversion_factor : ''
        };
      });
      (editingSupplier.supplier_products || []).forEach((sp) => {
        itemsMap[`prod:${sp.product_id}`] = {
          selected: true,
          itemType: 'product',
          rawId: sp.product_id,
          price: sp.default_price != null ? sp.default_price : '',
          purchase_unit: sp.default_purchase_unit || '',
          conversion_factor: sp.default_conversion_factor != null ? sp.default_conversion_factor : ''
        };
      });

      return {
        name: editingSupplier.name || '',
        contact_person: editingSupplier.contact_person || '',
        contact_number: editingSupplier.contact_number || '',
        email: editingSupplier.email || '',
        address: editingSupplier.address || '',
        lead_time_days: editingSupplier.lead_time_days ?? 3,
        items: itemsMap
      };
    }

    return {
      name: '',
      contact_person: '',
      contact_number: '',
      email: '',
      address: '',
      lead_time_days: 3,
      items: {}
    };
  });

  // Modal is mounted fresh on each open, so the first formData is the baseline.
  const [initialJson] = useState(() => JSON.stringify(formData));
  const isDirty = JSON.stringify(formData) !== initialJson;
  const lockTitle = isDirty ? 'Save or reset your changes first' : undefined;
  const guardedClose = () => { if (!isDirty) onClose(); };
  const escWarn = useEscapeGuard({ active: Boolean(isOpen), dirty: isDirty, onClose });
  const handleReset = () => {
    setFormData(JSON.parse(initialJson));
    setValidationError('');
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCat, setSelectedCat] = useState('All');
  const [itemToAddId, setItemToAddId] = useState('');
  const [validationError, setValidationError] = useState('');

  const catalogEntries = useMemo(() => [
    ...ingredients.map((ing) => ({
      ...ing,
      key: `ing:${ing.id}`,
      rawId: ing.id,
      itemType: 'ingredient',
      category: classifyIngredient(ing.name)
    })),
    ...products.map((prod) => ({
      id: prod.id,
      key: `prod:${prod.id}`,
      rawId: prod.id,
      itemType: 'product',
      name: prod.name,
      unit: 'pcs',
      purchase_unit: String(prod.category || '').toUpperCase() === 'BREWED' ? 'Bottle' : 'Piece',
      conversion_factor: 1,
      cost_per_purchase_unit: Number(prod.estimated_cost) || 0,
      category: 'Stocked Products'
    }))
  ], [ingredients, products]);

  // Isolated catalog: display ONLY items this supplier currently offers.
  const offeredEntries = useMemo(() => {
    return catalogEntries.filter((entry) => {
      if (!formData.items[entry.key]?.selected) return false;
      if (selectedCat !== 'All' && entry.category !== selectedCat) return false;
      if (!searchQuery.trim()) return true;
      return entry.name.toLowerCase().includes(searchQuery.toLowerCase());
    });
  }, [catalogEntries, formData.items, selectedCat, searchQuery]);

  // Unassigned master inventory items available to add explicitly.
  const availableToAdd = useMemo(() => {
    return catalogEntries
      .filter((entry) => !formData.items[entry.key]?.selected)
      .filter((entry) => selectedCat === 'All' || entry.category === selectedCat)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [catalogEntries, formData.items, selectedCat]);

  const handleAddOfferedItem = (entryKey = itemToAddId) => {
    const entry = catalogEntries.find((i) => i.key === entryKey);
    if (!entry) return;
    setFormData((prev) => ({
      ...prev,
      items: {
        ...prev.items,
        [entry.key]: {
          selected: true,
          itemType: entry.itemType,
          rawId: entry.rawId,
          price: entry.cost_per_purchase_unit || 0,
          purchase_unit: entry.purchase_unit || 'Unit',
          conversion_factor: entry.conversion_factor || 1
        }
      }
    }));
    setItemToAddId('');
  };

  const handleRemoveOfferedItem = (entryKey) => {
    setFormData((prev) => {
      const next = { ...prev.items };
      delete next[entryKey];
      return { ...prev, items: next };
    });
  };

  const handleFieldChange = (entryKey, field, val) => {
    setFormData((prev) => ({
      ...prev,
      items: {
        ...prev.items,
        [entryKey]: {
          ...prev.items[entryKey],
          [field]: val
        }
      }
    }));
  };

  const selectedEntriesList = Object.entries(formData.items).filter(([, item]) => item?.selected);
  const selectedCount = selectedEntriesList.length;
  const selectedIngCount = selectedEntriesList.filter(([, item]) => item.itemType !== 'product').length;
  const selectedProdCount = selectedEntriesList.filter(([, item]) => item.itemType === 'product').length;

  const handleSubmit = (e) => {
    e.preventDefault();
    setValidationError('');

    const trimmedName = formData.name.trim();
    const trimmedContact = formData.contact_person.trim();
    const trimmedEmail = formData.email.trim();
    const trimmedAddress = formData.address.trim();

    if (!trimmedName || trimmedName.length > INPUT_LIMITS.NAME_MAX_LEN) {
      setValidationError(`Supplier name must be between 1 and ${INPUT_LIMITS.NAME_MAX_LEN} characters.`);
      return;
    }
    if (trimmedContact.length > 100) {
      setValidationError('Contact person must be 100 characters or less.');
      return;
    }
    if (trimmedEmail.length > 120) {
      setValidationError('Email address must be 120 characters or less.');
      return;
    }
    if (trimmedAddress.length > 250) {
      setValidationError('Address must be 250 characters or less.');
      return;
    }

    const ingredientItems = [];
    const productItems = [];

    for (const [entryKey, item] of selectedEntriesList) {
      const entry = catalogEntries.find((c) => c.key === entryKey);
      const itemName = entry?.name || 'item';
      const purchaseUnit = String(item.purchase_unit || entry?.purchase_unit || 'Unit').trim();

      if (!purchaseUnit || purchaseUnit.length > 40) {
        setValidationError(`Purchase unit for ${itemName} must be between 1 and 40 characters.`);
        return;
      }

      const rawFactor =
        item.conversion_factor === '' || item.conversion_factor === null || item.conversion_factor === undefined
          ? (entry?.conversion_factor ?? 1)
          : item.conversion_factor;
      const factorCheck = validateAmountInput(rawFactor, {
        label: `Conversion factor for ${itemName}`,
        min: INPUT_LIMITS.CONVERSION_FACTOR_MIN,
        max: INPUT_LIMITS.CONVERSION_FACTOR_MAX
      });
      if (!factorCheck.valid) {
        setValidationError(factorCheck.error);
        return;
      }

      const rawPrice =
        item.price === '' || item.price === null || item.price === undefined
          ? 0
          : item.price;
      const priceCheck = validateAmountInput(rawPrice, {
        label: `Price for ${itemName}`,
        min: 0,
        max: INPUT_LIMITS.PURCHASE_COST_MAX
      });
      if (!priceCheck.valid) {
        setValidationError(priceCheck.error);
        return;
      }

      const rowPayload = {
        default_price: priceCheck.numericValue,
        default_purchase_unit: purchaseUnit,
        default_conversion_factor: factorCheck.numericValue
      };
      if (item.itemType === 'product' || entry?.itemType === 'product') {
        productItems.push({ ...rowPayload, product_id: item.rawId || entry?.rawId });
      } else {
        ingredientItems.push({ ...rowPayload, ingredient_id: item.rawId || entry?.rawId });
      }
    }

    onSave({
      name: trimmedName,
      contact_person: trimmedContact,
      contact_number: formData.contact_number.trim(),
      email: trimmedEmail,
      address: trimmedAddress,
      lead_time_days: formData.lead_time_days === '' ? undefined : Number(formData.lead_time_days),
      ingredient_items: ingredientItems,
      ingredient_ids: ingredientItems.map((i) => i.ingredient_id),
      product_items: productItems,
      product_ids: productItems.map((p) => p.product_id)
    });
  };

  if (!isOpen) return null;

  return (
    <>
    <UnsavedNotice show={escWarn} />
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[9999] p-4 flex justify-center items-start pt-6 sm:pt-10 md:pt-14 pb-12 animate-[modalBackdropFadeIn_0.2s_ease-out]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) guardedClose();
      }}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-zinc-200 w-full max-w-4xl max-h-[92vh] overflow-hidden flex flex-col animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-zinc-950 text-white px-6 py-4 flex justify-between items-center shrink-0 border-b border-zinc-800">
          <div>
            <h2 className="m-0 text-lg font-bold tracking-tight">
              {editingSupplier ? `Edit Supplier: ${editingSupplier.name}` : 'Add New Supplier'}
            </h2>
            <p className="m-0 text-xs text-zinc-400 mt-0.5">
              Configure supplier profile and agreed raw material / product pricing
            </p>
          </div>
          <button
            type="button"
            className="text-zinc-400 hover:text-white transition-colors cursor-pointer text-xl leading-none p-1 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-zinc-400"
            onClick={onClose}
            disabled={isDirty}
            title={lockTitle}
           aria-label="Close"><svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg></button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col overflow-hidden min-h-0 flex-1">
          <div className="p-6 overflow-y-auto flex-1 flex flex-col gap-6">
            {validationError && (
              <div className="p-3.5 bg-red-50 text-red-700 border border-red-200 rounded-xl text-xs font-bold flex items-center justify-between">
                <span>{validationError}</span>
                <button
                  type="button"
                  onClick={() => setValidationError('')}
                  className="text-red-600 hover:text-red-900 font-bold uppercase cursor-pointer ml-3"
                >
                  Dismiss
                </button>
              </div>
            )}
            <div className="p-5 bg-zinc-50 border border-zinc-200 rounded-xl space-y-4">
              <div className="text-xs font-bold text-zinc-700 uppercase tracking-wider">
                Supplier Information
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider">
                    Supplier Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    placeholder="e.g. Metro Dairy Co."
                    className="px-3.5 py-2 border border-zinc-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider">
                    Contact Person
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    placeholder="e.g. Jane Smith"
                    className="px-3.5 py-2 border border-zinc-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                    value={formData.contact_person}
                    onChange={(e) => setFormData({ ...formData, contact_person: e.target.value })}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider">
                    Delivery lead time (days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    className="px-3.5 py-2 border border-zinc-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                    value={formData.lead_time_days}
                    onChange={(e) => setFormData({ ...formData, lead_time_days: e.target.value })}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider">
                    Contact Number
                  </label>
                  <input
                    type="tel"
                    placeholder="e.g. 0918-987-6543"
                    className="px-3.5 py-2 border border-zinc-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                    value={formData.contact_number}
                    onChange={(e) => setFormData({ ...formData, contact_number: e.target.value.replace(/[^0-9+\s-]/g, '') })}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider">
                    Email Address
                  </label>
                  <input
                    type="email"
                    maxLength={120}
                    placeholder="e.g. orders@supplier.ph"
                    className="px-3.5 py-2 border border-zinc-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-bold text-zinc-700 uppercase tracking-wider">
                  Office / Warehouse Address
                </label>
                <input
                  type="text"
                  maxLength={250}
                  placeholder="e.g. 45 Industrial Road, Pasig City"
                  className="px-3.5 py-2 border border-zinc-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-zinc-900"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div>
                  <div className="text-sm font-bold text-zinc-900 uppercase tracking-wider">
                    Supplier Catalog ({selectedCount} {selectedCount === 1 ? 'Item' : 'Items'} Offered)
                  </div>
                  <div className="text-xs text-zinc-500 mt-0.5">
                    Only items offered by this supplier are listed below. Add materials from master inventory as needed.
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center p-3 bg-zinc-50 border border-zinc-200 rounded-xl">
                <select
                  value={itemToAddId}
                  onChange={(e) => setItemToAddId(e.target.value)}
                  className="flex-1 px-3 py-2 border border-zinc-300 rounded-lg text-xs font-semibold bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900"
                >
                  <option value="">
                    {availableToAdd.length === 0
                      ? 'All inventory items in this filter are already in catalog'
                      : `Select an item from inventory to add (${availableToAdd.length} available)...`}
                  </option>
                  {availableToAdd.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.itemType === 'product' ? '[Product] ' : ''}{entry.name} ({entry.unit}) — {entry.category}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!itemToAddId}
                  onClick={() => handleAddOfferedItem()}
                  className="px-4 py-2 bg-zinc-900 hover:bg-black text-white rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                >
                  + Add to Catalog
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2 justify-between items-start sm:items-center">
                <div className="relative w-full sm:w-64">
                  <svg className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z" />
                  </svg>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter offered items..."
                    className="w-full pl-9 pr-3 py-1.5 border border-zinc-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-zinc-900 bg-white"
                  />
                </div>

                <div className="flex flex-wrap gap-1 items-center">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCat(cat)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
                        selectedCat === cat
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="border border-zinc-200 rounded-xl overflow-hidden divide-y divide-zinc-200 max-h-96 overflow-y-auto">
                {offeredEntries.length === 0 ? (
                  <div className="p-8 text-center text-xs font-medium text-zinc-500 bg-zinc-50/40">
                    {selectedCount === 0
                      ? 'No items in this supplier catalog yet. Select an item above to add it.'
                      : 'No offered items match the current search/category filter.'}
                  </div>
                ) : (
                  offeredEntries.map((entry) => {
                    const itemConfig = formData.items[entry.key];
                    const price = parseFloat(itemConfig?.price) || 0;
                    const factor = parseFloat(itemConfig?.conversion_factor) || parseFloat(entry.conversion_factor) || 1;
                    const costPerBase = factor > 0 ? price / factor : price;

                    return (
                      <div
                        key={entry.key}
                        className="p-3.5 bg-zinc-50/70 transition-colors"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            {entry.itemType === 'product' && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-zinc-200 text-zinc-800">
                                Product
                              </span>
                            )}
                            <span className="font-bold text-sm text-zinc-900">{entry.name}</span>
                            <span className="text-xs text-zinc-400">Base: {entry.unit}</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-bold text-zinc-500 uppercase">Unit:</span>
                              <input
                                type="text"
                                maxLength={40}
                                value={itemConfig.purchase_unit || ''}
                                onChange={(e) => handleFieldChange(entry.key, 'purchase_unit', e.target.value)}
                                placeholder={entry.itemType === 'product' ? 'e.g. Piece, Box' : 'e.g. 1 kg Bag'}
                                className="w-28 px-2 py-1 text-xs border border-zinc-300 rounded font-semibold bg-white focus:outline-none focus:ring-1 focus:ring-black"
                              />
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-bold text-zinc-500 uppercase">Yield ({entry.unit}):</span>
                              <input
                                type="number"
                                min={INPUT_LIMITS.CONVERSION_FACTOR_MIN}
                                max={INPUT_LIMITS.CONVERSION_FACTOR_MAX}
                                step="any"
                                value={itemConfig.conversion_factor || ''}
                                onChange={(e) => handleFieldChange(entry.key, 'conversion_factor', e.target.value)}
                                className="w-20 px-2 py-1 text-xs border border-zinc-300 rounded font-semibold bg-white focus:outline-none focus:ring-1 focus:ring-black font-mono"
                              />
                            </div>

                            {editingSupplier ? (
                              <div className="flex items-center gap-1.5" title="Prices can only be modified by the supplier through their portal">
                                <span className="text-[11px] font-bold text-zinc-500 uppercase">Price:</span>
                                <div className="px-2 py-1 bg-zinc-100 border border-zinc-200 rounded font-mono font-bold text-xs text-zinc-800 flex items-center gap-1">
                                  <span>₱{parseFloat(itemConfig.price || 0).toFixed(2)}</span>
                                  <span className="text-[10px] text-zinc-400 font-sans font-normal">(Supplier)</span>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] font-bold text-zinc-700">₱</span>
                                <input
                                  type="number"
                                  min="0"
                                  max="1000000"
                                  step="0.01"
                                  value={itemConfig.price || ''}
                                  onChange={(e) => handleFieldChange(entry.key, 'price', e.target.value)}
                                  placeholder="0.00"
                                  className="w-24 px-2 py-1 text-xs border border-zinc-300 rounded font-black bg-white focus:outline-none focus:ring-1 focus:ring-black font-mono text-zinc-950"
                                />
                              </div>
                            )}

                            <div className="text-[11px] font-mono text-zinc-500 whitespace-nowrap hidden lg:block">
                              = ₱{costPerBase.toFixed(3)}/{entry.unit}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleRemoveOfferedItem(entry.key)}
                              title={`Remove ${entry.name} from supplier catalog`}
                              aria-label={`Remove ${entry.name}`}
                              className="p-1 text-zinc-400 hover:text-rose-600 rounded transition-colors cursor-pointer bg-transparent border-none"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="px-6 py-4 border-t border-zinc-200 bg-zinc-50 flex justify-between items-center shrink-0">
            <span className="text-xs text-zinc-500 font-medium">
              {selectedIngCount} raw materials{selectedProdCount > 0 ? ` and ${selectedProdCount} products` : ''} will be linked to this supplier.
              {isDirty && <span className="ml-2 font-semibold text-amber-600">Unsaved changes</span>}
            </span>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={onClose}
                disabled={isDirty}
                title={lockTitle}
                className="px-5 py-2.5 bg-white border border-zinc-300 text-zinc-700 rounded-lg text-xs font-bold uppercase tracking-wider hover:bg-zinc-100 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white"
              >
                Cancel
              </button>
              {isDirty && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-5 py-2.5 bg-white border border-amber-400 text-amber-700 rounded-lg text-xs font-bold uppercase tracking-wider hover:bg-amber-50 transition-colors cursor-pointer"
                >
                  Reset
                </button>
              )}
              <button
                type="submit"
                className="px-5 py-2.5 bg-zinc-900 text-white rounded-lg text-xs font-bold uppercase tracking-wider hover:bg-black transition-colors shadow-sm cursor-pointer"
              >
                {editingSupplier ? 'Save Changes' : 'Create Supplier'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
    </>
  );
};

export default SupplierFormModal;
