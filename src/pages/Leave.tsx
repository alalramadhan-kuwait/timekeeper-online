import { useEffect, useMemo, useState } from 'react';
import {
  addDays, getDay, isAfter, parseISO, format, startOfMonth, endOfMonth,
  eachDayOfInterval, differenceInCalendarDays,
} from 'date-fns';
import { AlertTriangle, CalendarClock, Clock3, CalendarDays } from 'lucide-react';
import { CrudModule, CrudConfig } from '../components/CrudModule';
import { Badge, Modal, leaveTypeColors as TYPE_BADGE } from '../components/ui';
import { leaveBalance, leaveTypeOf } from '../shared/portalRules';
import { supabase } from '../lib/supabase';
import { requestLeaveChange } from '../shared/portal';
import { LEAVE_TYPES, workingDaysBetween } from '../shared/kuwaitTime';
import { useAuth } from '../context/AuthContext';
import { locationType, LOCATION_TYPE_STYLE } from '../lib/locationType';
import { sickStanding } from '../shared/labourLaw';

interface Employee { id: string; full_name: string; annual_leave_entitlement: number; status: string; location: string | null; job_title: string | null }
interface LeaveRow { id: string; employee_id: string; leave_type?: string; leave_start: string; leave_end: string; days: number; approval_status: string; manager_status?: string; notes: string | null; document_url?: string | null }

/** Open a sick-note stored in the private leave-docs bucket via a short-lived signed URL. */
async function openLeaveDocument(path: string) {
  const { data } = await supabase.storage.from('leave-docs').createSignedUrl(path, 300);
  if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
}


type Phase = 'Pending' | 'Rejected' | 'Cancelled' | 'Upcoming' | 'Active' | 'Completed';
const PHASE_STYLE: Record<Phase, string> = {
  Pending: 'bg-amber-100 text-amber-700 border-amber-200',
  Rejected: 'bg-rose-100 text-rose-600 border-rose-200',
  Cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
  Upcoming: 'bg-blue-100 text-blue-700 border-blue-200',
  Active: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  Completed: 'bg-slate-100 text-slate-400 border-slate-200',
};

function phaseOf(l: LeaveRow, today: string): Phase {
  if (l.approval_status === 'Pending') return 'Pending';
  if (l.approval_status === 'Rejected') return 'Rejected';
  if (l.approval_status === 'Cancelled') return 'Cancelled';
  // Approved → derive from dates
  if (l.leave_end < today) return 'Completed';
  if (l.leave_start > today) return 'Upcoming';
  return 'Active';
}

const STATUS_OPTIONS = ['Pending', 'Approved', 'Rejected', 'Cancelled'];

