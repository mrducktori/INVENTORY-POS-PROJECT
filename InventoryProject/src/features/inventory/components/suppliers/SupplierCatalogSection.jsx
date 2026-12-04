import React, { useState, useEffect, useMemo } from 'react';
import {
  getSupplierOwnCatalog,
  updateSupplierOwnCatalog,
  addSupplierCatalogItem,
  removeSupplierCatalogItem,
  cancelMaterialRequest,
  getMaterialSuggestions
} from '../../../../api/purchasingApi';
import Pagination from '../../../../components/shared/Pagination';
import { TableSkeleton } from '../../../../components/shared/SkeletonLoader';
import SearchableIngredientSelect from '../../../../components/shared/SearchableIngredientSelect';
import { INPUT_LIMITS, validateAmountInput } from '../../../../utils/validationUtils';

const RAW_MATERIAL_CATEGORIES = [
  'COFFEE & TEA BASES',
  'DAIRY & CREAMERS',
  'SWEETENERS & SYRUPS',
  'FLAVORING POWDERS',
  'SINKERS & TOPPINGS',
  'BEVERAGE ENHANCERS',
  'PACKAGING & SUPPLIES'
];

const COMMON_PURCHASE_UNITS = [
  'Bag', 'Box', 'Bottle', 'Can', 'Pack', 'Pouch', 'Carton', 'Sack', 'Tub', 'Roll', 'Piece', 'Kg', 'Liter'
];

