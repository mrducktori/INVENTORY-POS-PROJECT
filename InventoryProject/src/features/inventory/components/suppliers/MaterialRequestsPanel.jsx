import React, { useState, useEffect, useCallback } from 'react';
import { getMaterialRequests, approveMaterialRequest, rejectMaterialRequest } from '../../../../api/purchasingApi';

// Shop side: new raw materials that suppliers asked to add. Approving creates the raw material and links it to
// that supplier. Renders nothing when there is nothing to review (or the viewer may not review).
const MaterialRequestsPanel = ({ onChanged }) => {
  const [requests, setRequests] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [rejectingId, setRejectingId] = useState(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    try {
      setRequests(await getMaterialRequests());
    } catch {
      setRequests([]); // no permission or feature off: just hide the panel
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = async (id, fn) => {
    setBusyId(id);
    setError('');
    try {
      await fn();
      setRejectingId(null);
      setReason('');
      await load();
      onChanged?.();
    } catch (e) {
      setError(e.message || 'Could not complete that action.');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (requests.length === 0 && !error) return null;

  return (
    <div className="mb-5 bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3">
      <div>
        <h2 className="m-0 text-sm font-extrabold text-zinc-900 uppercase tracking-wider">
          Supplier raw material requests ({requests.length})
        </h2>
        <p className="m-0 mt-0.5 text-xs text-zinc-600">
          A supplier wants to sell something that is not in your inventory yet. Approving adds it as a raw material (stock 0) and to their catalog.
        </p>
      </div>
      {error && <div role="alert" className="p-2.5 rounded-lg bg-red-50 text-red-800 border border-red-200 text-sm font-semibold">{error}</div>}
      {requests.map((r) => (
        <div key={r.id} className="bg-white border border-amber-100 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <div className="font-bold text-zinc-900">{r.name}</div>
            <div className="text-xs text-zinc-600">
              from {r.supplier_name} · {r.category} · base unit {r.unit} · sold per {r.purchase_unit} ({r.conversion_factor} {r.unit}) · ₱{Number(r.price || 0).toLocaleString()}
            </div>
          </div>
          {rejectingId === r.id ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={200}
                placeholder="Reason (optional)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-zinc-300 text-sm"
              />
              <button type="button" disabled={busyId === r.id} onClick={() => run(r.id, () => rejectMaterialRequest(r.id, reason))} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold uppercase disabled:opacity-50 cursor-pointer border-none">
                Confirm reject
              </button>
              <button type="button" onClick={() => { setRejectingId(null); setReason(''); }} className="text-xs font-bold text-zinc-600 underline cursor-pointer bg-transparent border-none">
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button type="button" disabled={busyId === r.id} onClick={() => run(r.id, () => approveMaterialRequest(r.id))} className="px-3 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-bold uppercase disabled:opacity-50 cursor-pointer border-none">
                {busyId === r.id ? 'Working…' : 'Approve'}
              </button>
              <button type="button" disabled={busyId === r.id} onClick={() => setRejectingId(r.id)} className="px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-zinc-800 text-xs font-bold uppercase disabled:opacity-50 cursor-pointer">
                Reject
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

export default MaterialRequestsPanel;
