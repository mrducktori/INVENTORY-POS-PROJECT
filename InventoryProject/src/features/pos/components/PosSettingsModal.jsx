import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { getPosSettings, updatePosSettings } from '../../../api/posApi';
import { uploadCmsImage } from '../../../api/cmsApi';
import SearchableIngredientSelect from '../../../components/shared/SearchableIngredientSelect';
import InfoTip from '../../../components/shared/InfoTip';
import { getCurrentUser } from '../../../utils/authUtils';
import { PROOF_MODES, resolvePaymentMethods } from './paymentMethodDefaults';

const BUILTIN_DISCOUNT_IDS = new Set(['SENIOR', 'PWD', 'STUDENT', 'STAFF']);
const RESERVED_DISCOUNT_IDS = new Set(['NONE', 'PROMO', 'PROMO_CODE', 'CUSTOM']);

const DEFAULT_DISCOUNT_TYPES = [
  { id: 'SENIOR', label: 'Senior Citizen', rate_percent: 20, requires_id: true, vat_exempt: true, active: true },
  { id: 'PWD', label: 'PWD', rate_percent: 20, requires_id: true, vat_exempt: true, active: true },
  { id: 'STUDENT', label: 'Student', rate_percent: 10, requires_id: false, vat_exempt: false, active: true },
  { id: 'STAFF', label: 'Employee / Staff', rate_percent: 15, requires_id: false, vat_exempt: false, active: true }
];

const buildDefaultSettings = (initial = null) => {
  const presets = initial?.discount_presets || {};
  const discountTypes = Array.isArray(initial?.discount_types) && initial.discount_types.length > 0
    ? initial.discount_types.map((d) => ({ ...d }))
    : DEFAULT_DISCOUNT_TYPES.map((def) => ({
        ...def,
        rate_percent:
          def.id === 'SENIOR' && presets.senior_rate !== undefined
            ? Math.round(presets.senior_rate * 10000) / 100
            : def.id === 'PWD' && presets.pwd_rate !== undefined
            ? Math.round(presets.pwd_rate * 10000) / 100
            : def.id === 'STUDENT' && presets.student_rate !== undefined
            ? Math.round(presets.student_rate * 10000) / 100
            : def.id === 'STAFF' && presets.staff_rate !== undefined
            ? Math.round(presets.staff_rate * 10000) / 100
            : def.rate_percent
      }));

  return {
    promo_codes: Array.isArray(initial?.promo_codes)
      ? initial.promo_codes.map((p) => ({ ...p }))
      : [
          { code: 'COFTEA10', type: 'PERCENT', value: 10, min_subtotal: 0, active: true, description: '10% off order' },
          { code: 'COFTEA20', type: 'PERCENT', value: 20, min_subtotal: 0, active: true, description: '20% off order' },
          { code: 'WELCOME50', type: 'FIXED', value: 50, min_subtotal: 200, active: true, description: '₱50 off min ₱200' },
          { code: 'B1T1', type: 'B1T1', value: 0, min_subtotal: 0, active: true, description: 'Buy 1 Take 1 (free lowest item)' }
        ],
    discount_types: discountTypes,
    statutory_unlocked: initial?.statutory_unlocked === true,
    discount_presets: {
      senior_rate: presets.senior_rate ?? 0.20,
      pwd_rate: presets.pwd_rate ?? 0.20,
      student_rate: presets.student_rate ?? 0.10,
      staff_rate: presets.staff_rate ?? 0.15
    },
  payment_methods: resolvePaymentMethods(initial?.payment_methods),
  allow_split: initial?.allow_split !== false,
  max_split_legs: Math.min(5, Math.max(2, Number(initial?.max_split_legs) || 2)),
  takeout_packaging: {
    carrier_ingredient_id: initial?.takeout_packaging?.carrier_ingredient_id || null,
    carrier_qty_per_order: initial?.takeout_packaging?.carrier_qty_per_order ?? 1,
    apply_to_takeout: initial?.takeout_packaging?.apply_to_takeout !== false,
    apply_to_delivery: initial?.takeout_packaging?.apply_to_delivery !== false
  }
  };
};

