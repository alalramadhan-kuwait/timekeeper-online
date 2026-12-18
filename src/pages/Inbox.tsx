import { Fragment, useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle, Clock, CalendarRange, FileText, Check, X, ChevronRight, ClipboardList, Info } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { Spinner, Badge } from '../components/ui';
import { loadInbox, InboxData } from '../lib/inbox';
import RequestQueue, { type QueueSummary } from '../components/RequestQueue';
import { MONTHS } from '../lib/dateRange';
import { applyCorrection, isApplicable } from '../shared/attendanceCorrection';
import { todayKuwait, kuwaitHM } from '../shared/kuwaitTime';

const kuwaitDay = (d: string) => new Date(`${d}T12:00:00+03:00`)
  .toLocaleDateString('en-GB', { timeZone: 'Asia/Kuwait', weekday: 'short', day: '2-digit', month: 'short' });

const MODULE_BADGE: Record<string, string> = {
  'Content Planner': 'bg-fuchsia-100 text-fuchsia-700 border-fuchsia-200',
  'Paid Ads': 'bg-orange-100 text-orange-700 border-orange-200',
  Repairs: 'bg-cyan-100 text-cyan-700 border-cyan-200',
  Influencers: 'bg-violet-100 text-violet-700 border-violet-200',
  'Follow-ups': 'bg-blue-100 text-blue-700 border-blue-200',
  'Demand list': 'bg-teal-100 text-teal-700 border-teal-200',
  'Pre-order': 'bg-indigo-100 text-indigo-700 border-indigo-200',
};

