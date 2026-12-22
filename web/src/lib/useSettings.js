import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useToast } from '../components/ui.jsx';

export function useSettings(keys) {
  const toast = useToast();
  const [all, setAll] = useState(null);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api.get('/settings').then((d) => {
      setAll(d);
      setDraft(Object.fromEntries(keys.map((k) => [k, d.settings[k]])));
    }).catch((e) => toast(e.message, 'err'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const dirty = all && keys.some((k) => JSON.stringify(all.settings[k]) !== JSON.stringify(draft[k]));
  const save = async () => {
    setSaving(true);
    try {
      const patch = Object.fromEntries(keys.filter((k) => JSON.stringify(all.settings[k]) !== JSON.stringify(draft[k])).map((k) => [k, draft[k]]));
      // The version lets the server notice when someone else changed the same setting in the meantime.
      const r = await api.patch('/settings', { ...patch, expected_version: all.version });
      setAll({ ...all, settings: r.settings, version: r.version });
      toast('Settings saved');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setSaving(false);
    }
  };
  const reset = (k) => set(k, all.defaults[k]);
  return { loaded: Boolean(all), draft, set, save, saving, dirty, reset, envModel: all?.envModel, defaults: all?.defaults };
}
