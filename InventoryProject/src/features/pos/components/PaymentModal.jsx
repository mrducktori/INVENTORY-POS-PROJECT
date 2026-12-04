import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  getPosSettings,
  scanGcashReceiptFile,
  uploadPosProofImage
} from '../../../api/posApi';
import { round2 } from '../../../utils/money';
import { useFocusTrap } from '../../../components/shared/useFocusTrap';
import {
  resolvePaymentMethods,
  validateReference,
  validatePaymentProofInput,
  validateBeneficiaryFullName,
  validateBeneficiaryIdNumber
} from './paymentMethodDefaults';
import { canUseFeature, useFeatureStore } from '../../../utils/permissions';

const DEFAULT_DISCOUNT_TYPES = [
  { id: 'SENIOR', label: 'Senior Citizen', rate_percent: 20, requires_id: true, vat_exempt: true, active: true },
  { id: 'PWD', label: 'PWD', rate_percent: 20, requires_id: true, vat_exempt: true, active: true },
  { id: 'STUDENT', label: 'Student', rate_percent: 10, requires_id: false, vat_exempt: false, active: true },
  { id: 'STAFF', label: 'Employee / Staff', rate_percent: 15, requires_id: false, vat_exempt: false, active: true }
];

const DEFAULT_PROMOS = [
  { code: 'COFTEA10', type: 'PERCENT', value: 10, min_subtotal: 0, active: true, description: '10% off' },
  { code: 'COFTEA20', type: 'PERCENT', value: 20, min_subtotal: 0, active: true, description: '20% off' },
  { code: 'WELCOME50', type: 'FIXED', value: 50, min_subtotal: 200, active: true, description: '₱50 off min ₱200' },
  { code: 'B1T1', type: 'B1T1', value: 0, min_subtotal: 0, active: true, description: 'Buy 1 Take 1' }
];

const generateIdempotencyKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