const PosSettingsModal = ({ allIngredients = [], initialSettings = null, onSaved, onClose }) => {
  const [activeTab, setActiveTab] = useState('PROMOS');
  const [settings, setSettings] = useState(() => buildDefaultSettings(initialSettings));
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [uploadingProvider, setUploadingProvider] = useState(null);
  const [notice, setNotice] = useState({ type: '', text: '' });
  const [showPromoGuide, setShowPromoGuide] = useState(false);
  const isOwner = getCurrentUser()?.role === 'Owner';
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savedStatutoryUnlocked, setSavedStatutoryUnlocked] = useState(Boolean(initialSettings?.statutory_unlocked));

  const [newPromo, setNewPromo] = useState({
    code: '',
    type: 'PERCENT',
    value: '',
    min_subtotal: '0',
    description: ''
  });

  const [newDiscount, setNewDiscount] = useState({
    label: '',
    rate_percent: '',
    requires_id: false,
    vat_exempt: false
  });

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        setLoading(true);
        const data = await getPosSettings();
        if (mounted && data) {
          setSettings(buildDefaultSettings(data));
          setSavedStatutoryUnlocked(Boolean(data.statutory_unlocked));
          setLoadFailed(false);
        }
      } catch (err) {
        if (mounted) {
          setLoadFailed(true);
          setNotice({ type: 'error', text: err.message || 'Failed to load POS settings.' });
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [reloadKey]);

  const handleAddPromo = (e) => {
    e.preventDefault();
    setNotice({ type: '', text: '' });
    const cleanCode = newPromo.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 2 || cleanCode.length > 30) {
      setNotice({ type: 'error', text: 'Promo code must be 2 to 30 alphanumeric characters.' });
      return;
    }
    if (settings.promo_codes.some((p) => p.code.toUpperCase() === cleanCode)) {
      setNotice({ type: 'error', text: `Promo code "${cleanCode}" already exists.` });
      return;
    }
    const pType = newPromo.type;
    const valNum = pType === 'B1T1' ? 0 : parseFloat(newPromo.value);
    if (pType === 'PERCENT' && (!Number.isFinite(valNum) || valNum <= 0 || valNum > 100)) {
      setNotice({ type: 'error', text: 'Percent promo value must be between 1 and 100.' });
      return;
    }
    if (pType === 'FIXED' && (!Number.isFinite(valNum) || valNum <= 0 || valNum > 100000)) {
      setNotice({ type: 'error', text: 'Fixed discount value must be between ₱1 and ₱100,000.' });
      return;
    }
    const minSub = Math.max(0, Math.min(100000, parseFloat(newPromo.min_subtotal) || 0));

    setSettings((prev) => ({
      ...prev,
      promo_codes: [
        ...prev.promo_codes,
        {
          code: cleanCode,
          type: pType,
          value: valNum,
          min_subtotal: minSub,
          active: true,
          description:
            newPromo.description.trim() ||
            (pType === 'PERCENT'
              ? `${valNum}% off`
              : pType === 'FIXED'
              ? `₱${valNum} off`
              : 'Buy 1 Take 1')
        }
      ]
    }));
    setNewPromo({ code: '', type: 'PERCENT', value: '', min_subtotal: '0', description: '' });
  };

  const handleTogglePromo = (idx) => {
    setSettings((prev) => ({
      ...prev,
      promo_codes: prev.promo_codes.map((p, i) => (i === idx ? { ...p, active: !p.active } : p))
    }));
  };

  const handleRemovePromo = (idx) => {
    setSettings((prev) => ({
      ...prev,
      promo_codes: prev.promo_codes.filter((_, i) => i !== idx)
    }));
  };

  const handleDiscountFieldChange = (idx, field, value) => {
    setSettings((prev) => ({
      ...prev,
      discount_types: prev.discount_types.map((d, i) => (i === idx ? { ...d, [field]: value } : d))
    }));
  };

  const handleRemoveDiscountType = (idx) => {
    setSettings((prev) => ({
      ...prev,
      discount_types: prev.discount_types.filter((_, i) => i !== idx)
    }));
  };

  const handleAddDiscountType = (e) => {
    e.preventDefault();
    setNotice({ type: '', text: '' });
    const cleanLabel = newDiscount.label.trim();
    if (!cleanLabel) {
      setNotice({ type: 'error', text: 'Discount name is required.' });
      return;
    }
    const cleanId = cleanLabel
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30);
    if (cleanId.length < 2 || RESERVED_DISCOUNT_IDS.has(cleanId)) {
      setNotice({ type: 'error', text: 'Please enter a distinct discount name (at least 2 characters).' });
      return;
    }
    if (settings.discount_types.some((d) => d.id === cleanId || d.label.toLowerCase() === cleanLabel.toLowerCase())) {
      setNotice({ type: 'error', text: `Discount type "${cleanLabel}" already exists.` });
      return;
    }
    const rateVal = parseFloat(newDiscount.rate_percent);
    if (!Number.isFinite(rateVal) || rateVal <= 0 || rateVal > 100) {
      setNotice({ type: 'error', text: 'Discount percentage must be between 0.1% and 100%.' });
      return;
    }

    setSettings((prev) => ({
      ...prev,
      discount_types: [
        ...prev.discount_types,
        {
          id: cleanId,
          label: cleanLabel.slice(0, 60),
          rate_percent: Math.round(rateVal * 100) / 100,
          requires_id: Boolean(newDiscount.requires_id),
          vat_exempt: Boolean(newDiscount.vat_exempt),
          active: true
        }
      ]
    }));
    setNewDiscount({ label: '', rate_percent: '', requires_id: false, vat_exempt: false });
  };

  const handleMethodChange = (id, field, value) => {
    setSettings((prev) => ({
      ...prev,
      payment_methods: prev.payment_methods.map((m) => {
        if (m.id !== id) return m;
        const next = { ...m, [field]: value };
        if (field === 'proof_mode') {
          if (value === 'BOTH') next.requires_reference = true;
          else if (value === 'PHOTO' || value === 'EITHER' || value === 'PAYMONGO') next.requires_reference = false;
          else if (value === 'REFERENCE' && m.proof_mode !== 'REFERENCE') next.requires_reference = true;
        }
        return next;
      })
    }));
  };

  const handleUploadQrImage = async (provider, e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice({ type: '', text: '' });

    if (file.size > 5 * 1024 * 1024) {
      setNotice({ type: 'error', text: 'QR image file must be 5 MB or smaller.' });
      return;
    }

    try {
      setUploadingProvider(provider);
      // Goes through the server's validated upload endpoint (checks it's really an image)
      // instead of uploading straight to storage with the public anon key.
      const publicUrl = await uploadCmsImage(file, `pos-qr-${provider.toLowerCase()}`);

      handleMethodChange(provider, 'qr_image_url', publicUrl);
      setNotice({ type: 'success', text: `${provider} QR image uploaded. Click Save Setup to apply.` });
    } catch (err) {
      setNotice({ type: 'error', text: err.message || `Failed to upload ${provider} QR image.` });
    } finally {
      setUploadingProvider(null);
    }
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setNotice({ type: '', text: '' });
      const saved = await updatePosSettings({ ...settings, confirm_password: confirmPassword });
      setConfirmPassword('');
      setSettings(buildDefaultSettings(saved));
      setSavedStatutoryUnlocked(Boolean(saved?.statutory_unlocked));
      onSaved?.(saved);
      setNotice({ type: 'success', text: 'POS Store Setup saved and active across registers.' });
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Failed to save POS Store Setup.' });
    } finally {
      setSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[99990] p-4 flex justify-center items-start pt-6 sm:pt-10 pb-12 animate-[modalBackdropFadeIn_0.2s_ease-out]"
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[calc(100vh-4rem)] animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gray-900 text-white px-6 py-4 flex justify-between items-center shrink-0">
          <div>
            <h2 className="m-0 text-lg md:text-xl font-bold tracking-wide">POS Store Setup</h2>
            <p className="m-0 text-xs text-gray-300 font-medium mt-0.5">
              Configure promos, discount rates, payment methods, and take-out packaging.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="text-gray-300 hover:text-white transition-colors bg-transparent border-none cursor-pointer p-1"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-6 py-3 bg-gray-50 border-b border-gray-200 flex flex-wrap gap-2 shrink-0">
          {[
            { id: 'PROMOS', label: 'Promos & Discounts' },
            { id: 'QR_WALLETS', label: 'Payment Methods' },
            { id: 'PACKAGING_KDS', label: 'Packaging' }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider border transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-gray-900 text-white border-gray-900 shadow-xs'
                  : 'bg-white text-gray-600 border-gray-200 hover:text-gray-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {notice.text && (
            <div
              className={`p-3.5 rounded-xl text-xs md:text-sm font-bold border ${
                notice.type === 'error'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {notice.text}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-gray-500">Loading POS store configuration...</div>
          ) : (
            <>
              {activeTab === 'PROMOS' && (
                <div className="space-y-6">
                  <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 space-y-3">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h3 className="m-0 text-sm font-extrabold text-gray-900 uppercase tracking-wider">
                          Itemized Discount Types ({settings.discount_types.length})
                        </h3>
                        <InfoTip
                          position="bottom"
                          text="Configure built-in and custom statutory or store discount rules. Active items appear as selectable discount buttons at POS checkout."
                        />
                      </div>
                      <p className="m-0 text-xs text-gray-500 mt-0.5">
                        Configure percentages, ID verification, and VAT-exempt status for statutory and store discounts. Changes apply immediately at POS checkout if laws or store policies change.
                      </p>
                    </div>

                    {isOwner && (
                      <div className={`rounded-lg border px-3 py-2.5 text-xs ${settings.statutory_unlocked ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-white border-gray-200 text-gray-600'}`}>
                        {settings.statutory_unlocked ? (
                          <p className="m-0 font-semibold">
                            Senior Citizen and PWD rates are unlocked. Only change them to match the current law (RA 9994 / RA 10754).
                          </p>
                        ) : (
                          <p className="m-0">Senior Citizen and PWD rates are fixed by law. Owners can unlock them if the law changes.</p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSettings((p) => ({ ...p, statutory_unlocked: !p.statutory_unlocked }))}
                            className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-800 font-bold cursor-pointer hover:bg-gray-100"
                          >
                            {settings.statutory_unlocked ? 'Lock again' : 'Unlock Senior / PWD rates'}
                          </button>
                          {(settings.statutory_unlocked || savedStatutoryUnlocked) && (
                            <input
                              type="password"
                              autoComplete="current-password"
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="Your password (needed to save changes here)"
                              aria-label="Your password, needed to save Senior and PWD changes"
                              className="flex-1 min-w-[220px] px-3 py-1.5 border border-gray-300 rounded-lg bg-white text-gray-900"
                            />
                          )}
                        </div>
                      </div>
                    )}

                    <div className="border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100 bg-white">
                      {settings.discount_types.map((d, idx) => {
                        const isBuiltIn = BUILTIN_DISCOUNT_IDS.has(d.id);
                        const isLegal = (d.id === 'SENIOR' || d.id === 'PWD') && !settings.statutory_unlocked; // fixed by RA 9994 / RA 10754 unless the Owner unlocks them
                        return (
                          <div
                            key={d.id}
                            className="p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-gray-50/70"
                          >
                            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                              <input
                                type="text"
                                maxLength={60}
                                value={d.label}
                                onChange={(e) => handleDiscountFieldChange(idx, 'label', e.target.value)}
                                className="flex-1 min-w-[160px] px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-bold text-gray-900 bg-white"
                              />
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  min="0.1"
                                  max="100"
                                  step="0.5"
                                  value={d.rate_percent}
                                  disabled={isLegal}
                                  onChange={(e) =>
                                    handleDiscountFieldChange(
                                      idx,
                                      'rate_percent',
                                      e.target.value === '' ? '' : Math.min(100, Math.max(0.1, Number(e.target.value)))
                                    )
                                  }
                                  className="w-20 px-2.5 py-1.5 border border-gray-300 rounded-lg text-xs font-bold font-mono bg-white text-right disabled:bg-gray-100 disabled:text-gray-500"
                                />
                                <span className="text-xs font-bold text-gray-600">%</span>
                                {isLegal && <span className="text-[10px] font-semibold text-gray-500 ml-1">Set by law</span>}
                                {!isLegal && (d.id === 'SENIOR' || d.id === 'PWD') && <span className="text-[10px] font-semibold text-amber-700 ml-1">Unlocked</span>}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 shrink-0">
                              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={Boolean(d.requires_id)}
                                  disabled={isLegal}
                                  onChange={(e) => handleDiscountFieldChange(idx, 'requires_id', e.target.checked)}
                                  className="w-3.5 h-3.5 accent-gray-900"
                                />
                                Requires ID #
                              </label>
                              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={Boolean(d.vat_exempt)}
                                  disabled={isLegal}
                                  onChange={(e) => handleDiscountFieldChange(idx, 'vat_exempt', e.target.checked)}
                                  className="w-3.5 h-3.5 accent-gray-900"
                                />
                                VAT-Exempt
                              </label>
                              <button
                                type="button"
                                onClick={() => handleDiscountFieldChange(idx, 'active', d.active === false)}
                                disabled={isLegal}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase border disabled:cursor-not-allowed ${isLegal ? '' : 'cursor-pointer'} ${
                                  d.active !== false
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-gray-100 text-gray-500 border-gray-200'
                                }`}
                              >
                                {d.active !== false ? 'Active' : 'Disabled'}
                              </button>
                              {!isBuiltIn && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDiscountType(idx)}
                                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 cursor-pointer"
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <form onSubmit={handleAddDiscountType} className="pt-3 border-t border-gray-200/80 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-4 flex flex-col gap-1">
                        <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                          Discount Name *
                        </label>
                        <input
                          type="text"
                          maxLength={60}
                          placeholder="e.g. Solo Parent, VIP"
                          value={newDiscount.label}
                          onChange={(e) => setNewDiscount({ ...newDiscount, label: e.target.value })}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-semibold bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2 flex flex-col gap-1">
                        <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                          Rate (%) *
                        </label>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0.1"
                            max="100"
                            step="0.5"
                            placeholder="10"
                            value={newDiscount.rate_percent}
                            onChange={(e) => setNewDiscount({ ...newDiscount, rate_percent: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold font-mono bg-white"
                          />
                          <span className="text-xs font-bold text-gray-600">%</span>
                        </div>
                      </div>
                      <label className="sm:col-span-2 inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer pb-2">
                        <input
                          type="checkbox"
                          checked={newDiscount.requires_id}
                          onChange={(e) => setNewDiscount({ ...newDiscount, requires_id: e.target.checked })}
                          className="w-3.5 h-3.5 accent-gray-900"
                        />
                        <span>Requires ID</span>
                        <InfoTip text="Prompts cashier for Customer Full Name and ID Number at POS checkout." />
                      </label>
                      <label className="sm:col-span-2 inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer pb-2">
                        <input
                          type="checkbox"
                          checked={newDiscount.vat_exempt}
                          onChange={(e) => setNewDiscount({ ...newDiscount, vat_exempt: e.target.checked })}
                          className="w-3.5 h-3.5 accent-gray-900"
                        />
                        <span>VAT-Exempt</span>
                        <InfoTip text="Applies 12% VAT-exempt breakdown math on receipt (e.g. Senior Citizen / PWD)." />
                      </label>
                      <button
                        type="submit"
                        className="sm:col-span-2 px-3 py-2 bg-gray-900 hover:bg-black text-white rounded-lg text-xs font-bold uppercase tracking-wider cursor-pointer border-none"
                      >
                        + Add Type
                      </button>
                    </form>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="m-0 text-sm font-extrabold text-gray-900 uppercase tracking-wider">
                        Promo Codes &amp; B1T1 Deals ({settings.promo_codes.length})
                      </h3>
                    </div>

                    {settings.promo_codes.length > 0 ? (
                      <div className="border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100">
                        {settings.promo_codes.map((p, idx) => (
                          <div
                            key={p.code}
                            className="p-3 bg-white flex flex-wrap items-center justify-between gap-3 hover:bg-gray-50/70"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono font-extrabold text-sm text-gray-900">{p.code}</span>
                                <span className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 text-[10px] font-bold uppercase text-zinc-700">
                                  {p.type === 'PERCENT'
                                    ? `${p.value}% OFF`
                                    : p.type === 'FIXED'
                                    ? `-₱${Number(p.value).toFixed(2)}`
                                    : 'BUY 1 TAKE 1'}
                                </span>
                                {Number(p.min_subtotal) > 0 && (
                                  <span className="text-[11px] font-semibold text-gray-500">
                                    Min ₱{Number(p.min_subtotal).toFixed(2)}
                                  </span>
                                )}
                              </div>
                              {p.description && (
                                <div className="text-xs text-gray-500 mt-0.5">{p.description}</div>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleTogglePromo(idx)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase border cursor-pointer ${
                                  p.active
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-gray-100 text-gray-500 border-gray-200'
                                }`}
                              >
                                {p.active ? 'Active' : 'Disabled'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemovePromo(idx)}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-6 text-center bg-gray-50 border border-dashed border-gray-200 rounded-xl text-xs text-gray-500">
                        No promo codes configured yet.
                      </div>
                    )}

                    <form onSubmit={handleAddPromo} className="p-4 bg-gray-50 border border-gray-200 rounded-xl space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-extrabold text-gray-800 uppercase tracking-wider">
                            Add Promo Code
                          </span>
                          <InfoTip
                            position="bottom"
                            text="Create promo codes or Buy 1 Take 1 deals that cashiers can select during payment."
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowPromoGuide((v) => !v)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            showPromoGuide
                              ? 'bg-gray-900 text-white border-gray-900'
                              : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                          }`}
                        >
                          <svg className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <circle cx="12" cy="12" r="10" />
                            <line x1="12" y1="16" x2="12" y2="12" />
                            <line x1="12" y1="8" x2="12.01" y2="8" />
                          </svg>
                          {showPromoGuide ? 'Hide Guide' : 'Field Guide'}
                        </button>
                      </div>

                      {showPromoGuide && (
                        <div className="p-3.5 bg-white border border-gray-200 rounded-xl text-xs text-gray-600 space-y-2">
                          <div className="font-bold text-gray-900">How Promo Code Fields Work</div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 leading-relaxed">
                            <div>
                              <strong className="text-gray-800">1. Promo Code:</strong> 2–30 uppercase letters or numbers (e.g. <code className="font-mono text-gray-900">SUMMER15</code>, <code className="font-mono text-gray-900">WELCOME50</code>). Shown as a quick-select button in Payment.
                            </div>
                            <div>
                              <strong className="text-gray-800">2. Discount Type:</strong> Choose <strong>Percent (% Off)</strong>, <strong>Fixed Amount (₱ Off)</strong>, or <strong>Buy 1 Take 1</strong> (automatically deducts the lowest-priced item when 2+ items are ordered).
                            </div>
                            <div>
                              <strong className="text-gray-800">3. Discount Value:</strong> Enter <code className="font-mono text-gray-900">1–100</code> for Percent or <code className="font-mono text-gray-900">₱1–₱100,000</code> for Fixed Amount. Leave blank for Buy 1 Take 1.
                            </div>
                            <div>
                              <strong className="text-gray-800">4. Min. Order Subtotal (₱):</strong> Minimum cart total needed before the promo applies. Keep <code className="font-mono text-gray-900">0</code> for no minimum purchase.
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                        <div className="flex flex-col gap-1">
                          <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1">
                            <span>Promo Code *</span>
                          </label>
                          <input
                            type="text"
                            maxLength={30}
                            placeholder="e.g. SUMMER15"
                            value={newPromo.code}
                            onChange={(e) => setNewPromo({ ...newPromo, code: e.target.value.toUpperCase() })}
                            className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold uppercase bg-white"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1">
                            <span>Discount Type *</span>
                          </label>
                          <select
                            value={newPromo.type}
                            onChange={(e) => setNewPromo({ ...newPromo, type: e.target.value })}
                            className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold bg-white cursor-pointer"
                          >
                            <option value="PERCENT">Percent (% Off)</option>
                            <option value="FIXED">Fixed Amount (₱ Off)</option>
                            <option value="B1T1">Buy 1 Take 1 (Cheapest Free)</option>
                          </select>
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1">
                            <span>{newPromo.type === 'PERCENT' ? 'Percent Off (%)' : newPromo.type === 'FIXED' ? 'Amount Off (₱)' : 'Value (Auto)'}</span>
                            <InfoTip text={newPromo.type === 'B1T1' ? 'Automatically deducts the cheapest item when 2+ items are ordered.' : 'Enter percentage (1-100) or peso amount off the order subtotal.'} />
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max={newPromo.type === 'PERCENT' ? 100 : 100000}
                            disabled={newPromo.type === 'B1T1'}
                            placeholder={
                              newPromo.type === 'B1T1'
                                ? 'Auto (Cheapest Item)'
                                : newPromo.type === 'PERCENT'
                                ? 'e.g. 15'
                                : 'e.g. 50'
                            }
                            value={newPromo.type === 'B1T1' ? '' : newPromo.value}
                            onChange={(e) => setNewPromo({ ...newPromo, value: e.target.value })}
                            className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-semibold bg-white disabled:bg-gray-100"
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider flex items-center gap-1">
                            <span>Min. Subtotal (₱)</span>
                            <InfoTip text="Minimum cart subtotal required before this promo can be used. Leave at 0 for no minimum spend." />
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max="100000"
                            placeholder="0 (No minimum)"
                            value={newPromo.min_subtotal}
                            onChange={(e) => setNewPromo({ ...newPromo, min_subtotal: e.target.value })}
                            className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-semibold bg-white"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
                        <div className="flex-1 flex flex-col gap-1">
                          <label className="text-[11px] font-bold text-gray-600 uppercase tracking-wider">
                            Cashier Description (Optional)
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            placeholder="Short hint shown next to promo code button (auto-filled if blank)"
                            value={newPromo.description}
                            onChange={(e) => setNewPromo({ ...newPromo, description: e.target.value })}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs bg-white"
                          />
                        </div>
                        <button
                          type="submit"
                          className="px-4 py-2 bg-gray-900 hover:bg-black text-white rounded-lg text-xs font-bold uppercase tracking-wider cursor-pointer border-none shrink-0"
                        >
                          + Add Promo Code
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {activeTab === 'QR_WALLETS' && (
                <fieldset disabled={!isOwner} className="space-y-4 min-w-0 border-0 p-0 m-0">
                  {!isOwner && <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-semibold text-amber-800">Only the Owner can change payment methods.</div>}
                  <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs text-zinc-700 leading-relaxed">
                    Choose which payment methods cashiers can accept. Cash is always on. For e-wallets and cards, set the account details, QR image and the reference-number rules the cashier must follow.
                  </div>

                  <div className="bg-white border border-gray-200 rounded-xl p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={settings.allow_split}
                        onChange={(e) => setSettings((p) => ({ ...p, allow_split: e.target.checked }))}
                        className="w-4 h-4 accent-gray-900"
                      />
                      Allow split payments
                    </label>
                    <label className={`inline-flex items-center gap-2 text-xs font-semibold text-gray-700 ${settings.allow_split ? '' : 'opacity-50'}`}>
                      Max split legs
                      <select
                        value={settings.max_split_legs}
                        disabled={!settings.allow_split}
                        onChange={(e) => setSettings((p) => ({ ...p, max_split_legs: Number(e.target.value) }))}
                        className="px-2 py-1 border border-gray-300 rounded-lg text-xs font-bold bg-white"
                      >
                        {[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    {settings.payment_methods.map((pm) => {
                      const id = pm.id;
                      const isCash = pm.type === 'CASH';
                      const isUploading = uploadingProvider === id;
                      const showQr = pm.type === 'EWALLET';
                      return (
                        <div key={id} className={`bg-white border border-gray-200 rounded-xl p-4 space-y-3 ${pm.enabled ? '' : 'opacity-70'}`}>
                          <div className="flex items-center justify-between border-b border-gray-100 pb-2 gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-extrabold text-gray-900 truncate">{pm.label || id}</span>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 font-mono">{id}</span>
                            </div>
                            {isCash ? (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">Always on</span>
                            ) : (
                              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-800 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={pm.enabled}
                                  onChange={(e) => handleMethodChange(id, 'enabled', e.target.checked)}
                                  className="w-4 h-4 accent-gray-900"
                                />
                                Enabled
                              </label>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="flex flex-col gap-1">
                              <label className="text-[11px] font-bold text-gray-600 uppercase">Label shown to cashier</label>
                              <input
                                type="text"
                                maxLength={30}
                                value={pm.label}
                                onChange={(e) => handleMethodChange(id, 'label', e.target.value)}
                                className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-semibold bg-white"
                              />
                            </div>
                            {!isCash && (
                              <>
                                <div className="flex flex-col gap-1">
                                  <label className="text-[11px] font-bold text-gray-600 uppercase">Account / Merchant Name</label>
                                  <input
                                    type="text"
                                    maxLength={100}
                                    value={pm.account_name}
                                    onChange={(e) => handleMethodChange(id, 'account_name', e.target.value)}
                                    className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-semibold bg-white"
                                  />
                                </div>
                                <div className="flex flex-col gap-1">
                                  <label className="text-[11px] font-bold text-gray-600 uppercase">Mobile / Account Number</label>
                                  <input
                                    type="text"
                                    maxLength={40}
                                    placeholder="e.g. 09XX XXX XXXX"
                                    value={pm.account_number}
                                    onChange={(e) => handleMethodChange(id, 'account_number', e.target.value)}
                                    className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-semibold font-mono bg-white"
                                  />
                                </div>
                              </>
                            )}
                          </div>

                          {showQr && (
                            <div className="flex flex-col sm:flex-row gap-4 items-start">
                              <div className="flex-1 w-full space-y-2">
                                <label className="block text-[11px] font-bold text-gray-600 uppercase">
                                  Static QR Code Image (PNG / JPG / WEBP)
                                </label>
                                <div className="flex flex-wrap items-center gap-2">
                                  <input
                                    type="file"
                                    accept=".png,.jpg,.jpeg,.webp"
                                    disabled={isUploading}
                                    onChange={(e) => handleUploadQrImage(id, e)}
                                    className="text-xs text-gray-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-gray-300 file:text-xs file:font-bold file:bg-gray-100 file:text-gray-800 hover:file:bg-gray-200 cursor-pointer"
                                  />
                                  {isUploading && (
                                    <span className="text-xs font-bold text-blue-600 animate-pulse">Uploading QR...</span>
                                  )}
                                  {pm.qr_image_url && (
                                    <button
                                      type="button"
                                      onClick={() => handleMethodChange(id, 'qr_image_url', '')}
                                      className="px-2.5 py-1 text-[11px] font-bold text-red-600 bg-red-50 border border-red-200 rounded-lg cursor-pointer"
                                    >
                                      Clear QR
                                    </button>
                                  )}
                                </div>
                                <input
                                  type="text"
                                  maxLength={500}
                                  placeholder="Or paste public QR image URL (https://...)"
                                  value={pm.qr_image_url}
                                  onChange={(e) => handleMethodChange(id, 'qr_image_url', e.target.value)}
                                  className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                                />
                              </div>
                              {pm.qr_image_url && (
                                <div className="w-24 h-24 rounded-xl border border-gray-200 overflow-hidden bg-gray-50 shrink-0 flex items-center justify-center">
                                  <img src={pm.qr_image_url} alt={`${pm.label} QR`} className="w-full h-full object-contain" />
                                </div>
                              )}
                            </div>
                          )}

                          {!isCash && (
                            <input
                              type="text"
                              maxLength={250}
                              placeholder="Cashier instructions..."
                              value={pm.instructions}
                              onChange={(e) => handleMethodChange(id, 'instructions', e.target.value)}
                              className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                            />
                          )}

                          {!isCash && (() => {
                            const proofMode = pm.proof_mode || 'REFERENCE';
                            const usesRefFormat = proofMode === 'BOTH' || proofMode === 'EITHER' || (proofMode === 'REFERENCE' && pm.requires_reference);
                            const selectedModeMeta = PROOF_MODES.find((opt) => opt.id === proofMode);
                            return (
                              <div className="space-y-2.5 pt-2 border-t border-gray-100">
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700">
                                    <span>Verification</span>
                                    <select
                                      value={proofMode}
                                      onChange={(e) => handleMethodChange(id, 'proof_mode', e.target.value)}
                                      aria-label={`${pm.label} verification mode`}
                                      className="px-2.5 py-1 border border-gray-300 rounded-lg text-xs font-semibold bg-white text-gray-900"
                                    >
                                      {PROOF_MODES.map((opt) => (
                                        <option key={opt.id} value={opt.id}>{opt.label}</option>
                                      ))}
                                    </select>
                                  </label>

                                  {proofMode === 'REFERENCE' && (
                                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 cursor-pointer select-none">
                                      <input
                                        type="checkbox"
                                        checked={pm.requires_reference}
                                        onChange={(e) => handleMethodChange(id, 'requires_reference', e.target.checked)}
                                        className="w-3.5 h-3.5 accent-gray-900"
                                      />
                                      Requires reference #
                                    </label>
                                  )}

                                  <div className={`inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 ${usesRefFormat ? '' : 'opacity-50'}`}>
                                    Length
                                    <input
                                      type="number"
                                      min="1"
                                      max="60"
                                      disabled={!usesRefFormat}
                                      value={pm.ref_min}
                                      onChange={(e) => handleMethodChange(id, 'ref_min', Math.min(60, Math.max(1, Number(e.target.value) || 1)))}
                                      aria-label={`${pm.label} minimum reference length`}
                                      className="w-16 px-2 py-1 border border-gray-300 rounded-lg text-xs font-bold font-mono bg-white text-right"
                                    />
                                    to
                                    <input
                                      type="number"
                                      min="1"
                                      max="60"
                                      disabled={!usesRefFormat}
                                      value={pm.ref_max}
                                      onChange={(e) => handleMethodChange(id, 'ref_max', Math.min(60, Math.max(1, Number(e.target.value) || 1)))}
                                      aria-label={`${pm.label} maximum reference length`}
                                      className="w-16 px-2 py-1 border border-gray-300 rounded-lg text-xs font-bold font-mono bg-white text-right"
                                    />
                                  </div>
                                  <label className={`inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 select-none ${usesRefFormat ? 'cursor-pointer' : 'opacity-50'}`}>
                                    <input
                                      type="checkbox"
                                      checked={pm.ref_numeric}
                                      disabled={!usesRefFormat}
                                      onChange={(e) => handleMethodChange(id, 'ref_numeric', e.target.checked)}
                                      className="w-3.5 h-3.5 accent-gray-900"
                                    />
                                    Numbers only
                                  </label>
                                </div>
                                {proofMode === 'PAYMONGO' && (
                                  <div className="px-3 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-[11px] font-medium text-amber-800">
                                    PayMongo API is not connected yet. Cashiers can record an optional reference # or proof photo in the meantime.
                                  </div>
                                )}
                                {proofMode !== 'PAYMONGO' && selectedModeMeta && (
                                  <div className="text-[11px] text-gray-500">{selectedModeMeta.description}</div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {activeTab === 'PACKAGING_KDS' && (
                <div className="space-y-5">
                  <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-4">
                    <div>
                      <h3 className="m-0 text-sm font-extrabold text-gray-900 uppercase tracking-wider">
                        Take-Out &amp; Delivery Bag
                      </h3>
                      <p className="m-0 text-xs text-gray-500 mt-0.5">
                        Pick the bag or cup carrier you hand out with take-out and delivery orders. Each such order then uses up that many from stock, once per order, not per drink.
                        Leave it empty if you don't track bags. Cups, lids and straws are set separately on each cup size.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      <div className="sm:col-span-2 flex flex-col gap-1">
                        <label className="text-[11px] font-bold text-gray-600 uppercase">
                          Bag / Carrier
                        </label>
                        <SearchableIngredientSelect
                          ingredients={allIngredients}
                          value={settings.takeout_packaging.carrier_ingredient_id || ''}
                          onChange={(id) =>
                            setSettings((prev) => ({
                              ...prev,
                              takeout_packaging: {
                                ...prev.takeout_packaging,
                                carrier_ingredient_id: id || null
                              }
                            }))
                          }
                          placeholder="Search paper bag, cup carrier... (optional)"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-[11px] font-bold text-gray-600 uppercase">Used per order</label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          value={settings.takeout_packaging.carrier_qty_per_order ?? 1}
                          onChange={(e) =>
                            setSettings((prev) => ({
                              ...prev,
                              takeout_packaging: {
                                ...prev.takeout_packaging,
                                carrier_qty_per_order: Math.min(100, Math.max(0, Number(e.target.value) || 0))
                              }
                            }))
                          }
                          className="px-3 py-2 border border-gray-300 rounded-lg text-xs font-bold font-mono bg-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-5 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(settings.takeout_packaging.apply_to_takeout)}
                          onChange={(e) =>
                            setSettings((prev) => ({
                              ...prev,
                              takeout_packaging: {
                                ...prev.takeout_packaging,
                                apply_to_takeout: e.target.checked
                              }
                            }))
                          }
                          className="w-4 h-4 accent-gray-900"
                        />
                        Take-out orders
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(settings.takeout_packaging.apply_to_delivery)}
                          onChange={(e) =>
                            setSettings((prev) => ({
                              ...prev,
                              takeout_packaging: {
                                ...prev.takeout_packaging,
                                apply_to_delivery: e.target.checked
                              }
                            }))
                          }
                          className="w-4 h-4 accent-gray-900"
                        />
                        Delivery orders
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-6 py-4 bg-gray-50 border-t border-gray-200 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-5 py-2.5 bg-white border border-gray-300 rounded-xl text-xs font-bold uppercase tracking-wider text-gray-700 hover:bg-gray-100 cursor-pointer"
          >
            Close
          </button>
          {notice.type === 'success' && !saving && <span role="status" className="mr-auto text-xs font-bold text-emerald-700">✓ {notice.text}</span>}
          {loadFailed && (
            <span className="mr-auto text-xs font-bold text-red-700">
              Settings failed to load; saving is disabled.{' '}
              <button type="button" onClick={() => setReloadKey((k) => k + 1)} className="underline bg-transparent border-none cursor-pointer text-red-700 font-bold p-0">
                Retry
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading || loadFailed || Boolean(uploadingProvider)}
            className="px-6 py-2.5 bg-gray-900 hover:bg-black text-white rounded-xl text-xs font-bold uppercase tracking-wider border-none cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Setup'}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};

export default PosSettingsModal;
