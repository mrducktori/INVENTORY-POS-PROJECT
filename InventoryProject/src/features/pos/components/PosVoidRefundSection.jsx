import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getSales } from '../../../api/salesApi';
import { voidOrRefundSale } from '../../../api/posApi';
import Pagination from '../../../components/shared/Pagination';
import { formatReceiptDateTime } from '../../../utils/receiptPrint';
import { useFocusTrap } from '../../../components/shared/useFocusTrap';

const PosVoidRefundSection = () => {
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('COMPLETED');
  const [selectedSale, setSelectedSale] = useState(null);

  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  const [showAuthModal, setShowAuthModal] = useState(false);
  const [managerUsername, setManagerUsername] = useState('');
  const [managerPassword, setManagerPassword] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [authMode, setAuthMode] = useState('PIN'); // 'PIN' is the main way; 'LOGIN' = manager username + password
  const [modalError, setModalError] = useState('');

  const authModalRef = useRef(null);
  useFocusTrap(authModalRef, showAuthModal, () => {
    if (!submitting) {
      setShowAuthModal(false);
      setModalError('');
    }
  });

  const loadSales = useCallback(async () => {
    try {
      setLoading(true);
      const res = await getSales({}, 40, 1);
      const list = Array.isArray(res) ? res : (res?.data || res?.sales || []);
      setSales(list);
      setSelectedSale((prev) => {
        if (!prev) return null;
        return list.find((s) => s.id === prev.id) || prev;
      });
    } catch (err) {
      setFormError(err?.message || 'Failed to load recent transactions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  const [salesPage, setSalesPage] = useState(1);
  const SALES_PER_PAGE = 10;

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (sales || []).filter((sale) => {
      const status = String(sale.status || (sale.void_info ? 'VOIDED' : 'COMPLETED')).toUpperCase();
      if (statusFilter === 'COMPLETED' && (status === 'VOIDED' || status === 'REFUNDED' || status === 'RETURNED')) return false;
      if (statusFilter === 'VOIDED' && status !== 'VOIDED' && status !== 'REFUNDED' && status !== 'RETURNED') return false;
      if (!q) return true;
      const receiptNo = String(sale.receipt_number || sale.id || '').toLowerCase();
      const cashier = String(sale.users?.name || sale.users?.username || '').toLowerCase();
      return receiptNo.includes(q) || cashier.includes(q);
    });
  }, [sales, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredSales.length / SALES_PER_PAGE));
  const safePage = Math.min(salesPage, totalPages);
  const pagedSales = filteredSales.slice((safePage - 1) * SALES_PER_PAGE, safePage * SALES_PER_PAGE);

  const selectedIsVoided = Boolean(
    selectedSale &&
      (selectedSale.void_info ||
        ['VOIDED', 'REFUNDED', 'RETURNED'].includes(String(selectedSale.status || '').toUpperCase()))
  );

  const handleOpenManagerAuth = (e) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');

    if (!selectedSale) {
      setFormError('Select a completed transaction from the list first.');
      return;
    }
    if (selectedIsVoided) {
      setFormError('Only completed, paid transactions can be voided.');
      return;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > 300) {
      setFormError('Reason must be between 3 and 300 characters.');
      return;
    }

    setManagerUsername('');
    setManagerPassword('');
    setManagerPin('');
    setAuthMode('PIN');
    setModalError('');
    setShowAuthModal(true);
  };

  const handleAuthorizeAndVoid = async (e) => {
    e.preventDefault();
    if (!selectedSale || submitting) return;
    setModalError('');

    const cleanUsername = managerUsername.trim();
    if (authMode === 'PIN') {
      if (!/^\d{6,8}$/.test(managerPin)) {
        setModalError('Enter the Manager PIN (6 to 8 digits).');
        return;
      }
    } else {
      if (cleanUsername.length < 2) {
        setModalError('Enter a valid Manager username.');
        return;
      }
      if (!managerPassword) {
        setModalError('Enter the Manager password.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await voidOrRefundSale(selectedSale.id, {
        action_type: 'VOID',
        reason: reason.trim(),
        ...(authMode === 'PIN'
          ? { manager_pin: managerPin }
          : { manager_username: cleanUsername, manager_password: managerPassword })
      });
      const approver = res?.void_record?.approved_by_name || res?.approved_by_name || 'Manager';
      setFormSuccess(
        `Sale ${selectedSale.receipt_number || selectedSale.id} voided (Approved by ${approver}). Ingredients transferred to Wastage Log.`
      );
      setReason('');
      setManagerUsername('');
      setManagerPassword('');
      setManagerPin('');
      setShowAuthModal(false);
      await loadSales();
    } catch (err) {
      setModalError(err?.message || 'Manager authorization failed or void could not be processed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-gray-50">
      <div className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white rounded-xl border border-gray-200 shadow-xs overflow-hidden">
            <div className="p-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="m-0 text-sm font-bold text-gray-900">Completed Sales Journal</h3>
                <p className="m-0 text-xs text-gray-500">Only paid, completed transactions may be voided.</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  placeholder="Receipt # or cashier..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSalesPage(1);
                  }}
                  maxLength={60}
                  className="px-3 py-1.5 border border-gray-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-gray-900"
                />
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setSalesPage(1);
                  }}
                  className="px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-semibold bg-white text-gray-700"
                >
                  <option value="COMPLETED">Completed Only</option>
                  <option value="VOIDED">Voided</option>
                  <option value="ALL">All</option>
                </select>
                <button
                  type="button"
                  onClick={loadSales}
                  disabled={loading}
                  className="px-2.5 py-1.5 border border-gray-200 rounded-lg text-xs font-bold text-gray-700 hover:bg-gray-50 cursor-pointer bg-white"
                >
                  Refresh
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-gray-50 border-b border-gray-200 text-gray-500 uppercase tracking-wider sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Receipt No.</th>
                    <th className="py-2.5 px-3 font-semibold">Date &amp; Time</th>
                    <th className="py-2.5 px-3 font-semibold">Method</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loading && filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-gray-400">
                        Loading sales...
                      </td>
                    </tr>
                  ) : filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-gray-400">
                        No transactions match your filter.
                      </td>
                    </tr>
                  ) : (
                    pagedSales.map((sale) => {
                      const status = String(
                        sale.void_info?.action_type === 'REFUND'
                          ? 'REFUNDED'
                          : sale.void_info
                          ? 'VOIDED'
                          : sale.status || 'COMPLETED'
                      ).toUpperCase();
                      const isVoid = status === 'VOIDED' || status === 'REFUNDED' || status === 'RETURNED';
                      const isSelected = selectedSale?.id === sale.id;
                      const receiptNo = sale.receipt_number || `RCP-${String(sale.id).slice(0, 8).toUpperCase()}`;

                      return (
                        <tr
                          key={sale.id}
                          onClick={() => {
                            setSelectedSale(sale);
                            setFormError('');
                            setFormSuccess('');
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-gray-900/5' : 'hover:bg-gray-50'
                          }`}
                        >
                          <td className="py-2.5 px-3 font-mono font-bold text-gray-900">
                            {receiptNo}
                          </td>
                          <td className="py-2.5 px-3 text-gray-600 whitespace-nowrap">
                            {formatReceiptDateTime(sale.created_at)}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-gray-700 uppercase">
                            {sale.payment_method || 'CASH'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-gray-900">
                            ₱{Number(sale.total_amount || 0).toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                                isVoid
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {status}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              <Pagination
                currentPage={safePage}
                totalPages={totalPages}
                totalItems={filteredSales.length}
                itemsPerPage={SALES_PER_PAGE}
                onPageChange={setSalesPage}
              />
            </div>
          </div>

          <div className="lg:col-span-5 bg-white rounded-xl border border-gray-200 shadow-xs p-5 space-y-4">
            <div>
              <h3 className="m-0 text-sm font-bold text-gray-900">Void Completed Sale</h3>
              <p className="m-0 text-xs text-gray-500 mt-0.5">
                Requires Manager username &amp; password approval. Unpaid orders can be edited directly in the Register.
              </p>
            </div>

            {formError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-bold text-red-700">
                {formError}
              </div>
            )}
            {formSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-bold text-emerald-800">
                {formSuccess}
              </div>
            )}

            {!selectedSale ? (
              <div className="p-8 bg-gray-50 border border-dashed border-gray-200 rounded-xl text-center text-xs text-gray-500">
                Select a completed paid transaction on the left to void it.
              </div>
            ) : (
              <form onSubmit={handleOpenManagerAuth} className="space-y-4">
                <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl space-y-1.5 text-xs">
                  <div className="flex justify-between font-bold text-gray-900">
                    <span>{selectedSale.receipt_number || selectedSale.id}</span>
                    <span className="font-mono">₱{Number(selectedSale.total_amount || 0).toFixed(2)}</span>
                  </div>
                  <div className="text-gray-500">
                    Cashier: {selectedSale.users?.name || 'Staff'} &bull; {formatReceiptDateTime(selectedSale.created_at)}
                  </div>
                  {Array.isArray(selectedSale.sale_items) && selectedSale.sale_items.length > 0 && (
                    <div className="pt-1.5 border-t border-gray-200 text-gray-700 space-y-0.5">
                      {selectedSale.sale_items.map((it, idx) => (
                        <div key={it.id || idx} className="flex justify-between">
                          <span>
                            {it.quantity}x {it.products?.name || it.name || 'Item'}
                          </span>
                          <span className="font-mono">
                            ₱{(Number(it.quantity || 1) * Number(it.unit_price || 0)).toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {selectedIsVoided ? (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-1">
                    <div className="font-bold uppercase">Transaction Already Voided</div>
                    {selectedSale.void_info?.reason && (
                      <div>Reason: {selectedSale.void_info.reason}</div>
                    )}
                    {selectedSale.void_info?.approved_by_name && (
                      <div>Approved By: {selectedSale.void_info.approved_by_name}</div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed">
                      <span className="font-bold block mb-0.5">Automatic Wastage Transfer</span>
                      Voiding this completed sale automatically logs all consumed ingredients into the Wastage Log. Create a brand-new order at the Register if the wrong items were punched.
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                        Void Reason <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        rows={3}
                        maxLength={300}
                        placeholder="Describe why this completed sale is being voided (e.g. wrong item prepared, cancelled after payment)..."
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-gray-900"
                        required
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50 border-none"
                    >
                      Void Completed Sale
                    </button>
                  </>
                )}
              </form>
            )}
          </div>
        </div>
      </div>

      {showAuthModal &&
        selectedSale &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[99990] p-4 flex items-center justify-center"
            onClick={() => !submitting && setShowAuthModal(false)}
          >
            <div
              ref={authModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="void-manager-auth-title"
              className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-gray-200 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
                <div>
                  <h4 id="void-manager-auth-title" className="m-0 text-sm font-extrabold text-gray-900">
                    Manager Authorization Required
                  </h4>
                  <p className="m-0 text-xs text-gray-500 mt-0.5">
                    Voiding {selectedSale.receipt_number || selectedSale.id} (₱{Number(selectedSale.total_amount || 0).toFixed(2)})
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowAuthModal(false)}
                  aria-label="Close authorization modal"
                  className="p-1.5 text-gray-400 hover:text-gray-700 rounded-lg bg-transparent border-none cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <form onSubmit={handleAuthorizeAndVoid} className="p-6 space-y-4">
                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs text-gray-700">
                  {authMode === 'PIN'
                    ? <>Enter an <strong className="text-gray-900">Owner</strong> or <strong className="text-gray-900">Admin</strong> Manager PIN to authorize this void and transfer ingredients to Wastage.</>
                    : <>Enter an active <strong className="text-gray-900">Owner</strong> or <strong className="text-gray-900">Admin</strong> username and password to authorize this void and transfer ingredients to Wastage.</>}
                </div>

                {modalError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-bold text-red-700">
                    {modalError}
                  </div>
                )}

                {authMode === 'PIN' ? (
                  <div className="flex flex-col gap-1">
                    <label htmlFor="void-mgr-pin" className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                      Manager PIN *
                    </label>
                    <input
                      id="void-mgr-pin"
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      autoFocus
                      required
                      maxLength={8}
                      disabled={submitting}
                      value={managerPin}
                      onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, ''))}
                      placeholder="6 to 8 digits"
                      className="px-3 py-2 border border-gray-300 rounded-lg text-sm font-medium tracking-widest focus:outline-none focus:ring-2 focus:ring-gray-900"
                    />
                  </div>
                ) : (
                <div className="space-y-3">
                  <div className="flex flex-col gap-1">
                    <label htmlFor="void-mgr-username" className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                      Manager Username *
                    </label>
                    <input
                      id="void-mgr-username"
                      type="text"
                      autoComplete="off"
                      autoFocus
                      required
                      disabled={submitting}
                      value={managerUsername}
                      onChange={(e) => setManagerUsername(e.target.value)}
                      placeholder="Owner or Admin username"
                      className="px-3 py-2 border border-gray-300 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-gray-900"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label htmlFor="void-mgr-password" className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                      Manager Password *
                    </label>
                    <input
                      id="void-mgr-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      disabled={submitting}
                      value={managerPassword}
                      onChange={(e) => setManagerPassword(e.target.value)}
                      placeholder="Enter manager password"
                      className="px-3 py-2 border border-gray-300 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-gray-900"
                    />
                  </div>
                </div>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => { setAuthMode((m) => (m === 'PIN' ? 'LOGIN' : 'PIN')); setModalError(''); }}
                  className="bg-transparent border-none p-0 text-xs font-bold text-gray-600 underline cursor-pointer disabled:opacity-50"
                >
                  {authMode === 'PIN' ? 'Use manager username and password instead' : 'Use Manager PIN instead'}
                </button>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setShowAuthModal(false)}
                    className="flex-1 py-2.5 bg-white border border-gray-300 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-100 cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white border-none rounded-xl text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? 'Authorizing...' : 'Authorize & Void'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default PosVoidRefundSection;
