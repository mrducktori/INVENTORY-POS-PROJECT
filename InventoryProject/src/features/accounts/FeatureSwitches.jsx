import React, { useEffect, useState } from 'react';
import { getFeatureSwitches, saveFeatureSwitches } from '../../api/featuresApi';
import { PERMISSION_GROUPS, setDisabledFeatures } from '../../utils/permissions';

// Owner-only page. Switching a feature off blocks it for every role (owner included) in the
// UI and on the server API, so unfinished features can't be reached by any route.
const FeatureSwitches = () => {
  const [disabled, setDisabled] = useState(null);
  const [switchable, setSwitchable] = useState([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    getFeatureSwitches()
      .then((r) => { setDisabled(r.disabled); setSwitchable(r.switchable); })
      .catch((e) => setMsg(e.message || 'Failed to load feature switches.'));
  }, []);

  const toggle = (key) =>
    setDisabled((d) => (d.includes(key) ? d.filter((k) => k !== key) : [...d, key]));

  const save = async () => {
    setSaving(true);
    setMsg('');
    try {
      const r = await saveFeatureSwitches(disabled);
      setDisabledFeatures(r.disabled);
      setMsg('Saved. Reload other open tabs for the menu to update.');
      window.location.reload();
    } catch (e) {
      setMsg(e.message || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  };

  if (!disabled) return <div className="p-8 text-sm text-zinc-500">{msg || 'Loading…'}</div>;

  return (
    <div className="p-6 md:p-8 max-w-3xl">
      <h2 className="text-lg font-bold text-zinc-900 m-0">Feature Switches</h2>
      <p className="text-sm text-zinc-500 mt-1 mb-6">
        Turn a feature off to remove it for everyone. It disappears from menus, shortcuts and
        alerts, and its server endpoints refuse requests. Your data is kept.
      </p>

      {PERMISSION_GROUPS.map((group) => {
        const pages = group.pages.filter((p) => switchable.includes(p.key));
        if (!pages.length) return null;
        return (
          <section key={group.label} className="mb-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">{group.label}</h3>
            <div className="bg-white border border-zinc-200 rounded-xl divide-y divide-zinc-100">
              {pages.map((p) => {
                const on = !disabled.includes(p.key);
                return (
                  <label key={p.key} className="flex items-center justify-between gap-4 px-4 py-3 cursor-pointer">
                    <span className="text-sm text-zinc-800">{p.label}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={on}
                      onChange={() => toggle(p.key)}
                      aria-label={`${p.label} enabled`}
                      className="h-4 w-4 accent-zinc-900"
                    />
                  </label>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-zinc-900 text-white text-sm font-medium disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        {msg && <span className="text-sm text-zinc-500">{msg}</span>}
      </div>
    </div>
  );
};

export default FeatureSwitches;
