import React from 'react';
import { TableSkeleton } from '../../../components/shared/SkeletonLoader';
import { InfoTip } from '../../../components/shared/InfoTip';
import { formatQty, suggestedPurchase } from '../utils/forecastUtils';
import { SortIcon, IngredientAlertBadge } from './ForecastBadges';

const ProductRestockTab = ({
  productStockData,
  loadingProductStock,
  prodStockSearch,
  setProdStockSearch,
  prodStockCategory,
  setProdStockCategory,
  productStockCategories,
  prodStockStatusFilter,
  setProdStockStatusFilter,
  filteredProductStock,
  paginatedProductStock,
  selectedProductStockIds,
  selectableProductStock,
  selectedProductStockPoCount,
  prodStockPage,
  setProdStockPage,
  pageSize,
  prodStockSortField,
  prodStockSortDirection,
  onProdStockSort,
  onToggleSelectAll,
  onToggleItemSelect,
  onClearSelection,
  onResetFilters,
  onOpenBatchPO,
  onOrderAllCritical,
  onOpenSingleItemPO,
  onOpenForecastDetail,
  onOpenGuide,
  onRefresh,
}) => {
  const totalPages = Math.max(1, Math.ceil(filteredProductStock.length / pageSize));
  const isAllSelectableChecked =
    selectableProductStock.length > 0 &&
    selectableProductStock.every((item) => selectedProductStockIds.includes(item.product_id));

  const renderSortBtn = (label, field, right = false) => (
    <button
      type="button"
      onClick={() => onProdStockSort(field)}
      className={`group inline-flex items-center gap-1.5 font-semibold text-zinc-600 hover:text-zinc-900 transition-colors cursor-pointer bg-transparent border-none p-0 text-xs sm:text-sm ${
        right ? 'ml-auto' : ''
      }`}
    >
      <span>{label}</span>
      <SortIcon active={prodStockSortField === field} direction={prodStockSortDirection} />
    </button>
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          ['Restock now', productStockData.summary.criticalCount, 'text-red-600'],
          ['Out of stock', productStockData.summary.outOfStockCount, 'text-red-700'],
          ['Enough stock', productStockData.summary.healthyCount, 'text-zinc-900'],
          ['May expire before use', productStockData.summary.expiringCount, 'text-amber-700'],
        ].map(([label, val, color]) => (
          <div key={label} className="bg-white border border-zinc-200/80 rounded-xl p-4 sm:p-5 shadow-2xs">
            <span className="text-xs font-medium text-zinc-500">{label}</span>
            <div className={`text-2xl font-bold mt-1 tabular-nums ${color}`}>
              {loadingProductStock ? '—' : val}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-zinc-200/80 rounded-2xl shadow-2xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-zinc-100 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <svg
                className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
              <input
                type="text"
                placeholder="Search stocked product..."
                value={prodStockSearch}
                onChange={(e) => setProdStockSearch(e.target.value)}
                className="w-full pl-9 pr-7 py-1.5 bg-zinc-50/70 border border-zinc-200 rounded-lg text-xs sm:text-sm text-zinc-800 placeholder-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400 transition-colors"
              />
              {prodStockSearch && (
                <button
                  type="button"
                  onClick={() => setProdStockSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer bg-transparent border-none inline-flex items-center justify-center"
                  aria-label="Clear search"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {selectedProductStockIds.length > 0 ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClearSelection}
                    className="px-2.5 py-1.5 border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 hover:text-zinc-900 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={onOpenBatchPO}
                    className="px-3.5 py-1.5 bg-zinc-900 hover:bg-black text-white rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer shadow-2xs"
                  >
                    {selectedProductStockPoCount > 1
                      ? `Queue ${selectedProductStockPoCount} POs in Purchase Orders`
                      : 'Order in Purchase Orders'}{' '}
                    ({selectedProductStockIds.length} selected)
                  </button>
                </div>
              ) : (
                productStockData.summary.orderableCriticalCount > 0 && (
                  <button
                    type="button"
                    onClick={onOrderAllCritical}
                    className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer shadow-2xs"
                  >
                    Order everything that is low ({productStockData.summary.orderableCriticalCount})
                  </button>
                )
              )}

              <button
                type="button"
                onClick={onOpenGuide}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 rounded-lg text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5 text-zinc-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="16" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
                <span>How this works</span>
              </button>

              <button
                type="button"
                onClick={onRefresh}
                disabled={loadingProductStock}
                className="p-1.5 border border-zinc-200 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
                title="Reload"
              >
                <svg className={`w-4 h-4 ${loadingProductStock ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </button>
            </div>
          </div>

          {productStockCategories.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1">
              <button
                type="button"
                onClick={() => setProdStockCategory('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  prodStockCategory === 'ALL'
                    ? 'bg-zinc-900 text-white shadow-2xs'
                    : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                }`}
              >
                All Categories
              </button>
              {productStockCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setProdStockCategory(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    prodStockCategory === cat
                      ? 'bg-zinc-900 text-white shadow-2xs'
                      : 'bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-0.5">
            <div className="flex flex-wrap items-center bg-zinc-100 p-0.5 rounded-lg border border-zinc-200/70">
              {[
                { id: 'ALL', label: 'All', count: productStockData.items.length },
                { id: 'ORDER', label: 'Restock now', count: productStockData.summary.criticalCount },
                { id: 'WATCH', label: 'Running low', count: productStockData.summary.lowStockCount },
                { id: 'OK', label: 'Enough stock', count: productStockData.summary.healthyCount },
                { id: 'EXPIRING', label: 'Spoilage risk', count: productStockData.summary.expiringCount },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setProdStockStatusFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                    prodStockStatusFilter === tab.id
                      ? 'bg-white text-zinc-900 shadow-2xs'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
          </div>
        </div>

        {loadingProductStock ? (
          <div className="p-6">
            <TableSkeleton rows={6} cols={8} />
          </div>
        ) : filteredProductStock.length === 0 ? (
          <div className="py-14 text-center">
            <p className="text-sm font-medium text-zinc-500 m-0">
              {productStockData.items.length === 0
                ? 'No direct stock-tracked products found.'
                : 'No stocked products match your current filters.'}
            </p>
            {productStockData.items.length > 0 && (
              <button
                type="button"
                onClick={onResetFilters}
                className="mt-3 px-3 py-1.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-zinc-200 bg-zinc-50/50 text-zinc-500 font-semibold select-none">
                    <th className="py-3 px-4 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={isAllSelectableChecked}
                        onChange={onToggleSelectAll}
                        title="Select all products that have a linked supplier"
                        className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900 cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-4 sticky left-0 z-10 bg-zinc-50 shadow-[1px_0_0_0_#e4e4f7] whitespace-nowrap">
                      {renderSortBtn('Product', 'name')}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap">Supplier</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      {renderSortBtn('Stock on hand', 'stock', true)}
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {renderSortBtn('7d Forecast', 'forecast_next7', true)}
                        <InfoTip position="bottom" text="Expected sales volume over the next 7 days based on product demand." />
                      </div>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      {renderSortBtn('Days of cover', 'days_of_cover', true)}
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      {renderSortBtn('Reorder point', 'reorder_point', true)}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap">
                      {renderSortBtn('Suggested restock', 'suggested_order_qty')}
                    </th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {paginatedProductStock.map((item) => {
                    const isSelected = selectedProductStockIds.includes(item.product_id);
                    const chosen = (item.available_suppliers || [])[0] || null;
                    const noSupplier = !chosen;
                    const needsOrder = ['OUT_OF_STOCK', 'REORDER_NOW'].includes(item.alert);
                    const daily = Number(item.daily_usage) || 0;
                    const next7 = Number(item.forecast_next7) || 0;
                    const buy = chosen ? suggestedPurchase({ ...item, unit: 'pcs' }, chosen) : null;

                    return (
                      <tr
                        key={item.product_id}
                        className={`transition-colors group ${
                          isSelected ? 'bg-zinc-50' : 'hover:bg-zinc-50/60'
                        }`}
                      >
                        <td className="py-3.5 px-4 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={noSupplier}
                            onChange={() => onToggleItemSelect(item.product_id)}
                            title={noSupplier ? 'Link a supplier to this product first' : `Select ${item.name}`}
                            className="rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                        </td>

                        <td className="py-3.5 px-4 sticky left-0 z-10 bg-white group-hover:bg-zinc-50 transition-colors shadow-[1px_0_0_0_#f4f4f5] whitespace-nowrap">
                          <div className="font-semibold text-zinc-900">{item.name}</div>
                          <div className="text-xs text-zinc-400">
                            {item.category}
                            {item.shelf_life_days ? ` · Keeps ${item.shelf_life_days}d` : ''}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {noSupplier ? (
                            <span className="text-xs text-amber-700/80">In-house / No supplier</span>
                          ) : (
                            <div className="text-xs">
                              <div className="font-semibold text-zinc-900">{chosen.supplier_name}</div>
                              <div className="text-[11px] text-zinc-500">
                                {chosen.lead_time_days}d · ₱{Number(chosen.default_price) || 0}/{chosen.default_purchase_unit || 'Piece'}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right font-mono whitespace-nowrap">
                          <span className="font-semibold text-zinc-900">{formatQty(item.stock)}</span>{' '}
                          <span className="text-zinc-500 text-xs">pcs</span>
                          {Number(item.low_stock_threshold) > 0 && (
                            <div className="text-[10px] font-sans text-zinc-400">
                              Alert floor: {formatQty(item.low_stock_threshold)}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right font-mono whitespace-nowrap text-zinc-700">
                          {daily > 0 ? (
                            <>
                              <span className="font-medium text-zinc-900">{Math.round(next7)}</span>{' '}
                              <span className="text-xs text-zinc-400">pcs</span>
                              <div className="font-sans text-[10px] text-zinc-400">
                                {formatQty(daily)}/day avg
                              </div>
                            </>
                          ) : (
                            <span className="text-zinc-400 text-xs font-sans">No recent sales</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="font-mono text-zinc-900">
                            {item.days_of_cover == null ? '—' : `${formatQty(item.days_of_cover)} days`}
                          </div>
                          <IngredientAlertBadge alert={item.alert} daysOfCover={item.days_of_cover} />
                        </td>

                        <td className="py-3.5 px-4 text-right font-mono whitespace-nowrap text-zinc-700">
                          {daily > 0 ? (
                            <>
                              {formatQty(item.reorder_point)} <span className="text-xs text-zinc-400">pcs</span>
                              <div className="font-sans text-[10px] text-zinc-400">
                                {item.lead_time_days}d lead + {item.safety_days || 2}d safety
                              </div>
                            </>
                          ) : (
                            <span className="text-zinc-400">—</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {Number(item.suggested_order_qty) > 0 ? (
                            buy && buy.needsSetup ? (
                              <span className="inline-flex px-2 py-0.5 rounded bg-red-50 border border-red-200 text-[11px] font-bold text-red-700">
                                Set pack size
                              </span>
                            ) : (
                              <div>
                                <span className="font-semibold text-zinc-900">
                                  {chosen
                                    ? `${formatQty(buy.qty)} × ${buy.unit}`
                                    : `Make ~${formatQty(item.suggested_make_qty)} pcs`}
                                </span>
                                {chosen && buy.conversionFactor !== 1 && (
                                  <div className="text-[11px] text-zinc-500">
                                    = {formatQty(buy.totalStock)} pcs total
                                  </div>
                                )}
                              </div>
                            )
                          ) : (
                            <span className="text-xs text-zinc-400">
                              {item.waste_risk_qty > 0 ? 'Hold off (near expiry cap)' : 'Not needed'}
                            </span>
                          )}
                          {item.open_po_count > 0 && (
                            <div className="mt-1">
                              <span
                                title={item.open_pos
                                  .map(
                                    (p) =>
                                      `${p.supplier || 'Supplier'}: ${formatQty(p.remaining_qty)} pcs (${p.status}${p.expected_date ? `, ETA ${p.expected_date}` : ''}${p.overdue ? ', overdue' : ''})`
                                  )
                                  .join('\n')}
                                className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                                  item.open_pos.some((p) => p.overdue)
                                    ? 'bg-red-50 border-red-200 text-red-700'
                                    : 'bg-sky-50 border-sky-200 text-sky-800'
                                }`}
                              >
                                On order: {formatQty(item.on_order_qty)} pcs ({item.open_po_count} PO{item.open_po_count === 1 ? '' : 's'}
                                {item.open_pos.some((p) => p.overdue) ? ', overdue' : ''})
                              </span>
                            </div>
                          )}
                          {item.waste_risk_qty > 0 && (
                            <div className="mt-1">
                              <span className="inline-flex px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800">
                                May spoil before use: ~{formatQty(item.waste_risk_qty)} pcs
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!noSupplier && (
                              <button
                                type="button"
                                onClick={() => onOpenSingleItemPO(item)}
                                disabled={Boolean(buy?.needsSetup)}
                                title={`Order ${item.name} from ${chosen.supplier_name}`}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                  needsOrder
                                    ? 'bg-zinc-900 hover:bg-black text-white'
                                    : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700'
                                }`}
                              >
                                Order
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenForecastDetail(item.product_id)}
                              className="px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-semibold transition-colors cursor-pointer"
                            >
                              See charts
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredProductStock.length > pageSize && (
              <div className="px-4 py-3 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
                <div>
                  Showing <span className="font-semibold text-zinc-900">{(prodStockPage - 1) * pageSize + 1}</span> to{' '}
                  <span className="font-semibold text-zinc-900">
                    {Math.min(prodStockPage * pageSize, filteredProductStock.length)}
                  </span>{' '}
                  of <span className="font-semibold text-zinc-900">{filteredProductStock.length}</span> stocked products
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setProdStockPage((p) => Math.max(1, p - 1))}
                    disabled={prodStockPage <= 1}
                    className="px-2.5 py-1 rounded border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 cursor-pointer font-medium text-zinc-700"
                  >
                    Previous
                  </button>
                  <span className="px-2 font-semibold text-zinc-800">
                    {prodStockPage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setProdStockPage((p) => Math.min(totalPages, p + 1))}
                    disabled={prodStockPage >= totalPages}
                    className="px-2.5 py-1 rounded border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 cursor-pointer font-medium text-zinc-700"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default ProductRestockTab;