export default function LeavePage() {
  const { role } = useAuth();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [reload, setReload] = useState(0);
  const [employeeFilter, setEmployeeFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'All' | Phase>('All');
  const [areaFilter, setAreaFilter] = useState('All');
  const [ltypeFilter, setLtypeFilter] = useState('All');
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'));
  const [personId, setPersonId] = useState<string | null>(null);
  /* New dates for an approved leave, asked of the owners (managers and HR). */
  const [changing, setChanging] = useState<{ id: string; who: string; start: string; end: string } | null>(null);
  const [chNote, setChNote] = useState('');
  const [chBusy, setChBusy] = useState(false);
  const [chMsg, setChMsg] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('employees').select('id, full_name, annual_leave_entitlement, status, location, job_title')
      .order('full_name').then(({ data }) => setEmployees((data as Employee[]) ?? []));
    supabase.from('leave_records').select('id, employee_id, leave_type, leave_start, leave_end, days, approval_status, manager_status, notes, document_url')
      .then(({ data }) => setLeaves((data as LeaveRow[]) ?? []));
  }, [reload]);

  const today = format(new Date(), 'yyyy-MM-dd');
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const empNames = useMemo(() => Object.fromEntries(employees.map((e) => [e.id, e.full_name])), [employees]);
  const areas = useMemo(() => [...new Set(employees.map((e) => e.location).filter(Boolean) as string[])].sort(), [employees]);

  // ── enrich leaves with phase + employee context, apply filters
  const enriched = useMemo(() =>
    leaves.map((l) => ({ ...l, phase: phaseOf(l, today), emp: empById.get(l.employee_id) })),
    [leaves, empById, today]);

  const filtered = useMemo(() => enriched.filter((l) => {
    if (employeeFilter !== 'All' && l.employee_id !== employeeFilter) return false;
    if (statusFilter !== 'All' && l.phase !== statusFilter) return false;
    if (areaFilter !== 'All' && l.emp?.location !== areaFilter) return false;
    if (ltypeFilter !== 'All' && leaveTypeOf(l) !== ltypeFilter) return false;
    return true;
  }), [enriched, employeeFilter, statusFilter, areaFilter, ltypeFilter]);

  // ── overlap detection: two live leaves (Pending/Approved) sharing area OR role with intersecting dates
  const { overlaps, overlapCells } = useMemo(() => {
    const live = enriched.filter((l) => ['Pending', 'Upcoming', 'Active'].includes(l.phase));
    const overlaps: { a: string; b: string; group: string; start: string; end: string }[] = [];
    const overlapCells = new Set<string>(); // `${employee_id}|${yyyy-MM-dd}`
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const A = live[i], B = live[j];
        if (A.employee_id === B.employee_id) continue;
        const ea = A.emp, eb = B.emp;
        if (!ea || !eb) continue;
        const sameArea = ea.location && ea.location === eb.location;
        const sameRole = ea.job_title && ea.job_title === eb.job_title;
        if (!sameArea && !sameRole) continue;
        const start = A.leave_start > B.leave_start ? A.leave_start : B.leave_start;
        const end = A.leave_end < B.leave_end ? A.leave_end : B.leave_end;
        if (start > end) continue; // no intersection
        overlaps.push({ a: ea.full_name, b: eb.full_name, group: sameArea ? ea.location! : ea.job_title!, start, end });
        for (const d of eachDayOfInterval({ start: parseISO(start), end: parseISO(end) })) {
          const key = format(d, 'yyyy-MM-dd');
          overlapCells.add(`${A.employee_id}|${key}`);
          overlapCells.add(`${B.employee_id}|${key}`);
        }
      }
    }
    return { overlaps, overlapCells };
  }, [enriched]);

  // ── alerts (item 9)
  const startingSoon = useMemo(() =>
    enriched.filter((l) => l.phase === 'Upcoming' && differenceInCalendarDays(parseISO(l.leave_start), parseISO(today)) <= 7),
    [enriched, today]);
  const pendingCount = enriched.filter((l) => l.phase === 'Pending').length;

  // ── summary counts (item 7)
  const counts = useMemo(() => {
    const c: Record<Phase, number> = { Pending: 0, Rejected: 0, Cancelled: 0, Upcoming: 0, Active: 0, Completed: 0 };
    for (const l of enriched) c[l.phase]++;
    return c;
  }, [enriched]);

  // ── planner grid for the selected month
  const monthDays = useMemo(() => {
    const start = startOfMonth(parseISO(`${month}-01`));
    return eachDayOfInterval({ start, end: endOfMonth(start) });
  }, [month]);

  // coverage[empId][yyyy-MM-dd] = 'Approved'|'Pending'|'WFH'
  const coverage = useMemo(() => {
    const map = new Map<string, Map<string, 'Approved' | 'Pending' | 'WFH'>>();
    for (const l of filtered) {
      if (!['Pending', 'Upcoming', 'Active', 'Completed'].includes(l.phase)) continue;
      const kind = l.approval_status === 'Approved' ? (l.leave_type === 'WFH' ? 'WFH' : 'Approved') : 'Pending';
      const s = parseISO(l.leave_start), e = parseISO(l.leave_end);
      for (const d of eachDayOfInterval({ start: s, end: e })) {
        const key = format(d, 'yyyy-MM-dd');
        if (key.slice(0, 7) !== month) continue;
        if (!map.has(l.employee_id)) map.set(l.employee_id, new Map());
        const inner = map.get(l.employee_id)!;
        // approved wins over pending for display
        if (inner.get(key) !== 'Approved') inner.set(key, kind);
      }
    }
    return map;
  }, [filtered, month]);

  const plannerEmployees = useMemo(() =>
    employees.filter((e) => ['Active', 'On leave'].includes(e.status) &&
      (employeeFilter === 'All' || e.id === employeeFilter) &&
      (areaFilter === 'All' || e.location === areaFilter))
      // group Head Office staff together, then Retail Store, then by name
      .sort((a, b) => (locationType(a.location) ?? 'zzz').localeCompare(locationType(b.location) ?? 'zzz') || a.full_name.localeCompare(b.full_name)),
    [employees, employeeFilter, areaFilter]);

  // ── balances: the same calculation My Portal and the dashboards use (shared/portalRules)
  const balances = useMemo(() => employees
    .filter((e) => ['Active', 'On leave'].includes(e.status))
    .map((e) => ({ ...e, ...leaveBalance(leaves.filter((l) => l.employee_id === e.id), e.annual_leave_entitlement) })),
  [employees, leaves]);

  const config: CrudConfig = useMemo(() => ({
    table: 'leave_records',
    title: 'Leave Requests',
    description: 'Days auto-calculate as working days (Fridays excluded) if left blank — override manually for public holidays.',
    canWrite: (r) => ['admin', 'manager', 'hr'].includes(r ?? ''),
    stampCreatedBy: false,
    /* Taking back a leave that will not happen. Only an owner may, the same as
       the final approval; the database refuses anyone else. */
    rowActions: (r, reload) => (role !== 'admin' && r.approval_status === 'Approved' && r.leave_end >= today ? (
      /* An approved leave moves only when an owner agrees; the database refuses
         an edit, so this sends the new dates to them instead. */
      <button type="button" title="Ask the owners for new dates"
        onClick={(e) => {
          e.stopPropagation();
          setChanging({ id: r.id, who: empNames[r.employee_id] ?? 'this employee', start: r.leave_start, end: r.leave_end });
          setChNote(''); setChMsg(null);
        }}
        className="px-2 py-1 rounded-md border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">Change dates</button>
    ) : role === 'admin' && ['Pending', 'Approved'].includes(r.approval_status) && r.leave_end >= today ? (
      <button type="button" title="Cancel this leave"
        onClick={async (e) => {
          e.stopPropagation();
          if (!window.confirm(`Cancel ${empNames[r.employee_id] ?? 'this'} leave (${r.leave_start} to ${r.leave_end})?`)) return;
          const { error } = await supabase.from('leave_records').update({ approval_status: 'Cancelled' }).eq('id', r.id);
          if (error) window.alert(error.message);
          reload(); setReload((x) => x + 1);
        }}
        className="px-2 py-1 rounded-md border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">Cancel</button>
    ) : null),
    orderBy: { column: 'leave_start', ascending: false },
    onChanged: () => setReload((x) => x + 1),
    filter: (r) => {
      if (employeeFilter !== 'All' && r.employee_id !== employeeFilter) return false;
      if (statusFilter !== 'All' && phaseOf(r as LeaveRow, today) !== statusFilter) return false;
      if (areaFilter !== 'All' && empById.get(r.employee_id)?.location !== areaFilter) return false;
      if (ltypeFilter !== 'All' && (r.leave_type ?? 'Annual') !== ltypeFilter) return false;
      return true;
    },
    beforeSave: (p) => {
      if ((p.days == null || p.days === 0) && p.leave_start && p.leave_end) {
        p.days = workingDaysBetween(p.leave_start, p.leave_end);
      }
      return p;
    },
    fields: [
      { key: 'employee_id', label: 'Employee', type: 'select', required: true, options: employees.map((e) => ({ value: e.id, label: e.full_name })) },
      { key: 'leave_type', label: 'Type', type: 'select', options: [...LEAVE_TYPES], defaultValue: 'Annual', required: true },
      { key: 'leave_start', label: 'Leave start', type: 'date', required: true },
      { key: 'leave_end', label: 'Leave end', type: 'date', required: true },
      { key: 'days', label: 'Working days (blank = auto, Fridays excluded)', type: 'number' },
      /* Shown, never set here. A leave typed in on this page starts Pending and is
         decided in the Inbox like any other, so the manager-then-owner steps and
         their record cannot be skipped by picking "Approved" in a form. */
      { key: 'approval_status', label: 'Approval status', type: 'select', options: STATUS_OPTIONS, defaultValue: 'Pending', readOnly: true,
        hint: 'Decided in the Inbox. A new leave starts as Pending.' },
      { key: 'notes', label: 'Notes / remarks', type: 'textarea' },
    ],
    columns: [
      { key: 'employee_id', label: 'Employee', sortable: true, sortValue: (r) => empNames[r.employee_id] ?? '', render: (r) => empNames[r.employee_id] ?? '—' },
      { key: 'leave_type', label: 'Type', sortable: true, render: (r) => <Badge className={TYPE_BADGE[r.leave_type ?? 'Annual'] ?? 'bg-slate-100'}>{r.leave_type ?? 'Annual'}</Badge> },
      { key: 'leave_start', label: 'Start', sortable: true },
      { key: 'leave_end', label: 'End', sortable: true },
      { key: 'days', label: 'Days', sortable: true },
      { key: 'phase', label: 'Status', sortable: true, sortValue: (r) => phaseOf(r as LeaveRow, today), render: (r) => {
        const p = phaseOf(r as LeaveRow, today);
        return <Badge className={PHASE_STYLE[p]}>{p}</Badge>;
      } },
      // Where a request sits in the chain: the employee's own manager signs
      // first, the owners second. Only meaningful while it is still pending.
      { key: 'manager_status', label: '1st approval', sortable: true, render: (r) => {
        const ms = (r as LeaveRow).manager_status ?? 'Not required';
        if (ms === 'Not required') return <span className="text-slate-300 text-xs">—</span>;
        if (ms === 'Approved') return <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200">Manager ✓</Badge>;
        if (ms === 'Rejected') return <Badge className="bg-rose-100 text-rose-600 border-rose-200">Manager ✗</Badge>;
        if (ms === 'Skipped') return <Badge className="bg-slate-100 text-slate-500 border-slate-200">Owner decided</Badge>;
        return <Badge className="bg-amber-100 text-amber-700 border-amber-200">With manager</Badge>;
      } },
      { key: 'notes', label: 'Notes' },
      { key: 'document_url', label: 'Doc', render: (r) => r.document_url
        ? <button onClick={(e) => { e.stopPropagation(); openLeaveDocument(r.document_url); }} className="text-blue-600 hover:underline text-xs">📎 view</button>
        : <span className="text-slate-300 text-xs">—</span> },
    ],
  }), [employees, empNames, today, employeeFilter, statusFilter, areaFilter, ltypeFilter, empById, role]);

  const cardData: { label: string; value: number; icon: typeof CalendarDays; accent: string }[] = [
    { label: 'Pending approval', value: counts.Pending, icon: CalendarClock, accent: counts.Pending ? 'text-amber-600' : 'text-slate-400' },
    { label: 'Upcoming', value: counts.Upcoming, icon: CalendarDays, accent: 'text-blue-600' },
    { label: 'Active today', value: counts.Active, icon: Clock3, accent: 'text-emerald-600' },
    { label: 'Overlaps', value: overlaps.length, icon: AlertTriangle, accent: overlaps.length ? 'text-rose-600' : 'text-slate-400' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Leave</h1>
        <p className="text-sm text-slate-500">
          Planner, balances and approvals — 30 paid working days/year per Kuwait Labor Law (Fridays excluded).
        </p>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {cardData.map((c) => (
          <div key={c.label} className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-0.5"><c.icon size={13} /> {c.label}</div>
            <p className={`text-xl font-bold ${c.accent}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Alerts */}
      {(overlaps.length > 0 || startingSoon.length > 0 || pendingCount > 0) && (
        <div className="space-y-2">
          {overlaps.map((o, i) => (
            <div key={`ov-${i}`} className="flex items-start gap-2 px-4 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span><b>{o.a}</b> and <b>{o.b}</b> ({o.group}) are both on leave {o.start} → {o.end}.</span>
            </div>
          ))}
          {startingSoon.map((l) => (
            <div key={`ss-${l.id}`} className="flex items-start gap-2 px-4 py-2 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-sm">
              <CalendarClock size={15} className="mt-0.5 shrink-0" />
              <span><b>{l.emp?.full_name ?? empNames[l.employee_id]}</b> starts leave in {differenceInCalendarDays(parseISO(l.leave_start), parseISO(today))} day(s) ({l.leave_start}).</span>
            </div>
          ))}
          {pendingCount > 0 && (
            <div className="flex items-start gap-2 px-4 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-sm">
              <CalendarClock size={15} className="mt-0.5 shrink-0" />
              <span>{pendingCount} leave request{pendingCount !== 1 ? 's' : ''} awaiting approval.</span>
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <select value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="All">All employees</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'All' | Phase)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="All">All statuses</option>
          {(['Pending', 'Upcoming', 'Active', 'Completed', 'Rejected', 'Cancelled'] as Phase[]).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="All">All areas</option>
          {areas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={ltypeFilter} onChange={(e) => setLtypeFilter(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white">
          <option value="All">All types</option>
          {LEAVE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white" />
      </div>

      {/* Planner / Gantt */}
      <div>
        <h2 className="text-sm font-semibold text-slate-700 mb-2">Leave planner — {format(parseISO(`${month}-01`), 'MMMM yyyy')}</h2>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="text-xs border-collapse">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-600 border-b border-r border-slate-200 min-w-[140px]">Employee</th>
                {monthDays.map((d) => {
                  const key = format(d, 'yyyy-MM-dd');
                  const fri = getDay(d) === 5;
                  return (
                    <th key={key} className={`px-0 py-1 w-6 text-center font-medium border-b border-slate-200 ${fri ? 'bg-slate-100 text-slate-400' : 'text-slate-500'} ${key === today ? 'bg-amber-100' : ''}`}>
                      <div>{format(d, 'd')}</div>
                      <div className="text-[9px]">{format(d, 'EEEEE')}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {plannerEmployees.length === 0 && (
                <tr><td colSpan={monthDays.length + 1} className="px-3 py-6 text-center text-slate-400">No employees to show</td></tr>
              )}
              {plannerEmployees.map((e) => {
                const cov = coverage.get(e.id);
                const lt = locationType(e.location);
                const ltStyle = lt ? LOCATION_TYPE_STYLE[lt] : null;
                return (
                  <tr key={e.id}>
                    <td className={`sticky left-0 z-10 bg-white px-3 py-1.5 font-medium text-slate-700 border-b border-r border-slate-100 whitespace-nowrap border-l-4 ${lt === 'Head Office' ? 'border-l-indigo-500' : lt === 'Retail Store' ? 'border-l-teal-500' : 'border-l-transparent'}`}>
                      <span className="flex items-center gap-1.5">
                        {ltStyle && <span className={`h-2 w-2 rounded-full shrink-0 ${ltStyle.dot}`} />}
                        {e.full_name}
                      </span>
                      {e.location && <span className="block text-[10px] text-slate-400 ml-3.5">{e.location}</span>}
                    </td>
                    {monthDays.map((d) => {
                      const key = format(d, 'yyyy-MM-dd');
                      const kind = cov?.get(key);
                      const overlap = overlapCells.has(`${e.id}|${key}`);
                      const fri = getDay(d) === 5;
                      const bg = kind === 'Approved' ? 'bg-emerald-400' : kind === 'WFH' ? 'bg-violet-400' : kind === 'Pending' ? 'bg-amber-300' : fri ? 'bg-slate-50' : '';
                      return (
                        <td key={key} className="p-0 border-b border-slate-100 h-7">
                          <div
                            className={`h-6 w-6 mx-auto ${bg} ${overlap ? 'ring-2 ring-rose-500 ring-inset rounded-sm' : ''}`}
                            title={kind ? `${e.full_name}: ${kind}${overlap ? ' · OVERLAP' : ''} (${key})` : ''}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-emerald-400 inline-block" /> Approved</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-violet-400 inline-block" /> WFH</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-amber-300 inline-block" /> Pending</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm ring-2 ring-rose-500 ring-inset inline-block" /> Overlap (same area/role)</span>
          <span className="flex items-center gap-1"><span className="h-3 w-3 rounded-sm bg-amber-100 inline-block" /> Today · <span className="h-3 w-3 rounded-sm bg-slate-100 inline-block" /> Friday</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-indigo-500 inline-block" /> Head Office</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full bg-teal-500 inline-block" /> Retail Store</span>
        </div>
      </div>

      {/* Balances — tap a name for that person's year */}
      <div>
        <h2 className="text-sm font-semibold text-slate-700 mb-2">Leave balances — {balances[0]?.year ?? new Date().getFullYear()}</h2>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wide border-b border-slate-200">
                <th className="px-3 sm:px-4 py-3">Employee</th>
                <th className="px-3 sm:px-4 py-3 text-right hidden sm:table-cell">Entitlement</th>
                <th className="px-3 sm:px-4 py-3 text-right hidden sm:table-cell">Annual taken</th>
                <th className="px-3 sm:px-4 py-3 text-right">Annual left</th>
                <th className="px-3 sm:px-4 py-3 text-right">Sick</th>
                <th className="px-3 sm:px-4 py-3 text-right hidden sm:table-cell">WFH</th>
              </tr>
            </thead>
            <tbody>
              {balances.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-400">Add employees in the HR module first</td></tr>}
              {balances.map((b) => (
                <tr key={b.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-3 sm:px-4 py-2.5 font-medium">
                    <button type="button" onClick={() => setPersonId(b.id)} className="text-left text-blue-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded">
                      {b.full_name}
                    </button>
                    {b.pending > 0 && <span className="ml-1.5 text-[11px] text-amber-600">{b.pending} pending</span>}
                  </td>
                  <td className="px-3 sm:px-4 py-2.5 text-right hidden sm:table-cell">{b.entitlement}</td>
                  <td className="px-3 sm:px-4 py-2.5 text-right hidden sm:table-cell">{b.taken + b.booked}{b.booked > 0 && <span className="text-xs text-slate-400"> ({b.booked} booked)</span>}</td>
                  <td className={`px-3 sm:px-4 py-2.5 text-right font-semibold ${b.overdrawn > 0 ? 'text-red-600' : b.remaining <= 5 ? 'text-amber-600' : 'text-emerald-700'}`}>{b.overdrawn > 0 ? `−${b.overdrawn}` : b.remaining}</td>
                  <td className="px-3 sm:px-4 py-2.5 text-right text-slate-700">{b.sick || '—'}{b.sick > 15 && <span className="block text-[11px] text-amber-700">next: {sickStanding(b.sick).next.label}</span>}</td>
                  <td className="px-3 sm:px-4 py-2.5 text-right text-slate-500 hidden sm:table-cell">{b.wfh || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {changing && (
        <Modal title={`New dates for ${changing.who}`} onClose={() => setChanging(null)}>
          <p className="text-sm text-slate-600 mb-3">
            This leave is approved. The new dates go to the owners, and the approved dates stay until they agree.
          </p>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs"><span className="block text-slate-500 mb-1">Start</span>
              <input id="lv-change-start" type="date" value={changing.start} onChange={(e) => setChanging({ ...changing, start: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" /></label>
            <label className="text-xs"><span className="block text-slate-500 mb-1">End</span>
              <input id="lv-change-end" type="date" value={changing.end} onChange={(e) => setChanging({ ...changing, end: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" /></label>
            <div className="text-xs"><span className="block text-slate-500 mb-1">Working days</span>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-sm font-semibold">
                {changing.start && changing.end >= changing.start ? workingDaysBetween(changing.start, changing.end) : '—'}</div></div>
          </div>
          <label className="block text-xs mt-3"><span className="block text-slate-500 mb-1">Why (optional)</span>
            <input id="lv-change-note" value={chNote} onChange={(e) => setChNote(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm" /></label>
          {chMsg && <p className="mt-3 text-sm text-rose-700">{chMsg}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setChanging(null)} className="px-3 py-2 text-sm text-slate-600">Cancel</button>
            <button type="button" disabled={chBusy}
              onClick={async () => {
                setChBusy(true); setChMsg(null);
                const { error } = await requestLeaveChange(changing.id, changing.start, changing.end, chNote);
                setChBusy(false);
                if (error) { setChMsg(error); return; }
                setChanging(null);
                window.alert('Sent to the owners. The approved dates stay until they agree.');
              }}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium disabled:opacity-60">
              {chBusy ? 'Sending…' : 'Send to the owners'}</button>
          </div>
        </Modal>
      )}

      {personId && (() => {
        const b = balances.find((x) => x.id === personId);
        if (!b) return null;
        const rows = leaves
          .filter((l) => l.employee_id === personId && (l.approval_status === 'Pending' || Number(l.leave_start.slice(0, 4)) === b.year))
          .sort((x, y) => y.leave_start.localeCompare(x.leave_start));
        const fmt = (d: string) => format(parseISO(d), 'd MMM');
        return (
          <Modal title={`${b.full_name} — ${b.year}`} onClose={() => setPersonId(null)}>
            <div className="grid grid-cols-3 gap-2 text-center mb-4">
              <div className="rounded-lg bg-blue-50 py-2"><div className="text-xl font-semibold text-blue-800">{b.overdrawn > 0 ? `−${b.overdrawn}` : b.remaining}</div><div className="text-xs text-slate-500">annual left of {b.entitlement}</div></div>
              <div className="rounded-lg bg-rose-50 py-2"><div className="text-xl font-semibold text-rose-700">{b.sick}</div><div className="text-xs text-slate-500">sick {b.sick === 1 ? 'day' : 'days'}</div></div>
              <div className="rounded-lg bg-violet-50 py-2"><div className="text-xl font-semibold text-violet-700">{b.wfh}</div><div className="text-xs text-slate-500">WFH {b.wfh === 1 ? 'day' : 'days'}</div></div>
            </div>
            {/* Kuwait Labour Law Art. 69: sick days a year by pay. */}
            <div className="mb-4">
              <div className="text-xs font-medium text-slate-500 mb-1">Sick leave by pay (Art. 69, with a medical certificate)</div>
              <div className="grid grid-cols-5 gap-1 text-center text-[11px]">
                {sickStanding(b.sick).tiers.map((t) => (
                  <div key={t.label} className={`rounded-md py-1.5 ${t.used > 0 ? 'bg-rose-50 text-rose-800' : 'bg-slate-50 text-slate-500'}`}>
                    <div className="font-semibold">{t.used}/{t.days}</div>
                    <div>{t.label}</div>
                  </div>
                ))}
              </div>
            </div>
            {rows.length === 0 && <p className="text-sm text-slate-400">No leave this year.</p>}
            <ul className="divide-y divide-slate-100">
              {rows.map((l) => {
                const type = leaveTypeOf(l);
                const phase = phaseOf(l, today);
                return (
                  <li key={l.id} className={`py-2 flex items-center gap-2 text-sm ${phase === 'Cancelled' || phase === 'Rejected' ? 'opacity-50' : ''}`}>
                    <Badge className={TYPE_BADGE[type] ?? 'bg-slate-100'}>{type}</Badge>
                    <span className="flex-1 tabular-nums">{l.leave_start === l.leave_end ? fmt(l.leave_start) : `${fmt(l.leave_start)} – ${fmt(l.leave_end)}`} · {Number(l.days)}d</span>
                    {type === 'Sick' && (l.document_url
                      ? <button type="button" onClick={() => openLeaveDocument(l.document_url!)} className="text-xs text-blue-700 underline">Sick note</button>
                      : <span className="text-xs text-slate-400">no note</span>)}
                    <Badge className={PHASE_STYLE[phase]}>{phase}</Badge>
                  </li>
                );
              })}
            </ul>
          </Modal>
        );
      })()}

      {/* Requests list + editor (respects the filters above) */}
      <CrudModule config={config} />
    </div>
  );
}
