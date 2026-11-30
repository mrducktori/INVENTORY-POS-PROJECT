import React, { useState } from 'react';
import { runAiForecastTest } from '../../../api/analyticsApi';
import { getCurrentUser } from '../../../utils/authUtils';

const METHODS = [
  ['engine', 'Our forecast'],
  ['gemini', 'Gemini (runs its own code)'],
  ['naive', 'Last 4 weeks average'],
];

const AiForecastTestPanel = () => {
  const canRun = ['Owner', 'Admin'].includes(getCurrentUser()?.role);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  if (!canRun) return null;

  const run = async () => {
    setRunning(true);
    setError('');
    try {
      setResult(await runAiForecastTest());
    } catch (e) {
      setError(e.message || 'The test could not run.');
    } finally {
      setRunning(false);
    }
  };

  // Lowest error wins; ties are not called.
  const best = result
    ? METHODS.map(([k]) => [k, result.errorPct?.[k]]).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1])[0]?.[0]
    : null;

  return (
    <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-900 m-0">AI forecast test</h2>
          <p className="text-sm text-zinc-500 mt-1 mb-0">
            Hides the last 14 days, asks each method to forecast them, then compares with what really sold. Sends product names
            and daily unit counts to Gemini. Takes up to 2 minutes.
          </p>
        </div>
        <button
          type="button"
          onClick={run}
          disabled={running}
          className="px-4 py-2 rounded-lg bg-zinc-900 text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
        >
          {running ? 'Running…' : 'Run test'}
        </button>
      </div>

      {error && <div role="alert" className="p-2.5 rounded-lg bg-red-50 text-red-800 border border-red-200 text-sm font-semibold">{error}</div>}

      {result && (
        <div className="space-y-3">
          <p className="text-xs text-zinc-500 m-0">
            Test window: forecast made as of {result.cutoff}, checked against {result.asOf} ({result.days} days), {result.scored} top products.
            {result.usedCode ? ' Gemini ran code to do it.' : ' Gemini answered without running code.'}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {METHODS.map(([k, label]) => (
              <div key={k} className={`rounded-lg border p-3 ${best === k ? 'border-emerald-300 bg-emerald-50' : 'border-zinc-200 bg-zinc-50'}`}>
                <div className="text-xs font-bold uppercase text-zinc-500">{label}</div>
                <div className="text-2xl font-black text-zinc-900">{result.errorPct?.[k] ?? '–'}%</div>
                <div className="text-xs text-zinc-500">average error (lower is better)</div>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-zinc-500">
                  <th className="py-1 pr-3">Product</th>
                  <th className="py-1 pr-3">Actually sold</th>
                  <th className="py-1 pr-3">Ours</th>
                  <th className="py-1 pr-3">Gemini</th>
                  <th className="py-1">Last 4 wks avg</th>
                </tr>
              </thead>
              <tbody>
                {result.products.map((p) => (
                  <tr key={p.name} className="border-t border-zinc-100">
                    <td className="py-1 pr-3 font-semibold">{p.name}</td>
                    <td className="py-1 pr-3">{p.actual}</td>
                    <td className="py-1 pr-3">{p.engine}</td>
                    <td className="py-1 pr-3">{p.gemini}</td>
                    <td className="py-1">{p.naive}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default AiForecastTestPanel;