// Result of a receipt scan: VERIFIED when the scanned amount equals what is due, NOT MATCHING otherwise
// (submit is blocked for that), or a plain note when the amount could not be read.
const PaymentScanVerdict = ({ feedback, scannedAmount, expected, compact = false }) => {
  const pad = compact ? 'px-2 py-1.5' : 'px-3 py-2';
  if (scannedAmount == null) {
    return (
      <div className={`${pad} rounded-lg text-[11px] font-semibold border ${feedback.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
        {feedback.text}
      </div>
    );
  }
  const canCompare = Number.isFinite(expected) && expected > 0;
  const match = canCompare && Math.abs(scannedAmount - expected) < 0.01;
  const tone = !canCompare
    ? 'bg-zinc-50 border-zinc-200 text-zinc-800'
    : match
      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
      : 'bg-rose-50 border-rose-300 text-rose-800';
  return (
    <div role="status" className={`${pad} rounded-lg border ${tone}`}>
      <div className={`flex items-center gap-1.5 font-extrabold ${compact ? 'text-[11px]' : 'text-xs'}`}>
        {canCompare && (
          <span aria-hidden="true" className={`inline-flex items-center justify-center w-4 h-4 rounded-full text-white text-[10px] ${match ? 'bg-emerald-600' : 'bg-rose-600'}`}>
            {match ? '✓' : '✕'}
          </span>
        )}
        {!canCompare
          ? `Receipt shows ₱${scannedAmount.toFixed(2)}. Enter the amount to check it.`
          : match
            ? `Payment verified: ₱${scannedAmount.toFixed(2)} matches the amount due`
            : `Payment does not match: receipt ₱${scannedAmount.toFixed(2)}, due ₱${expected.toFixed(2)}`}
      </div>
      <div className="mt-0.5 text-[10px] font-semibold opacity-80">
        {feedback.details}
        {canCompare && !match && ' • Payment is blocked until the right receipt is scanned'}
      </div>
    </div>
  );
};

const PaymentModal = ({ order, posSettings = null, onConfirm, onClose }) => {
  const [localSettings, setLocalSettings] = useState(posSettings);
  useEffect(() => {
    if (posSettings) {
      setLocalSettings(posSettings);
      return;
    }
    let mounted = true;
    getPosSettings()
      .then((res) => {
        if (mounted && res) setLocalSettings(res);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [posSettings]);

  const effectiveSettings = posSettings || localSettings;

  useFeatureStore(); // re-render when the owner changes switches
  const promosOn = canUseFeature('POS.Promos');
  const customOn = canUseFeature('POS.CustomDiscount');
  const ocrEnabled = canUseFeature('POS.GCashOCR');
  const discountOptions = useMemo(() => {
    const presets = effectiveSettings?.discount_presets || {};
    const itemizedList = Array.isArray(effectiveSettings?.discount_types) && effectiveSettings.discount_types.length > 0
      ? effectiveSettings.discount_types.filter((d) => d && d.active !== false)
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

    return [
      { id: 'NONE', label: 'No Discount', rate: 0, rate_percent: 0, requires_id: false, vat_exempt: false, badge: '0%' },
      ...itemizedList.map((d) => {
        const pct = Number(d.rate_percent || 0);
        const flags = [
          d.requires_id ? '+ ID' : null,
          d.vat_exempt ? 'VAT-Ex' : null
        ].filter(Boolean).join(' • ');
        return {
          id: d.id,
          label: d.label,
          rate: pct / 100,
          rate_percent: pct,
          requires_id: Boolean(d.requires_id),
          vat_exempt: Boolean(d.vat_exempt),
          badge: flags ? `${pct}% OFF (${flags})` : `${pct}% OFF`
        };
      }),
      // Owner can switch promo/custom off; Senior/PWD are never switchable.
      ...(promosOn ? [{ id: 'PROMO_CODE', label: 'Promo Code / B1T1', rate: null, requires_id: false, vat_exempt: false, badge: 'Code' }] : []),
      ...(customOn ? [{ id: 'CUSTOM', label: 'Custom', rate: null, requires_id: false, vat_exempt: false, badge: 'Custom' }] : [])
    ];
  }, [effectiveSettings, promosOn, customOn]);

  const activePromoCodes = useMemo(() => {
    const list = Array.isArray(effectiveSettings?.promo_codes)
      ? effectiveSettings.promo_codes
      : DEFAULT_PROMOS;
    return list.filter((p) => p && p.active !== false);
  }, [effectiveSettings]);

  const [fallbackKey] = useState(generateIdempotencyKey);
  const idempotencyKey = order?.idempotencyKey || fallbackKey;
  const busyRef = useRef(false);
  const [method, setMethod] = useState('CASH');
  const [discountType, setDiscountType] = useState(() => {
    const raw = order?.discountType || 'NONE';
    return raw === 'PROMO' ? 'PROMO_CODE' : raw;
  });
  // A promo/custom discount the owner switched off or hid must not stay applied.
  useEffect(() => {
    if (!discountOptions.some((d) => d.id === discountType)) setDiscountType('NONE');
  }, [discountOptions, discountType]);
  const [customMode, setCustomMode] = useState(order?.customDiscountMode || 'PERCENT');
  const [customValue, setCustomValue] = useState(order?.customDiscountValue ?? '');
  const [managerPin, setManagerPin] = useState('');
  const attemptRef = useRef(null);
  const [customerName, setCustomerName] = useState('');
  const [discountIdNumber, setDiscountIdNumber] = useState('');
  const [discountIdPhotoUrl, setDiscountIdPhotoUrl] = useState('');
  const [discountIdPhotoPreview, setDiscountIdPhotoPreview] = useState('');
  const [uploadingIdPhoto, setUploadingIdPhoto] = useState(false);
  const [idPhotoNotice, setIdPhotoNotice] = useState('');
  const [promoCode, setPromoCode] = useState('');

  const [amountReceived, setAmountReceived] = useState('');
  const [reference, setReference] = useState('');
  const [paymentProofPath, setPaymentProofPath] = useState('');
  const [paymentProofPreview, setPaymentProofPreview] = useState('');
  const [uploadingPaymentProof, setUploadingPaymentProof] = useState(false);
  const [paymentProofNotice, setPaymentProofNotice] = useState('');
  const [ocrScanning, setOcrScanning] = useState(false);
  const [ocrFeedback, setOcrFeedback] = useState(null);
  // Reference # is filled by the receipt scan; typing is a deliberate fallback.
  const [manualRef, setManualRef] = useState(false);
  const [legOcrScanningIdx, setLegOcrScanningIdx] = useState(null);
  const [legOcrFeedback, setLegOcrFeedback] = useState({});
  const [legProofUploadingIdx, setLegProofUploadingIdx] = useState(null);

  const [splitLegs, setSplitLegs] = useState([
    { method: 'CASH', amount: '', reference_number: '', proof_path: '', proof_preview: '' },
    { method: 'GCASH', amount: '', reference_number: '', proof_path: '', proof_preview: '' }
  ]);
  const enabledMethods = useMemo(
    () => resolvePaymentMethods(effectiveSettings?.payment_methods).filter((m) => m.enabled),
    [effectiveSettings]
  );
  const allowSplit = effectiveSettings?.allow_split !== false && enabledMethods.length >= 2;
  const maxLegs = Math.min(5, Math.max(2, Number(effectiveSettings?.max_split_legs) || 2));
  const methodCfg = (id) => enabledMethods.find((m) => m.id === id) || null;
  const firstNonCash = enabledMethods.find((m) => m.type !== 'CASH')?.id || 'CASH';

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [qrPreviewOpen, setQrPreviewOpen] = useState(false); // false, or the method id whose QR is enlarged
  const dialogRef = useRef(null);
  useFocusTrap(dialogRef, Boolean(order), () => {
    if (qrPreviewOpen) { setQrPreviewOpen(false); return; } // Escape closes the enlarged QR first
    if (!submitting && onClose) onClose();
  });

  const subtotal = round2(parseFloat(order?.total) || 0);
  const activeWalletConfig = method === 'SPLIT' ? null : methodCfg(method);
  const isQrProvider = Boolean(activeWalletConfig) && activeWalletConfig.type !== 'CASH';
  const previewCfg = qrPreviewOpen ? methodCfg(qrPreviewOpen) : null;
  const selectedDiscountOption = useMemo(
    () => discountOptions.find((d) => d.id === discountType) || discountOptions[0],
    [discountOptions, discountType]
  );

  const { discountAmount, discountLabel, finalTotal, discountError } = useMemo(() => {
    const selected = selectedDiscountOption;
    let disc = 0;
    let label = '';
    let dErr = '';

    if (discountType === 'NONE') {
      disc = 0;
      label = '';
    } else if (discountType === 'PROMO_CODE') {
      const code = promoCode.trim().toUpperCase();
      if (!code) {
        dErr = 'Enter or select a promo code.';
      } else {
        const matchedPromo = activePromoCodes.find(
          (p) => String(p.code || '').trim().toUpperCase() === code
        );
        if (!matchedPromo) {
          dErr = `Unknown or inactive promo code "${code}".`;
        } else if (Number(matchedPromo.min_subtotal) > 0 && subtotal < Number(matchedPromo.min_subtotal)) {
          dErr = `${code} requires a minimum subtotal of ₱${Number(matchedPromo.min_subtotal).toFixed(2)}.`;
        } else if (matchedPromo.type === 'PERCENT') {
          disc = subtotal * (Number(matchedPromo.value || 0) / 100);
          label = `Promo ${code} (${matchedPromo.value}%)`;
        } else if (matchedPromo.type === 'FIXED') {
          disc = Math.min(subtotal, Number(matchedPromo.value || 0));
          label = `Promo ${code} (-₱${round2(disc).toFixed(2)})`;
        } else if (matchedPromo.type === 'B1T1') {
          const items = Array.isArray(order?.items) ? order.items : [];
          const totalQty = items.reduce((sum, it) => sum + (Number(it.qty ?? it.quantity) || 0), 0);
          if (totalQty < 2) {
            dErr = `${code} requires at least 2 items in the order.`;
          } else {
            const unitPrices = items
              .map((it) => parseFloat(it.price) || 0)
              .filter((p) => p > 0);
            disc = unitPrices.length > 0 ? Math.min(...unitPrices) : 0;
            label = disc > 0 ? `Promo ${code} (-₱${disc.toFixed(2)})` : '';
          }
        }
      }
    } else if (discountType === 'CUSTOM') {
      const val = parseFloat(customValue);
      if (customValue === '' || Number.isNaN(val) || val <= 0) {
        dErr = 'Custom discount must be greater than 0.';
      } else if (customMode === 'PERCENT') {
        if (val > 100) {
          dErr = 'Custom percentage cannot exceed 100%.';
        } else {
          disc = subtotal * (val / 100);
          label = `Custom (${val}%)`;
        }
      } else {
        if (val > subtotal) {
          dErr = `Custom discount cannot exceed subtotal (₱${subtotal.toFixed(2)}).`;
        } else {
          disc = val;
          label = `Custom (-₱${disc.toFixed(2)})`;
        }
      }
    } else if (selected.rate) {
      if (selected.vat_exempt) {
        // RA 9994/10754: remove 12% VAT first, then apply the rate on the VAT-exclusive price
        const vatExclusive = subtotal / 1.12;
        disc = vatExclusive * selected.rate + (subtotal - vatExclusive);
      } else {
        disc = subtotal * selected.rate;
      }
      label = `${selected.label} (${selected.rate_percent}%)`;
    }

    const roundedDisc = Math.min(subtotal, Math.max(0, round2(disc)));
    const netTotal = Math.max(0, round2(subtotal - roundedDisc));

    return {
      discountAmount: roundedDisc,
      discountLabel: label,
      finalTotal: netTotal,
      discountError: dErr
    };
  }, [subtotal, discountType, customMode, customValue, promoCode, order?.items, selectedDiscountOption, activePromoCodes]);

  const maxCashAllowed = Math.min(100000, Math.max(finalTotal + 5000, 50000));
  const received = parseFloat(amountReceived) || 0;
  const cashChange = method === 'CASH' && received >= finalTotal ? round2(received - finalTotal) : 0;

  const splitSummary = useMemo(() => {
    const totalAllocated = round2(splitLegs.reduce((sum, leg) => sum + (parseFloat(leg.amount) || 0), 0));
    const nonCashAllocated = round2(
      splitLegs
        .filter((leg) => leg.method !== 'CASH')
        .reduce((sum, leg) => sum + (parseFloat(leg.amount) || 0), 0)
    );
    const remaining = Math.max(0, round2(finalTotal - totalAllocated));
    const change = totalAllocated >= finalTotal ? round2(totalAllocated - finalTotal) : 0;
    return { totalAllocated, nonCashAllocated, remaining, change };
  }, [splitLegs, finalTotal]);

  const quickPresets = [
    { label: `Exact (₱${finalTotal.toFixed(2)})`, val: finalTotal },
    { label: '₱100', val: 100 },
    { label: '₱200', val: 200 },
    { label: '₱500', val: 500 },
    { label: '₱1,000', val: 1000 }
  ].filter(
    (p, idx, arr) =>
      (p.val >= finalTotal || Math.abs(p.val - finalTotal) < 0.01) &&
      arr.findIndex((x) => Math.abs(x.val - p.val) < 0.01) === idx
  );

  const handleSelectMethod = (nextMethod) => {
    if (nextMethod !== method && method !== 'SPLIT' && nextMethod !== 'SPLIT') {
      setPaymentProofPath('');
      setPaymentProofPreview('');
      setPaymentProofNotice('');
      setOcrFeedback(null);
      setManualRef(false);
    }
    setMethod(nextMethod);
    setError('');
    if (nextMethod === 'SPLIT') {
      // Drop legs that use a method the Owner has since disabled, and respect the leg cap.
      setSplitLegs((prev) =>
        prev.slice(0, maxLegs).map((leg) => (methodCfg(leg.method) ? leg : { ...leg, method: leg.method === 'CASH' ? 'CASH' : firstNonCash, proof_path: '', proof_preview: '' }))
      );
    }
  };

  const handleAddSplitLeg = () => {
    if (splitLegs.length >= maxLegs) return;
    setSplitLegs((prev) => [...prev, { method: firstNonCash, amount: '', reference_number: '', proof_path: '', proof_preview: '' }]);
  };

  const handleRemoveSplitLeg = (index) => {
    if (splitLegs.length <= 2) return;
    setSplitLegs((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSplitLegChange = (index, field, val) => {
    setSplitLegs((prev) =>
      prev.map((leg, i) => {
        if (i !== index) return leg;
        if (field === 'method' && val !== leg.method) {
          return { ...leg, method: val, reference_number: '', proof_path: '', proof_preview: '', ocr_amount: null, manual_ref: false };
        }
        return { ...leg, [field]: val };
      })
    );
  };

  const handleFillRemainingLeg = (index) => {
    const otherSum = splitLegs.reduce(
      (sum, leg, i) => (i === index ? sum : sum + (parseFloat(leg.amount) || 0)),
      0
    );
    const needed = Math.max(0, round2(finalTotal - otherSum));
    if (needed > 0) {
      handleSplitLegChange(index, 'amount', needed.toFixed(2));
    }
  };

  const handleUploadIdPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setIdPhotoNotice('');
    try {
      setUploadingIdPhoto(true);
      const res = await uploadPosProofImage(file);
      if (!res?.path) throw new Error('Upload succeeded without a file path.');
      setDiscountIdPhotoUrl(res.path);
      setDiscountIdPhotoPreview(res.signedUrl || '');
      setIdPhotoNotice('ID photo uploaded.');
    } catch (err) {
      setError(err.message || 'Failed to upload ID photo.');
    } finally {
      setUploadingIdPhoto(false);
    }
  };

  const attachUploadedProof = (legIndex, res) => {
    if (!res?.path) return false;
    if (legIndex === null) {
      setPaymentProofPath(res.path);
      setPaymentProofPreview(res.signedUrl || '');
      setPaymentProofNotice('Payment proof photo uploaded.');
    } else {
      setSplitLegs((prev) =>
        prev.map((leg, i) => (
          i === legIndex
            ? { ...leg, proof_path: res.path, proof_preview: res.signedUrl || '' }
            : leg
        ))
      );
    }
    return true;
  };

  const clearUploadedProof = (legIndex = null) => {
    if (legIndex === null) {
      setPaymentProofPath('');
      setPaymentProofPreview('');
      setPaymentProofNotice('');
    } else {
      setSplitLegs((prev) =>
        prev.map((leg, i) => (i === legIndex ? { ...leg, proof_path: '', proof_preview: '' } : leg))
      );
    }
  };

  const handleUploadPaymentProof = async (e, legIndex = null) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (legIndex === null) {
      setUploadingPaymentProof(true);
      setPaymentProofNotice('');
    } else {
      setLegProofUploadingIdx(legIndex);
    }
    try {
      const res = await uploadPosProofImage(file);
      if (!attachUploadedProof(legIndex, res)) {
        throw new Error('Upload succeeded without a file path.');
      }
    } catch (err) {
      setError(err.message || 'Failed to upload payment proof.');
    } finally {
      if (legIndex === null) setUploadingPaymentProof(false);
      else setLegProofUploadingIdx(null);
    }
  };

  const handleGcashOcrUpload = async (e, legIndex = null) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    if (legIndex === null) {
      setOcrScanning(true);
      setOcrFeedback(null);
      setPaymentProofNotice('');
    } else {
      setLegOcrScanningIdx(legIndex);
      setLegOcrFeedback((prev) => ({ ...prev, [legIndex]: null }));
    }

    try {
      const [ocrResult, uploadResult] = await Promise.allSettled([
        scanGcashReceiptFile(file),
        uploadPosProofImage(file)
      ]);

      const proofAttached = uploadResult.status === 'fulfilled' && attachUploadedProof(legIndex, uploadResult.value);
      const ocrData = ocrResult.status === 'fulfilled' ? ocrResult.value : null;

      if (ocrData?.reference_number) {
        // Compare the scanned amount with what this payment (or split leg) must cover.
        const legAmountRaw = legIndex === null ? '' : splitLegs[legIndex]?.amount;
        const scanned = Number(ocrData.amount);
        const hasScannedAmount = ocrData.amount != null && Number.isFinite(scanned);
        if (legIndex !== null && hasScannedAmount && !String(legAmountRaw || '').trim()) {
          handleSplitLegChange(legIndex, 'amount', scanned.toFixed(2));
        }
        // The match/mismatch verdict is worked out at render time (PaymentScanVerdict) against the
        // current amount due, so it stays right if a discount or leg amount changes after the scan.
        const details = `Ref #${ocrData.reference_number}${ocrData.provider ? ` (${ocrData.provider})` : ''}${ocrData.instapay_reference ? ` • InstaPay Ref ${ocrData.instapay_reference}` : ''}${proofAttached ? ' • Proof attached' : ''}`;
        const feedback = {
          scannedAmount: hasScannedAmount ? scanned : null,
          ok: hasScannedAmount,
          details,
          text: hasScannedAmount ? details : `Detected ${details} • Amount unreadable, check it manually`
        };
        if (legIndex === null) {
          // Same cleanup the input does, so a numeric-only method doesn't get stray chars.
          setReference(activeWalletConfig?.ref_numeric ? ocrData.reference_number.replace(/\D/g, '') : ocrData.reference_number);
          setOcrFeedback(feedback);
        } else {
          handleSplitLegChange(legIndex, 'reference_number', ocrData.reference_number);
          // Kept on the leg (not index-keyed feedback) so removing a leg can't shift it onto another.
          handleSplitLegChange(legIndex, 'ocr_amount', feedback.scannedAmount);
          setLegOcrFeedback((prev) => ({ ...prev, [legIndex]: feedback }));
        }
      } else {
        const baseMsg = ocrResult.status === 'rejected'
          ? (ocrResult.reason?.message || 'Receipt OCR scan failed.')
          : (ocrData?.warnings?.[0] || 'Could not detect reference number.');
        const msg = proofAttached
          ? `${baseMsg} Proof photo was still attached.`
          : `${baseMsg} Please enter it manually or upload proof.`;
        if (legIndex === null) setOcrFeedback({ ok: proofAttached, text: msg });
        else setLegOcrFeedback((prev) => ({ ...prev, [legIndex]: { ok: proofAttached, text: msg } }));
      }
    } catch (err) {
      const msg = err.message || 'Receipt OCR scan failed.';
      if (legIndex === null) setOcrFeedback({ ok: false, text: msg });
      else setLegOcrFeedback((prev) => ({ ...prev, [legIndex]: { ok: false, text: msg } }));
    } finally {
      if (legIndex === null) setOcrScanning(false);
      else setLegOcrScanningIdx(null);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current || submitting) return;
    setError('');

    if (discountError) {
      setError(discountError);
      return;
    }

    if (discountType === 'CUSTOM' && !/^\d{6,8}$/.test(managerPin)) {
      setError('Enter a valid 6-8 digit Manager PIN to apply a custom discount.');
      return;
    }

    if (selectedDiscountOption?.requires_id) {
      const nameErr = validateBeneficiaryFullName(customerName);
      if (nameErr) {
        setError(nameErr);
        return;
      }
      const idErr = validateBeneficiaryIdNumber(discountIdNumber, selectedDiscountOption.label);
      if (idErr) {
        setError(idErr);
        return;
      }
      if (!discountIdPhotoUrl) {
        setError(`Please upload a photo of the customer's ${selectedDiscountOption.label} ID.`);
        return;
      }
    }

    let payloadAmountReceived = finalTotal;
    let payloadChange = 0;
    let payloadReference = '';
    let payloadProofPath = '';
    let payloadProofPreview = '';
    let payloadPayments = null;

    if (method === 'CASH') {
      const receivedNum = parseFloat(amountReceived);
      if (Number.isNaN(receivedNum) || receivedNum < finalTotal - 0.01) {
        setError(`Amount received must be at least ₱${finalTotal.toFixed(2)}.`);
        return;
      }
      if (receivedNum > maxCashAllowed) {
        setError(`Amount received cannot exceed ₱${maxCashAllowed.toLocaleString()}.`);
        return;
      }
      payloadAmountReceived = round2(receivedNum);
      payloadChange = cashChange;
    } else if (method === 'SPLIT') {
      if (!allowSplit) {
        setError('Split payments are not enabled.');
        return;
      }
      if (splitLegs.length < 2 || splitLegs.length > maxLegs) {
        setError(`Split payment requires between 2 and ${maxLegs} payment legs.`);
        return;
      }
      const normalizedLegs = [];
      for (let i = 0; i < splitLegs.length; i += 1) {
        const leg = splitLegs[i];
        const legAmt = parseFloat(leg.amount);
        if (Number.isNaN(legAmt) || legAmt <= 0 || legAmt > 1000000) {
          setError(`Split leg #${i + 1} amount must be between ₱0.01 and ₱1,000,000.`);
          return;
        }
        const legCfg = methodCfg(leg.method);
        if (!legCfg) {
          setError(`Split leg #${i + 1}: ${leg.method} is not enabled.`);
          return;
        }
        const refTrim = (leg.reference_number || '').trim();
        const proofPathTrim = (leg.proof_path || '').trim();
        const legErr = validatePaymentProofInput(legCfg, {
          reference: refTrim,
          proofPath: proofPathTrim
        });
        if (legErr) {
          setError(`Split leg #${i + 1}: ${legErr}`);
          return;
        }
        if (leg.method !== 'CASH' && leg.ocr_amount != null && Math.abs(leg.ocr_amount - legAmt) >= 0.01) {
          setError(`Split leg #${i + 1}: scanned receipt shows ₱${leg.ocr_amount.toFixed(2)} but this leg is ₱${legAmt.toFixed(2)}. Rescan the correct receipt or fix the amount.`);
          return;
        }
        normalizedLegs.push({
          method: leg.method,
          amount: round2(legAmt),
          reference_number: leg.method === 'CASH' || !refTrim ? null : refTrim,
          proof_path: leg.method === 'CASH' || !proofPathTrim ? null : proofPathTrim,
          proof_preview: leg.method === 'CASH' ? '' : (leg.proof_preview || '')
        });
      }
      if (splitSummary.nonCashAllocated > finalTotal + 0.01) {
        setError('Non-cash split payment legs cannot exceed the total amount due.');
        return;
      }
      if (splitSummary.totalAllocated < finalTotal - 0.01) {
        setError(`Split legs total ₱${splitSummary.totalAllocated.toFixed(2)} is less than ₱${finalTotal.toFixed(2)}.`);
        return;
      }
      payloadPayments = normalizedLegs;
      payloadAmountReceived = splitSummary.totalAllocated;
      payloadChange = splitSummary.change;
    } else {
      if (!activeWalletConfig) {
        setError('This payment method is not enabled. Pick another method.');
        return;
      }
      const cleanRef = reference.trim();
      const proofErr = validatePaymentProofInput(activeWalletConfig, {
        reference: cleanRef,
        proofPath: paymentProofPath
      });
      if (proofErr) {
        setError(proofErr);
        return;
      }
      const scannedAmt = ocrFeedback?.scannedAmount;
      if (scannedAmt != null && Math.abs(scannedAmt - finalTotal) >= 0.01) {
        setError(`Payment mismatch: scanned receipt shows ₱${scannedAmt.toFixed(2)} but the amount due is ₱${finalTotal.toFixed(2)}. Rescan the correct receipt or collect the right amount.`);
        return;
      }
      payloadReference = cleanRef;
      payloadProofPath = paymentProofPath;
      payloadProofPreview = paymentProofPreview;
    }

    // A retry of the same payload reuses the key; any change to discount/payment gets a fresh one.
    const attemptSig = JSON.stringify([
      discountType, promoCode, customMode, customValue, discountIdNumber, discountIdPhotoUrl,
      method, payloadAmountReceived, payloadReference, payloadProofPath, payloadPayments
    ]);
    if (!attemptRef.current) attemptRef.current = { sig: attemptSig, key: idempotencyKey };
    else if (attemptRef.current.sig !== attemptSig) attemptRef.current = { sig: attemptSig, key: generateIdempotencyKey() };

    busyRef.current = true;
    setSubmitting(true);
    try {
      await onConfirm({
        method,
        amountReceived: payloadAmountReceived,
        change: payloadChange,
        reference: payloadReference,
        paymentProofPath: payloadProofPath,
        paymentProofPreview: payloadProofPreview,
        payments: payloadPayments,
        discountType,
        discountLabel,
        discountAmount,
        finalTotal,
        customerName: customerName.trim(),
        discountIdNumber: discountIdNumber.trim(),
        discountIdPhotoUrl: selectedDiscountOption?.requires_id ? discountIdPhotoUrl : '',
        discountIdPhotoPreview: selectedDiscountOption?.requires_id ? discountIdPhotoPreview : '',
        promoCode: discountType === 'PROMO_CODE' ? promoCode.trim().toUpperCase() : '',
        customDiscountMode: discountType === 'CUSTOM' ? customMode : null,
        customDiscountValue: discountType === 'CUSTOM' ? parseFloat(customValue) || 0 : null,
        managerPin: discountType === 'CUSTOM' ? managerPin : '',
        idempotencyKey: attemptRef.current.key
      });
    } catch (err) {
      setSubmitting(false);
      setError('Payment failed: ' + (err.message || 'Please try again.'));
    } finally {
      busyRef.current = false;
    }
  };

  return createPortal(
    <>
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-xs overflow-y-auto z-[99990] p-4 flex justify-center items-center animate-[modalBackdropFadeIn_0.2s_ease-out]"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-modal-title"
        className="bg-white rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[calc(100vh-3rem)] animate-[modalPopIn_0.25s_cubic-bezier(0.16,1,0.3,1)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gray-900 text-white px-6 py-4 flex justify-between items-center shrink-0">
          <h2 id="payment-modal-title" className="m-0 text-xl font-bold tracking-wide">Complete Payment</h2>
          <button
            type="button"
            className="text-gray-400 hover:text-white transition-colors bg-transparent border-none text-2xl leading-none cursor-pointer p-0"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col overflow-hidden min-h-0 flex-1">
          <div className="p-6 overflow-y-auto space-y-5 flex-1">
            <div className="p-4 bg-gray-50 rounded-xl border border-gray-200/80 flex flex-col gap-1.5">
              {discountAmount > 0 && (
                <>
                  <div className="flex justify-between items-center text-xs sm:text-sm text-gray-500 font-medium">
                    <span>Subtotal</span>
                    <span className="font-mono font-semibold text-gray-700">₱{subtotal.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between items-center text-xs sm:text-sm text-emerald-700 font-semibold">
                    <span>Discount ({discountLabel})</span>
                    <span className="font-mono font-bold">-₱{discountAmount.toFixed(2)}</span>
                  </div>
                  <div className="border-t border-gray-200 my-1" />
                </>
              )}
              <div className="flex flex-col items-center justify-center pt-0.5">
                <span className="text-xs text-gray-500 font-medium block">Total Amount Due</span>
                <h1 className="m-0 text-3xl sm:text-4xl font-extrabold text-gray-900 tracking-tight font-mono">
                  ₱{finalTotal.toFixed(2)}
                </h1>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-2">
                Discount Option
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {discountOptions.map((opt) => {
                  const isSelected = discountType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setDiscountType(opt.id);
                        setError('');
                      }}
                      className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? 'bg-gray-900 text-white border-gray-900 shadow-xs'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <span className="text-xs font-bold leading-tight truncate">{opt.label}</span>
                      <span className={`text-[10px] font-semibold mt-0.5 ${isSelected ? 'text-emerald-300' : 'text-gray-400'}`}>
                        {opt.badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {selectedDiscountOption?.requires_id && (
                <div className="mt-2.5 bg-zinc-50 p-3 rounded-xl border border-zinc-200 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-zinc-700 uppercase">Full Name *</label>
                      <input
                        type="text"
                        maxLength={100}
                        required
                        placeholder="First & Last Name on ID"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        className="px-3 py-1.5 text-xs font-semibold bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
                      />
                      {customerName.trim() && validateBeneficiaryFullName(customerName) && (
                        <span className="text-[11px] font-semibold text-rose-600">
                          {validateBeneficiaryFullName(customerName)}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold text-zinc-700 uppercase">
                        {selectedDiscountOption.label} ID # *
                      </label>
                      <input
                        type="text"
                        maxLength={25}
                        required
                        placeholder="e.g. OSCA-2024-0012"
                        value={discountIdNumber}
                        onChange={(e) => setDiscountIdNumber(e.target.value)}
                        className="px-3 py-1.5 text-xs font-semibold bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
                      />
                      {discountIdNumber.trim() && validateBeneficiaryIdNumber(discountIdNumber, selectedDiscountOption.label) && (
                        <span className="text-[11px] font-semibold text-rose-600">
                          {validateBeneficiaryIdNumber(discountIdNumber, selectedDiscountOption.label)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5 pt-1 border-t border-zinc-200/80">
                    <label className="text-[11px] font-bold text-zinc-700 uppercase">
                      {selectedDiscountOption.label} ID Photo *
                    </label>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 rounded-lg text-xs font-bold cursor-pointer">
                        <span>{uploadingIdPhoto ? 'Uploading...' : discountIdPhotoUrl ? 'Replace ID Photo' : 'Upload ID Photo'}</span>
                        <input
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp"
                          disabled={uploadingIdPhoto || submitting}
                          onChange={handleUploadIdPhoto}
                          className="hidden"
                        />
                      </label>
                      {discountIdPhotoUrl && (
                        <>
                          <a
                            href={discountIdPhotoPreview || undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 hover:underline"
                          >
                            <img
                              src={discountIdPhotoPreview}
                              alt={`${selectedDiscountOption.label} ID preview`}
                              className="w-8 h-8 rounded border border-zinc-300 object-cover bg-white"
                            />
                            <span>Photo Attached</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setDiscountIdPhotoUrl('');
                              setDiscountIdPhotoPreview('');
                              setIdPhotoNotice('');
                            }}
                            className="px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 rounded border border-rose-200 bg-white cursor-pointer"
                          >
                            Remove
                          </button>
                        </>
                      )}
                      {idPhotoNotice && !discountIdPhotoUrl && (
                        <span className="text-[11px] text-zinc-500">{idPhotoNotice}</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {discountType === 'PROMO_CODE' && (
                <div className="mt-2.5 bg-zinc-50 p-3 rounded-xl border border-zinc-200 space-y-2">
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="Enter promo code (e.g. COFTEA10)"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                    className="w-full px-3 py-1.5 text-xs font-bold uppercase bg-white border border-zinc-300 rounded-lg focus:outline-none focus:border-zinc-900"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {activePromoCodes.map((p) => {
                      const hint =
                        p.description ||
                        (p.type === 'PERCENT'
                          ? `${p.value}% off`
                          : p.type === 'FIXED'
                          ? `₱${p.value} off`
                          : 'Buy 1 Take 1');
                      return (
                        <button
                          key={p.code}
                          type="button"
                          onClick={() => {
                            setPromoCode(p.code);
                            setError('');
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                            promoCode.trim().toUpperCase() === p.code
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-100'
                          }`}
                        >
                          {p.code} ({hint})
                        </button>
                      );
                    })}
                  </div>
                  {discountError && (
                    <div className="text-[11px] font-semibold text-rose-600">{discountError}</div>
                  )}
                </div>
              )}

              {discountType === 'CUSTOM' && (
                <div className="mt-2.5 space-y-1.5 bg-gray-50 p-2.5 rounded-xl border border-gray-200">
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-lg bg-gray-200/80 p-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setCustomMode('PERCENT')}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                          customMode === 'PERCENT' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-600'
                        }`}
                      >
                        %
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomMode('AMOUNT')}
                        className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                          customMode === 'AMOUNT' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-600'
                        }`}
                      >
                        ₱
                      </button>
                    </div>
                    <input
                      type="number"
                      min="0.01"
                      max={customMode === 'PERCENT' ? 100 : subtotal}
                      step="0.01"
                      placeholder={customMode === 'PERCENT' ? 'Enter % (e.g. 15)' : 'Enter ₱ amount'}
                      value={customValue}
                      onChange={(e) => setCustomValue(e.target.value)}
                      className="flex-1 px-3 py-1.5 text-sm font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-gray-900"
                    />
                  </div>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={8}
                    placeholder="Manager PIN (6-8 digits) *"
                    value={managerPin}
                    onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-3 py-1.5 text-sm font-semibold bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-gray-900"
                  />
                  {discountError && (
                    <div className="text-[11px] font-semibold text-rose-600">{discountError}</div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-2">
                Payment Method
              </label>
              <div className="flex flex-wrap bg-gray-100 rounded-xl p-1 gap-1">
                {[...enabledMethods, ...(allowSplit ? [{ id: 'SPLIT', label: 'Split' }] : [])].map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    className={`flex-1 min-w-[5rem] py-2 text-xs font-bold rounded-lg transition-all cursor-pointer border-none ${
                      method === pm.id
                        ? 'bg-white text-gray-900 shadow-xs'
                        : 'text-gray-600 hover:text-gray-900 bg-transparent'
                    }`}
                    onClick={() => handleSelectMethod(pm.id)}
                    disabled={submitting}
                  >
                    {pm.label}
                  </button>
                ))}
              </div>
            </div>

            {method === 'CASH' && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between items-center">
                    <label className="text-xs font-semibold text-gray-700">Amount Received</label>
                    <span className="text-xs text-gray-400 font-medium">Max: ₱{maxCashAllowed.toLocaleString()}</span>
                  </div>

                  {quickPresets.length > 0 && (
                    <div className="flex flex-wrap gap-2 my-1">
                      {quickPresets.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-gray-900 shadow-xs transition-colors cursor-pointer"
                          onClick={() => {
                            setAmountReceived(preset.val.toString());
                            setError('');
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <input
                    type="number"
                    step="0.01"
                    min={finalTotal}
                    max={maxCashAllowed}
                    autoFocus
                    placeholder="0.00"
                    value={amountReceived}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== '' && parseFloat(val) > maxCashAllowed) {
                        setError(`Amount cannot exceed ₱${maxCashAllowed.toLocaleString()}.`);
                        return;
                      }
                      setError('');
                      setAmountReceived(val);
                    }}
                    required
                    disabled={submitting}
                    className="w-full px-4 py-3 text-lg font-bold border border-gray-300 rounded-xl focus:outline-none focus:border-gray-900 transition-all disabled:bg-gray-100 font-mono"
                  />
                </div>
                <div className="flex justify-between items-center px-4 py-3 bg-gray-50 rounded-xl border border-gray-100">
                  <span className="text-xs font-semibold text-gray-700">Change</span>
                  <div className={`text-xl font-bold font-mono ${cashChange > 0 ? 'text-emerald-600' : 'text-gray-400'}`}>
                    ₱{cashChange.toFixed(2)}
                  </div>
                </div>
              </div>
            )}

            {isQrProvider && (
              <div className="flex flex-col gap-3.5">
                {activeWalletConfig &&
                  (activeWalletConfig.qr_image_url ||
                    activeWalletConfig.account_number ||
                    activeWalletConfig.account_name ||
                    activeWalletConfig.instructions) && (
                    <div className="p-3.5 bg-white border border-zinc-200 rounded-xl flex items-center gap-3.5 shadow-2xs">
                      {activeWalletConfig.qr_image_url && (
                        <button
                          type="button"
                          onClick={() => setQrPreviewOpen(method)}
                          aria-label={`Enlarge ${activeWalletConfig.label} QR code`}
                          title="Tap to enlarge so the customer can scan it"
                          className="relative w-24 h-24 rounded-lg border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0 flex items-center justify-center p-0 cursor-zoom-in hover:border-zinc-400 transition-colors"
                        >
                          <img
                            src={activeWalletConfig.qr_image_url}
                            alt={`${activeWalletConfig.label} Store QR`}
                            className="w-full h-full object-contain"
                          />
                          <span className="absolute bottom-0 inset-x-0 bg-zinc-900/75 text-white text-[10px] font-bold py-0.5 text-center">Tap to enlarge</span>
                        </button>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-extrabold text-zinc-900 uppercase tracking-wider">
                          {activeWalletConfig.label} Account Details
                        </div>
                        {activeWalletConfig.account_name && (
                          <div className="text-xs font-bold text-zinc-800 truncate">
                            {activeWalletConfig.account_name}
                          </div>
                        )}
                        {activeWalletConfig.account_number && (
                          <div className="text-xs font-mono font-bold text-zinc-900">
                            {activeWalletConfig.account_number}
                          </div>
                        )}
                        {activeWalletConfig.instructions && (
                          <div className="text-[11px] text-zinc-500 leading-snug">
                            {activeWalletConfig.instructions}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                {(() => {
                  const proofMode = activeWalletConfig.proof_mode || 'REFERENCE';
                  const refRequired = proofMode === 'BOTH' || (proofMode === 'REFERENCE' && activeWalletConfig.requires_reference);
                  const photoRequired = proofMode === 'PHOTO' || proofMode === 'BOTH';
                  const refSuffix = refRequired ? ' *' : proofMode === 'EITHER' ? ' (or upload photo)' : ' (optional)';
                  const photoSuffix = photoRequired ? ' *' : proofMode === 'EITHER' ? ' (or enter reference #)' : ' (optional)';
                  const lenHint = activeWalletConfig.ref_min === activeWalletConfig.ref_max
                    ? activeWalletConfig.ref_min
                    : `${activeWalletConfig.ref_min}-${activeWalletConfig.ref_max}`;
                  const refErrMsg = reference.trim() ? validateReference(activeWalletConfig, reference) : '';
                  const refLocked = ocrEnabled && !manualRef;

                  return (
                    <>
                      {proofMode === 'PAYMONGO' && (
                        <div className="px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-[11px] font-medium text-amber-800">
                          PayMongo integration is scheduled for future setup. Record an optional reference # or proof photo if received manually.
                        </div>
                      )}

                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label className="text-xs font-semibold text-gray-700">
                            {activeWalletConfig.label} Reference Number{refSuffix}
                          </label>
                          {ocrEnabled && (
                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-zinc-900 hover:bg-black text-white rounded-lg text-[11px] font-bold cursor-pointer">
                              <span>{ocrScanning ? 'Scanning Receipt...' : 'Scan Receipt (OCR)'}</span>
                              <input
                                type="file"
                                accept=".png,.jpg,.jpeg,.webp"
                                disabled={ocrScanning || uploadingPaymentProof || submitting}
                                onChange={(e) => handleGcashOcrUpload(e, null)}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                        {ocrFeedback && (
                          <PaymentScanVerdict feedback={ocrFeedback} scannedAmount={ocrFeedback.scannedAmount} expected={finalTotal} />
                        )}
                        <input
                          type="text"
                          inputMode={activeWalletConfig.ref_numeric ? 'numeric' : undefined}
                          maxLength={activeWalletConfig.ref_numeric ? Math.max(activeWalletConfig.ref_max + 20, 60) : activeWalletConfig.ref_max}
                          autoFocus
                          placeholder={
                            refLocked
                              ? 'Scan the receipt to fill this in'
                              : refRequired || proofMode === 'EITHER'
                              ? `Enter ${lenHint}${activeWalletConfig.ref_numeric ? ' digit' : ' character'} Reference #`
                              : 'Reference # (optional)'
                          }
                          value={reference}
                          onChange={(e) => setReference(activeWalletConfig.ref_numeric ? e.target.value.replace(/\D/g, '') : e.target.value)}
                          required={Boolean(refRequired)}
                          disabled={submitting}
                          readOnly={refLocked}
                          className={`w-full px-4 py-2.5 text-sm font-medium border border-gray-300 rounded-xl focus:outline-none focus:border-gray-900 transition-all disabled:bg-gray-100 ${refLocked ? 'bg-zinc-100 text-zinc-600 cursor-default' : ''}`}
                        />
                        {refLocked && (
                          <button
                            type="button"
                            onClick={() => setManualRef(true)}
                            className="self-start text-[11px] font-medium text-zinc-400 hover:text-zinc-700 underline bg-transparent border-none p-0 cursor-pointer"
                          >
                            Can't scan? Type it manually
                          </button>
                        )}
                        {refErrMsg && (
                          <div className="text-[11px] font-semibold text-rose-600">{refErrMsg}</div>
                        )}
                      </div>

                      <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-gray-700">
                            Payment Proof Photo{photoSuffix}
                          </span>
                          <div className="flex items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white hover:bg-zinc-100 text-zinc-800 border border-zinc-300 rounded-lg text-[11px] font-bold cursor-pointer">
                              <span>{uploadingPaymentProof ? 'Uploading...' : paymentProofPath ? 'Replace Photo' : 'Upload Photo'}</span>
                              <input
                                type="file"
                                accept=".png,.jpg,.jpeg,.webp"
                                disabled={uploadingPaymentProof || ocrScanning || submitting}
                                onChange={(e) => handleUploadPaymentProof(e, null)}
                                className="hidden"
                              />
                            </label>
                            {paymentProofPath && (
                              <button
                                type="button"
                                onClick={() => clearUploadedProof(null)}
                                disabled={submitting}
                                className="px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 rounded-lg bg-transparent border-none cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                        {paymentProofPath && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-700 font-semibold">
                            <span>{paymentProofNotice || 'Payment proof photo attached.'}</span>
                            {paymentProofPreview && (
                              <a
                                href={paymentProofPreview}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-zinc-900 underline hover:text-black shrink-0"
                              >
                                View Photo
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {method === 'SPLIT' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                      Split Payment Legs ({splitLegs.length}/{maxLegs})
                    </label>
                    <p className="m-0 text-[11px] text-zinc-500">
                      Recorded on a single bill in the Receipt Journal.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {[...new Set(splitLegs.map((l) => l.method))].map((id) => {
                      const cfg = methodCfg(id);
                      return cfg?.qr_image_url ? (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setQrPreviewOpen(id)}
                          className="px-2.5 py-1 bg-white hover:bg-zinc-100 text-zinc-800 rounded-lg text-xs font-bold cursor-pointer border border-zinc-300"
                        >
                          {cfg.label} QR
                        </button>
                      ) : null;
                    })}
                    {splitLegs.length < maxLegs && (
                      <button
                        type="button"
                        onClick={handleAddSplitLeg}
                        className="px-2.5 py-1 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded-lg text-xs font-bold cursor-pointer border border-zinc-200"
                      >
                        + Add Leg
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  {splitLegs.map((leg, idx) => (
                    <div key={idx} className="p-3 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2">
                      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 items-stretch sm:items-center">
                        <select
                          value={leg.method}
                          onChange={(e) => handleSplitLegChange(idx, 'method', e.target.value)}
                          className="px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs font-bold cursor-pointer shrink-0"
                        >
                          {enabledMethods.map((m) => (
                            <option key={m.id} value={m.id}>{m.label}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max="1000000"
                          placeholder="Amount"
                          value={leg.amount}
                          onChange={(e) => handleSplitLegChange(idx, 'amount', e.target.value)}
                          className="w-full sm:w-24 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-lg text-xs font-bold font-mono shrink-0"
                          required
                        />
                        {splitSummary.remaining > 0.01 && (
                          <button
                            type="button"
                            onClick={() => handleFillRemainingLeg(idx)}
                            className="px-2 py-1 text-[11px] font-bold bg-white hover:bg-zinc-100 text-zinc-700 border border-zinc-300 rounded-lg cursor-pointer shrink-0"
                            title="Fill remaining balance into this leg"
                          >
                            Fill Rem.
                          </button>
                        )}
                        {methodCfg(leg.method)?.type !== 'CASH' && (() => {
                          const cfg = methodCfg(leg.method);
                          const legMode = cfg?.proof_mode || 'REFERENCE';
                          const legRefReq = legMode === 'BOTH' || (legMode === 'REFERENCE' && cfg?.requires_reference);
                          const legLocked = ocrEnabled && !leg.manual_ref;
                          return (
                            <div className="min-w-0 flex-1 flex items-center gap-1.5">
                              <input
                                type="text"
                                inputMode={cfg?.ref_numeric ? 'numeric' : undefined}
                                maxLength={cfg?.ref_numeric ? Math.max((cfg?.ref_max || 13) + 20, 60) : (cfg?.ref_max || 60)}
                                readOnly={legLocked}
                                placeholder={
                                  legLocked
                                    ? 'Scan receipt to fill Ref #'
                                    : legRefReq
                                      ? `Ref # (${cfg.ref_min === cfg.ref_max ? cfg.ref_min : `${cfg.ref_min}-${cfg.ref_max}`}${cfg.ref_numeric ? ' digits' : ' chars'}) *`
                                      : legMode === 'EITHER'
                                        ? 'Ref # (or upload photo)'
                                        : 'Ref # (optional)'
                                }
                                value={leg.reference_number}
                                onChange={(e) => handleSplitLegChange(idx, 'reference_number', cfg?.ref_numeric ? e.target.value.replace(/\D/g, '') : e.target.value)}
                                className={`min-w-0 flex-1 px-2.5 py-1.5 border border-zinc-300 rounded-lg text-xs font-medium ${legLocked ? 'bg-zinc-100 text-zinc-600 cursor-default' : 'bg-white'}`}
                                required={Boolean(legRefReq)}
                              />
                              {legLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleSplitLegChange(idx, 'manual_ref', true)}
                                  title="Can't scan? Type the reference number yourself"
                                  className="shrink-0 text-[10px] font-medium text-zinc-400 hover:text-zinc-700 underline bg-transparent border-none p-0 cursor-pointer"
                                >
                                  type
                                </button>
                              )}
                            </div>
                          );
                        })()}
                        {splitLegs.length > 2 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSplitLeg(idx)}
                            className="px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded cursor-pointer bg-transparent border-none shrink-0"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      {methodCfg(leg.method)?.type !== 'CASH' && (() => {
                        const cfg = methodCfg(leg.method);
                        const legMode = cfg?.proof_mode || 'REFERENCE';
                        const photoReq = legMode === 'PHOTO' || legMode === 'BOTH';
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                            <div className="flex items-center gap-2 flex-wrap">
                              {ocrEnabled && (
                                <label className="inline-flex items-center px-2.5 py-1 bg-zinc-900 hover:bg-black text-white rounded-md font-bold cursor-pointer">
                                  <span>{legOcrScanningIdx === idx ? 'Scanning...' : 'Scan OCR'}</span>
                                  <input
                                    type="file"
                                    accept=".png,.jpg,.jpeg,.webp"
                                    disabled={legOcrScanningIdx === idx || legProofUploadingIdx === idx || submitting}
                                    onChange={(e) => handleGcashOcrUpload(e, idx)}
                                    className="hidden"
                                  />
                                </label>
                              )}
                              <label className="inline-flex items-center px-2.5 py-1 bg-white hover:bg-zinc-100 text-zinc-800 border border-zinc-300 rounded-md font-bold cursor-pointer">
                                <span>{legProofUploadingIdx === idx ? 'Uploading...' : leg.proof_path ? 'Replace Proof' : `Upload Proof${photoReq ? ' *' : ''}`}</span>
                                <input
                                  type="file"
                                  accept=".png,.jpg,.jpeg,.webp"
                                  disabled={legProofUploadingIdx === idx || legOcrScanningIdx === idx || submitting}
                                  onChange={(e) => handleUploadPaymentProof(e, idx)}
                                  className="hidden"
                                />
                              </label>
                              {leg.proof_path && (
                                <>
                                  <span className="font-semibold text-emerald-700">Proof attached</span>
                                  {leg.proof_preview && (
                                    <a
                                      href={leg.proof_preview}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-semibold text-zinc-800 underline hover:text-black"
                                    >
                                      View
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => clearUploadedProof(idx)}
                                    className="font-semibold text-rose-600 hover:underline bg-transparent border-none p-0 cursor-pointer"
                                  >
                                    Remove
                                  </button>
                                </>
                              )}
                            </div>
                            {legMode === 'PAYMONGO' && (
                              <span className="text-amber-700 font-medium">PayMongo future setup (optional manual proof)</span>
                            )}
                          </div>
                        );
                      })()}
                      {legOcrFeedback[idx] && (
                        <PaymentScanVerdict
                          feedback={legOcrFeedback[idx]}
                          scannedAmount={leg.ocr_amount ?? null}
                          expected={parseFloat(leg.amount)}
                          compact
                        />
                      )}
                    </div>
                  ))}
                </div>

                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <span className="block text-gray-500">Total Allocated</span>
                    <strong className="font-mono text-gray-900">₱{splitSummary.totalAllocated.toFixed(2)}</strong>
                  </div>
                  <div>
                    <span className="block text-gray-500">Remaining</span>
                    <strong className={`font-mono ${splitSummary.remaining > 0.01 ? 'text-rose-600' : 'text-emerald-600'}`}>
                      ₱{splitSummary.remaining.toFixed(2)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-gray-500">Change</span>
                    <strong className="font-mono text-emerald-700">₱{splitSummary.change.toFixed(2)}</strong>
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div role="alert" aria-live="assertive" className="mx-6 mb-3 p-3 bg-red-50 text-red-800 border border-red-200 rounded-lg text-xs sm:text-sm font-bold shadow-xs shrink-0">
              {error}
            </div>
          )}

          <div className="flex gap-3 px-6 py-4 bg-gray-50 border-t border-gray-100 shrink-0">
            <button
              type="button"
              className="flex-1 py-2.5 bg-white border border-gray-300 rounded-xl text-xs sm:text-sm font-semibold text-gray-700 hover:bg-gray-100 transition-colors disabled:opacity-50 cursor-pointer"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-2 py-2.5 bg-zinc-900 border-none rounded-xl text-xs sm:text-sm font-bold text-white hover:bg-black hover:shadow-md transition-all disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer"
              disabled={submitting}
            >
              {submitting ? 'Processing...' : 'Complete Payment'}
            </button>
          </div>
        </form>
      </div>
    </div>
    {previewCfg?.qr_image_url && (
      <div
        className="fixed inset-0 z-[99995] bg-black/80 flex flex-col items-center justify-center p-4 gap-4"
        onClick={() => setQrPreviewOpen(false)}
        role="dialog"
        aria-modal="true"
        aria-label={`${previewCfg.label} QR code, enlarged`}
      >
        <img
          src={previewCfg.qr_image_url}
          alt={`${previewCfg.label} Store QR`}
          className="max-h-[75vh] max-w-full w-auto bg-white rounded-2xl p-3 object-contain"
        />
        <div className="text-white text-center">
          {previewCfg.account_name && <div className="text-sm font-bold">{previewCfg.account_name}</div>}
          {previewCfg.account_number && <div className="text-sm font-mono">{previewCfg.account_number}</div>}
        </div>
        <button
          type="button"
          autoFocus
          onClick={() => setQrPreviewOpen(false)}
          className="px-6 py-2.5 bg-white text-zinc-900 rounded-xl text-sm font-bold cursor-pointer border-none"
        >
          Close
        </button>
      </div>
    )}
    </>,
    document.body
  );
};

export default PaymentModal;