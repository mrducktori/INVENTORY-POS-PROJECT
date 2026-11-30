import React, { useEffect, useState } from 'react';
import { getFeatureSwitches, saveFeatureSwitches } from '../../api/featuresApi';
import { PERMISSION_GROUPS } from '../../utils/permissions';

const HIDE_ROLES = ['Owner', 'Admin', 'Staff', 'Custom'];
const EMPTY_HIDDEN = { Admin: [], Staff: [], Custom: [] };
const subLabel = (key) => key.split('.')[1].replace(/([a-z])([A-Z])/g, '$1 $2');
const sameSet = (a, b) => a.length === b.length && a.every((k) => b.includes(k));

// Owner-only page. "Off" blocks a feature for every role (enforced on the server). "Hide" only
// removes it from menus/pages for the chosen roles on this client and is NOT a security lock.
const FeatureSwitches = () => {
  const [saved, setSaved] = useState(null); // { disabled, hidden } last known server state
  const [disabled, setDisabled] = useState([]);
  const [hidden, setHidden] = useState(EMPTY_HIDDEN);
  const [switchable, setSwitchable] = useState([]);
  const [subFeatures, setSubFeatures] = useState({});
  const [open, setOpen] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [justSaved, setJustSaved] = useState(false);

  const apply = (disabledList, hiddenMap) => {
    const h = { ...EMPTY_HIDDEN, ...(hiddenMap || {}) };
    setSaved({ disabled: disabledList, hidden: h });
    setDisabled(disabledList);
    setHidden(h);
  };

  useEffect(() => {
    getFeatureSwitches()
      .then((r) => {
        setSwitchable(r.switchable || []);
        setSubFeatures(r.subFeatures || {});
        apply(r.disabled || [], r.hiddenByRole);
      })
      .catch((e) => setError(e.message || 'Failed to load feature switches.'));
  }, []);

  const dirty = !!saved && (
    !sameSet(disabled, saved.disabled) ||
    HIDE_ROLES.some((r) => !sameSet(hidden[r] || [], saved.hidden[r] || []))
  );

  const touch = () => { setJustSaved(false); setError(''); };
  const toggleOff = (key) => {
    touch();
    setDisabled((d) => (d.includes(key) ? d.filter((k) => k !== key) : [...d, key]));
  };
  const toggleHide = (key, role) => {
    touch();
    setHidden((h) => {
      const cur = h[role] || [];
      return { ...h, [role]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] };
    });
  };
  const reset = () => { touch(); apply(saved.disabled, saved.hidden); };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const r = await saveFeatureSwitches(disabled, hidden);
      apply(r.disabled, r.hidden);
      setJustSaved(true);
      window.dispatchEvent(new Event('features:updated'));
    } catch (e) {
      setError(e.message || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  };

  if (!saved) return <div className="p-8 text-sm text-zinc-500">{error || 'Loading…'}</div>;

  const hideControl = (featureKey, label) => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500">
      <span className="font-medium text-zinc-600">Hide for roles:</span>
      {HIDE_ROLES.map((role) => (
        <label key={role} className="inline-flex items-center gap-1.5 cursor-pointer">
          <input
            type="checkbox"
            checked={(hidden[role] || []).includes(featureKey)}
            onChange={() => toggleHide(featureKey, role)}
            aria-label={`Hide ${label} for ${role}`}
            className="h-3.5 w-3.5 accent-zinc-900"
          />
          {role}
        </label>
      ))}
    </div>
  );

  return (
    <div className="p-6 md:p-8 max-w-3xl">
      <h2 className="text-lg font-bold text-zinc-900 m-0">Feature Switches</h2>
      <div className="text-sm text-zinc-500 mt-1 mb-6 space-y-1">
        <p className="m-0">
          <strong className="text-zinc-700">Off</strong> blocks a feature for everyone, including you. It disappears
          from menus, shortcuts and alerts, and the server refuses its requests. Your data is kept.
        </p>
        <p className="m-0">
          <strong className="text-zinc-700">Hide</strong> only removes a feature from menus and pages for the roles you
          tick. It is <em>not</em> a security lock: the server does not block hidden features.
        </p>
      </div>

      {PERMISSION_GROUPS.map((group) => {
        const pages = group.pages.filter((p) => switchable.includes(p.key));
        if (!pages.length) return null;
        return (
          <section key={group.label} className="mb-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-2">{group.label}</h3>
            <div className="bg-white border border-zinc-200 rounded-xl divide-y divide-zinc-100">
              {pages.map((p) => {
                const on = !disabled.includes(p.key);
                const subs = switchable.filter((k) => subFeatures[k] === p.key);
                const isOpen = !!open[p.key];
                return (
                  <div key={p.key} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-sm text-zinc-800">{p.label}</span>
                      <label className="inline-flex items-center gap-2 text-xs text-zinc-500 cursor-pointer">
                        {on ? 'On' : 'Off'}
                        <input
                          type="checkbox"
                          role="switch"
                          checked={on}
                          onChange={() => toggleOff(p.key)}
                          aria-label={`${p.label} enabled`}
                          className="h-4 w-4 accent-zinc-900"
                        />
                      </label>
                    </div>
                    <div className="mt-2">{hideControl(p.key, p.label)}</div>
                    {subs.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => setOpen((o) => ({ ...o, [p.key]: !o[p.key] }))}
                          aria-expanded={isOpen}
                          className="mt-2 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer bg-transparent border-none p-0"
                        >
                          {isOpen ? 'Hide' : 'Show'} {subs.length} sub-feature{subs.length > 1 ? 's' : ''}
                        </button>
                        {isOpen && (
                          <div className={`mt-2 ml-3 pl-3 border-l border-zinc-200 space-y-3 ${on ? '' : 'opacity-50'}`}>
                            {!on && <p className="text-xs text-zinc-500 m-0">Locked: the parent feature is off.</p>}
                            {subs.map((k) => (
                              <div key={k}>
                                <label className={`flex items-center justify-between gap-4 ${on ? 'cursor-pointer' : 'cursor-not-allowed'}`}>
                                  <span className="text-sm text-zinc-700">{subLabel(k)}</span>
                                  <input
                                    type="checkbox"
                                    role="switch"
                                    checked={on && !disabled.includes(k)}
                                    disabled={!on}
                                    onChange={() => toggleOff(k)}
                                    aria-label={`${subLabel(k)} enabled`}
                                    className="h-4 w-4 accent-zinc-900"
                                  />
                                </label>
                                <div className="mt-1"><fieldset disabled={!on} className="border-none p-0 m-0">{hideControl(k, subLabel(k))}</fieldset></div>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving || !dirty}
          className="px-4 py-2 rounded-lg bg-zinc-900 text-white text-sm font-medium disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={saving || !dirty}
          className="px-4 py-2 rounded-lg border border-zinc-300 bg-white text-zinc-700 text-sm font-medium disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
        >
          Reset
        </button>
        {dirty && !saving && <span className="text-sm text-amber-600">Unsaved changes</span>}
        {justSaved && !dirty && <span role="status" className="text-sm font-medium text-emerald-600">Saved</span>}
        {error && <span role="alert" className="text-sm text-red-600">{error}</span>}
      </div>
    </div>
  );
};

export default FeatureSwitches;
