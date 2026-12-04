import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { getForecast, refreshForecast } from '../../../api/analyticsApi';
import { getReorderPlan, getProductReorderPlan } from '../../../api/inventoryApi';
import { suggestedPurchase } from '../utils/forecastUtils';
import { getCurrentUser } from '../../../utils/authUtils';

export const ING_PAGE_SIZE = 15;
export const PROD_PAGE_SIZE = 15;

export const NEEDS_ORDER_ALERTS = ['OUT_OF_STOCK', 'CANNOT_MAKE', 'REORDER_NOW'];

const EXPIRING_LEVELS = ['CRITICAL', 'WARNING', 'WATCH', 'EXPIRED'];
export const isExpiring = (i) => EXPIRING_LEVELS.includes(i.expiry_level);
export const isUnused = (i) => i.usage_status === 'NOT_IN_ANY_RECIPE';

// Unused ingredients are never suggested for ordering.
const hasSupplier = (item) => (item.available_suppliers || []).length > 0 && !isUnused(item);

const getInitialTab = () => {
  if (typeof window !== 'undefined' && window.location.hash.includes('/')) {
    const sub = window.location.hash.split('/')[1];
    if (sub === 'ingredients' || sub === 'product_stock' || sub === 'products') return sub;
  }
  try {
    const saved = localStorage.getItem('coftea_forecasting_tab');
    if (saved === 'ingredients' || saved === 'product_stock' || saved === 'products') return saved;
  } catch {
    /* ignore storage/history errors */
  }
  return 'ingredients';
};

const compareBy = (field, dir, getVal) => (a, b) => {
  const av = getVal(a, field);
  const bv = getVal(b, field);
  if (typeof av === 'string' || typeof bv === 'string') {
    const r = String(av ?? '').localeCompare(String(bv ?? ''));
    return dir === 'asc' ? r : -r;
  }
  // Missing numbers (null) always sort last.
  if (av == null && bv == null) return 0;
  if (av == null) return 1;
  if (bv == null) return -1;
  return dir === 'asc' ? av - bv : bv - av;
};

const LONG_HORIZON = 56; // matches the server's 8-week history window

const getSortVal =(r, f) => (f === 'name' ? r.name : r[f] == null ? null : Number(r[f]));

/**
 * State, data fetching, filtering, sorting, pagination, selection and PO / detail
 * modal handlers for DemandForecasting.
 */