export default function SupplierCatalogSection({ onDirtyChange }) {
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'EDITED' | 'SAVED'
  const [sortOption, setSortOption] = useState('NAME_ASC'); // 'NAME_ASC' | 'NAME_DESC' | 'PRICE_ASC' | 'PRICE_DESC' | 'EDITED_FIRST'
  
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  
  // Track edited values: { [entryKey]: { price, purchase_unit } }
  const [edits, setEdits] = useState({});
  const [showAddForm, setShowAddForm] = useState(false);
  const [addMode, setAddMode] = useState('EXISTING'); // 'EXISTING' | 'NEW'
  const [addingItem, setAddingItem] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);
  const [removingId, setRemovingId] = useState(null);
  const [newItemForm, setNewItemForm] = useState({
    item_key: '',
    default_purchase_unit: '',
    default_price: '',
    new_name: '',
    new_brand: '',
    new_category: RAW_MATERIAL_CATEGORIES[0],
    new_unit: 'G',
    new_conversion_factor: '1000'
  });

  const loadCatalog = async () => {
    try {
      setLoading(true);
      setError('');
      const data = await getSupplierOwnCatalog();
      setCatalog(data);
      setEdits({});
    } catch (err) {
      setError(err.message || 'Failed to load supplier catalog');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  const handleSearchChange = (val) => {
    setSearchTerm(val);
    setCurrentPage(1);
  };

  const handleCategoryChange = (val) => {
    setSelectedCategory(val);
    setCurrentPage(1);
  };

  const handleClearAllFilters = () => {
    setSearchTerm('');
    setSelectedCategory('ALL');
    setStatusFilter('ALL');
    setSortOption('NAME_ASC');
    setCurrentPage(1);
  };

  const isFiltered = Boolean(
    searchTerm.trim() ||
    selectedCategory !== 'ALL' ||
    statusFilter !== 'ALL' ||
    sortOption !== 'NAME_ASC'
  );

  const items = useMemo(() => {
    const ingItems = (catalog?.supplier_ingredients || []).map((row) => ({
      ...row,
      itemType: 'ingredient',
      rawId: row.ingredient_id || row.ingredients?.id,
      entryKey: `ing:${row.ingredient_id || row.ingredients?.id}`,
      meta: row.ingredients || {}
    }));
    const prodItems = (catalog?.supplier_products || []).map((row) => ({
      ...row,
      itemType: 'product',
      rawId: row.product_id || row.products?.id,
      entryKey: `prod:${row.product_id || row.products?.id}`,
      meta: {
        id: row.products?.id,
        name: row.products?.name || 'Product',
        unit: 'pcs',
        category: row.products?.category ? `PRODUCT • ${row.products.category}` : 'STOCKED PRODUCTS'
      }
    }));
    return [...ingItems, ...prodItems];
  }, [catalog]);

  // Show both store raw materials and stock-tracked products available to add.
  const availableStoreItems = useMemo(() => {
    const ings = (catalog?.available_ingredients || []).map((i) => ({
      ...i,
      id: `ing:${i.id}`,
      rawId: i.id,
      itemType: 'ingredient',
      name: i.brand ? `${i.name} (${i.brand})` : i.name
    }));
    const prods = (catalog?.available_products || []).map((p) => ({
      ...p,
      id: `prod:${p.id}`,
      rawId: p.id,
      itemType: 'product',
      category: 'Stocked Products',
      unit: 'pcs',
      purchase_unit: String(p.category || '').toUpperCase() === 'BREWED' ? 'Bottle' : 'Piece',
      name: p.name
    }));
    return [
      ...ings.sort((a, b) => a.name.localeCompare(b.name)),
      ...prods.sort((a, b) => a.name.localeCompare(b.name))
    ];
  }, [catalog]);

  // Close matches from the store catalog while typing a new product (never the full list).
  const [suggestions, setSuggestions] = useState([]);
  useEffect(() => {
    if (!showAddForm || addMode !== 'NEW' || newItemForm.new_name.trim().length < 2) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await getMaterialSuggestions(newItemForm.new_name.trim(), newItemForm.new_brand.trim());
        if (!cancelled) setSuggestions(found);
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [showAddForm, addMode, newItemForm.new_name, newItemForm.new_brand]);
  const suggestionList = addMode === 'NEW' && newItemForm.new_name.trim().length >= 2 ? suggestions : [];
  const pickSuggestion = (s) => {
    setAddMode('EXISTING');
    handleSelectExistingToAdd(`ing:${s.id}`);
  };

  const resetAddForm = () => {
    setNewItemForm({
      item_key: '',
      default_purchase_unit: '',
      default_price: '',
      new_name: '',
      new_brand: '',
      new_category: RAW_MATERIAL_CATEGORIES[0],
      new_unit: 'G',
      new_conversion_factor: '1000'
    });
  };

  const handleSelectExistingToAdd = (itemKey) => {
    const matched = availableStoreItems.find((i) => String(i.id) === String(itemKey));
    setNewItemForm((prev) => ({
      ...prev,
      item_key: itemKey,
      default_purchase_unit: matched?.purchase_unit || matched?.unit || prev.default_purchase_unit || 'Pack'
    }));
  };

  const handleAddCatalogItem = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const priceCheck = validateAmountInput(newItemForm.default_price === '' ? 0 : newItemForm.default_price, {
      label: 'Agreed price',
      min: 0,
      max: INPUT_LIMITS.PURCHASE_COST_MAX
    });
    if (!priceCheck.valid) {
      setError(priceCheck.error);
      return;
    }

    const cleanUnit = String(newItemForm.default_purchase_unit || '').trim();
    if (!cleanUnit || cleanUnit.length > 40) {
      setError('Purchase unit must be between 1 and 40 characters.');
      return;
    }
    if (!/[A-Za-z]/.test(cleanUnit)) {
      setError('Purchase unit must be a unit name such as "Bag" or "1 kg Pack", not just a number.');
      return;
    }

    let payload;
    if (addMode === 'EXISTING') {
      if (!newItemForm.item_key) {
        setError('Please select a store item to add to your catalog.');
        return;
      }
      const isProduct = String(newItemForm.item_key).startsWith('prod:');
      const rawId = String(newItemForm.item_key).replace(/^(ing|prod):/, '');
      payload = {
        ...(isProduct ? { product_id: rawId } : { ingredient_id: rawId }),
        default_purchase_unit: cleanUnit,
        default_price: priceCheck.numericValue
      };
    } else {
      const cleanName = String(newItemForm.new_name || '').trim();
      if (cleanName.length < 2 || cleanName.length > 100) {
        setError('New product name must be between 2 and 100 characters.');
        return;
      }
      const convCheck = validateAmountInput(newItemForm.new_conversion_factor, {
        label: 'Yield / conversion factor',
        min: 0.0001,
        max: 1000000,
        allowZero: false
      });
      if (!convCheck.valid) {
        setError(convCheck.error);
        return;
      }
      payload = {
        default_purchase_unit: cleanUnit,
        default_price: priceCheck.numericValue,
        new_ingredient: {
          name: cleanName,
          brand: String(newItemForm.new_brand || '').trim(),
          category: newItemForm.new_category,
          unit: newItemForm.new_unit,
          purchase_unit: cleanUnit,
          conversion_factor: convCheck.numericValue
        }
      };
    }

    try {
      setAddingItem(true);
      const res = await addSupplierCatalogItem(payload);
      const addedName = res?.added_item?.ingredient_name || res?.request?.name || 'item';
      setSuccessMsg(res?.pending
        ? `"${addedName}" was sent to the shop for approval. It joins your catalog once approved.`
        : `Added "${addedName}" to your catalog. The shop has been notified.`);
      resetAddForm();
      setShowAddForm(false);
      await loadCatalog();
      setTimeout(() => setSuccessMsg(''), 6000);
    } catch (err) {
      setError(err.message || 'Failed to add item to your catalog.');
    } finally {
      setAddingItem(false);
    }
  };

  const handleRemoveCatalogItem = async (entryKey, rawId, itemType, itemName) => {
    setError('');
    setSuccessMsg('');
    try {
      setRemovingId(entryKey);
      await removeSupplierCatalogItem(rawId, itemType);
      setConfirmRemoveId(null);
      setEdits((prev) => {
        if (!prev[entryKey]) return prev;
        const next = { ...prev };
        delete next[entryKey];
        return next;
      });
      setSuccessMsg(`Removed "${itemName}" from your catalog. The shop has been notified.`);
      await loadCatalog();
      setTimeout(() => setSuccessMsg(''), 6000);
    } catch (err) {
      setError(err.message || 'Failed to remove item from your catalog.');
    } finally {
      setRemovingId(null);
    }
  };

  const handleCancelRequest = async (id) => {
    setError('');
    try {
      await cancelMaterialRequest(id);
      await loadCatalog();
    } catch (err) {
      setError(err.message || 'Could not remove that request.');
    }
  };

  const categoryCounts = useMemo(() => {
    const counts = { ALL: items.length };
    items.forEach(row => {
      const cat = (row.meta?.category || 'GENERAL').toUpperCase();
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return counts;
  }, [items]);

  const availableCategories = useMemo(() => {
    const set = new Set();
    items.forEach(row => {
      set.add((row.meta?.category || 'GENERAL').toUpperCase());
    });
    const list = RAW_MATERIAL_CATEGORIES.filter(c => set.has(c));
    set.forEach(c => {
      if (!list.includes(c)) list.push(c);
    });
    return list;
  }, [items]);

  const statusCounts = useMemo(() => {
    let edited = 0;
    items.forEach(row => {
      const editData = edits[row.entryKey];
      if (editData && (editData.price !== undefined || editData.purchase_unit !== undefined)) {
        edited++;
      }
    });
    return {
      all: items.length,
      edited,
      saved: items.length - edited
    };
  }, [items, edits]);

  const handlePriceChange = (ingredientId, value) => {
    setEdits(prev => ({
      ...prev,
      [ingredientId]: {
        ...(prev[ingredientId] || {}),
        price: value
      }
    }));
  };

  const handleUnitChange = (ingredientId, value) => {
    setEdits(prev => ({
      ...prev,
      [ingredientId]: {
        ...(prev[ingredientId] || {}),
        purchase_unit: value
      }
    }));
  };

  const handleReset = () => {
    setEdits({});
    setSuccessMsg('');
  };

  const dirtyCount = Object.keys(edits).length;

  // Lets the page disable its Refresh button while there are unsaved edits.
  useEffect(() => {
    onDirtyChange?.(dirtyCount);
    return () => onDirtyChange?.(0);
  }, [dirtyCount, onDirtyChange]);

  const handleSaveAll = async () => {
    if (dirtyCount === 0) return;

    const payload = [];
    for (const [entryKey, change] of Object.entries(edits)) {
      const original = items.find(i => i.entryKey === entryKey);
      const itemName = original?.meta?.name || 'item';

      const finalUnit = String(
        change.purchase_unit !== undefined ? change.purchase_unit : (original?.default_purchase_unit || '')
      ).trim();
      if (!finalUnit || finalUnit.length > 40) {
        setError(`Purchase unit for ${itemName} must be between 1 and 40 characters.`);
        return;
      }

      const rawPrice = change.price !== undefined ? change.price : original?.default_price;
      const priceCheck = validateAmountInput(rawPrice, {
        label: `Price for ${itemName}`,
        min: 0,
        max: INPUT_LIMITS.PURCHASE_COST_MAX
      });
      if (!priceCheck.valid) {
        setError(priceCheck.error);
        return;
      }

      payload.push({
        ...(original?.itemType === 'product' ? { product_id: original.rawId } : { ingredient_id: original?.rawId || entryKey.replace(/^ing:/, '') }),
        default_price: priceCheck.numericValue,
        default_purchase_unit: finalUnit
      });
    }

    try {
      setSaving(true);
      setError('');
      setSuccessMsg('');

      await updateSupplierOwnCatalog(payload);
      setSuccessMsg(`Successfully updated pricing for ${payload.length} item${payload.length > 1 ? 's' : ''}.`);
      setEdits({});
      await loadCatalog();
      setTimeout(() => setSuccessMsg(''), 6000);
    } catch (err) {
      setError(err.message || 'Failed to save price updates');
    } finally {
      setSaving(false);
    }
  };

  const filteredItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    const result = items.filter(row => {
      const meta = row.meta || {};
      const name = (meta.name || '').toLowerCase();
      const cat = (meta.category || 'GENERAL').toUpperCase();
      const editData = edits[row.entryKey];
      const isModified = editData && (
        editData.price !== undefined ||
        editData.purchase_unit !== undefined
      );

      const matchesSearch = !term ||
        name.includes(term) ||
        cat.toLowerCase().includes(term) ||
        String(row.default_purchase_unit || '').toLowerCase().includes(term);

      const matchesCategory = selectedCategory === 'ALL' || cat === selectedCategory;

      let matchesStatus = true;
      if (statusFilter === 'EDITED') {
        matchesStatus = Boolean(isModified);
      } else if (statusFilter === 'SAVED') {
        matchesStatus = !isModified;
      }

      return matchesSearch && matchesCategory && matchesStatus;
    });

    return [...result].sort((a, b) => {
      const aMeta = a.meta || {};
      const bMeta = b.meta || {};
      const aEdit = edits[a.entryKey];
      const bEdit = edits[b.entryKey];
      const aModified = Boolean(aEdit && (aEdit.price !== undefined || aEdit.purchase_unit !== undefined));
      const bModified = Boolean(bEdit && (bEdit.price !== undefined || bEdit.purchase_unit !== undefined));

      const aPrice = aEdit?.price !== undefined ? parseFloat(aEdit.price) : (parseFloat(a.default_price) || 0);
      const bPrice = bEdit?.price !== undefined ? parseFloat(bEdit.price) : (parseFloat(b.default_price) || 0);

      if (sortOption === 'EDITED_FIRST') {
        if (aModified !== bModified) return bModified ? 1 : -1;
      } else if (sortOption === 'PRICE_ASC') {
        if (aPrice !== bPrice) return aPrice - bPrice;
      } else if (sortOption === 'PRICE_DESC') {
        if (aPrice !== bPrice) return bPrice - aPrice;
      } else if (sortOption === 'NAME_DESC') {
        return (bMeta.name || '').localeCompare(aMeta.name || '');
      }

      return (aMeta.name || '').localeCompare(bMeta.name || '');
    });
  }, [items, searchTerm, selectedCategory, statusFilter, sortOption, edits]);

  const totalPages = Math.ceil(filteredItems.length / itemsPerPage) || 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginatedItems = useMemo(() => {
    const start = (safePage - 1) * itemsPerPage;
    return filteredItems.slice(start, start + itemsPerPage);
  }, [filteredItems, safePage, itemsPerPage]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-xs">
        <TableSkeleton rows={6} cols={5} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {catalog && (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <div className="flex items-center gap-3">
              <span className="px-2.5 py-1 bg-zinc-900 text-white rounded text-xs font-bold uppercase tracking-wider">
                Supplier Profile
              </span>
              <h2 className="text-xl font-black text-gray-900 tracking-tight m-0">{catalog.name}</h2>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-gray-600 font-medium">
              {catalog.contact_person && (
                <span>Contact: <strong className="text-gray-900">{catalog.contact_person}</strong></span>
              )}
              {catalog.contact_number && (
                <span>Phone: <strong className="text-gray-900">{catalog.contact_number}</strong></span>
              )}
              {catalog.email && (
                <span>Email: <strong className="text-gray-900">{catalog.email}</strong></span>
              )}
              {catalog.address && (
                <span>Address: <strong className="text-gray-900">{catalog.address}</strong></span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-center">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-500">Items Supplied</span>
              <span className="text-lg font-black text-gray-900">{items.length}</span>
            </div>
            {dirtyCount > 0 && (
              <div className="px-4 py-2 bg-amber-50 border border-amber-200 rounded-xl text-center">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-amber-700">Modified</span>
                <span className="text-lg font-black text-amber-900">{dirtyCount}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="feedback-pop p-4 rounded-xl text-sm font-semibold bg-red-50 text-red-800 border border-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError('')} className="text-red-600 hover:text-red-900 font-bold text-xs uppercase cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {successMsg && (
        <div role="status" className="feedback-pop p-4 rounded-xl text-sm font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center justify-between">
          <span>{successMsg}</span>
          <button onClick={() => setSuccessMsg('')} className="text-emerald-600 hover:text-emerald-900 font-bold text-xs uppercase cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {(catalog?.material_requests || []).length > 0 && (
        <div className="bg-white border border-amber-200 rounded-2xl p-4 shadow-xs space-y-2">
          <h3 className="m-0 text-xs font-extrabold text-zinc-900 uppercase tracking-wider">Your new product requests</h3>
          {catalog.material_requests.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <span className="font-bold text-zinc-900">{r.name}{r.brand ? ` (${r.brand})` : ''}</span>
                <span className="text-zinc-500"> · {r.purchase_unit} · ₱{Number(r.price || 0).toLocaleString()}</span>
                {r.status === 'REJECTED' && r.reject_reason && <div className="text-xs text-rose-700">Reason: {r.reject_reason}</div>}
              </div>
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold uppercase ${r.status === 'REJECTED' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}`}>
                  {r.status === 'REJECTED' ? 'Rejected' : 'Waiting for approval'}
                </span>
                <button type="button" onClick={() => handleCancelRequest(r.id)} className="text-xs font-bold text-zinc-600 hover:text-zinc-900 underline cursor-pointer bg-transparent border-none">
                  {r.status === 'REJECTED' ? 'Dismiss' : 'Withdraw'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl p-5 shadow-xs flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
            <div className="relative flex-1 max-w-md">
              <svg className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                placeholder="Search supplied material or unit..."
                value={searchTerm}
                onChange={(e) => handleSearchChange(e.target.value)}
                className="w-full pl-9 pr-8 py-2 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-zinc-900 focus:outline-none transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 p-0.5 cursor-pointer"
                  title="Clear search"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <select
                value={sortOption}
                onChange={(e) => {
                  setSortOption(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-zinc-900 focus:outline-none cursor-pointer"
              >
                <option value="NAME_ASC">Sort: Name (A to Z)</option>
                <option value="NAME_DESC">Sort: Name (Z to A)</option>
                <option value="PRICE_ASC">Sort: Price (Low to High)</option>
                <option value="PRICE_DESC">Sort: Price (High to Low)</option>
                <option value="EDITED_FIRST">Sort: Edited First</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 justify-between lg:justify-end">
            <div className="inline-flex p-1 bg-zinc-100 rounded-xl border border-zinc-200/80 gap-1 text-xs">
              {[
                { id: 'ALL', label: 'All', count: statusCounts.all },
                { id: 'EDITED', label: 'Edited', count: statusCounts.edited, isAlert: statusCounts.edited > 0 },
                { id: 'SAVED', label: 'Saved', count: statusCounts.saved },
              ].map((s) => {
                const isActive = statusFilter === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setStatusFilter(s.id);
                      setCurrentPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5 ${
                      isActive
                        ? s.isAlert
                          ? 'bg-amber-500 text-white shadow-2xs'
                          : 'bg-zinc-900 text-white shadow-2xs'
                        : s.isAlert
                          ? 'text-amber-800 hover:bg-amber-50 font-black'
                          : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    <span>{s.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : s.isAlert
                            ? 'bg-amber-200 text-amber-900'
                            : 'bg-zinc-200 text-zinc-700'
                      }`}
                    >
                      {s.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {dirtyCount > 0 && (
              <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                Unsaved changes ({dirtyCount})
              </span>
            )}

            {dirtyCount > 0 && (
              <button
                type="button"
                onClick={handleReset}
                disabled={saving}
                className="px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors cursor-pointer"
              >
                Reset
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setError('');
                setShowAddForm((v) => !v);
              }}
              className="px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-xl bg-white hover:bg-zinc-100 text-zinc-900 border border-zinc-300 transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              <span>{showAddForm ? 'Close Add Form' : 'Add Product'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveAll}
              disabled={dirtyCount === 0 || saving}
              className={`px-4 py-2 text-xs font-bold uppercase tracking-wider rounded-xl transition-all flex items-center gap-2 cursor-pointer ${
                dirtyCount > 0 && !saving
                  ? 'bg-zinc-900 text-white hover:bg-black shadow-xs'
                  : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'
              }`}
            >
              {saving ? (
                <>
                  <svg className="animate-spin h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                  </svg>
                  Saving...
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                  </svg>
                  Save Price Updates {dirtyCount > 0 ? `(${dirtyCount})` : ''}
                </>
              )}
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-gray-100 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleCategoryChange('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider border transition-colors cursor-pointer flex items-center gap-1.5 ${
              selectedCategory === 'ALL'
                ? 'bg-zinc-900 text-white border-zinc-900 shadow-2xs'
                : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400 hover:text-zinc-900'
            }`}
          >
            <span>All Categories</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
              selectedCategory === 'ALL' ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-100 text-zinc-600'
            }`}>
              {items.length}
            </span>
          </button>

          {availableCategories.map((cat) => {
            const count = categoryCounts[cat] || 0;
            const isSelected = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => handleCategoryChange(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider border transition-colors cursor-pointer flex items-center gap-1.5 ${
                  isSelected
                    ? 'bg-zinc-900 text-white border-zinc-900 shadow-2xs'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400 hover:text-zinc-900'
                }`}
              >
                <span>{cat}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                  isSelected ? 'bg-zinc-800 text-zinc-300' : 'bg-zinc-100 text-zinc-600'
                }`}>
                  {count}
                </span>
              </button>
            );
          })}

          {isFiltered && (
            <button
              type="button"
              onClick={handleClearAllFilters}
              className="ml-auto text-xs font-bold text-red-600 hover:text-red-800 hover:underline px-2 py-1 cursor-pointer transition-colors"
            >
              Clear all filters
            </button>
          )}
        </div>
      </div>

      {showAddForm && (
        <form onSubmit={handleAddCatalogItem} className="bg-white border border-zinc-300 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-3">
            <div>
              <h3 className="m-0 text-sm font-extrabold text-zinc-900 uppercase tracking-wider">Add Product to Supply Catalog</h3>
              <p className="m-0 text-xs text-zinc-500 mt-0.5">
                Pick a material the shop already tracks, or suggest a new product you sell (the shop must approve it first).
              </p>
            </div>
            <div className="inline-flex p-1 bg-zinc-100 rounded-xl border border-zinc-200 gap-1 text-xs">
              <button
                type="button"
                onClick={() => setAddMode('EXISTING')}
                className={`px-3 py-1 rounded-lg font-bold cursor-pointer border-none ${
                  addMode === 'EXISTING' ? 'bg-zinc-900 text-white' : 'bg-transparent text-zinc-600 hover:text-zinc-900'
                }`}
              >
                Store Catalog ({availableStoreItems.length})
              </button>
              <button
                type="button"
                onClick={() => setAddMode('NEW')}
                className={`px-3 py-1 rounded-lg font-bold cursor-pointer border-none ${
                  addMode === 'NEW' ? 'bg-zinc-900 text-white' : 'bg-transparent text-zinc-600 hover:text-zinc-900'
                }`}
              >
                New Product
              </button>
            </div>
          </div>

          {addMode === 'EXISTING' ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Store Material or Product *</label>
                <SearchableIngredientSelect
                  ingredients={availableStoreItems}
                  value={newItemForm.item_key}
                  onChange={handleSelectExistingToAdd}
                  placeholder={availableStoreItems.length > 0 ? 'Select material or product to supply...' : 'All store items already in catalog'}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Purchase / Pack Unit *</label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="e.g. 1L Carton, Bag"
                  value={newItemForm.default_purchase_unit}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, default_purchase_unit: e.target.value }))}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  required
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Selling Price (₱) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1000000"
                  placeholder="0.00"
                  value={newItemForm.default_price}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, default_price: e.target.value }))}
                  className="px-3 py-2 text-xs font-bold font-mono bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  required
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Product Name *</label>
                <input
                  type="text"
                  maxLength={100}
                  placeholder="e.g. Matcha Ceremonial Grade"
                  value={newItemForm.new_name}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, new_name: e.target.value }))}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  required
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Brand (optional)</label>
                <input
                  type="text"
                  maxLength={60}
                  placeholder="e.g. Alaska"
                  value={newItemForm.new_brand}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, new_brand: e.target.value }))}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Category *</label>
                <select
                  value={newItemForm.new_category}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, new_category: e.target.value }))}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 rounded-lg cursor-pointer"
                >
                  {RAW_MATERIAL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Purchase Unit *</label>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="e.g. 1 kg Pack"
                  value={newItemForm.default_purchase_unit}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, default_purchase_unit: e.target.value }))}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  required
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Base Stock Unit *</label>
                <select
                  value={newItemForm.new_unit}
                  onChange={(e) => {
                    const nextUnit = e.target.value;
                    const defaultConv = nextUnit === 'G' || nextUnit === 'ML' ? '1000' : '1';
                    setNewItemForm((p) => ({ ...p, new_unit: nextUnit, new_conversion_factor: defaultConv }));
                  }}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-gray-300 rounded-lg cursor-pointer"
                >
                  {['G', 'ML', 'KG', 'L', 'PIECE'].map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Yield per Pack ({newItemForm.new_unit}) *</label>
                <input
                  type="number"
                  step="any"
                  min="0.0001"
                  max="1000000"
                  value={newItemForm.new_conversion_factor}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, new_conversion_factor: e.target.value }))}
                  className="px-3 py-2 text-xs font-bold font-mono bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  required
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-zinc-600 uppercase">Selling Price (₱) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1000000"
                  placeholder="0.00"
                  value={newItemForm.default_price}
                  onChange={(e) => setNewItemForm((p) => ({ ...p, default_price: e.target.value }))}
                  className="px-3 py-2 text-xs font-bold font-mono bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  required
                />
              </div>
              {suggestionList.length > 0 && (
                <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1.5">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900">Already in the store catalog?</div>
                  {suggestionList.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-zinc-900">
                        {s.name}{s.brand ? ` (${s.brand})` : ''}
                        <span className="text-zinc-500"> · {s.category} · {s.unit} · {s.match === 'exact' ? 'same item' : s.match === 'same_name' ? 'same name, different brand' : 'similar name'}</span>
                      </span>
                      {s.in_catalog ? (
                        <span className="font-bold text-zinc-500">Already in your catalog</span>
                      ) : (
                        <button type="button" onClick={() => pickSuggestion(s)} className="px-2.5 py-1 rounded-lg bg-zinc-900 text-white font-bold border-none cursor-pointer">
                          Add this instead
                        </button>
                      )}
                    </div>
                  ))}
                  {suggestionList.some((s) => s.match === 'same_name') && (
                    <div className="text-[11px] text-amber-900">Selling a different brand? Fill in the Brand field so yours is requested as its own item.</div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                resetAddForm();
              }}
              className="px-4 py-2 text-xs font-bold text-zinc-700 bg-white border border-zinc-300 rounded-xl hover:bg-zinc-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={addingItem}
              className="px-5 py-2 text-xs font-bold uppercase tracking-wider text-white bg-zinc-900 hover:bg-black rounded-xl border-none cursor-pointer disabled:opacity-50"
            >
              {addingItem ? 'Adding...' : 'Add to Catalog'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/80 border-b border-gray-200 text-[11px] font-black uppercase tracking-wider text-gray-500">
                <th
                  className="py-3 px-4 cursor-pointer select-none hover:text-gray-900 transition-colors"
                  onClick={() => {
                    setSortOption(prev => prev === 'NAME_ASC' ? 'NAME_DESC' : 'NAME_ASC');
                    setCurrentPage(1);
                  }}
                  title="Click to sort by material name"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Catalog Item</span>
                    {sortOption === 'NAME_ASC' && (
                      <svg className="w-3.5 h-3.5 text-zinc-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                    )}
                    {sortOption === 'NAME_DESC' && (
                      <svg className="w-3.5 h-3.5 text-zinc-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                    )}
                  </div>
                </th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Packaging / Purchase Unit</th>
                <th className="py-3 px-4">Yield (Base Units)</th>
                <th
                  className="py-3 px-4 cursor-pointer select-none hover:text-gray-900 transition-colors"
                  onClick={() => {
                    setSortOption(prev => prev === 'PRICE_ASC' ? 'PRICE_DESC' : 'PRICE_ASC');
                    setCurrentPage(1);
                  }}
                  title="Click to sort by price"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Agreed Price (₱)</span>
                    {sortOption === 'PRICE_ASC' && (
                      <svg className="w-3.5 h-3.5 text-zinc-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
                    )}
                    {sortOption === 'PRICE_DESC' && (
                      <svg className="w-3.5 h-3.5 text-zinc-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                    )}
                  </div>
                </th>
                <th className="py-3 px-4 text-right">Cost Per Base Unit</th>
                <th
                  className="py-3 px-4 text-center cursor-pointer select-none hover:text-gray-900 transition-colors"
                  onClick={() => {
                    setSortOption(prev => prev === 'EDITED_FIRST' ? 'NAME_ASC' : 'EDITED_FIRST');
                    setCurrentPage(1);
                  }}
                  title="Click to toggle edited items first"
                >
                  <div className="flex items-center justify-center gap-1">
                    <span>Status</span>
                    {sortOption === 'EDITED_FIRST' && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    )}
                  </div>
                </th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs font-medium">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan="8" className="py-12 text-center text-gray-400 font-semibold">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <span>No materials found matching your filters.</span>
                      {isFiltered && (
                        <button
                          type="button"
                          onClick={handleClearAllFilters}
                          className="px-3 py-1.5 text-xs font-bold text-zinc-900 bg-zinc-100 hover:bg-zinc-200 rounded-lg transition-colors cursor-pointer mt-1"
                        >
                          Reset Filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedItems.map(row => {
                  const meta = row.meta || {};
                  const entryKey = row.entryKey;
                  const editData = edits[entryKey] || {};
                  const isModified = editData.price !== undefined || editData.purchase_unit !== undefined;

                  const currentPrice = editData.price !== undefined ? editData.price : (row.default_price || 0);
                  const currentUnit = editData.purchase_unit !== undefined ? editData.purchase_unit : (row.default_purchase_unit || 'Unit');
                  const currentConversion = row.default_conversion_factor || 1;

                  const numericPrice = parseFloat(currentPrice) || 0;
                  const numericConversion = parseFloat(currentConversion) || 1;
                  const effectiveBaseCost = numericConversion > 0 ? (numericPrice / numericConversion) : 0;

                  return (
                    <tr 
                      key={entryKey} 
                      className={`hover:bg-gray-50/60 transition-colors ${isModified ? 'bg-amber-50/40' : ''}`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {row.itemType === 'product' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-zinc-200 text-zinc-800">
                              Product
                            </span>
                          )}
                          <span className="font-bold text-gray-900 text-sm">{meta.name || 'Unnamed Item'}</span>
                          {meta.brand ? <span className="text-[11px] font-semibold text-gray-500">({meta.brand})</span> : null}
                        </div>
                        <div className="text-[11px] text-gray-400 font-medium">Base stock unit: {meta.unit || 'unit'}</div>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-zinc-100 text-zinc-700 border border-zinc-200">
                          {meta.category || 'GENERAL'}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={40}
                            list={`units-${entryKey}`}
                            value={currentUnit}
                            onChange={(e) => handleUnitChange(entryKey, e.target.value)}
                            placeholder="Unit"
                            className="w-28 px-2.5 py-1.5 text-xs font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-zinc-900"
                          />
                          <datalist id={`units-${entryKey}`}>
                            {COMMON_PURCHASE_UNITS.map(u => (
                              <option key={u} value={u} />
                            ))}
                          </datalist>
                        </div>
                      </td>

                      {/* Yield / Conversion Factor (Managed by Cafe Admin/Owner) */}
                      <td className="py-3.5 px-4">
                        <div className="text-xs font-semibold text-gray-700 font-mono">
                          {Number(currentConversion).toLocaleString()} {meta.unit || 'units'}
                        </div>
                        <div className="text-[10px] text-gray-400">Managed by café</div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="relative w-32">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-500">₱</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="1000000"
                            value={currentPrice}
                            onChange={(e) => handlePriceChange(entryKey, e.target.value)}
                            className={`w-full pl-6 pr-2.5 py-1.5 text-xs font-bold rounded-lg border focus:outline-none focus:ring-1 focus:ring-zinc-900 transition-colors ${
                              isModified 
                                ? 'bg-amber-50 border-amber-400 text-amber-950 font-black' 
                                : 'bg-white border-gray-300 text-gray-900'
                            }`}
                          />
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <span className="font-mono font-bold text-gray-800 text-xs">
                          ₱{effectiveBaseCost.toFixed(4)}
                        </span>
                        <span className="block text-[10px] text-gray-400">/ {meta.unit || 'unit'}</span>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {isModified ? (
                          <span className="inline-block px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 border border-amber-200">
                            Edited
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-gray-100 text-gray-500">
                            Saved
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {confirmRemoveId === entryKey ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={removingId === entryKey}
                              onClick={() => handleRemoveCatalogItem(entryKey, row.rawId, row.itemType, meta.name || 'this item')}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white border-none cursor-pointer disabled:opacity-50"
                            >
                              {removingId === entryKey ? 'Removing...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={removingId === entryKey}
                              onClick={() => setConfirmRemoveId(null)}
                              className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(entryKey)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredItems.length > 0 && (
          <Pagination
            currentPage={safePage}
            totalPages={totalPages}
            totalItems={filteredItems.length}
            itemsPerPage={itemsPerPage}
            onPageChange={setCurrentPage}
            onItemsPerPageChange={(newSize) => {
              setItemsPerPage(newSize);
              setCurrentPage(1);
            }}
            itemsPerPageOptions={[10, 20, 50]}
          />
        )}

        <div className="px-5 py-3.5 bg-gray-50 border-t border-gray-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-gray-500">
          <span>
            Showing <strong>{filteredItems.length}</strong> of <strong>{items.length}</strong> catalog items.
          </span>
          <span className="text-[11px] text-gray-400 font-medium">
            Price updates apply to future purchase orders generated by the store.
          </span>
        </div>
      </div>
    </div>
  );
}
