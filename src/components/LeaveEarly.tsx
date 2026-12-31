/**
 * Asking to leave early, or to finish the day from home.
 *
 * This used to happen on WhatsApp: "can I go?", an answer, and nothing on the
 * record except a shift that was never closed. Now it is a request like any
 * other. It goes to the same approvers, and once it is approved the app closes
 * the day at the approved time by itself (apply_approved_early_leaves in the
 * database). Finishing from home is offered first because it keeps somebody
 * working and reachable, which is what the owner wants when it is possible.
 */
import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { todayKuwait, kuwaitISO, isReason, NOT_A_REASON } from '../shared/portalRules';
import { awayLabel, minutesBetween, type TimeAway } from '../lib/timeAway';

type Mode = 'Finish from home' | 'Early leave';

/** The next quarter hour, Kuwait time, as HH:MM. */
function nextQuarter(): string {
  const k = new Date(Date.now() + 3 * 3_600_000);
  const m = k.getUTCHours() * 60 + k.getUTCMinutes();
  const q = Math.min(23 * 60 + 45, Math.ceil(m / 15) * 15);
  return `${String(Math.floor(q / 60)).padStart(2, '0')}:${String(q % 60).padStart(2, '0')}`;
}

export default function LeaveEarly({ employeeId, userId, shiftEnd, canWorkFromHome, onSent }: {
  employeeId: string | null; userId: string | null; shiftEnd: string;
  canWorkFromHome: boolean; onSent: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(canWorkFromHome ? 'Finish from home' : 'Early leave');
  const [day, setDay] = useState(todayKuwait());
  const [at, setAt] = useState(nextQuarter());
  const [reason, setReason] = useState('');
  const [month, setMonth] = useState<TimeAway | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !employeeId) return;
    let live = true;
    void (async () => {
      const { data } = await supabase.rpc('time_away_month', { p_employee: employeeId, p_day: day });
      if (live) setMonth((data as TimeAway | null) ?? null);
    })();
    return () => { live = false; };
  }, [open, employeeId, day]);

  if (!employeeId || !userId) return null;

  const away = minutesBetween(at, shiftEnd);
  const tooLate = !!at && away <= 0;

  async function send() {
    if (!isReason(reason)) { setErr(NOT_A_REASON); return; }
    if (!at) { setErr('Pick the time you leave the office'); return; }
    if (tooLate) { setErr(`Your day already ends at ${shiftEnd} — no request needed.`); return; }
    setBusy(true); setErr(null);
    const details = mode === 'Early leave'
      ? `${day} — leave ${at} (${awayLabel(away)} before ${shiftEnd}): ${reason.trim()}`
      : `${day} — from home after ${at}, until ${shiftEnd}: ${reason.trim()}`;
    const { error } = await supabase.from('employee_requests').insert({
      user_id: userId, employee_id: employeeId, request_type: mode,
      attendance_date: day,
      proposed_clock_out: kuwaitISO(day, mode === 'Early leave' ? at : shiftEnd),
      details,
    });
    setBusy(false);
    if (error) { setErr(`Could not send: ${error.message}`); return; }
    setOpen(false); setReason('');
    onSent(mode === 'Early leave'
      ? 'Sent. Once it is approved, your day closes at ' + at + ' by itself.'
      : 'Sent. Keep working from home. Once it is approved, your day closes at ' + shiftEnd + ' by itself.');
  }

  if (!open) {
    return (
      <button type="button" onClick={() => { setAt(nextQuarter()); setDay(todayKuwait()); setOpen(true); }}
        className="inline-flex items-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg
                   border border-slate-200 text-slate-600 hover:bg-slate-50">
        <LogOut className="w-4 h-4" aria-hidden /> {canWorkFromHome ? 'Leave early / finish from home' : 'Ask to leave early'}
      </button>
    );
  }

  const pill = (m: Mode, label: string, hint: string) => (
    <label className={`flex-1 cursor-pointer rounded-lg border px-3 py-2 text-sm
      ${mode === m ? 'border-blue-500 bg-blue-50 text-blue-900' : 'border-slate-200 text-slate-600'}`}>
      <input type="radio" name="away-mode" className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
      <span className="block font-medium">{label}</span>
      <span className="block text-xs opacity-80">{hint}</span>
    </label>
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3 max-w-xl">
      <h3 className="font-semibold text-slate-800">{canWorkFromHome ? 'Leave early or finish from home' : 'Ask to leave early'}</h3>

      {canWorkFromHome && (
        <div className="flex gap-2">
          {pill('Finish from home', 'Finish from home', 'Still working, still reachable')}
          {pill('Early leave', 'Leave early', 'Off for the rest of the day')}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">
          <span className="block text-slate-500 mb-1">Day</span>
          <input id="away-day" type="date" value={day} min={todayKuwait()}
            onChange={(e) => setDay(e.target.value)}
            className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5" />
        </label>
        <label className="text-sm">
          <span className="block text-slate-500 mb-1">I leave the office at</span>
          <input id="away-at" type="time" value={at} onChange={(e) => setAt(e.target.value)}
            className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5" />
        </label>
      </div>

      <p className={`text-xs ${tooLate ? 'text-amber-700' : 'text-slate-500'}`}>
        {tooLate ? `Your day ends at ${shiftEnd}.`
          : mode === 'Early leave'
            ? <>Away <b className="text-slate-800">{awayLabel(away)}</b> before your day ends at {shiftEnd}. Once approved, your day closes at {at || '—'}.</>
            : <>You stay on the clock: don’t clock out. Once approved, your day closes at {shiftEnd}.</>}
      </p>

      {month && (month.early_count > 0 || month.home_count > 0 || month.pending > 0) && (
        <p className="text-xs text-slate-500">
          This month: {month.early_count} early {month.early_count === 1 ? 'leave' : 'leaves'}
          {month.early_minutes > 0 && ` (${awayLabel(month.early_minutes)} away)`}
          {month.home_count > 0 && ` · ${month.home_count} finished from home`}
          {month.pending > 0 && ` · ${month.pending} waiting`}
        </p>
      )}

      <label className="block text-sm">
        <span className="block text-slate-500 mb-1">Why</span>
        <input id="away-why" value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={mode === 'Early leave' ? 'e.g. Doctor’s appointment, my work for today is done' : 'e.g. Feeling tired, I’ll answer customers from home'}
          className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5" />
      </label>

      {err && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{err}</p>}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => { setOpen(false); setErr(null); }}
          className="text-sm px-3 py-1.5 rounded-lg text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="button" disabled={busy || tooLate} onClick={send}
          className="text-sm font-medium px-3 py-1.5 rounded-lg bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-40">
          {busy ? 'Sending…' : 'Send for approval'}
        </button>
      </div>
    </div>
  );
}