export const useDemandForecasting = ({ onOrderToPO = null } = {}) => {
  const [activeTab, setActiveTab] = useState(getInitialTab); // 'ingredients' | 'products'
  const canRefresh = ['Owner', 'Admin'].includes(getCurrentUser()?.role);

  const handleTabSwitch = (tab) => setActiveTab(tab);

  useEffect(() => {
    try {
      localStorage.setItem('coftea_forecasting_tab', activeTab);
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `#Forecasting/${activeTab}`);
      }
    } catch {
      /* ignore storage/history errors */
    }
  }, [activeTab]);

  const [infoModalOpen, setInfoModalOpen] = useState(false);

  const [reorderPlan, setReorderPlan] = useState([]);
  const [loadingIngredients, setLoadingIngredients] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'ORDER' | 'WATCH' | 'OK'
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedIngredientIds, setSelectedIngredientIds] = useState([]);
  const [ingPage, setIngPage] = useState(1);
  const [ingSortField, setIngSortField] = useState('days_of_cover');
  const [ingSortDirection, setIngSortDirection] = useState('asc'); // lowest cover first

  const [productReorderPlan, setProductReorderPlan] = useState([]);
  const [loadingProductStock, setLoadingProductStock] = useState(true);
  const [prodStockStatusFilter, setProdStockStatusFilter] = useState('ALL');
  const [prodStockSearch, setProdStockSearch] = useState('');
  const [prodStockCategory, setProdStockCategory] = useState('ALL');
  const [selectedProductStockIds, setSelectedProductStockIds] = useState([]);
  const [prodStockPage, setProdStockPage] = useState(1);
  const [prodStockSortField, setProdStockSortField] = useState('days_of_cover');
  const [prodStockSortDirection, setProdStockSortDirection] = useState('asc');

  const [forecast, setForecast] = useState(null); // full /analytics/forecast response
  const [longRange, setLongRange] = useState(false); // false = 7-day view, true = 56-day view (less accurate)
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [productCategory, setProductCategory] = useState('ALL');
  const [prodPage, setProdPage] = useState(1);
  const [prodSortField, setProdSortField] = useState('next7');
  const [prodSortDirection, setProdSortDirection] = useState('desc'); // highest demand first

  const handleIngSort = (field) => {
    if (ingSortField === field) {
      setIngSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setIngSortField(field);
      setIngSortDirection(field === 'days_of_cover' || field === 'name' ? 'asc' : 'desc');
    }
  };

  const handleProdSort = (field) => {
    if (prodSortField === field) {
      setProdSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setProdSortField(field);
      setProdSortDirection(field === 'name' ? 'asc' : 'desc');
    }
  };

  const handleProdStockSort = (field) => {
    if (prodStockSortField === field) {
      setProdStockSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setProdStockSortField(field);
      setProdStockSortDirection(field === 'days_of_cover' || field === 'name' || field === 'stock' ? 'asc' : 'desc');
    }
  };

  const [detailProduct, setDetailProduct] = useState(null);

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((type, message) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  const fetchIngredientForecast = useCallback(async () => {
    try {
      setLoadingIngredients(true);
      const res = await getReorderPlan();
      setReorderPlan(Array.isArray(res) ? res : []);
    } catch (err) {
      console.error('Failed to fetch reorder plan:', err);
      showToast('error', 'Failed to load ingredient restock plan.');
    } finally {
      setLoadingIngredients(false);
    }
  }, [showToast]);

  const fetchProductStockPlan = useCallback(async () => {
    try {
      setLoadingProductStock(true);
      const res = await getProductReorderPlan();
      setProductReorderPlan(Array.isArray(res) ? res : []);
    } catch (err) {
      console.error('Failed to fetch product reorder plan:', err);
    } finally {
      setLoadingProductStock(false);
    }
  }, []);

  const fetchProductForecasts = useCallback(async () => {
    try {
      setLoadingProducts(true);
      const [fc, plan] = await Promise.all([
        getForecast(longRange ? LONG_HORIZON : 14),
        getProductReorderPlan().catch(() => []), // stock cover is a bonus: the forecast still shows without it
      ]);
      const safePlan = Array.isArray(plan) ? plan : [];
      if (safePlan.length > 0) setProductReorderPlan(safePlan);
      const stockById = new Map(safePlan.map((p) => [p.product_id, p]));
      const merged = {
        ...fc,
        products: (fc.products || []).map((p) => ({ ...p, stockPlan: stockById.get(p.product_id) || null })),
      };
      setForecast(merged);
      return merged;
    } catch (err) {
      console.error('Failed to fetch product forecasts:', err);
      showToast('error', 'Failed to load product demand forecast.');
      return null;
    } finally {
      setLoadingProducts(false);
    }
  }, [showToast, longRange]);

  // The table's forecast column follows the mode, so keep sorting on it.
  const handleToggleLongRange = (long) => {
    setLongRange(long);
    setProdSortField((f) => (f === 'next7' || f === 'nextHorizon' ? (long ? 'nextHorizon' : 'next7') : f));
  };

  const handleRefreshForecast = async () => {
    try {
      setRefreshing(true);
      await refreshForecast();
      await Promise.all([fetchProductForecasts(), fetchIngredientForecast(), fetchProductStockPlan()]);
      showToast('success', 'Forecast updated.');
    } catch (err) {
      showToast('error', err.message || 'Could not refresh the forecast.');
    } finally {
      setRefreshing(false);
    }
  };

  const fetchedModeRef = useRef(null); // which mode (short/long) the loaded forecast is for

  useEffect(() => {
    fetchIngredientForecast();
    fetchProductStockPlan();
  }, [fetchIngredientForecast, fetchProductStockPlan]);

  useEffect(() => {
    if (activeTab === 'products' && fetchedModeRef.current !== longRange) {
      fetchedModeRef.current = longRange;
      fetchProductForecasts();
    }
  }, [activeTab, longRange, fetchProductForecasts]);

  const ingredientData = useMemo(() => {
    const count = (fn) => reorderPlan.filter(fn).length;
    return {
      ingredients: reorderPlan,
      summary: {
        criticalCount: count((i) => NEEDS_ORDER_ALERTS.includes(i.alert)),
        lowStockCount: count((i) => i.alert === 'BELOW_MANUAL_THRESHOLD'),
        healthyCount: count((i) => !i.alert),
        expiringCount: count((i) => Number(i.expiring_before_use_qty) > 0),
        cannotMakeCount: count((i) => i.alert === 'CANNOT_MAKE'),
        expiringLevelCount: count(isExpiring),
        unusedCount: count(isUnused),
      },
    };
  }, [reorderPlan]);

  const categories = useMemo(() => {
    const set = new Set();
    reorderPlan.forEach((item) => {
      if (item.category) set.add(item.category);
    });
    return Array.from(set).sort();
  }, [reorderPlan]);

  const filteredIngredients = useMemo(() => {
    return reorderPlan.filter((item) => {
      if (statusFilter === 'ORDER' && !NEEDS_ORDER_ALERTS.includes(item.alert)) return false;
      if (statusFilter === 'WATCH' && item.alert !== 'BELOW_MANUAL_THRESHOLD') return false;
      if (statusFilter === 'OK' && item.alert) return false;
      if (statusFilter === 'CANNOT_MAKE' && item.alert !== 'CANNOT_MAKE') return false;
      if (statusFilter === 'EXPIRING' && !isExpiring(item)) return false;
      if (statusFilter === 'UNUSED' && !isUnused(item)) return false;
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        if (!item.name?.toLowerCase().includes(q) && !item.category?.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [reorderPlan, statusFilter, selectedCategory, searchTerm]);

  useEffect(() => {
    setIngPage(1);
  }, [statusFilter, selectedCategory, searchTerm, ingSortField, ingSortDirection]);

  const sortedIngredients = useMemo(
    () => [...filteredIngredients].sort(compareBy(ingSortField, ingSortDirection, getSortVal)),
    [filteredIngredients, ingSortField, ingSortDirection]
  );

  const paginatedIngredients = useMemo(() => {
    const start = (ingPage - 1) * ING_PAGE_SIZE;
    return sortedIngredients.slice(start, start + ING_PAGE_SIZE);
  }, [sortedIngredients, ingPage]);

  const productStockData = useMemo(() => {
    const count = (fn) => productReorderPlan.filter(fn).length;
    return {
      items: productReorderPlan,
      summary: {
        criticalCount: count((i) => NEEDS_ORDER_ALERTS.includes(i.alert)),
        orderableCriticalCount: count(
          (i) => NEEDS_ORDER_ALERTS.includes(i.alert) && Number(i.suggested_order_qty) > 0 && (i.available_suppliers || []).length > 0
        ),
        outOfStockCount: count((i) => i.alert === 'OUT_OF_STOCK'),
        lowStockCount: count((i) => i.alert === 'BELOW_MANUAL_THRESHOLD'),
        healthyCount: count((i) => !i.alert),
        expiringCount: count((i) => Number(i.waste_risk_qty) > 0),
      },
    };
  }, [productReorderPlan]);

  const productStockCategories = useMemo(() => {
    const set = new Set();
    productReorderPlan.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [productReorderPlan]);

  const filteredProductStock = useMemo(() => {
    return productReorderPlan.filter((item) => {
      if (prodStockStatusFilter === 'ORDER' && !NEEDS_ORDER_ALERTS.includes(item.alert)) return false;
      if (prodStockStatusFilter === 'WATCH' && item.alert !== 'BELOW_MANUAL_THRESHOLD') return false;
      if (prodStockStatusFilter === 'OK' && item.alert) return false;
      if (prodStockStatusFilter === 'EXPIRING' && !(Number(item.waste_risk_qty) > 0)) return false;
      if (prodStockCategory !== 'ALL' && item.category !== prodStockCategory) return false;
      if (prodStockSearch.trim()) {
        const q = prodStockSearch.toLowerCase();
        if (!item.name?.toLowerCase().includes(q) && !item.category?.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [productReorderPlan, prodStockStatusFilter, prodStockCategory, prodStockSearch]);

  useEffect(() => {
    setProdStockPage(1);
  }, [prodStockStatusFilter, prodStockCategory, prodStockSearch, prodStockSortField, prodStockSortDirection]);

  const sortedProductStock = useMemo(
    () => [...filteredProductStock].sort(compareBy(prodStockSortField, prodStockSortDirection, getSortVal)),
    [filteredProductStock, prodStockSortField, prodStockSortDirection]
  );

  const paginatedProductStock = useMemo(() => {
    const start = (prodStockPage - 1) * ING_PAGE_SIZE;
    return sortedProductStock.slice(start, start + ING_PAGE_SIZE);
  }, [sortedProductStock, prodStockPage]);

  const selectableProductStock = useMemo(
    () => filteredProductStock.filter((item) => (item.available_suppliers || []).length > 0),
    [filteredProductStock]
  );

  const productForecasts = useMemo(() => forecast?.products || [], [forecast]);

  const productCategories = useMemo(() => {
    const set = new Set();
    productForecasts.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set).sort();
  }, [productForecasts]);

  const filteredProducts = useMemo(() => {
    return productForecasts.filter((item) => {
      if (productCategory !== 'ALL' && item.category !== productCategory) return false;
      if (productSearch.trim()) {
        const q = productSearch.toLowerCase();
        if (!item.name?.toLowerCase().includes(q) && !item.category?.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [productForecasts, productCategory, productSearch]);

  useEffect(() => {
    setProdPage(1);
  }, [productCategory, productSearch, prodSortField, prodSortDirection]);

  const sortedProducts = useMemo(
    () => [...filteredProducts].sort(compareBy(prodSortField, prodSortDirection, getSortVal)),
    [filteredProducts, prodSortField, prodSortDirection]
  );

  const paginatedProducts = useMemo(() => {
    const start = (prodPage - 1) * PROD_PAGE_SIZE;
    return sortedProducts.slice(start, start + PROD_PAGE_SIZE);
  }, [sortedProducts, prodPage]);

  const productSummary = useMemo(() => {
    const key = longRange ? 'nextHorizon' : 'next7';
    const total7DayUnits = productForecasts.reduce((sum, p) => sum + (Number(p[key]) || 0), 0);
    const topProduct = productForecasts.reduce(
      (best, p) => (!best || (Number(p[key]) || 0) > (Number(best[key]) || 0) ? p : best),
      null
    );
    const trendingUpCount = productForecasts.filter((p) => p.trendPct > 5).length;
    return { total7DayUnits, topProduct, trendingUpCount };
  }, [productForecasts, longRange]);

  // Selection helpers. Items with no supplier cannot be ordered, so they are never selectable.
  const selectableIngredients = useMemo(
    () => filteredIngredients.filter(hasSupplier),
    [filteredIngredients]
  );

  const getChosenSupplier = useCallback(
    (item) => (item.available_suppliers || [])[0] || null,
    []
  );

  const selectedItems = useMemo(
    () => reorderPlan.filter((i) => selectedIngredientIds.includes(i.id) && hasSupplier(i)),
    [reorderPlan, selectedIngredientIds]
  );

  const selectedPoCount = useMemo(
    () => new Set(selectedItems.map((i) => String(getChosenSupplier(i).supplier_id))).size,
    [selectedItems, getChosenSupplier]
  );

  const handleToggleSelectAll = () => {
    const allSelected =
      selectableIngredients.length > 0 &&
      selectableIngredients.every((i) => selectedIngredientIds.includes(i.id));
    setSelectedIngredientIds(allSelected ? [] : selectableIngredients.map((i) => i.id));
  };

  const handleToggleItemSelect = (id) => {
    setSelectedIngredientIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleClearSelection = () => {
    setSelectedIngredientIds([]);
  };

  const handleResetIngredientFilters = () => {
    setStatusFilter('ALL');
    setSearchTerm('');
    setSelectedCategory('ALL');
  };

  const selectedProductStockItems = useMemo(
    () => productReorderPlan.filter((i) => selectedProductStockIds.includes(i.product_id) && (i.available_suppliers || []).length > 0),
    [productReorderPlan, selectedProductStockIds]
  );

  const selectedProductStockPoCount = useMemo(
    () => new Set(selectedProductStockItems.map((i) => String(getChosenSupplier(i).supplier_id))).size,
    [selectedProductStockItems, getChosenSupplier]
  );

  const handleToggleSelectAllProductStock = () => {
    const allSelected =
      selectableProductStock.length > 0 &&
      selectableProductStock.every((i) => selectedProductStockIds.includes(i.product_id));
    setSelectedProductStockIds(allSelected ? [] : selectableProductStock.map((i) => i.product_id));
  };

  const handleToggleProductStockSelect = (id) => {
    setSelectedProductStockIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleClearProductStockSelection = () => {
    setSelectedProductStockIds([]);
  };

  const handleResetProductStockFilters = () => {
    setProdStockStatusFilter('ALL');
    setProdStockSearch('');
    setProdStockCategory('ALL');
  };

  const buildPoItem = (item, sup, { isProduct = false, qtyOverride = null } = {}) => {
    const baseItem = isProduct ? { ...item, unit: 'pcs' } : item;
    const buy = suggestedPurchase(baseItem, sup);
    const quantity = qtyOverride != null ? qtyOverride : (buy.qty > 0 ? buy.qty : 1);
    return {
      ...(isProduct ? { product_id: item.product_id } : { ingredient_id: item.id }),
      name: item.name,
      quantity,
      unit_price: Number(sup.default_price) > 0 ? Number(sup.default_price) : 0,
      purchase_unit: buy.unit || (isProduct ? 'Piece' : 'Unit'),
      conversion_factor: buy.conversionFactor || 1,
    };
  };

  // Redirect selected restock items into the Purchase Orders module as a supplier-grouped queue.
  const queuePurchaseOrders = (items, { isProduct = false, allowManualFallback = false } = {}) => {
    const groups = new Map();
    const unsized = [];
    const eligible = isProduct
      ? items.filter((item) => (item.available_suppliers || []).length > 0)
      : items.filter(hasSupplier);

    eligible.forEach((item) => {
      const sup = getChosenSupplier(item);
      if (!sup) return;
      const buy = suggestedPurchase(isProduct ? { ...item, unit: 'pcs' } : item, sup);
      if (buy.needsSetup) {
        unsized.push(item.name);
        return;
      }
      const fallbackQty = Math.max(1, Number(item.low_stock_threshold) || 5);
      const qty = buy.qty > 0 ? buy.qty : (allowManualFallback ? fallbackQty : 0);
      if (qty <= 0) return;

      const key = String(sup.supplier_id);
      if (!groups.has(key)) {
        groups.set(key, {
          supplier_id: sup.supplier_id,
          supplier_name: sup.supplier_name || 'Supplier',
          lead_time_days: Number(sup.lead_time_days) || 3,
          items: [],
        });
      }
      groups.get(key).items.push(buildPoItem(item, sup, { isProduct, qtyOverride: qty }));
    });
    if (unsized.length > 0) {
      showToast('error', `Skipped ${unsized.join(', ')}: set the supplier's pack size first.`);
    }
    if (groups.size === 0) {
      if (unsized.length === 0) {
        showToast('error', 'No items with positive restock quantity to order.');
      }
      return;
    }
    const queue = [...groups.values()];
    if (typeof onOrderToPO === 'function') {
      if (isProduct) setSelectedProductStockIds([]);
      else setSelectedIngredientIds([]);
      onOrderToPO(queue);
    } else {
      showToast('error', 'Purchase Orders redirect is not available.');
    }
  };

  const handleOrderAllCritical = () =>
    queuePurchaseOrders(
      reorderPlan.filter((item) => NEEDS_ORDER_ALERTS.includes(item.alert) && Number(item.suggested_order_qty) > 0)
    );

  const handleOpenSingleItemPO = (item) => queuePurchaseOrders([item]);

  const handleOpenBatchPO = () => queuePurchaseOrders(selectedItems);

  const handleOrderAllCriticalProducts = () =>
    queuePurchaseOrders(
      productReorderPlan.filter((item) => NEEDS_ORDER_ALERTS.includes(item.alert) && Number(item.suggested_order_qty) > 0),
      { isProduct: true }
    );

  const handleOpenSingleProductStockPO = (item) =>
    queuePurchaseOrders([item], { isProduct: true, allowManualFallback: true });

  const handleOpenBatchProductStockPO = () =>
    queuePurchaseOrders(selectedProductStockItems, { isProduct: true, allowManualFallback: true });

  const handleOrderProductPO = (productForecast) => {
    if (!productForecast?.stockPlan) return;
    queuePurchaseOrders([productForecast.stockPlan], { isProduct: true, allowManualFallback: true });
  };

  const handleOpenProductDetailById = async (productId) => {
    const existing = (forecast?.products || []).find((p) => p.product_id === productId);
    if (existing) {
      setDetailProduct(existing);
      return;
    }
    const loaded = await fetchProductForecasts();
    const match = (loaded?.products || []).find((p) => p.product_id === productId);
    if (match) {
      setDetailProduct(match);
    } else {
      showToast('error', 'No detailed sales forecast history is available for this item yet.');
    }
  };

  return {
    activeTab,
    handleTabSwitch,
    infoModalOpen,
    setInfoModalOpen,
    canRefresh,
    refreshing,
    handleRefreshForecast,
    forecast,
    ingredientData,
    loadingIngredients,
    statusFilter,
    setStatusFilter,
    searchTerm,
    setSearchTerm,
    selectedCategory,
    setSelectedCategory,
    selectedIngredientIds,
    selectableIngredients,
    selectedPoCount,
    getChosenSupplier,
    ingPage,
    setIngPage,
    ingSortField,
    ingSortDirection,
    handleIngSort,
    categories,
    filteredIngredients,
    paginatedIngredients,
    fetchIngredientForecast,
    handleToggleSelectAll,
    handleToggleItemSelect,
    handleClearSelection,
    handleResetIngredientFilters,
    handleOrderAllCritical,
    handleOpenSingleItemPO,
    handleOpenBatchPO,
    handleOrderProductPO,
    productStockData,
    loadingProductStock,
    prodStockStatusFilter,
    setProdStockStatusFilter,
    prodStockSearch,
    setProdStockSearch,
    prodStockCategory,
    setProdStockCategory,
    productStockCategories,
    filteredProductStock,
    paginatedProductStock,
    selectedProductStockIds,
    selectableProductStock,
    selectedProductStockPoCount,
    prodStockPage,
    setProdStockPage,
    prodStockSortField,
    prodStockSortDirection,
    handleProdStockSort,
    fetchProductStockPlan,
    handleToggleSelectAllProductStock,
    handleToggleProductStockSelect,
    handleClearProductStockSelection,
    handleResetProductStockFilters,
    handleOrderAllCriticalProducts,
    handleOpenSingleProductStockPO,
    handleOpenBatchProductStockPO,
    handleOpenProductDetailById,
    productForecasts,
    loadingProducts,
    productSearch,
    setProductSearch,
    productCategory,
    setProductCategory,
    prodPage,
    setProdPage,
    prodSortField,
    prodSortDirection,
    handleProdSort,
    productCategories,
    filteredProducts,
    paginatedProducts,
    productSummary,
    fetchProductForecasts,
    longRange,
    handleToggleLongRange,
    detailProduct,
    setDetailProduct,
    toast,
    setToast,
  };
};
