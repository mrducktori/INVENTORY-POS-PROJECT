import React, { useState, useMemo } from 'react';
import { useManageRawMaterials } from './hooks/useManageRawMaterials';
import ConfirmModal from '../../components/shared/ConfirmModal';
import Pagination from '../../components/shared/Pagination';
import RawMaterialCategoriesModal from './components/RawMaterialCategoriesModal';
import { formatQuantity } from '../../utils/productUtils';
import ExpiryLevelBadge from './components/ExpiryLevelBadge';
import { useEscapeGuard } from '../../components/shared/useEscapeGuard';
import UnsavedNotice from '../../components/shared/UnsavedNotice';

const LEVEL_PHRASE = { EXPIRED: 'expired', CRITICAL: 'use today', WARNING: 'use first', WATCH: 'watch' };
const expiringTitle = (ing) => {
  const q = ing?.expiring_qty_by_level || {};
  const parts = Object.keys(LEVEL_PHRASE)
    .filter((k) => Number(q[k]) > 0)
    .map((k) => `${formatQuantity(q[k], ing.unit)} ${LEVEL_PHRASE[k]}`);
  return parts.length ? parts.join(', ') : undefined;
};

const ManageRawMaterials = () => {
  const {
    viewMode, setViewMode,
    ingredients, loading, message, setMessage,
    isProcessing, processingId,
    searchTerm, setSearchTerm,
    statusFilter, setStatusFilter,
    confirmConfig, setConfirmConfig,
    formData, handleInputChange,
    selectedIngredient, setSelectedIngredient,
    editName, setEditName,
    editBrand, setEditBrand,
    editUnit, setEditUnit,
    editAlert, setEditAlert,
    editQuantity,
    editPurchaseUnit, setEditPurchaseUnit,
    editConversionFactor, setEditConversionFactor,
    editCost, setEditCost,
    categoryFilter, setCategoryFilter,
    categories,
    categoryObjects,
    refreshCategories,
    editCategory, setEditCategory,
    editIsPerishable, setEditIsPerishable,
    categoryShelfLife,
    editShelfLifeDays, setEditShelfLifeDays,
    editDirty, resetEdit,
    UNIT_CHOICES,
    handleAddIngredient,
    handleArchiveToggle,
    handlePermanentDeleteRawMaterial,
    handleUpdateIngredient,
    handleSetModify,
    fetchIngredients
  } = useManageRawMaterials();

  const lockTitle = editDirty ? 'Save or reset your changes first' : undefined;
  const closeEdit = () => { if (!editDirty) { setSelectedIngredient(null); setMessage(''); } };
  const escWarn = useEscapeGuard({ active: Boolean(selectedIngredient) && !isProcessing && !confirmConfig.isOpen, dirty: editDirty, onClose: closeEdit });

  const categoryDefaultLabel = (cat) => {
    const c = categoryShelfLife[cat];
    const text = !c ? 'not set' : c.is_perishable === false ? 'does not expire' : c.default_shelf_life_days ? `${c.default_shelf_life_days} days` : 'perishable, no default';
    return `Use category default (currently: ${text})`;
  };

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const [modifyCurrentPage, setModifyCurrentPage] = useState(1);
  const [modifyItemsPerPage, setModifyItemsPerPage] = useState(12);

  const [isCategoriesModalOpen, setIsCategoriesModalOpen] = useState(false);
  const [noAlertOnly, setNoAlertOnly] = useState(false);
  const hasNoAlert = (i) => !i.is_archived && !(Number(i.low_stock_alert) > 0);

  const archivedRawMaterialsList = useMemo(() => {
    return ingredients.filter(i => i.is_archived);
  }, [ingredients]);

  // Search/status/category only; the no-alert toggle is applied on top, in the Add tab list.
  const baseFilteredList = useMemo(() => {
    const term = (searchTerm || '').trim().toLowerCase();
    return ingredients.filter(i => {
      const matchSearch = !term || (i.name || '').toLowerCase().includes(term) || (i.brand || '').toLowerCase().includes(term) || (i.category || '').toLowerCase().includes(term);
      const matchStatus = statusFilter === 'ALL' ? true : statusFilter === 'ACTIVE' ? !i.is_archived : i.is_archived;
      const matchCategory = categoryFilter === 'ALL' ? true : i.category === categoryFilter;
      return matchSearch && matchStatus && matchCategory;
    });
  }, [ingredients, searchTerm, statusFilter, categoryFilter]);
  const noAlertCount = useMemo(() => baseFilteredList.filter(hasNoAlert).length, [baseFilteredList]);
  const filteredList = useMemo(() => (noAlertOnly ? baseFilteredList.filter(hasNoAlert) : baseFilteredList), [baseFilteredList, noAlertOnly]);

  const handleSearchChange = (val) => {
    setSearchTerm(val);
    setCurrentPage(1);
    setModifyCurrentPage(1);
  };

  const handleStatusChange = (val) => {
    setStatusFilter(val);
    setCurrentPage(1);
    setModifyCurrentPage(1);
  };

  const handleCategoryChange = (val) => {
    setCategoryFilter(val);
    setCurrentPage(1);
    setModifyCurrentPage(1);
  };

  const totalPages = Math.ceil(filteredList.length / itemsPerPage) || 1;
  const paginatedList = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredList.slice(start, start + itemsPerPage);
  }, [filteredList, currentPage, itemsPerPage]);

  const activeModifyList = useMemo(() => {
    return baseFilteredList.filter(i => !i.is_archived);
  }, [baseFilteredList]);

  const modifyTotalPages = Math.ceil(activeModifyList.length / modifyItemsPerPage) || 1;
  const paginatedModifyList = useMemo(() => {
    const start = (modifyCurrentPage - 1) * modifyItemsPerPage;
    return activeModifyList.slice(start, start + modifyItemsPerPage);
  }, [activeModifyList, modifyCurrentPage, modifyItemsPerPage]);

  return (
    <div className="p-4 md:p-8 flex-1 bg-gray-50 overflow-y-auto w-full">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="m-0 text-xl md:text-2xl font-bold text-gray-900 tracking-tight">Manage Raw Materials</h1>
          <p className="m-0 mt-1 text-sm text-gray-500 font-medium">Add ingredients, update stock levels, and configure low-stock alerts.</p>
        </div>
        <div className="flex flex-wrap gap-2 md:gap-3 bg-white p-1.5 rounded-xl shadow-sm border border-gray-200">
          <button
            type="button"
            className={`px-4 py-2.5 text-sm md:text-base font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer ${
              viewMode === 'ADD' ? 'bg-gray-900 text-white shadow-md' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
            }`}
            onClick={() => { setViewMode('ADD'); setMessage(''); }}
          >
            Add Material
          </button>
          <button
            type="button"
            className={`px-4 py-2.5 text-sm md:text-base font-bold uppercase tracking-wider rounded-lg transition-all cursor-pointer ${
              viewMode === 'MODIFY' ? 'bg-gray-900 text-white shadow-md' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
            }`}
            onClick={() => { setViewMode('MODIFY'); setMessage(''); }}
          >
            Modify Existing
          </button>
          <button
            type="button"
            className="px-4 py-2.5 text-sm md:text-base font-bold uppercase tracking-wider rounded-lg text-gray-700 hover:bg-gray-50 hover:text-gray-900 transition-all ml-auto md:ml-0 border border-gray-200 bg-white cursor-pointer"
            onClick={() => setIsCategoriesModalOpen(true)}
          >
            Manage Categories
          </button>
        </div>
      </div>

      {message && (
        <div className={`p-4 mb-6 rounded-xl text-sm font-semibold flex items-center justify-between shadow-sm ${
          message.includes('success') || message.includes('created') || message.includes('updated') 
            ? 'bg-green-50 text-green-700 border border-green-200' 
            : 'bg-red-50 text-red-700 border border-red-200'
        }`}>
          <span>{message}</span>
          <button 
            type="button" 
            onClick={() => setMessage('')} 
            className="text-xs font-bold uppercase opacity-75 hover:opacity-100 cursor-pointer ml-3"
          >
            Dismiss
          </button>
        </div>
      )}

      {viewMode === 'ADD' && (
        <div className="flex flex-col lg:flex-row items-start gap-6">
          <div className="bg-white border border-gray-200 shadow-sm rounded-xl overflow-hidden w-full lg:w-80 xl:w-96 shrink-0">
            <div className="px-6 py-5 border-b border-gray-100 bg-gray-50/50">
              <h2 className="m-0 text-lg font-bold text-gray-900 tracking-tight">Add New Raw Material</h2>
            </div>
            <div className="p-6 overflow-y-auto">
              <form onSubmit={handleAddIngredient} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                    Ingredient Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="name"
                    maxLength={100}
                    value={formData.name}
                    onChange={handleInputChange}
                    placeholder="e.g. COFFEE BEANS"
                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors uppercase"
                    required
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-semibold text-gray-600 uppercase tracking-wider">Brand (optional)</label>
                  <input
                    type="text"
                    name="brand"
                    maxLength={60}
                    value={formData.brand}
                    onChange={handleInputChange}
                    placeholder="e.g. NESTLE"
                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                      Category
                    </label>
                    <select
                      name="category"
                      value={formData.category || ''}
                      onChange={handleInputChange}
                      className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors cursor-pointer"
                    >
                      <option value="">Select Category</option>
                      {categories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                      Unit <span className="text-red-500">*</span>
                    </label>
                    <select
                      name="unit"
                      value={formData.unit}
                      onChange={handleInputChange}
                      required
                      className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors cursor-pointer"
                    >
                      <option value="" disabled>Select Unit</option>
                      {UNIT_CHOICES.map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                      Low Stock Alert <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="1000000"
                      name="low_stock_alert"
                      value={formData.low_stock_alert}
                      onChange={handleInputChange}
                      placeholder="e.g. 50"
                      className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                      required
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
                      Initial Stock
                    </label>
                    <input
                      type="number"
                      value="0"
                      disabled
                      className="w-full px-3.5 py-2.5 bg-gray-100 border border-gray-200 rounded-lg text-sm font-semibold text-gray-400 cursor-not-allowed"
                    />
                  </div>
                </div>

                <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl flex flex-col gap-3">
                  <div>
                    <span className="block text-xs font-bold text-gray-800 uppercase tracking-wider">Shelf Life</span>
                    <span className="block text-[11px] text-gray-500">Perishable items require an expiry date on receipt</span>
                  </div>
                  <select
                    value={formData.is_perishable === null || formData.is_perishable === undefined ? 'default' : formData.is_perishable ? 'yes' : 'no'}
                    onChange={(e) => handleInputChange({ target: { name: 'is_perishable', value: e.target.value === 'default' ? null : e.target.value === 'yes' } })}
                    className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                  >
                    <option value="default">{categoryDefaultLabel(formData.category)}</option>
                    <option value="yes">Perishable{formData.default_shelf_life_days ? ` – ${formData.default_shelf_life_days} days` : ''}</option>
                    <option value="no">Does not expire</option>
                  </select>
                  {formData.is_perishable === true && (
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-semibold text-gray-600 uppercase tracking-wider">
                        Shelf Life (Days) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="3650"
                        step="1"
                        value={formData.default_shelf_life_days}
                        onChange={(e) => handleInputChange({ target: { name: 'default_shelf_life_days', value: e.target.value } })}
                        className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                        required
                      />
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-gray-100 mt-1">
                  <button 
                    type="submit" 
                    className="w-full py-3 bg-gray-900 text-white rounded-xl text-sm font-bold uppercase tracking-wider hover:bg-black hover:shadow-lg transition-all cursor-pointer"
                  >
                    Add Material
                  </button>
                </div>
              </form>
            </div>
          </div>

          <div className="bg-white border border-gray-200 shadow-sm rounded-xl overflow-hidden flex-1 min-w-0 w-full">
            <div className="px-5 py-4 border-b border-gray-100 bg-gray-50/50 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="m-0 text-lg font-bold text-gray-900 tracking-tight shrink-0">Materials List</h2>
                <span className="text-xs font-semibold text-gray-500">({filteredList.length})</span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5 w-full xl:w-auto">
                <input
                  type="text"
                  placeholder="Search materials..."
                  className="w-full sm:w-44 px-3.5 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-all shadow-sm"
                  value={searchTerm}
                  onChange={e => handleSearchChange(e.target.value)}
                />
                <select
                  className="w-full sm:w-34 px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-all shadow-sm cursor-pointer"
                  value={statusFilter}
                  onChange={e => handleStatusChange(e.target.value)}
                >
                  <option value="ALL">All Status</option>
                  <option value="ACTIVE">Active Only</option>
                  <option value="ARCHIVED">Archived Only</option>
                </select>
                <select
                  className="w-full sm:w-40 px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-all shadow-sm cursor-pointer"
                  value={categoryFilter}
                  onChange={e => handleCategoryChange(e.target.value)}
                >
                  <option value="ALL">All Categories</option>
                  {categories.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
            </div>

            {(noAlertCount > 0 || noAlertOnly) && (
              <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-xs font-semibold text-amber-800 flex flex-wrap items-center justify-between gap-2">
                <span>{noAlertCount} raw material{noAlertCount === 1 ? ' has' : 's have'} no low-stock alert level set, so {noAlertCount === 1 ? 'it' : 'they'} will not warn you before running out.</span>
                <button type="button" onClick={() => { setNoAlertOnly(v => !v); setCurrentPage(1); }} className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-amber-900 font-bold cursor-pointer">
                  {noAlertOnly ? 'Show all' : 'Show them'}
                </button>
              </div>
            )}
            <div className="p-0">
              {loading ? (
                <div className="p-8 text-center text-gray-500 font-medium">Loading...</div>
              ) : filteredList.length > 0 ? (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse whitespace-nowrap">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200">
                          <th className="px-4 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider sticky left-0 z-10 bg-gray-50 shadow-[1px_0_0_0_#e5e7eb]">Material Name</th>
                          <th className="px-3.5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">Category</th>
                          <th className="px-3.5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">Current Stock</th>
                          <th className="px-3.5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">Alert Level</th>
                          <th className="px-3.5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">Stock Status</th>
                          <th className="px-3.5 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider">State</th>
                          <th className="px-4 py-3 text-xs font-bold text-gray-500 uppercase tracking-wider text-right sticky right-0 z-10 bg-gray-50 shadow-[-1px_0_0_0_#e5e7eb]">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {paginatedList.map(i => (
                          <tr key={i.id} className="hover:bg-gray-50/50 transition-colors group">
                            <td className="px-4 py-3.5 sticky left-0 z-10 bg-white group-hover:bg-gray-50 transition-colors shadow-[1px_0_0_0_#f3f4f6]">
                              <strong className="text-sm font-bold text-gray-900 block">{i.name}</strong>
                              {i.brand && <span className="text-[11px] text-gray-500 block">Brand: {i.brand}</span>}
                              <span className="text-[11px] font-medium text-gray-500">
                                {i.is_perishable !== false
                                  ? `Perishable • ${i.default_shelf_life_days ? `${i.default_shelf_life_days}d shelf life` : 'no default shelf life'}`
                                  : 'Non-Perishable'}
                              </span>
                            </td>
                            <td className="px-3.5 py-3.5">
                              <span className="inline-flex px-2 py-0.5 rounded text-xs font-semibold bg-gray-100 text-gray-700 border border-gray-200">
                                {i.category || 'GENERAL'}
                              </span>
                            </td>
                            <td className="px-3.5 py-3.5 text-sm font-bold text-gray-900">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span>{formatQuantity(i.stock_quantity, i.unit)}</span>
                                {(Number(i.expired_stock) || 0) > 0 && (
                                  <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                                    Expired: {formatQuantity(i.expired_stock, i.unit)}
                                  </span>
                                )}
                                <ExpiryLevelBadge level={i.expiry_level} title={expiringTitle(i)} />
                              </div>
                            </td>
                            <td className="px-3.5 py-3.5 text-sm text-gray-500">
                              {formatQuantity(i.low_stock_alert, i.unit)}
                              {hasNoAlert(i) && <span className="ml-2 inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">No alert level</span>}
                            </td>
                            <td className="px-3.5 py-3.5">
                              <span className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                i.stock_quantity <= 0 ? 'bg-red-50 text-red-700 border border-red-200' :
                                i.stock_quantity <= i.low_stock_alert ? 'bg-red-50 text-red-600 border border-red-100' :
                                i.stock_quantity <= i.low_stock_alert * 1.5 ? 'bg-orange-50 text-orange-600 border border-orange-100' : 'bg-green-50 text-green-700 border border-green-200'
                              }`}>
                                {i.stock_quantity <= 0 ? 'Depleted' :
                                 i.stock_quantity <= i.low_stock_alert ? 'Running Out' :
                                 i.stock_quantity <= i.low_stock_alert * 1.5 ? 'Running Low' : 'Well Stocked'}
                              </span>
                            </td>
                            <td className="px-3.5 py-3.5">
                              <span className={`inline-flex px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${i.is_archived ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-green-50 text-green-700 border border-green-200'}`}>
                                {i.is_archived ? 'ARCHIVED' : 'ACTIVE'}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 text-right sticky right-0 z-10 bg-white group-hover:bg-gray-50 transition-colors shadow-[-1px_0_0_0_#f3f4f6]">
                              <div className="flex gap-1.5 justify-end">
                                <button
                                  disabled={isProcessing}
                                  className="px-2.5 py-1.5 bg-white border border-gray-300 text-gray-700 text-xs font-bold uppercase tracking-wider rounded hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                  onClick={() => handleSetModify(i)}
                                >
                                  Edit
                                </button>
                                <button
                                  disabled={isProcessing}
                                  className={`px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5 ${i.is_archived ? 'bg-green-600 text-white hover:bg-green-700' : 'bg-red-50 text-red-600 border border-red-200 hover:bg-red-100'}`}
                                  onClick={() => handleArchiveToggle(i.id, i.is_archived)}
                                >
                                  {processingId === i.id && (
                                    <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
                                  )}
                                  {processingId === i.id ? 'Please wait...' : i.is_archived ? 'Restore' : 'Archive'}
                                </button>
                                {i.is_archived && (
                                  <button
                                    disabled={isProcessing || (i.days_since_archived ?? 0) < 30}
                                    className={`px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider rounded transition-colors cursor-pointer ${
                                      (i.days_since_archived ?? 0) >= 30
                                        ? 'bg-red-600 hover:bg-red-700 text-white'
                                        : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed opacity-60'
                                    }`}
                                    title={
                                      (i.days_since_archived ?? 0) >= 30
                                        ? 'Permanently delete this raw material'
                                        : `Can be deleted after 30 days (${Math.max(1, 30 - (i.days_since_archived || 0))} days remaining)`
                                    }
                                    onClick={() => handlePermanentDeleteRawMaterial(i.id)}
                                  >
                                    {(i.days_since_archived ?? 0) >= 30
                                      ? 'Delete'
                                      : `Delete (${Math.max(1, 30 - (i.days_since_archived || 0))}d)`}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <Pagination
                    currentPage={currentPage}
                    totalPages={totalPages}
                    totalItems={filteredList.length}
                    itemsPerPage={itemsPerPage}
                    onPageChange={setCurrentPage}
                    onItemsPerPageChange={(newSize) => {
                      setItemsPerPage(newSize);
                      setCurrentPage(1);
                    }}
                    itemsPerPageOptions={[10, 20, 50]}
                  />
                </>
              ) : (
                <div className="p-12 flex flex-col items-center justify-center text-gray-400">
                  <svg className="w-12 h-12 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"></path></svg>
                  <p className="m-0 text-sm font-medium">No materials found.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {archivedRawMaterialsList.length > 0 && (
        <div className="mt-8 mb-6 bg-zinc-950 text-white rounded-2xl p-6 border border-zinc-800 shadow-xl w-full">
          <div className="flex items-center justify-between pb-4 border-b border-zinc-800 mb-5">
            <div>
              <h3 className="text-lg font-bold text-white tracking-tight m-0">Archived Raw Materials</h3>
              <p className="text-xs text-zinc-400 m-0 mt-0.5">Archived raw materials are hidden from active inventory and purchase orders until restored.</p>
            </div>
            <button
              type="button"
              onClick={fetchIngredients}
              className="px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:text-white bg-zinc-900 border border-zinc-700 rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {archivedRawMaterialsList.map(i => (
              <div key={i.id} className="bg-zinc-900/90 border border-zinc-800/80 rounded-xl p-3 flex items-center justify-between gap-3 shadow-sm hover:border-zinc-700 transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-zinc-800 flex items-center justify-center text-xs font-bold text-zinc-400 shrink-0 border border-zinc-700">
                    {i.unit || 'RM'}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-zinc-100 truncate">{i.name}{i.brand ? ` (${i.brand})` : ''}</div>
                    <div className="text-xs text-zinc-400">
                      {i.category || 'General'} • {i.stock_quantity || 0} {i.unit}
                      {i.days_since_archived !== undefined && (
                        <span className="block text-[11px] text-zinc-500 mt-0.5">
                          Archived {i.days_since_archived}d ago
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleArchiveToggle(i.id, true)}
                    disabled={processingId === i.id}
                    className="px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white rounded-lg border border-zinc-700 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {processingId === i.id ? 'Restoring...' : 'Restore'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePermanentDeleteRawMaterial(i.id)}
                    disabled={processingId === i.id || (i.days_since_archived ?? 0) < 30}
                    className={`px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-colors cursor-pointer ${
                      (i.days_since_archived ?? 0) >= 30
                        ? 'bg-red-600 hover:bg-red-700 text-white'
                        : 'bg-zinc-800/80 text-zinc-500 border border-zinc-700/50 cursor-not-allowed opacity-60'
                    }`}
                    title={
                      (i.days_since_archived ?? 0) >= 30
                        ? 'Permanently delete this raw material'
                        : `Can be permanently deleted after 30 days (${Math.max(1, 30 - (i.days_since_archived || 0))} days remaining)`
                    }
                  >
                    {(i.days_since_archived ?? 0) >= 30 ? 'Delete' : `${Math.max(1, 30 - (i.days_since_archived || 0))}d`}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {viewMode === 'MODIFY' && (
        <div className="bg-white border border-gray-200 shadow-sm rounded-xl overflow-hidden w-full">
          <div className="px-6 py-5 border-b border-gray-100 bg-gray-50/50 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <h2 className="m-0 text-lg font-bold text-gray-900 tracking-tight">Select Material to Modify</h2>
              <span className="text-xs font-semibold text-gray-500">({activeModifyList.length})</span>
            </div>
            <div className="flex w-full md:w-auto">
              <input
                type="text"
                placeholder="Search materials..."
                className="w-full sm:w-64 px-4 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-all shadow-sm"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
              />
            </div>
          </div>
          <div className="p-6">
            {loading ? (
              <div className="p-8 text-center text-gray-500 font-medium">Loading...</div>
            ) : activeModifyList.length > 0 ? (
              <>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-6">
                  {paginatedModifyList.map(i => (
                    <div
                      key={i.id}
                      className="relative bg-white border border-gray-200 rounded-xl overflow-hidden flex flex-col transition-all duration-200 shadow-sm hover:shadow-md hover:-translate-y-1"
                    >
                      <div className="flex-1 p-5 pb-4 flex flex-col items-start">
                        <div className="flex items-center justify-between w-full mb-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                            {i.category || 'GENERAL'}
                          </span>
                          <span className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            i.stock_quantity <= 0 ? 'bg-red-50 text-red-700 border border-red-200' :
                            i.stock_quantity <= i.low_stock_alert ? 'bg-red-50 text-red-600 border border-red-100' :
                            i.stock_quantity <= i.low_stock_alert * 1.5 ? 'bg-orange-50 text-orange-600 border border-orange-100' : 'bg-green-50 text-green-700 border border-green-200'
                          }`}>
                            {i.stock_quantity <= 0 ? 'OUT' :
                             i.stock_quantity <= i.low_stock_alert ? 'CRITICAL' :
                             i.stock_quantity <= i.low_stock_alert * 1.5 ? 'WARNING' : 'HEALTHY'}
                          </span>
                        </div>
                        <h3 className="m-0 text-base font-bold text-gray-900 leading-tight mb-2">{i.name}</h3>
                        {i.brand && <span className="text-[11px] text-gray-500 block -mt-1 mb-2">Brand: {i.brand}</span>}
                      </div>
                      <div className="flex border-t border-gray-100 bg-gray-50/50 items-center justify-between px-5 py-3 mt-auto">
                        <span className="text-sm font-extrabold text-gray-900">
                          {formatQuantity(i.stock_quantity, i.unit)}
                        </span>
                        <button 
                          className="text-xs font-bold text-gray-800 hover:text-black bg-gray-100 hover:bg-gray-200 px-3 py-1.5 rounded transition-colors uppercase tracking-wider cursor-pointer" 
                          onClick={() => handleSetModify(i)}
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-6 border-t border-gray-100 pt-2">
                  <Pagination
                    currentPage={modifyCurrentPage}
                    totalPages={modifyTotalPages}
                    totalItems={activeModifyList.length}
                    itemsPerPage={modifyItemsPerPage}
                    onPageChange={setModifyCurrentPage}
                    onItemsPerPageChange={(newSize) => {
                      setModifyItemsPerPage(newSize);
                      setModifyCurrentPage(1);
                    }}
                    itemsPerPageOptions={[12, 24, 48]}
                  />
                </div>
              </>
            ) : (
              <div className="p-12 flex flex-col items-center justify-center text-gray-400 bg-gray-50/50 rounded-lg border border-dashed border-gray-200">
                <svg className="w-12 h-12 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
                <p className="m-0 text-sm font-medium">No active materials found.</p>
              </div>
            )}
          </div>
        </div>
      )}

      <UnsavedNotice show={escWarn} />
      {selectedIngredient && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[9999] p-4 flex justify-center items-start pt-6 sm:pt-10 md:pt-14 pb-12 animate-[modalBackdropFadeIn_0.2s_ease-out]" 
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeEdit(); }}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)] flex flex-col max-h-[calc(100vh-5rem)] md:max-h-[calc(100vh-6rem)]" onClick={e => e.stopPropagation()}>
            <div className="bg-gray-900 text-white px-6 py-4 flex justify-between items-center shrink-0">
              <h2 className="m-0 text-lg md:text-xl font-bold tracking-wide">Edit: {selectedIngredient.name}</h2>
              <button 
                type="button"
                disabled={editDirty}
                title={lockTitle}
                className="text-gray-400 hover:text-white transition-colors bg-transparent border-none text-2xl leading-none cursor-pointer p-0 disabled:opacity-40 disabled:cursor-not-allowed"
                onClick={closeEdit}
               aria-label="Clear"><svg className="w-3.5 h-3.5 text-zinc-400 hover:text-zinc-700" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg></button>
            </div>
            <div className="p-6 overflow-y-auto">
              {message && (
                <div className={`p-3 mb-4 rounded-xl text-xs md:text-sm font-semibold flex items-center justify-between shadow-xs ${
                  message.includes('success') || message.includes('created') || message.includes('updated')
                    ? 'bg-green-50 text-green-700 border border-green-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}>
                  <span>{message}</span>
                  <button
                    type="button"
                    onClick={() => setMessage('')}
                    className="text-xs font-bold uppercase opacity-75 hover:opacity-100 cursor-pointer ml-3"
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <form id="edit-material-form" onSubmit={handleUpdateIngredient} className="flex flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Ingredient Name</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                    required
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Brand (optional)</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={editBrand}
                    onChange={e => setEditBrand(e.target.value)}
                    className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-4">
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Category</label>
                    <select
                      value={editCategory}
                      onChange={e => setEditCategory(e.target.value)}
                      className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors cursor-pointer"
                    >
                      <option value="">No Category</option>
                      {categories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Base Unit</label>
                    <select
                      value={editUnit}
                      onChange={e => setEditUnit(e.target.value)}
                      required
                      className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:bg-white focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors cursor-pointer"
                    >
                      <option value="" disabled>Select Unit</option>
                      {UNIT_CHOICES.map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-5">
                  <div className="flex flex-col gap-1.5 flex-[1.5]">
                    <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider flex items-center gap-1.5">
                      Current Stock <span className="text-xs font-medium text-gray-500 normal-case">(read-only)</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={editQuantity}
                      readOnly
                      className="w-full px-4 py-2.5 bg-gray-100 border border-gray-300 rounded-lg text-sm md:text-base font-semibold text-gray-600 cursor-not-allowed"
                    />
                    <p className="m-0 text-xs md:text-sm text-gray-600 mt-1">
                      To update stock, use the <strong className="text-gray-900">Update Stock</strong> module.
                    </p>
                  </div>
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Low Alert Level</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="1000000"
                      value={editAlert}
                      onChange={e => setEditAlert(e.target.value)}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500 transition-colors"
                      required
                    />
                  </div>
                </div>

                <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl flex flex-col gap-3">
                  <div>
                    <span className="block text-xs font-bold text-gray-800 uppercase tracking-wider">Shelf Life</span>
                    <span className="block text-[11px] text-gray-500">Perishable items require an expiry date on receipt</span>
                  </div>
                  <select
                    value={editIsPerishable === null || editIsPerishable === undefined ? 'default' : editIsPerishable ? 'yes' : 'no'}
                    onChange={(e) => { setEditIsPerishable(e.target.value === 'default' ? null : e.target.value === 'yes'); }}
                    className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                  >
                    <option value="default">{categoryDefaultLabel(editCategory)}</option>
                    <option value="yes">Perishable{editShelfLifeDays ? ` – ${editShelfLifeDays} days` : ''}</option>
                    <option value="no">Does not expire</option>
                  </select>
                  {editIsPerishable === true && (
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-semibold text-gray-600 uppercase tracking-wider">
                        Shelf Life (Days) <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="3650"
                        step="1"
                        value={editShelfLifeDays}
                        onChange={(e) => setEditShelfLifeDays(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900"
                        required
                      />
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-gray-200">
                  <h4 className="m-0 text-sm font-extrabold text-gray-900 uppercase tracking-wider mb-2 flex items-center gap-2">
                    <svg className="w-4 h-4 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                    Purchase Order Defaults
                  </h4>
                  <p className="text-xs md:text-sm text-gray-600 mb-4 font-medium">These values auto-fill when creating a PO for this ingredient, regardless of supplier.</p>
                  <div className="flex flex-col sm:flex-row gap-4">
                    <div className="flex flex-col gap-1.5 flex-1">
                      <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Purchase Unit</label>
                      <input
                        type="text"
                        maxLength={40}
                        placeholder="e.g. Bag, Box, Sack"
                        value={editPurchaseUnit}
                        onChange={e => setEditPurchaseUnit(e.target.value)}
                        className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 flex-1">
                      <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Conversion Factor</label>
                      <input
                        type="number"
                        step="any"
                        min="0.0001"
                        max="1000000"
                        placeholder="e.g. 500"
                        value={editConversionFactor}
                        onChange={e => setEditConversionFactor(e.target.value)}
                        className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors"
                      />
                      <p className="m-0 text-xs font-semibold text-gray-600 mt-0.5">1 {editPurchaseUnit || 'Unit'} = {editConversionFactor || 1} {editUnit || 'units'}</p>
                    </div>
                    <div className="flex flex-col gap-1.5 flex-1">
                      <label className="text-xs md:text-sm font-bold text-gray-700 uppercase tracking-wider">Cost / {editPurchaseUnit || 'Unit'}</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="1000000"
                        placeholder="₱0.00"
                        value={editCost}
                        onChange={e => setEditCost(e.target.value)}
                        disabled={!!selectedIngredient.cost_from_supplier}
                        className={`w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm md:text-base font-semibold focus:outline-none focus:border-gray-900 focus:ring-1 focus:ring-gray-900 transition-colors ${selectedIngredient.cost_from_supplier ? 'bg-gray-100 text-gray-600 cursor-not-allowed' : 'bg-white'}`}
                      />
                      {selectedIngredient.cost_from_supplier && (
                        <p className="m-0 text-xs text-gray-600 mt-0.5">Follows the supplier's price (cheapest linked supplier). Edit it in the supplier catalog.</p>
                      )}
                    </div>
                  </div>
                </div>
              </form>
            </div>
            <div className="px-6 py-4 border-t border-gray-200 bg-gray-50 flex items-center justify-end gap-3">
              {editDirty && <span className="text-xs font-bold text-amber-600 mr-auto">Unsaved changes</span>}
              <button
                type="button"
                disabled={editDirty}
                title={lockTitle}
                className="px-5 py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg text-sm md:text-base font-bold uppercase tracking-wider hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white"
                onClick={closeEdit}
              >
                Cancel
              </button>
              {editDirty && (
                <button
                  type="button"
                  onClick={resetEdit}
                  className="px-5 py-2.5 bg-amber-50 border border-amber-300 text-amber-800 rounded-lg text-sm md:text-base font-bold uppercase tracking-wider hover:bg-amber-100 transition-colors cursor-pointer"
                >
                  Reset
                </button>
              )}
              <button 
                type="submit" 
                form="edit-material-form" 
                className="px-5 py-2.5 bg-gray-900 text-white rounded-lg text-sm md:text-base font-bold uppercase tracking-wider hover:bg-black hover:shadow-lg transition-all hover:-translate-y-0.5 cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {isCategoriesModalOpen && (
        <RawMaterialCategoriesModal
          onClose={() => setIsCategoriesModalOpen(false)}
          categoryObjects={categoryObjects}
          onCategoriesChanged={async () => {
            await Promise.all([refreshCategories(), fetchIngredients()]);
          }}
        />
      )}

      <ConfirmModal
        isOpen={confirmConfig.isOpen}
        title={confirmConfig.title}
        message={confirmConfig.message}
        confirmText={confirmConfig.confirmText}
        confirmColor={confirmConfig.confirmColor}
        cancelText={confirmConfig.cancelText}
        isLoading={isProcessing}
        onConfirm={confirmConfig.onConfirm}
        onCancel={() => setConfirmConfig(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
};

export default ManageRawMaterials;