export default function InboxPage() {
  const { user, profile, role } = useAuth();
  const [data, setData] = useState<InboxData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  // what the request queue holds, for the one line under the title
  const [queue, setQueue] = useState<QueueSummary | null>(null);
  const onSummary = useCallback((q: QueueSummary) => setQueue(q), []);
  // A refused approval must say so: the database, not this page, decides who
  // may sign off which half of a leave request.
  const [err, setErr] = useState<string | null>(null);
  const focusId = sp.get('focus');
  // a dashboard card links straight to the tab it counted
  const urlTab = sp.get('tab');
  const initialTab = urlTab === 'waiting' || urlTab === 'done' ? urlTab : undefined;
  // scroll to and highlight the record a notification pointed at
  useEffect(() => {
    if (!focusId || loading) return;
    const el = document.getElementById(`nid-${focusId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focusId, loading, data]);
  const hl = (id: string) => (id === focusId ? 'ring-2 ring-amber-400 rounded-lg' : '');

  async function reload() {
    if (!user) { setLoading(false); return; }
    setData(await loadInbox(user, profile, role));
    setLoading(false);
  }
  useEffect(() => { reload(); /* eslint-disable-next-line */ }, [user?.id, role]);

  async function markTaskDone(id: string) {
    setBusy(`tk-${id}`);
    await supabase.from('assigned_tasks').update({ status: 'Done' }).eq('id', id);
    await reload(); setBusy(null);
  }

  if (loading) return <Spinner />;
  if (!data) return null;

  const today = todayKuwait();
  const PRIORITY: Record<string, string> = {
    High: 'bg-rose-100 text-rose-700 border-rose-200',
    Medium: 'bg-amber-100 text-amber-700 border-amber-200',
    Low: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  const total = data.myTasks.length + data.tasks.length + data.leaveApprovals.length + data.requestApprovals.length;
  /* One line that says what matters: what needs you, then what is stuck and with whom. */
  const headline = (() => {
    const mineNow = (queue?.action ?? 0) + data.myTasks.length + data.tasks.length;
    const first = mineNow ? `${mineNow} ${mineNow === 1 ? 'needs' : 'need'} you.` : total === 0 && !queue?.waiting ? "You're all caught up." : 'Nothing needs you.';
    if (!queue?.waiting) return first;
    const on = queue.waitingOn ? `on ${queue.waitingOn.split(' ')[0]}` : 'on others';
    return <>{first} <b className="font-semibold text-slate-900">{queue.waiting} waiting {on}</b>{queue.overdue ? `, ${queue.overdue} overdue.` : '.'}</>;
  })();

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Inbox</h1>
        <p className="mt-0.5 text-[15px] text-slate-600">{headline}</p>
      </div>

      {err && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-start gap-2">
          <span className="flex-1">{err}</span>
          <button onClick={() => setErr(null)} className="text-rose-500 hover:text-rose-700 shrink-0">Dismiss</button>
        </div>
      )}

      {total === 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-10 text-center">
          <CheckCircle size={40} className="mx-auto text-emerald-500 mb-3" />
          <div className="font-semibold text-slate-700">You're all caught up</div>
          <div className="text-sm text-slate-400 mt-1">Nothing is assigned to you right now.</div>
        </div>
      )}

      {/* ── Tasks assigned to me by a manager ── */}
      {data.myTasks.length > 0 && (
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3 border-b border-slate-100">
            <ClipboardList size={16} className="text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-700">My tasks</h2>
            <Badge className="bg-slate-100 text-slate-600 border-slate-200">{data.myTasks.length}</Badge>
          </div>
          <ul className="divide-y divide-slate-100">
            {data.myTasks.map((t) => {
              const overdue = !!t.due_date && t.due_date < today;
              return (
                <li key={t.id} id={`nid-${t.id}`} className={`px-5 py-3 flex flex-wrap items-start gap-3 ${hl(t.id)}`}>
                  <div className={`min-w-0 flex-1 ${t.url ? 'cursor-pointer' : ''}`}
                    onClick={() => t.url && navigate(t.url.replace(/^#/, ''))}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-slate-800">{t.title}</span>
                      <Badge className={PRIORITY[t.priority] ?? PRIORITY.Medium}>{t.priority}</Badge>
                      {t.url && <span className="text-xs text-blue-600">Open →</span>}
                    </div>
                    {t.details && <p className="text-sm text-slate-500 mt-0.5">{t.details}</p>}
                    <div className="text-xs text-slate-400 mt-0.5">
                      {t.assigned_by ? `From ${t.assigned_by}` : 'Assigned'}
                      {t.due_date && <> · <span className={overdue ? 'text-rose-600 font-medium' : ''}>{overdue ? 'Overdue ' : 'Due '}{t.due_date}</span></>}
                    </div>
                  </div>
                  <button disabled={busy === `tk-${t.id}`} onClick={() => markTaskDone(t.id)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-1"><Check size={13} /> Mark done</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── Assigned to me (from modules) ── */}
      {data.tasks.length > 0 && (
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3 border-b border-slate-100">
            <Clock size={16} className="text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-700">Assigned to me</h2>
            <Badge className="bg-slate-100 text-slate-600 border-slate-200">{data.tasks.length}</Badge>
          </div>
          <ul className="divide-y divide-slate-100">
            {data.tasks.map((t) => {
              const overdue = !!t.due && t.due < today;
              return (
                <li key={t.key}>
                  <button onClick={() => navigate(t.link)} className="w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-slate-50 transition-colors">
                    <Badge className={MODULE_BADGE[t.module] ?? 'bg-slate-100 text-slate-600 border-slate-200'}>{t.module}</Badge>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-800 truncate">{t.title}</div>
                      <div className="text-xs text-slate-400">{t.status}</div>
                    </div>
                    {t.due && (
                      <span className={`text-xs font-medium shrink-0 ${overdue ? 'text-rose-600' : 'text-slate-500'}`}>
                        {overdue ? 'Overdue · ' : 'Due '}{t.due}
                      </span>
                    )}
                    <ChevronRight size={16} className="text-slate-300 shrink-0" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── Every request, in three tabs ──
           Leave, corrections, HR updates and schedule changes were three
           separate lists with three ideas of what a request was. One queue now,
           and which tab a row sits in is decided in the database. */}
      {data.isApprover && <RequestQueue role={role} userId={user?.id ?? null} focusId={focusId} initialTab={initialTab} onSummary={onSummary} />}

    </div>
  );
}
