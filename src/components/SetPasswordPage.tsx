import { useState } from 'react';
import { Watch } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';

/**
 * First visit from an invite email. The account exists but has no password
 * the person chose, so they set one here before anything else. Clearing
 * user_metadata.needs_password lets the app open as usual.
 */
export default function SetPasswordPage() {
  const { user, signOut } = useAuth();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 6) { setError('At least 6 characters'); return; }
    if (pw !== pw2) { setError('The two passwords are not the same'); return; }
    setBusy(true); setError(null);
    const { error } = await supabase.auth.updateUser({ password: pw, data: { needs_password: false } });
    setBusy(false);
    if (error) setError(error.message);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900 p-4"
         style={{ paddingTop: 'calc(1rem + var(--sa-t))', paddingBottom: 'calc(1rem + var(--sa-b))',
                  paddingLeft: 'calc(1rem + var(--sa-l))', paddingRight: 'calc(1rem + var(--sa-r))' }}>
      <form onSubmit={submit} className="bg-white rounded-2xl shadow-xl p-8 w-full max-w-sm">
        <div className="flex items-center gap-2 mb-1">
          <Watch size={26} className="text-amber-500" />
          <h1 className="text-xl font-bold">Welcome to Timekeeper Online</h1>
        </div>
        <p className="text-sm text-slate-500 mb-6">Choose your password · <span dir="ltr">{user?.email}</span></p>
        {error && <div className="mb-4 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}
        <label className="block text-sm mb-3">
          <span className="text-slate-600">New password</span>
          <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required
            className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300" />
        </label>
        <label className="block text-sm mb-5">
          <span className="text-slate-600">Again</span>
          <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required
            className="mt-1 w-full px-3 py-2 rounded-lg border border-slate-300" />
        </label>
        <button type="submit" disabled={busy}
          className="w-full min-h-[44px] rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-700 disabled:opacity-60">
          {busy ? 'Saving…' : 'Save and open'}
        </button>
        <button type="button" onClick={() => void signOut()} className="mt-3 w-full min-h-[44px] text-sm text-slate-500">Not you? Sign out</button>
      </form>
    </div>
  );
}
