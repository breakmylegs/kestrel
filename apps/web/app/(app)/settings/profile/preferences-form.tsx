'use client';
import { useState } from 'react';
import { Field, Select } from '@/components/ui/fields';
import { Button } from '@/components/ui/primitives';
import { useRun } from '@/components/settings/use-run';
import { savePreferences } from '@/app/(app)/actions/settings';

export function PreferencesForm({ timezone, theme, zones }: { timezone: string; theme: string; zones: string[] }) {
  const [tz, setTz] = useState(timezone || 'Europe/London');
  const [th, setTh] = useState(theme || 'system');
  const { pending, exec } = useRun();
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  return (
    <form className="grid max-w-xl gap-4 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      exec(() => savePreferences({ timezone: tz, theme: th }), { failTitle: 'Preferences not saved', onOk: () => {
        try { localStorage.setItem('k-theme', th); } catch { /* ignore */ }
        document.cookie = `k-theme=${th}; path=/; max-age=31536000; samesite=lax`;
        const dark = th === 'dark' || (th === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
        document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      } });
    }}>
      <Field label="Time zone" help={`Local time there now: ${now}`}>
        {(p) => <Select {...p} value={tz} onChange={(e) => setTz(e.target.value)}>{zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</Select>}
      </Field>
      <Field label="Theme" help="System follows your device setting.">
        {(p) => <Select {...p} value={th} onChange={(e) => setTh(e.target.value)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></Select>}
      </Field>
      <div className="sm:col-span-2"><Button type="submit" variant="primary" loading={pending}>Save preferences</Button></div>
    </form>
  );
}
