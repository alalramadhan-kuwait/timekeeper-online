import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2, MapPin, Save, UserPlus, Mail, KeyRound, X, Pencil, Check, SlidersHorizontal } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Spinner, Badge } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { PAGES } from '../components/Layout';
import { roleLabel, managerLabel, ROLE_HINT } from '../lib/roles';

interface Brand { id: string; name: string; is_active: boolean }
interface TeamProfile { id: string; full_name: string; role: string; email?: string; page_access?: string[] | null; sales_name?: string | null }

/** Show "ahmad" for ahmad@time-keeper.com, otherwise the full email. */
const usernameOf = (email?: string) =>
  email ? (email.toLowerCase().endsWith('@time-keeper.com') ? email.split('@')[0] : email) : '—';

const ROLES = ['admin', 'manager', 'sales', 'operations', 'marketing', 'staff', 'hr', 'viewer'];

/** Admin & manager: team members and role-based access (managers cannot touch admin accounts) */
function TeamAccess({ staffRoster }: { staffRoster: string[] }) {
  const { user, role } = useAuth();
  const isManager = role === 'manager';
  const assignableRoles = isManager ? ROLES.filter((r) => r !== 'admin') : ROLES;
  const [team, setTeam] = useState<TeamProfile[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState('sales');
  /* 'invite' emails the person a link to set her own password */
  const [newMode, setNewMode] = useState<'password' | 'invite'>('invite');
  const [newEmp, setNewEmp] = useState('');
  const [noLogin, setNoLogin] = useState<{ id: string; full_name: string; location: string | null }[]>([]);
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pwValue, setPwValue] = useState('');
  const [editFor, setEditFor] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  // DSR name: the staff-roster name this login's sales are logged under
  const [editSales, setEditSales] = useState('');
  const [accessFor, setAccessFor] = useState<string | null>(null);
  const [accessSel, setAccessSel] = useState<Set<string>>(new Set());
  const [accessCustom, setAccessCustom] = useState(false);
  /* Which workplaces each manager covers, so the team list can say WHICH
     manager someone is. One role does two jobs — head office and the shops —
     and "Manager" against two different names answers nothing. */
  const [scopes, setScopes] = useState<Record<string, string[]>>({});
  // managers may not modify admin accounts; nobody may modify their own via this panel
  const protectedRow = (t: TeamProfile) => isManager && t.role === 'admin';
  const lockedRow = (t: TeamProfile) => t.id === user?.id || protectedRow(t);

  async function load() {
    // the edge function returns login emails; fall back to profiles if it's unavailable
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'list' } });
    setBusy(false);
    if (!error && data?.team) {
      setTeam((data.team as TeamProfile[]).sort((a, b) => a.full_name.localeCompare(b.full_name)));
    } else {
      const { data: profs } = await supabase.from('profiles').select('id, full_name, role, page_access, sales_name').order('full_name');
      setTeam((profs ?? []) as TeamProfile[]);
    }
  }
  useEffect(() => { load(); }, []);

  /* employee records with no login yet, for linking an invite */
  async function loadNoLogin() {
    const { data } = await supabase.from('employees').select('id, full_name, location')
      .is('user_id', null).eq('status', 'Active').order('full_name');
    setNoLogin((data ?? []) as { id: string; full_name: string; location: string | null }[]);
  }
  useEffect(() => { (async () => { await loadNoLogin(); })(); }, []);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('manager_scopes').select('manager_id, location');
      const by: Record<string, string[]> = {};
      for (const r of (data ?? []) as { manager_id: string; location: string }[]) {
        (by[r.manager_id] ??= []).push(r.location);
      }
      setScopes(by);
    })();
  }, []);

  /** A manager is named for what they run; everyone else by their role. */
  const labelFor = (t: TeamProfile) =>
    t.role === 'manager' ? managerLabel(scopes[t.id]) : roleLabel(t.role);

  async function call(body: Record<string, unknown>) {
    setBusy(true); setMsg(null); setErr(null);
    const { data, error } = await supabase.functions.invoke('admin-users', { body });
    setBusy(false);
    if (error) {
      // surface the function's real error message, not the generic wrapper
      let detail = error.message;
      try {
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === 'function') {
          const parsed = await ctx.clone().json();
          if (parsed?.error) detail = parsed.error;
        }
      } catch { /* keep wrapper message */ }
      setErr(detail);
      return false;
    }
    if (data?.error) { setErr(data.error); return false; }
    return true;
  }

  function startEdit(t: TeamProfile) {
    setEditFor(editFor === t.id ? null : t.id);
    setPwFor(null);
    setEditName(t.full_name);
    setEditUsername(usernameOf(t.email));
    setEditSales(t.sales_name ?? '');
  }

  async function saveEdit(t: TeamProfile) {
    const body: Record<string, unknown> = { action: 'update', user_id: t.id, full_name: editName.trim() || t.full_name };
    const typed = editUsername.trim();
    const current = usernameOf(t.email);
    if (typed && typed !== current) {
      body.email = typed.includes('@') ? typed : `${typed.toLowerCase()}@time-keeper.com`;
    }
    if ((editSales || null) !== (t.sales_name ?? null)) body.sales_name = editSales || null;
    if (await call(body)) {
      setMsg('Account updated');
      setEditFor(null);
      load();
    }
  }

  function startAccess(t: TeamProfile) {
    const open = accessFor === t.id ? null : t.id;
    setAccessFor(open);
    setPwFor(null); setEditFor(null);
    if (open) {
      const custom = Array.isArray(t.page_access);
      setAccessCustom(custom);
      setAccessSel(new Set(custom ? t.page_access! : PAGES.map((p) => p.to)));
    }
  }

  function toggleAccess(to: string) {
    setAccessSel((prev) => {
      const next = new Set(prev);
      if (next.has(to)) next.delete(to); else next.add(to);
      return next;
    });
  }

  async function saveAccess(t: TeamProfile) {
    // custom off = reset to role defaults (null); custom on = explicit allow-list
    const page_access = accessCustom ? [...accessSel] : null;
    if (await call({ action: 'set_access', user_id: t.id, page_access })) {
      setMsg(accessCustom ? `Custom access saved for ${t.full_name}` : `${t.full_name} reset to role defaults`);
      setAccessFor(null);
      load();
    }
  }

  async function deleteUser(t: TeamProfile) {
    if (!window.confirm(`Delete the account for ${t.full_name} (${usernameOf(t.email)})? They will no longer be able to sign in. This cannot be undone.`)) return;
    if (await call({ action: 'delete', user_id: t.id })) {
      setMsg(`Account for ${t.full_name} deleted`);
      load();
    }
  }

  async function inviteUser() {
    const email = newEmail.trim().toLowerCase();
    if (!email.includes('@')) { setErr('An invite needs her real email address'); return; }
    const emp = noLogin.find((e) => e.id === newEmp);
    if (await call({ action: 'invite', email, full_name: newName.trim() || emp?.full_name || email, role: newRole, employee_id: newEmp || null })) {
      setMsg(`Invite sent to ${email}${emp ? ` · linked to ${emp.full_name}` : ''}. She opens the email and sets her own password.`);
      setNewEmail(''); setNewName(''); setNewEmp('');
      load(); void loadNoLogin();
    }
  }

  async function createUser() {
    if (newMode === 'invite') { await inviteUser(); return; }
    if (!newEmail || !newPassword) { setErr('Username and password are required'); return; }
    // simple usernames become name@time-keeper.com behind the scenes
    const email = newEmail.includes('@') ? newEmail.trim() : `${newEmail.trim().toLowerCase()}@time-keeper.com`;
    if (await call({ action: 'create', email, password: newPassword, full_name: newName || newEmail, role: newRole })) {
      setMsg(`Account created — they sign in with "${newEmail.includes('@') ? newEmail : newEmail.trim().toLowerCase()}" and the password you set`);
      setNewEmail(''); setNewName(''); setNewPassword('');
      load();
    }
  }

  async function setRole(id: string, role: string) {
    if (await call({ action: 'set_role', user_id: id, role })) {
      setMsg('Role updated');
      load();
    }
  }

  async function resetPassword() {
    if (!pwFor) return;
    if (pwValue.length < 6) { setErr('Password must be at least 6 characters'); return; }
    if (await call({ action: 'set_password', user_id: pwFor, password: pwValue })) {
      setMsg('Password changed — share it with the employee securely');
      setPwFor(null); setPwValue('');
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:col-span-2">
      <div className="flex items-center gap-2 mb-1">
        <UserPlus size={15} className="text-slate-500" />
        <h2 className="text-sm font-semibold text-slate-700">Team & Access</h2>
      </div>
      <p className="text-xs text-slate-400 mb-3">
        Each employee signs in with their own account. Pick a role for quick defaults, or use the sliders
        (<SlidersHorizontal size={11} className="inline" />) to tick exactly which pages that person can open.
      </p>
      {msg && <div className="mb-3 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">{msg}</div>}
      {err && <div className="mb-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{err}</div>}

      <div className="overflow-x-auto mb-4">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 uppercase tracking-wide border-b border-slate-200">
              <th className="px-2 py-2">Name</th>
              <th className="px-2 py-2">Username</th>
              <th className="px-2 py-2">Role</th>
              <th className="px-2 py-2 hidden lg:table-cell">DSR name</th>
              <th className="px-2 py-2 hidden lg:table-cell">Access</th>
              <th className="px-2 py-2 w-px whitespace-nowrap text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {team.map((t) => (
              <Fragment key={t.id}>
              <tr className="border-b border-slate-100 last:border-0">
                <td className="px-2 py-2 font-medium text-slate-700 whitespace-nowrap">
                  {t.full_name}{t.id === user?.id && <span className="text-xs text-slate-400"> (you)</span>}
                </td>
                <td className="px-2 py-2 text-slate-500 whitespace-nowrap font-mono text-xs">{usernameOf(t.email)}</td>
                <td className="px-2 py-2">
                  <select
                    value={t.role}
                    disabled={busy || lockedRow(t)}
                    onChange={(e) => setRole(t.id, e.target.value)}
                    title={protectedRow(t) ? 'Only admins can change admin accounts' : undefined}
                    className="px-2 py-1 rounded-lg border border-slate-300 text-xs bg-white disabled:opacity-50"
                  >
                    {(t.role === 'admin' ? ROLES : assignableRoles).map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                  </select>
                </td>
                <td className="px-2 py-2 text-xs hidden lg:table-cell whitespace-nowrap">
                  {t.sales_name
                    ? <span className={t.role === 'staff' ? 'text-slate-600' : 'text-amber-600'}
                        title={t.role !== 'staff' ? 'The DSR only lets the staff role log sales' : 'Their DSR entries are logged under this name'}>
                        {t.sales_name}{t.role !== 'staff' && ' ⚠'}
                      </span>
                    : <span className="text-slate-300">—</span>}
                </td>
                <td className="px-2 py-2 text-xs hidden lg:table-cell">
                  {Array.isArray(t.page_access)
                    ? <span className="text-violet-600 font-medium">{t.page_access.length ? `Custom · ${t.page_access.length} pages` : 'Portal only'}</span>
                    : <span className="text-slate-400">{ROLE_HINT[t.role] ?? ''}</span>}
                  {t.role === 'manager' && scopes[t.id]?.length > 0 && (
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {labelFor(t)} · approves {scopes[t.id].join(', ')}
                    </div>
                  )}
                </td>
                <td className="px-2 py-2 text-right whitespace-nowrap">
                  {!protectedRow(t) && (
                    <div className="flex items-center gap-2 justify-end">
                      <button onClick={() => startAccess(t)} className={`hover:text-violet-600 ${accessFor === t.id ? 'text-violet-600' : 'text-slate-400'}`} title="Customize page access">
                        <SlidersHorizontal size={14} />
                      </button>
                      <button onClick={() => startEdit(t)} className="text-slate-400 hover:text-blue-600" title="Edit name / username">
                        <Pencil size={14} />
                      </button>
                      <button onClick={() => { setPwFor(pwFor === t.id ? null : t.id); setEditFor(null); setAccessFor(null); setPwValue(''); }}
                        className="text-slate-400 hover:text-blue-600" title="Change password">
                        <KeyRound size={14} />
                      </button>
                      {t.id !== user?.id && (
                        <button onClick={() => deleteUser(t)} className="text-slate-400 hover:text-red-600" title="Delete account">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
              {editFor === t.id && (
                <tr className="border-b border-slate-100 bg-slate-50">
                  <td colSpan={6} className="px-2 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-500">Edit:</span>
                      <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Full name"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-40" />
                      <input value={editUsername} onChange={(e) => setEditUsername(e.target.value)} placeholder="Username"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-40" />
                      <select value={editSales} onChange={(e) => setEditSales(e.target.value)}
                        title="DSR name — the staff-roster name their sales are logged under (staff role only)"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white w-52">
                        <option value="">DSR name: none (uses dropdown)</option>
                        {staffRoster.map((s) => <option key={s} value={s}>{s}</option>)}
                        {editSales && !staffRoster.includes(editSales) && <option value={editSales}>{editSales} (not in roster)</option>}
                      </select>
                      <button onClick={() => saveEdit(t)} disabled={busy}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium disabled:opacity-60">
                        <Check size={12} /> {busy ? 'Saving…' : 'Save'}
                      </button>
                      <button onClick={() => setEditFor(null)} className="text-slate-400 hover:text-slate-600"><X size={14} /></button>
                    </div>
                  </td>
                </tr>
              )}
              {accessFor === t.id && (
                <tr className="border-b border-slate-100 bg-violet-50/40">
                  <td colSpan={6} className="px-3 py-3">
                    <label className="flex items-center gap-2 text-sm mb-2 cursor-pointer">
                      <input type="checkbox" checked={accessCustom} onChange={(e) => setAccessCustom(e.target.checked)} className="h-4 w-4" />
                      <span className="font-medium text-slate-700">Custom page access for {t.full_name}</span>
                      <span className="text-xs text-slate-400">(off = use the {roleLabel(t.role)} defaults)</span>
                    </label>
                    {accessCustom && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1 mb-3 pl-1">
                        {PAGES.map((p) => (
                          <label key={p.to} className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                            <input type="checkbox" checked={accessSel.has(p.to)} onChange={() => toggleAccess(p.to)} className="h-3.5 w-3.5" />
                            {p.label}
                          </label>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button onClick={() => saveAccess(t)} disabled={busy}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-medium disabled:opacity-60">
                        <Check size={12} /> {busy ? 'Saving…' : 'Save access'}
                      </button>
                      <span className="text-xs text-slate-400">Dashboard is always visible; Settings stays admin/manager only.</span>
                      <button onClick={() => setAccessFor(null)} className="text-slate-400 hover:text-slate-600 ml-auto"><X size={14} /></button>
                    </div>
                  </td>
                </tr>
              )}
              {pwFor === t.id && (
                <tr className="border-b border-slate-100 bg-slate-50">
                  <td colSpan={6} className="px-2 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-500">New password for <b>{t.full_name}</b>:</span>
                      <input
                        value={pwValue}
                        onChange={(e) => setPwValue(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && resetPassword()}
                        placeholder="At least 6 characters"
                        type="text"
                        autoFocus
                        className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-56"
                      />
                      <button onClick={resetPassword} disabled={busy}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium disabled:opacity-60">
                        <KeyRound size={12} /> {busy ? 'Saving…' : 'Set password'}
                      </button>
                      <button onClick={() => { setPwFor(null); setPwValue(''); }} className="text-slate-400 hover:text-slate-600">
                        <X size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Add employee account</h3>
      <div className="inline-grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 mb-2" role="tablist" aria-label="How to add">
        {(['invite', 'password'] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={newMode === m} onClick={() => setNewMode(m)}
            className={`min-h-[36px] px-3 rounded-md text-sm font-medium ${newMode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
            {m === 'invite' ? 'Invite by email' : 'Set a password'}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mb-2">
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Full name"
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Username (e.g. ahmad) or email" type="text"
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        {newMode === 'password' ? (
          <input value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Temporary password (6+ chars)" type="text"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        ) : (
          <select value={newEmp} onChange={(e) => { setNewEmp(e.target.value); const emp = noLogin.find((x) => x.id === e.target.value); if (emp && !newName) setNewName(emp.full_name); }}
            aria-label="Employee record" className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
            <option value="">Link to employee… (optional)</option>
            {noLogin.map((e) => <option key={e.id} value={e.id}>{e.full_name}{e.location ? ` · ${e.location}` : ''}</option>)}
          </select>
        )}
        <select value={newRole} onChange={(e) => setNewRole(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          {assignableRoles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
      </div>
      <p className="text-xs text-slate-400 mb-2">{ROLE_HINT[newRole]}</p>
      <button onClick={createUser} disabled={busy}
        className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700 disabled:opacity-60">
        <UserPlus size={13} /> {busy ? 'Working…' : newMode === 'invite' ? 'Send invite' : 'Create account'}
      </button>
    </div>
  );
}

/** Admin-only: daily briefing recipients + test */
function DailyBriefing() {
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [emails, setEmails] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('settings').select('id, briefing_emails').single().then(({ data }) => {
      if (data) {
        setSettingsId(data.id);
        setEmails((data.briefing_emails as string[]) ?? []);
      }
    });
  }, []);

  async function saveEmails(list: string[]) {
    setEmails(list);
    setSaveMsg(null);
    if (!settingsId) return;
    const { error } = await supabase.from('settings').update({ briefing_emails: list }).eq('id', settingsId);
    setSaveMsg(error ? `Save failed: ${error.message}` : 'Recipients saved');
  }

  function addEmail() {
    const v = draft.trim().toLowerCase();
    if (!v) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { setSaveMsg('Not a valid email address'); return; }
    if (emails.includes(v)) { setDraft(''); return; }
    saveEmails([...emails, v]);
    setDraft('');
  }

  async function sendTest() {
    setSending(true); setResult(null);
    const { data, error } = await supabase.functions.invoke('daily-briefing', { body: {} });
    setSending(false);
    if (error) setResult(`Failed: ${error.message}`);
    else if (data?.error) setResult(`Failed: ${data.error}`);
    else setResult(`Sent ✓ to ${(data?.sent_to ?? []).join(', ')}`);
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:col-span-2">
      <div className="flex items-center gap-2 mb-1">
        <Mail size={15} className="text-slate-500" />
        <h2 className="text-sm font-semibold text-slate-700">Daily Briefing Email</h2>
      </div>
      <p className="text-xs text-slate-400 mb-3">
        Sent automatically every morning at 8:30 (Kuwait): yesterday's sales, overdue follow-ups, supplier balance,
        stock value, not-moving stock, low stock and pending leave. Sending requires the <code>RESEND_API_KEY</code>{' '}
        secret in Supabase (free key at resend.com).
      </p>

      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Recipients</h3>
      <div className="flex flex-wrap gap-2 mb-2">
        {emails.map((e) => (
          <span key={e} className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-sm">
            {e}
            <button onClick={() => saveEmails(emails.filter((x) => x !== e))} className="text-slate-400 hover:text-red-600" title={`Remove ${e}`}>
              <Trash2 size={12} />
            </button>
          </span>
        ))}
        {emails.length === 0 && <span className="text-sm text-slate-400">No recipients yet — add at least one email.</span>}
      </div>
      <div className="flex gap-2 max-w-md mb-3">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addEmail()}
          placeholder="name@example.com"
          type="email"
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm flex-1"
        />
        <button onClick={addEmail} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm"><Plus size={14} /> Add</button>
      </div>
      {saveMsg && (
        <div className={`mb-3 px-3 py-2 rounded-lg text-sm border ${saveMsg === 'Recipients saved' ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {saveMsg}
        </div>
      )}

      {result && (
        <div className={`mb-3 px-3 py-2 rounded-lg text-sm border ${result.startsWith('Sent') ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {result}
        </div>
      )}
      <button onClick={sendTest} disabled={sending}
        className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700 disabled:opacity-60">
        <Mail size={13} /> {sending ? 'Sending…' : 'Send test briefing now'}
      </button>
    </div>
  );
}

/** Editable string-list card backed by an array column on settings. */
function ListEditor({ title, hint, items, onChange, disabled }: {
  title: string;
  hint?: string;
  items: string[];
  onChange: (items: string[]) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState('');

  function add() {
    const v = draft.trim();
    if (!v || items.includes(v)) return;
    onChange([...items, v]);
    setDraft('');
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
      {hint && <p className="text-xs text-slate-400 mb-3">{hint}</p>}
      <div className="flex flex-wrap gap-2 mb-3">
        {items.map((item) => (
          <span key={item} className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-sm">
            {item}
            {!disabled && (
              <button onClick={() => onChange(items.filter((x) => x !== item))} className="text-slate-400 hover:text-red-600" title={`Remove ${item}`}>
                <Trash2 size={12} />
              </button>
            )}
          </span>
        ))}
        {items.length === 0 && <span className="text-sm text-slate-400">Empty</span>}
      </div>
      {!disabled && (
        <div className="flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            placeholder="Add…"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm flex-1"
          />
          <button onClick={add} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm"><Plus size={14} /> Add</button>
        </div>
      )}
    </div>
  );
}

interface GeofenceRow { id: string; name: string; lat: number; lng: number; radius_m: number; active: boolean }

/** Admin: manage one geofence per location (HQ, Avenues, Time Gallery…). */
function Geofences({ workStartTime, setWorkStartTime, workEndTime, setWorkEndTime, graceMinutes, setGraceMinutes, maxAccuracy, setMaxAccuracy, requireAccuracy, setRequireAccuracy, onSaveHours, savedMsg }: {
  workStartTime: string;
  setWorkStartTime: (v: string) => void;
  workEndTime: string;
  setWorkEndTime: (v: string) => void;
  graceMinutes: string;
  setGraceMinutes: (v: string) => void;
  maxAccuracy: string;
  setMaxAccuracy: (v: string) => void;
  requireAccuracy: boolean;
  setRequireAccuracy: (v: boolean) => void;
  onSaveHours: () => void;
  savedMsg: string | null;
}) {
  const [fences, setFences] = useState<GeofenceRow[]>([]);
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radius, setRadius] = useState('200');
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const { data } = await supabase.from('geofences').select('*').order('name');
    setFences((data as GeofenceRow[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function add() {
    if (!name.trim() || !lat || !lng) { setMsg('Name, latitude and longitude are required'); return; }
    const { error } = await supabase.from('geofences').insert({
      name: name.trim(), lat: parseFloat(lat), lng: parseFloat(lng), radius_m: radius ? parseInt(radius) : 200,
    });
    if (error) { setMsg(error.message); return; }
    setName(''); setLat(''); setLng(''); setRadius('200'); setMsg('Location added');
    load();
  }

  // The radius is the whole strictness dial: a 300 m circle round a mall takes
  // in the car park, the food court and the road, so a clock-in inside it is no
  // proof of standing at the counter. It has to be changeable without deleting
  // the location and losing the coordinates.
  async function setRadiusOf(f: GeofenceRow, radius_m: number) {
    if (!Number.isFinite(radius_m) || radius_m === f.radius_m) return;
    if (radius_m < 30) { setMsg('A radius under 30 m is smaller than GPS can resolve — staff would be refused while standing inside.'); return; }
    const { error } = await supabase.from('geofences').update({ radius_m }).eq('id', f.id);
    if (error) { setMsg(error.message); return; }
    setMsg(`${f.name} radius set to ${radius_m} m`);
    load();
  }

  async function toggle(f: GeofenceRow) {
    await supabase.from('geofences').update({ active: !f.active }).eq('id', f.id);
    load();
  }

  async function remove(f: GeofenceRow) {
    if (!window.confirm(`Delete the "${f.name}" geofence? Staff there won't be able to clock in.`)) return;
    await supabase.from('geofences').delete().eq('id', f.id);
    load();
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:col-span-2">
      <div className="flex items-center gap-2 mb-1">
        <MapPin size={15} className="text-slate-500" />
        <h2 className="text-sm font-semibold text-slate-700">Attendance Locations (Geofences)</h2>
      </div>
      <p className="text-xs text-slate-400 mb-3">
        One geofence per site — HQ, Avenues, Time Gallery. Staff can clock in when within any active location's radius,
        and the database re-checks that distance itself, so a clock-in from elsewhere is refused rather than trusted.
        Keep the radius as tight as the site allows — a wide circle takes in the car park and the street.
        Get coordinates by right-clicking the site on{' '}
        <a href="https://maps.google.com" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Google Maps</a>.
      </p>
      {msg && <div className="mb-3 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">{msg}</div>}

      <div className="overflow-x-auto mb-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 uppercase tracking-wide border-b border-slate-200">
              <th className="px-2 py-2">Location</th>
              <th className="px-2 py-2">Latitude</th>
              <th className="px-2 py-2">Longitude</th>
              <th className="px-2 py-2 text-right">Radius</th>
              <th className="px-2 py-2">Active</th>
              <th className="px-2 py-2 w-px" />
            </tr>
          </thead>
          <tbody>
            {fences.length === 0 && <tr><td colSpan={6} className="px-2 py-4 text-center text-slate-400">No locations yet — add one below.</td></tr>}
            {fences.map((f) => (
              <tr key={f.id} className="border-b border-slate-100 last:border-0">
                <td className="px-2 py-2 font-medium text-slate-700 whitespace-nowrap">{f.name}</td>
                <td className="px-2 py-2 text-slate-500 tabular-nums">{f.lat}</td>
                <td className="px-2 py-2 text-slate-500 tabular-nums">{f.lng}</td>
                <td className="px-2 py-2 text-right tabular-nums">
                  <input type="number" min={30} step={10} defaultValue={f.radius_m}
                    onBlur={(e) => setRadiusOf(f, parseInt(e.target.value))}
                    className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-sm text-right tabular-nums" />
                  <span className="text-slate-400 text-xs ml-1">m</span>
                </td>
                <td className="px-2 py-2">
                  <button onClick={() => toggle(f)}>
                    <Badge className={f.active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-400 border-slate-200'}>
                      {f.active ? 'Active' : 'Off'}
                    </Badge>
                  </button>
                </td>
                <td className="px-2 py-2 text-right whitespace-nowrap">
                  <a href={`https://maps.google.com/?q=${f.lat},${f.lng}`} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:text-blue-800 mr-2" title="View on map"><MapPin size={13} className="inline" /></a>
                  <button onClick={() => remove(f)} className="text-slate-400 hover:text-red-600" title="Delete"><Trash2 size={13} /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Add location</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (e.g. Avenues)" className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        <input type="number" step="any" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        <input type="number" step="any" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        <input type="number" value={radius} onChange={(e) => setRadius(e.target.value)} placeholder="Radius (m)" className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
      </div>
      <button onClick={add} className="flex items-center gap-1 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700 mb-4"><Plus size={14} /> Add location</button>

      <div className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-3">
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Day starts at</span>
          <input type="time" value={workStartTime} onChange={(e) => setWorkStartTime(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        </label>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Day ends at</span>
          <input type="time" value={workEndTime} onChange={(e) => setWorkEndTime(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        </label>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Grace (minutes)</span>
          <input type="number" min={0} step={5} value={graceMinutes} onChange={(e) => setGraceMinutes(e.target.value)}
            className="w-24 px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        </label>
        <p className="w-full text-[11px] text-slate-400 -mt-1">
          Only a fallback, for anyone with no shift of their own. Somebody with hours set under
          HR → Employees → Schedule is judged against those, so an afternoon shift is not late for
          starting in the afternoon.
        </p>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Reject fixes vaguer than</span>
          <input type="number" min={20} step={10} value={maxAccuracy} onChange={(e) => setMaxAccuracy(e.target.value)}
            className="w-28 px-3 py-1.5 rounded-lg border border-slate-300 text-sm" />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-slate-600 pb-2">
          <input type="checkbox" checked={requireAccuracy} onChange={(e) => setRequireAccuracy(e.target.checked)} className="h-3.5 w-3.5" />
          Refuse phones that report no accuracy
        </label>
        <button onClick={onSaveHours} className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700"><Save size={13} /> Save</button>
        {savedMsg && <span className="text-xs text-emerald-600">{savedMsg}</span>}
        <p className="basis-full text-[11px] text-slate-400">
          A phone reports how accurate its location is. A fix wider than this many metres is a wifi or cell guess rather
          than a position, and is refused — inside a 200 m circle it would prove nothing. 200 m suits a mall; lower it if
          staff clock in outdoors. An older, cached copy of the app reports no accuracy at all; those clock-ins are kept
          and flagged for review until everyone has reopened the app — then tick the box to refuse them too.
        </p>
      </div>
    </div>
  );
}

/** Admin: monthly sales targets used by the dashboard "Sales vs target" KPIs. */
/**
 * What a dollar of Meta spend is worth in dinars.
 *
 * Meta bills this ad account in USD; every other figure in the business is KD.
 * The Meta sync fetches the day's published rate each morning (26 Sep: the
 * hand-typed rate had not been touched in ten days and nobody could say where
 * it came from). An owner can still pin a rate by hand — the sync then leaves
 * it alone until "Use the daily rate" is pressed.
 *
 * It changes what is DISPLAYED and nothing else: Meta's figures stay in the
 * database exactly as they arrived, and every screen that shows a converted
 * number prints the rate beside it.
 */
function AdCurrency() {
  const [rate, setRate] = useState('');
  const [account, setAccount] = useState<{ currency: string | null; updated: string | null; source: string | null; auto: boolean }>(
    { currency: null, updated: null, source: null, auto: true });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.from('meta_ads_config').select('currency, kwd_per_usd, rate_updated_at, rate_source, rate_auto').eq('id', 1).maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        setRate(data.kwd_per_usd != null ? String(data.kwd_per_usd) : '');
        setAccount({ currency: data.currency, updated: data.rate_updated_at, source: data.rate_source, auto: data.rate_auto !== false });
      });
  }, []);

  async function save() {
    const v = rate.trim() === '' ? null : Number(rate);
    if (v !== null && !(v > 0)) { setMsg('The rate must be a number above zero.'); return; }
    setBusy(true);
    // A rate typed here is pinned: the morning sync stops replacing it.
    const { error } = await supabase.from('meta_ads_config')
      .update({ kwd_per_usd: v, rate_updated_at: new Date().toISOString(), rate_auto: false, rate_source: 'set by hand in Settings' }).eq('id', 1);
    setBusy(false);
    setMsg(error ? `Failed: ${error.message}` : v === null ? `Cleared — spend now shows in ${account.currency ?? 'USD'}` : 'Rate pinned');
    if (!error) setAccount((a) => ({ ...a, updated: new Date().toISOString(), source: 'set by hand in Settings', auto: false }));
  }

  async function useDaily() {
    setBusy(true);
    const { error } = await supabase.from('meta_ads_config').update({ rate_auto: true }).eq('id', 1);
    setBusy(false);
    setMsg(error ? `Failed: ${error.message}` : 'The next morning sync will fetch the day’s rate');
    if (!error) setAccount((a) => ({ ...a, auto: true }));
  }

  const preview = Number(rate) > 0 ? (1000 * Number(rate)) : null;

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:col-span-2">
      <h2 className="text-sm font-semibold text-slate-700 mb-1">Ad spend currency</h2>
      <p className="text-xs text-slate-400 mb-3">
        Meta bills the ad account in <span className="font-medium text-slate-500">{account.currency ?? 'USD'}</span>.
        Meta Campaigns and the Paid Ads Tracker show spend in KD at this rate, so it sits beside a
        KD budget. The rate is fetched every morning; type one here only to pin it. Meta’s own
        figures are never changed — each campaign’s sheet still shows them exactly as Meta sent them.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">KD per 1 {account.currency ?? 'USD'}</span>
          <input type="number" step="0.0001" min="0" value={rate} onChange={(e) => setRate(e.target.value)}
            placeholder="0.3065" className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-36" />
        </label>
        <button onClick={save} disabled={busy}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700 disabled:opacity-50">
          <Save size={13} /> {busy ? 'Saving…' : 'Pin this rate'}
        </button>
        {!account.auto && (
          <button onClick={useDaily} disabled={busy}
            className="px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-50">
            Use the daily rate
          </button>
        )}
        {preview !== null && (
          <span className="text-xs text-slate-400">
            1,000 {account.currency ?? 'USD'} of spend reads as {preview.toLocaleString('en-GB', { maximumFractionDigits: 0 })} KD
          </span>
        )}
        {msg && <span className={`text-xs ${msg.startsWith('Failed') || msg.startsWith('The rate') ? 'text-red-600' : 'text-emerald-600'}`}>{msg}</span>}
      </div>
      {account.updated && (
        <p className="text-[11px] text-slate-400 mt-2">
          Last changed {new Date(account.updated).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
          {account.source ? ` · ${account.source}` : ''}
          {account.auto ? ' · refreshed every morning' : ' · pinned, not refreshed'}.
        </p>
      )}
    </div>
  );
}

function SalesTarget() {
  const [target, setTarget] = useState('');
  const [avenues, setAvenues] = useState('');
  const [timeGallery, setTimeGallery] = useState('');
  const [online, setOnline] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [id, setId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    supabase.from('settings').select('id, sales_target_month, sales_target_avenues, sales_target_timegallery, sales_target_online, sales_target_whatsapp').single().then(({ data }) => {
      if (data) {
        setId(data.id);
        setTarget(data.sales_target_month != null ? String(data.sales_target_month) : '');
        setAvenues(data.sales_target_avenues != null ? String(data.sales_target_avenues) : '');
        setTimeGallery(data.sales_target_timegallery != null ? String(data.sales_target_timegallery) : '');
        setOnline(data.sales_target_online != null ? String(data.sales_target_online) : '');
        setWhatsapp(data.sales_target_whatsapp != null ? String(data.sales_target_whatsapp) : '');
      }
    });
  }, []);
  async function save() {
    if (!id) return;
    const num = (v: string) => (v ? parseFloat(v) : null);
    const { error } = await supabase.from('settings').update({
      sales_target_month: num(target),
      sales_target_avenues: num(avenues),
      sales_target_timegallery: num(timeGallery),
      sales_target_online: num(online),
      sales_target_whatsapp: num(whatsapp),
    }).eq('id', id);
    setMsg(error ? `Failed: ${error.message}` : 'Targets saved');
  }
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:col-span-2">
      <h2 className="text-sm font-semibold text-slate-700 mb-1">Monthly sales targets</h2>
      <p className="text-xs text-slate-400 mb-3">Shown on the dashboard as “Sales vs target”, measured against till revenue from Lightspeed. Set an overall target and, if you like, one per channel. Online and WhatsApp share one till register and are told apart by who rang the sale up, so they take a target each. Leave a field blank to hide that card.</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Overall (KD / month)</span>
          <input type="number" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. 50000"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-36" />
        </label>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Time Keeper Online (KD / month)</span>
          <input type="number" value={online} onChange={(e) => setOnline(e.target.value)} placeholder="e.g. 35000"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-36" />
        </label>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Time Keeper WhatsApp (KD / month)</span>
          <input type="number" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="e.g. 15000"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-36" />
        </label>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Avenues (KD / month)</span>
          <input type="number" value={avenues} onChange={(e) => setAvenues(e.target.value)} placeholder="e.g. 30000"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-36" />
        </label>
        <label className="text-xs">
          <span className="block text-slate-500 mb-1">Time Gallery (KD / month)</span>
          <input type="number" value={timeGallery} onChange={(e) => setTimeGallery(e.target.value)} placeholder="e.g. 20000"
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm w-36" />
        </label>
        <button onClick={save} className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-700"><Save size={13} /> Save targets</button>
        {msg && <span className={`text-xs ${msg === 'Targets saved' ? 'text-emerald-600' : 'text-red-600'}`}>{msg}</span>}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const { role } = useAuth();
  const isAdmin = role === 'admin';
  const canBrands = ['admin', 'manager'].includes(role ?? '');

  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [outlets, setOutlets] = useState<string[]>([]);
  const [staffRoster, setStaffRoster] = useState<string[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [newBrand, setNewBrand] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Geofence state
  const [geofenceLat, setGeofenceLat] = useState('');
  const [geofenceLng, setGeofenceLng] = useState('');
  const [geofenceRadius, setGeofenceRadius] = useState('200');
  const [maxAccuracy, setMaxAccuracy] = useState('200');
  const [requireAccuracy, setRequireAccuracy] = useState(false);
  const [workStartTime, setWorkStartTime] = useState('09:00');
  const [workEndTime, setWorkEndTime] = useState('17:00');
  const [graceMinutes, setGraceMinutes] = useState('60');
  const [geofenceMsg, setGeofenceMsg] = useState<string | null>(null);

  async function load() {
    const [s, b] = await Promise.all([
      supabase.from('settings').select('id, outlets, staff_roster, geofence_lat, geofence_lng, geofence_radius_m, work_start_time, work_end_time, late_grace_minutes, geo_max_accuracy_m, geo_require_accuracy').single(),
      supabase.from('brands').select('id, name, is_active').order('sort_order').order('name'),
    ]);
    if (s.data) {
      setSettingsId(s.data.id);
      setOutlets((s.data.outlets as string[]) ?? []);
      setStaffRoster((s.data.staff_roster as string[]) ?? []);
      setGeofenceLat(s.data.geofence_lat?.toString() ?? '');
      setGeofenceLng(s.data.geofence_lng?.toString() ?? '');
      setGeofenceRadius(s.data.geofence_radius_m?.toString() ?? '200');
      setMaxAccuracy(s.data.geo_max_accuracy_m?.toString() ?? '200');
      setRequireAccuracy(Boolean(s.data.geo_require_accuracy));
      setWorkStartTime(s.data.work_start_time ?? '09:00');
      setWorkEndTime(s.data.work_end_time ?? '17:00');
      setGraceMinutes(String(s.data.late_grace_minutes ?? 60));
    }
    setBrands((b.data as Brand[]) ?? []);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  async function saveSettings(fields: { outlets?: string[] }) {
    if (!settingsId) return;
    setError(null); setMsg(null);
    const { error } = await supabase.from('settings').update(fields).eq('id', settingsId);
    if (error) setError(error.message);
    else setMsg('Saved');
  }

  async function addBrand() {
    const name = newBrand.trim();
    if (!name) return;
    setError(null); setMsg(null);
    const { error } = await supabase.from('brands').insert({ name });
    if (error) { setError(error.message); return; }
    setNewBrand('');
    setMsg('Brand added');
    load();
  }

  // work-start-time is global; the geofence locations live in their own table (managed in <Geofences/>)
  async function saveGeofence() {
    if (!settingsId) return;
    setGeofenceMsg(null);
    void geofenceLat; void geofenceLng; void geofenceRadius; // retained for legacy settings compatibility
    const { error } = await supabase.from('settings').update({
      work_start_time: workStartTime || '09:00',
      work_end_time: workEndTime || '17:00',
      late_grace_minutes: Number(graceMinutes) || 0,
      geo_max_accuracy_m: Math.max(20, parseInt(maxAccuracy) || 200),
      geo_require_accuracy: requireAccuracy,
    }).eq('id', settingsId);
    if (error) setError(error.message);
    else setGeofenceMsg('Saved');
  }

  async function toggleBrand(b: Brand) {
    setError(null); setMsg(null);
    const { error } = await supabase.from('brands').update({ is_active: !b.is_active }).eq('id', b.id);
    if (error) setError(error.message);
    else load();
  }

  if (loading) return <Spinner />;

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-bold text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500">
          Shared lists used by both Timekeeper Online and the store CRM.
          {!isAdmin && ' Outlets are admin-only.'}
        </p>
      </div>

      {msg && <div className="mb-3 px-4 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm">{msg}</div>}
      {error && <div className="mb-3 px-4 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ListEditor
          title="Store outlets"
          hint="Used in sales entry and the outlet filter (e.g. Avenues, TimeGallery, WhatsApp)."
          items={outlets}
          disabled={!isAdmin}
          onChange={(v) => { setOutlets(v); saveSettings({ outlets: v }); }}
        />
        {/* The roster is no longer typed in here: it follows the Employees records, so a
            name cannot exist in one list and be missing from the other. */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h2 className="text-sm font-semibold text-slate-700">Sales staff names</h2>
          <p className="text-xs text-slate-400 mt-0.5 mb-3">
            The names in the store app's staff dropdown. They come from the Employees page: open a person there and set
            "Name in the sales app". Someone marked Resigned or Terminated drops off the list.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {staffRoster.length === 0 && <span className="text-sm text-slate-400">Nobody has a sales-app name yet.</span>}
            {staffRoster.map((n) => <span key={n} className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-sm">{n}</span>)}
          </div>
          <Link to="/hr" className="inline-block mt-3 text-sm font-medium text-blue-700 hover:underline">Open Employees</Link>
        </div>

        {['admin', 'manager'].includes(role ?? '') && <TeamAccess staffRoster={staffRoster} />}
        {/* Daily Briefing parked (cleanup item 14) — <DailyBriefing /> and the edge function are kept for when it's wanted */}

        {isAdmin && <SalesTarget />}
        {isAdmin && <AdCurrency />}
        {isAdmin && <Geofences workStartTime={workStartTime} setWorkStartTime={setWorkStartTime}
          workEndTime={workEndTime} setWorkEndTime={setWorkEndTime}
          graceMinutes={graceMinutes} setGraceMinutes={setGraceMinutes}
          maxAccuracy={maxAccuracy} setMaxAccuracy={setMaxAccuracy}
          requireAccuracy={requireAccuracy} setRequireAccuracy={setRequireAccuracy}
          onSaveHours={saveGeofence} savedMsg={geofenceMsg} />}

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 lg:col-span-2">
          <h2 className="text-sm font-semibold text-slate-700">Brands</h2>
          <p className="text-xs text-slate-400 mb-3">Click a brand to activate / deactivate it.</p>
          <div className="flex flex-wrap gap-2 mb-3">
            {brands.map((b) => (
              <button
                key={b.id}
                onClick={() => canBrands && toggleBrand(b)}
                disabled={!canBrands}
                title={b.is_active ? 'Active — click to deactivate' : 'Inactive — click to activate'}
              >
                <Badge className={b.is_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-400 border-slate-200 line-through'}>
                  {b.name}
                </Badge>
              </button>
            ))}
          </div>
          {canBrands && (
            <div className="flex gap-2 max-w-md">
              <input
                value={newBrand}
                onChange={(e) => setNewBrand(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addBrand()}
                placeholder="New brand name…"
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm flex-1"
              />
              <button onClick={addBrand} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm"><Plus size={14} /> Add</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
