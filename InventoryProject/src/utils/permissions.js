import { useSyncExternalStore } from 'react';

// Page-level permissions.
// Keys are the same values used for Dashboard tabs. Staff and
// Custom accounts are restricted to their `permissions` list; Admin, Owner and
// Supplier keep their fixed built-in access.
//
// Keep in sync with server/utils/permissions.js (GRANTABLE_PERMISSIONS).

export const PERMISSION_GROUPS = [
  {
    label: 'Dashboard Overview',
    pages: [{ key: 'Dashboard', label: 'Dashboard Overview' }],
  },
  {
    label: 'POS & Register',
    pages: [
      { key: 'POS', label: 'POS Register, KDS, Voids & Shifts' },
    ],
  },
  {
    label: 'Products & Recipes',
    pages: [
      { key: 'Products', label: 'Menu Catalog' },
      { key: 'ManageProducts', label: 'Add / Modify Products & Categories' },
    ],
  },
  {
    label: 'Inventory & Batches',
    pages: [
      { key: 'RawMaterialTracker', label: 'Raw Material Batches & Stock Count' },
      { key: 'LowStockAlerts', label: 'Low-Stock & Expiry Alerts' },
      { key: 'StockReceived', label: 'Receive Stock & OCR' },
      { key: 'ManageRawMaterials', label: 'Manage Raw Materials' },
      { key: 'ProductStockTracker', label: 'Direct Product Stock' },
      { key: 'ReportWastage', label: 'Report Wastage' },
    ],
  },
  {
    label: 'Purchasing & Suppliers',
    pages: [
      { key: 'PurchaseOrders', label: 'Purchase Orders' },
      { key: 'ManageSuppliers', label: 'Manage Suppliers' },
    ],
  },
  {
    label: 'Analytics & Reports',
    pages: [
      { key: 'Forecasting', label: 'AI Demand Forecasting' },
      { key: 'SalesSummaryReport', label: 'Sales Summary (D/W/M/Y)' },
      { key: 'Reports', label: 'Reports & Exports' },
      { key: 'SalesReceiptJournal', label: 'Receipt Journal' },
      { key: 'AuditLogs', label: 'Audit Logs' },
    ],
  },
];

export const ALL_PERMISSION_KEYS = PERMISSION_GROUPS.flatMap((g) => g.pages.map((p) => p.key));

// Default access for Staff accounts that have no custom permission list
export const STAFF_DEFAULT_PERMISSIONS = [
  'POS',
  'Products',
  'RawMaterialTracker',
  'LowStockAlerts',
  'StockReceived',
  'ProductStockTracker',
  'ReportWastage',
];

// Tabs that are never grantable through page permissions
const OWNER_ONLY_TABS = ['TransactionLogs', 'FeatureSwitches'];

// Owner feature config, loaded from /api/features. Fails closed: Dashboard waits for `loaded`.
// disabled = off for everyone (server-enforced). hidden = removed from menus/pages for the
// caller's role only (client-side, NOT a security lock). Dotted keys (POS.KDS) follow their parent.
let store = { disabled: new Set(), hidden: new Set(), subFeatures: {}, loaded: false, error: null, version: 0 };
const listeners = new Set();
const setStore = (patch) => { store = { ...store, ...patch, version: store.version + 1 }; listeners.forEach((l) => l()); };

export const subscribeFeatures = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getFeatureStore = () => store;
export const setFeatureConfig = ({ disabled, hidden, subFeatures } = {}) =>
  setStore({
    disabled: new Set(disabled || []),
    hidden: new Set(hidden || []),
    subFeatures: subFeatures || store.subFeatures,
    loaded: true,
    error: null,
  });
// Once a config is loaded, a failed refresh keeps it (stale beats an error screen mid-shift).
export const setFeatureLoadError = (error) => !store.loaded && setStore({ loaded: false, error: error || new Error('Failed to load') });
/** React hook: re-renders the caller whenever the feature config changes. */
export const useFeatureStore = () => useSyncExternalStore(subscribeFeatures, getFeatureStore);
// Back-compat for old callers.
export const setDisabledFeatures = (keys) => setFeatureConfig({ disabled: keys, hidden: [...store.hidden] });

const offIn = (set, key) => set.has(key) || (store.subFeatures[key] !== undefined && set.has(store.subFeatures[key]));
export const isFeatureDisabled = (key) => offIn(store.disabled, key);
export const isFeatureHidden = (key) => offIn(store.hidden, key);
/** Sub-feature (or page) is usable: neither switched off nor hidden for this role. */
export const canUseFeature = (key) => !isFeatureDisabled(key) && !isFeatureHidden(key);
export const isSubFeatureOff = (key) => !canUseFeature(key);
const SUBTAB_FEATURE = {
  'POS/KDS': 'POS.KDS', 'POS/VOIDS': 'POS.Voids', 'POS/SHIFTS': 'POS.Shifts',
  'RawMaterialTracker/STOCKTAKE': 'Inventory.Stocktake', 'ManageProducts/CATEGORIES': 'ManageProducts.Categories',
};
const pageOff = (key) => !canUseFeature(key);

/** True for accounts whose access is driven by a permission list. */
export const usesPagePermissions = (user) =>
  !!user && (user.role === 'Staff' || user.role === 'Custom');

/** Returns the effective permission list for Staff/Custom accounts. */
export const getUserPermissions = (user) => {
  if (!usesPagePermissions(user)) return [];
  if (Array.isArray(user.permissions) && user.permissions.length > 0) {
    return user.permissions.filter((p) => ALL_PERMISSION_KEYS.includes(p) && !pageOff(p));
  }
  return user.role === 'Staff' ? STAFF_DEFAULT_PERMISSIONS.filter((p) => !pageOff(p)) : [];
};

/** Whether the user may open the given Dashboard tab (supports base/sub routes like POS/KDS). */
export const canAccess = (user, tab) => {
  if (!user) return false;
  const [baseTab, subTab] = String(tab || '').split('/');
  if (!baseTab) return false;
  if (OWNER_ONLY_TABS.includes(baseTab)) return user.role === 'Owner';
  if (pageOff(baseTab)) return false;
  if (subTab && SUBTAB_FEATURE[tab] && pageOff(SUBTAB_FEATURE[tab])) return false;
  if (baseTab === 'POS' && subTab === 'SETUP') {
    return user.role === 'Owner' || user.role === 'Admin';
  }
  if (baseTab === 'AccountManager') {
    if (subTab === 'PINS' && pageOff('POS')) return false;
    return user.role === 'Owner' || user.role === 'Admin';
  }
  if (user.role === 'Owner' || user.role === 'Admin') return true;
  if (user.role === 'Supplier') return baseTab === 'SupplierPortal';
  return getUserPermissions(user).includes(baseTab);
};

/** Display name for a user's role (custom role name when applicable). */
export const getRoleLabel = (user) =>
  user?.role === 'Custom' ? user.custom_role_name || 'Custom' : user?.role || '';


/** Server only allows Owner/Admin/Custom to submit stocktakes (not Staff). */
export const canStocktake = (user) => !!user && user.role !== 'Staff' && user.role !== 'Supplier';
