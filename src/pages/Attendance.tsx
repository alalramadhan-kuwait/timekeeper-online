import { useCallback, Fragment, useEffect, useMemo, useState } from 'react';
import {
  Clock, AlertTriangle, Users, LogIn, LogOut, CalendarDays, Download, Pencil, Plus, X, Check, UserRound, ArrowRight, ChevronRight,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { format, parseISO, eachDayOfInterval, startOfMonth, endOfMonth, subMonths } from 'date-fns';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { Spinner, Badge } from '../components/ui';
import { locationType, LOCATION_TYPE_STYLE, LocationType } from '../lib/locationType';
import { lateClassOf, isEarlyLeave, LATE_STYLE, LateClass } from '../lib/lateness';
import { Modal } from '../components/ui';
import { AttendanceDayDetail, GeoCell } from '../components/AttendanceDayDetail';
import { addRecord as addAttendanceRecord, hoursOf, type AttendanceRecord } from '../lib/attendanceEdits';
import { dayHours, formatHours } from '../shared/workedHours';
import { workload } from '../shared/workload';
import { dayPunctuality, punctualityTotals, shiftTimesOn } from '../shared/punctuality';
import { scheduleFromRow, type Schedule, type ScheduleRow } from '../shared/schedule';
import { useLive } from '../shared/live';
import { rangeLabel } from '../lib/dateRange';
import { todayKuwait, kuwaitDateOf as kuwaitDate } from '../shared/kuwaitTime';
import { outletOf, outletName } from '../shared/outlets';
import { ContextBar } from '../components/FromToday';

interface EmpLite { id: string; full_name: string; location: string | null; job_title: string | null; status: string; user_id: string | null }
interface LeaveLite { employee_id: string; leave_type: string; leave_start: string; leave_end: string; approval_status: string }

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-KW', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuwait' });
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'Asia/Kuwait' });

export default function AttendancePage() {
  const { role } = useAuth();
  const isManager = ['admin', 'manager', 'hr'].includes(role ?? '');

  if (!isManager) {
    return (
      <div className="max-w-xl">
        <h1 className="text-xl font-bold text-slate-900 mb-2">Attendance</h1>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 text-sm text-slate-600">
          Clocking in and out now lives in your personal portal.
          <Link to="/me" className="flex items-center gap-1.5 mt-3 text-blue-600 font-medium hover:underline">
            <UserRound size={15} /> Go to My Portal <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    );
  }
  return <ManagerDashboard />;
}

/** A branch as Today names it: the outlet code for a known outlet, else the location as written. */
const branchOf = (location: string | null | undefined) => outletOf(location)?.code ?? location ?? 'other';

function ManagerDashboard() {
  const today = todayKuwait();
  /* Opened from Today: ?day=today|yyyy-mm-dd, &branch=<outlet code>, &person=<employee id>.
     The link sets the first view; the filters below can change it, and Show all clears it. */
  const [params, setParams] = useSearchParams();
  const linkDay = (() => {
    const d = params.get('day');
    if (d === 'today') return today;
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  })();
  const [branchFilter, setBranchFilter] = useState<string | null>(params.get('branch'));
  /* Whose days are open. A total answers "how much"; only the days answer
     "which", and that is the question that follows every time. */
  const [openName, setOpenName] = useState<string | null>(null);
  const [from, setFrom] = useState(linkDay ?? format(startOfMonth(new Date()), 'yyyy-MM-dd'));
  const [to, setTo] = useState(linkDay ?? format(endOfMonth(new Date()), 'yyyy-MM-dd'));
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [employees, setEmployees] = useState<EmpLite[]>([]);
  const [leaves, setLeaves] = useState<LeaveLite[]>([]);
  const [workStart, setWorkStart] = useState('09:00');
  const [workEnd, setWorkEnd] = useState('17:00');
  const [grace, setGrace] = useState(60);
  /* Each person's dated shifts, so lateness is judged against the hours they
     actually work. Before this the whole company was measured against the
     office's 09:00–17:00, which scored an afternoon shop shift as six hours
     late every day somebody turned up on time. */
  const [schedules, setSchedules] = useState<Map<string, Schedule[]>>(new Map());
  const [empFilter, setEmpFilter] = useState(params.get('person') ?? 'All');
  const [teamFilter, setTeamFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState<'All' | LocationType>('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [reload, setReload] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'week'>('list');

  /* Which day is open in the List. Keyed by person and day rather than by
     record id: a split shift is two rows of one day, and the detail panel
     shows the whole day. */
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [aEmp, setAEmp] = useState(''); const [aDate, setADate] = useState(todayKuwait());
  const [aIn, setAIn] = useState('09:00'); const [aOut, setAOut] = useState('');
  const [aReason, setAReason] = useState('');

  useEffect(() => {
    supabase.from('employees').select('id, full_name, location, job_title, status, user_id')
      .then(({ data }) => setEmployees((data as EmpLite[]) ?? []));
    supabase.from('settings').select('work_start_time, work_end_time, late_grace_minutes').single()
      .then(({ data }) => {
        if (data?.work_start_time) setWorkStart(data.work_start_time);
        if (data?.work_end_time) setWorkEnd(data.work_end_time);
        if (data?.late_grace_minutes != null) setGrace(Number(data.late_grace_minutes));
      });
    supabase.from('employee_schedules')
      .select('id, employee_id, effective_from, effective_to, working_days, shift_start, shift_end, grace_minutes, note')
      .then(({ data }) => {
        const by = new Map<string, Schedule[]>();
        for (const row of ((data ?? []) as ScheduleRow[])) {
          const list = by.get(row.employee_id) ?? [];
          list.push(scheduleFromRow(row));
          by.set(row.employee_id, list);
        }
        setSchedules(by);
      });
  }, []);

  useEffect(() => {
    supabase.from('attendance_records').select('*')
      .gte('clock_in', `${from}T00:00:00+03:00`).lte('clock_in', `${to}T23:59:59+03:00`)
      .order('clock_in', { ascending: false })
      .then(({ data }) => setRecords((data as AttendanceRecord[]) ?? []));
    supabase.from('leave_records').select('employee_id, leave_type, leave_start, leave_end, approval_status')
      .eq('approval_status', 'Approved').lte('leave_start', to).gte('leave_end', from)
      .then(({ data }) => setLeaves((data as LeaveLite[]) ?? []));
  }, [from, to, reload]);

  /* Live only while the range includes today — a manager looking at last
     month's sheet has nothing to be kept up to date about, and a subscription
     they cannot see is just traffic. */
  useLive('attendance-today', [{ table: 'attendance_records' }],
    () => setReload((n) => n + 1),
    { enabled: from <= today && to >= today });

  const empByName = useMemo(() => new Map(employees.map((e) => [e.full_name, e])), [employees]);
  const empById = useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);
  const empByUser = useMemo(
    () => new Map(employees.filter((e) => e.user_id).map((e) => [e.user_id as string, e])), [employees]);
  /**
   * The employee behind a record — by login first, by name only as a fallback.
   *
   * `employee_name` is a copy taken when the row was written. Correcting one
   * manager's spelling in HR detached both of his records from him, and every
   * lookup on this page went through the name: his own dated shift could not be
   * found, so he was judged against the office 09:00 he does not work, and the
   * area filter stopped seeing him at all. The link that was right the whole
   * time is user_id.
   */
  const empOf = useCallback(
    (r: { user_id?: string | null; employee_name: string }) =>
      (r.user_id ? empByUser.get(r.user_id) : undefined) ?? empByName.get(r.employee_name),
    [empByUser, empByName]);

  /** One person, stable across a rename. Falls back to the name only for a row
   *  with no HR record behind it, which is the one case with nothing better. */
  const personKey = useCallback(
    (r: { user_id?: string | null; employee_name: string }) =>
      empOf(r)?.id ?? `name:${r.employee_name}`,
    [empOf]);

  /** A day of one person's attendance, which is what the detail panel shows. */
  const dayKey = (r: AttendanceRecord) => `${r.user_id}|${kuwaitDate(r.clock_in)}`;
  const areas = useMemo(() => [...new Set(employees.map((e) => e.location).filter(Boolean) as string[])].sort(), [employees]);
  const activeEmployees = useMemo(() => employees.filter((e) => ['Active', 'On leave'].includes(e.status)), [employees]);

  type RowStatus = LateClass | 'Missing clock-out' | 'Open' | 'Justified';
  const statusOf = (r: AttendanceRecord): RowStatus => {
    if (!r.clock_out && kuwaitDate(r.clock_in) < today) return 'Missing clock-out';
    if (!r.clock_out) return 'Open';
    if (r.justified) return 'Justified';
    return lateClassOf(r.clock_in, workStart);
  };
  /** When this person's day ended, on that date — their own shift if they have
   *  one, otherwise the shop default. */
  const shiftEndFor = (r: AttendanceRecord, date: string): string | null => {
    const emp = empOf(r);
    return shiftTimesOn(schedules.get(emp?.id ?? '') ?? [], date,
      { defaultStart: workStart, defaultEnd: workEnd }).end;
  };

  /** Late against this person's own shift, not the office's. */
  const isLateRow = (r: AttendanceRecord) => {
    if (r.justified) return false;
    const emp = empOf(r);
    const mine = schedules.get(emp?.id ?? '') ?? [];
    const d = dayPunctuality(
      { date: kuwaitDate(r.clock_in), schedules: mine, records: [{ clockIn: r.clock_in, clockOut: r.clock_out }] },
      { defaultStart: workStart, defaultEnd: workEnd, graceMinutes: grace },
    );
    return (d.hoursLate ?? 0) > 0;
  };

  const filtered = useMemo(() => records.filter((r) => {
    if (empFilter !== 'All' && empOf(r)?.id !== empFilter) return false;
    if (branchFilter && branchOf(empOf(r)?.location ?? r.location) !== branchFilter) return false;
    if (teamFilter !== 'All' && empOf(r)?.location !== teamFilter) return false;
    if (typeFilter !== 'All' && locationType(empOf(r)?.location) !== typeFilter) return false;
    if (statusFilter !== 'All') {
      if (statusFilter === 'Late (any)') { if (!isLateRow(r)) return false; }
      else if (statusOf(r) !== statusFilter) return false;
    }
    return true;
  }), [records, empFilter, branchFilter, teamFilter, typeFilter, statusFilter, empOf, today, workStart]);

  // approved leave / WFH covering today, per employee id (item 18: not absent)
  const onLeaveToday = useMemo(() => {
    const map = new Map<string, string>(); // employee_id -> type
    for (const l of leaves) if (l.leave_start <= today && l.leave_end >= today) map.set(l.employee_id, l.leave_type);
    return map;
  }, [leaves, today]);

  const summary = useMemo(() => {
    const late = filtered.filter(isLateRow).length;
    const stillIn = filtered.filter((r) => !r.clock_out && kuwaitDate(r.clock_in) === today).length;
    const missed = filtered.filter((r) => !r.clock_out && kuwaitDate(r.clock_in) < today).length;
    const span = dayHours(filtered.map((r) => ({ clockIn: r.clock_in, clockOut: r.clock_out })));
    const totalHours = span.hours ?? 0;
    const needCorrection = span.unusableShifts;
    const presentToday = new Set(filtered.filter((r) => kuwaitDate(r.clock_in) === today).map(personKey));
    const inRangeToday = to >= today && from <= today;
    const absentToday = inRangeToday
      ? activeEmployees.filter((e) => !presentToday.has(e.id) && !onLeaveToday.has(e.id) &&
          (!branchFilter || branchOf(e.location) === branchFilter) &&
          (teamFilter === 'All' || e.location === teamFilter) &&
          (typeFilter === 'All' || locationType(e.location) === typeFilter) &&
          (empFilter === 'All' || e.id === empFilter))
      : [];
    const excusedToday = inRangeToday
      ? activeEmployees.filter((e) => onLeaveToday.has(e.id) && (!branchFilter || branchOf(e.location) === branchFilter) &&
          (empFilter === 'All' || e.id === empFilter)).map((e) => ({ name: e.full_name, type: onLeaveToday.get(e.id)! }))
      : [];
    return { late, stillIn, missed, totalHours, needCorrection, records: filtered.length, absentToday, excusedToday };
  }, [filtered, activeEmployees, today, from, to, branchFilter, teamFilter, typeFilter, empFilter, onLeaveToday, workStart, personKey]);

  /* Hours and days come from src/shared/workload.ts — the same counting the
     shop-floor team list uses, so the two cannot disagree about a week.
     Lateness and leaving early come from src/shared/punctuality.ts, judged
     against each person's own dated shift and only falling back to the shop
     default when nobody has set one. */
  const report = useMemo(() => {
    const loads = workload(filtered.map((r) => ({
      who: personKey(r), date: kuwaitDate(r.clock_in), outlet: r.location,
      clockIn: r.clock_in, clockOut: r.clock_out,
    })));

    // one entry per person per day — a split shift is one day, not two
    const byPersonDay = new Map<string, Map<string, AttendanceRecord[]>>();
    for (const r of filtered) {
      const day = kuwaitDate(r.clock_in);
      let days = byPersonDay.get(personKey(r));
      if (!days) { days = new Map(); byPersonDay.set(personKey(r), days); }
      days.set(day, [...(days.get(day) ?? []), r]);
    }

    const opts = { defaultStart: workStart, defaultEnd: workEnd, graceMinutes: grace };
    const marks = new Map<string, { missed: number }>();
    for (const r of filtered) {
      const e = marks.get(personKey(r)) ?? { missed: 0 };
      if (!r.clock_out && kuwaitDate(r.clock_in) < today) e.missed++;
      marks.set(personKey(r), e);
    }

    return loads.map((l) => {
      const emp = empById.get(l.who);
      const mine = schedules.get(emp?.id ?? '') ?? [];
      const days = [...(byPersonDay.get(l.who) ?? new Map<string, AttendanceRecord[]>()).entries()]
        .map(([date, recs]) => dayPunctuality({
          date,
          schedules: mine,
          records: recs.map((r) => ({ clockIn: r.clock_in, clockOut: r.clock_out, justified: r.justified })),
        }, opts));
      const punct = punctualityTotals(days);
      return {
        // l.who is the employee id; the name shown is HR's current spelling.
        name: emp?.full_name ?? l.who.replace(/^name:/, ''),
        area: emp?.location ?? '—',
        hours: l.hours ?? 0,
        daysPresent: l.daysWorked,
        avg: l.perDay ?? 0,
        needsCorrection: l.unusableShifts,
        missed: marks.get(l.who)?.missed ?? 0,
        late: punct.timesLate,
        hoursLate: punct.hoursLate,
        early: punct.timesEarly,
        hoursEarly: punct.hoursEarly,
        justified: punct.excusedDays,
        /* True when nobody has given this person a shift, so the figures beside
           their name were measured against the shop default. Worth saying out
           loud before somebody acts on them. */
        assumedShift: punct.usedDefaultOnly,
        /* True when their schedule sets no hours on purpose — Avenues, where the
           manager assigns mornings and nights by the day. There is nothing to be
           late against, so late and early read "—" rather than a wrong number. */
        variesShift: punct.hoursVary,
        /* The days behind the totals. A number with no days behind it is
           something to argue with rather than act on: "two hours late" invites
           "when?", and the answer used to mean opening the calendar and
           counting. Only the days that actually cost something are kept. */
        offDays: days
          .filter((d) => (d.hoursLate ?? 0) > 0 || (d.hoursEarly ?? 0) > 0)
          .sort((a, b) => b.date.localeCompare(a.date)),
      };
    });
  }, [filtered, empById, personKey, today, workStart, workEnd, grace, schedules]);

  const trend = useMemo(() => {
    const days = eachDayOfInterval({ start: parseISO(from), end: parseISO(to) });
    return days.map((d) => {
      const key = format(d, 'yyyy-MM-dd');
      return { key, count: new Set(filtered.filter((r) => kuwaitDate(r.clock_in) === key).map(personKey)).size };
    });
  }, [filtered, from, to, personKey]);
  const maxTrend = Math.max(1, ...trend.map((t) => t.count));

  const lateToday = filtered.filter((r) => isLateRow(r) && kuwaitDate(r.clock_in) === today);
  const unusual = filtered.filter((r) => {
    const h = hoursOf(r.clock_in, r.clock_out);
    return r.clock_out !== null && h !== null && (h > 12 || h < 1);
  });

  // ── corrections (audited via DB trigger → History Log) ──
  // The writes themselves live in src/lib/attendanceEdits.ts so the calendar
  // calls exactly the same code this page does.
  async function addRecord() {
    const emp = empById.get(aEmp);
    if (!emp) { setErr('Pick an employee'); return; }
    setErr(null);
    const problem = await addAttendanceRecord({
      userId: emp.user_id ?? '', employeeName: emp.full_name, location: emp.location,
      date: aDate, clockIn: aIn, clockOut: aOut, reason: aReason,
    }, workStart);
    if (problem) { setErr(problem); return; }
    setShowAdd(false); setAEmp(''); setAOut(''); setAReason(''); setReload((x) => x + 1);
  }

  function exportCsv() {
    const rows = [['Employee', 'Area', 'Days present', 'Late', 'Justified late', 'Early leaves', 'Missed clock-outs', 'Total hours', 'Avg hours/day']];
    for (const r of report) rows.push([r.name, r.area, String(r.daysPresent), String(r.late), String(r.justified), String(r.early), String(r.missed), r.hours.toFixed(1), r.avg.toFixed(1)]);
    const csv = rows.map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = `attendance_${from}_to_${to}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const [wh, wm] = workStart.split(':').map(Number);
  /* The default deadline. It was computed from a hard-coded 60 while the real
     figure sat in settings, so changing the grace there moved every judgement
     and left this sentence claiming the old one. */
  const graceEndMins = wh * 60 + wm + grace;
  const graceEnd = `${String(Math.floor(graceEndMins / 60)).padStart(2, '0')}:${String(graceEndMins % 60).padStart(2, '0')}`;

  /* Lateness in hours across everybody the filters have left on screen. The
     count beside it answers "how many times"; this answers "how much", which is
     the one people ask out loud and the one a count cannot give: five minutes
     and two hours are both "1 late". */
  const hoursLateShown = report.reduce((t, r) => t + (r.hoursLate ?? 0), 0);
  const judgedPeople = report.filter((r) => r.hoursLate !== null).length;

  const cards = [
    { label: 'Clock-ins', value: summary.records, icon: Clock, accent: 'text-slate-800' },
    { label: 'Late (unjustified)', value: summary.late, icon: AlertTriangle, accent: summary.late ? 'text-amber-600' : 'text-slate-400' },
    { label: 'Hours late', value: judgedPeople ? formatHours(hoursLateShown, '0') : '—', icon: Clock, accent: hoursLateShown ? 'text-amber-600' : 'text-slate-400' },
    { label: 'Absent today', value: summary.absentToday.length, icon: Users, accent: summary.absentToday.length ? 'text-rose-600' : 'text-emerald-600' },
    { label: 'Still clocked in', value: summary.stillIn, icon: LogIn, accent: 'text-blue-600' },
    { label: 'Missed clock-out', value: summary.missed, icon: LogOut, accent: summary.missed ? 'text-rose-600' : 'text-slate-400' },
    { label: 'Total hours', value: summary.totalHours.toFixed(0), icon: CalendarDays, accent: 'text-slate-800' },
  ];

  const input = 'px-3 py-1.5 rounded-lg border border-slate-300 text-sm bg-white';
  const statusBadge = (st: string) =>
    st === 'Missing clock-out' ? 'bg-rose-100 text-rose-600 border-rose-200'
      : st === 'Open' ? 'bg-blue-100 text-blue-700 border-blue-200'
      : st === 'Justified' ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
      : LATE_STYLE[st as LateClass] ?? 'bg-slate-100 text-slate-600';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Team Attendance</h1>
        <p className="text-sm text-slate-500">
          Default {workStart}–{workEnd} with {grace}m grace — on time until {graceEnd}. Anybody with
          their own shift is judged against that instead, and against their own grace where one is
          set. Staff clock in from My Portal; corrections here are saved to the History Log.
        </p>
        <Link to="/open-shifts" className="inline-flex items-center gap-1 mt-2 text-sm font-medium text-blue-600 hover:underline">
          Clock-ins not closed, by person <ChevronRight size={14} />
        </Link>
      </div>

      {(params.get('day') || params.get('branch') || params.get('person')) && (
        <ContextBar onClear={() => {
          setParams({}, { replace: true });
          setBranchFilter(null);
          setEmpFilter('All');
          setFrom(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
          setTo(format(endOfMonth(new Date()), 'yyyy-MM-dd'));
        }} clearLabel="Whole month, everyone">
          Showing <b>{[
            branchFilter ? outletName(branchFilter).replace(/^time ?keeper\s*-?\s*/i, '') || branchFilter : null,
            from === to ? (from === today ? 'today' : fmtDate(`${from}T12:00:00+03:00`)) : `${fmtDate(`${from}T12:00:00+03:00`)} – ${fmtDate(`${to}T12:00:00+03:00`)}`,
            empFilter !== 'All' ? empById.get(empFilter)?.full_name ?? 'one person' : null,
          ].filter(Boolean).join(' · ')}</b>
        </ContextBar>
      )}

      {err && <div className="px-4 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{err}</div>}

      <div className="flex rounded-lg border border-slate-300 overflow-hidden text-sm w-fit">
        {(['list', 'week'] as const).map((v) => (
          <button key={v} onClick={() => setView(v)}
            className={`px-4 py-1.5 ${view === v ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
            {v === 'list' ? 'List' : 'Calendar'}
          </button>
        ))}
      </div>

      {view === 'week' ? <Calendar employees={activeEmployees} today={today} workStart={workStart}
          onChanged={() => setReload((x) => x + 1)} /> : (<>
      {/* filters */}
      <div className="flex flex-wrap gap-2">
        {/* The two ranges people actually ask for out loud — "this month" and
            "the last thirty days" — were both reachable only by typing two
            dates, so the question "how late has he been lately" took more
            effort to ask than it was worth. */}
        <div className="flex rounded-lg overflow-hidden border border-slate-200 text-sm">
          {([
            ['This month', () => {
              setFrom(format(startOfMonth(new Date()), 'yyyy-MM-dd'));
              setTo(format(endOfMonth(new Date()), 'yyyy-MM-dd'));
            }],
            ['Last 30 days', () => {
              const end = new Date();
              const start = new Date(end.getTime() - 29 * 86400000);
              setFrom(format(start, 'yyyy-MM-dd'));
              setTo(format(end, 'yyyy-MM-dd'));
            }],
            ['Last month', () => {
              const m = subMonths(new Date(), 1);
              setFrom(format(startOfMonth(m), 'yyyy-MM-dd'));
              setTo(format(endOfMonth(m), 'yyyy-MM-dd'));
            }],
          ] as [string, () => void][]).map(([label, apply]) => (
            <button key={label} type="button" onClick={apply}
              className="px-3 py-1.5 bg-white text-slate-600 hover:bg-slate-50 border-r border-slate-200 last:border-r-0">
              {label}
            </button>
          ))}
        </div>

        {/* A whole month is what somebody almost always wants, and typing two
            dates to get one is a small tax paid every time. */}
        <input type="month" value={from.slice(0, 7)} className={input}
          title="Jump to a whole month"
          onChange={(e) => {
            const m = e.target.value;
            if (!m) return;
            const [y, mo] = m.split('-').map(Number);
            setFrom(`${m}-01`);
            setTo(format(endOfMonth(new Date(Date.UTC(y, mo - 1, 1))), 'yyyy-MM-dd'));
          }} />
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={input} />
        <span className="self-center text-slate-400 text-sm">→</span>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={input} />
        <select value={empFilter} onChange={(e) => setEmpFilter(e.target.value)} className={input}>
          <option value="All">All employees</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
        </select>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'All' | LocationType)} className={input}>
          <option value="All">Office + Store</option>
          <option value="Head Office">Head Office only</option>
          <option value="Retail Store">Retail Store only</option>
        </select>
        <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} className={input}>
          <option value="All">All areas</option>
          {areas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={input}>
          <option value="All">All statuses</option>
          {['On time', 'Late (any)', 'Minor late', 'Late', 'Serious late', 'Justified', 'Open', 'Missing clock-out'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {/* summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {cards.map((c) => (
          <div key={c.label} className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-0.5"><c.icon size={13} /> {c.label}</div>
            <p className={`text-xl font-bold ${c.accent}`}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* alerts */}
      {(lateToday.length > 0 || summary.absentToday.length > 0 || summary.missed > 0 || unusual.length > 0 || summary.excusedToday.length > 0) && (
        <div className="space-y-2">
          {summary.absentToday.length > 0 && (
            <div className="flex items-start gap-2 px-4 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              <Users size={15} className="mt-0.5 shrink-0" />
              <span>Absent today: <b>{summary.absentToday.map((e) => e.full_name).join(', ')}</b></span>
            </div>
          )}
          {summary.excusedToday.length > 0 && (
            <div className="flex items-start gap-2 px-4 py-2 rounded-lg bg-violet-50 border border-violet-200 text-violet-700 text-sm">
              <CalendarDays size={15} className="mt-0.5 shrink-0" />
              <span>On approved leave/WFH today: <b>{summary.excusedToday.map((e) => `${e.name} (${e.type})`).join(', ')}</b></span>
            </div>
          )}
          {lateToday.length > 0 && (
            <div className="flex items-start gap-2 px-4 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-sm">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>Late today: <b>{lateToday.map((r) => `${empOf(r)?.full_name ?? r.employee_name} (${lateClassOf(r.clock_in, workStart)})`).join(', ')}</b></span>
            </div>
          )}
          {summary.missed > 0 && (
            <div className="flex items-start gap-2 px-4 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              <LogOut size={15} className="mt-0.5 shrink-0" />
              <span>{summary.missed} shift(s) never clocked out — correct below.</span>
            </div>
          )}
          {unusual.length > 0 && (
            <div className="flex items-start gap-2 px-4 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-sm">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>{unusual.length} shift(s) with unusual hours (over 12h or under 1h).</span>
            </div>
          )}
        </div>
      )}

      {/* trend */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-3">Attendance trend (staff present per day)</h3>
        <div className="flex items-end gap-1 h-28 overflow-x-auto">
          {trend.map((t) => (
            <div key={t.key} className="flex flex-col items-center gap-1 min-w-[22px]" title={`${t.key}: ${t.count} present`}>
              <div className="text-[10px] text-slate-500">{t.count || ''}</div>
              <div className="w-4 bg-blue-500 rounded-t" style={{ height: `${Math.max(2, (t.count / maxTrend) * 80)}px` }} />
              <div className="text-[9px] text-slate-400">{t.key.slice(8)}</div>
            </div>
          ))}
        </div>
      </div>

      {/* payroll report */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-slate-700">Hours, lateness and leaving early — by employee</h3>
          <button onClick={exportCsv} className="flex items-center gap-1 text-xs text-blue-600 hover:underline"><Download size={13} /> Export CSV</button>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wide border-b border-slate-200">
                <th className="px-4 py-2.5">Employee</th>
                <th className="px-4 py-2.5 hidden sm:table-cell">Area</th>
                <th className="px-4 py-2.5 text-right">Days</th>
                <th className="px-4 py-2.5 text-right">Late</th>
                <th className="px-4 py-2.5 text-right">Hrs late</th>
                <th className="px-4 py-2.5 text-right hidden md:table-cell">Excused</th>
                <th className="px-4 py-2.5 text-right hidden md:table-cell">Left early</th>
                <th className="px-4 py-2.5 text-right">Hrs early</th>
                <th className="px-4 py-2.5 text-right hidden sm:table-cell">Missed out</th>
                <th className="px-4 py-2.5 text-right">Total hrs</th>
                <th className="px-4 py-2.5 text-right hidden sm:table-cell">Avg/day</th>
              </tr>
            </thead>
            <tbody>
              {report.length === 0 && <tr><td colSpan={11} className="px-4 py-6 text-center text-slate-400">No attendance in this range</td></tr>}
              {report.map((r) => (
                <Fragment key={r.name}>
                <tr className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-medium text-slate-700 whitespace-nowrap">
                    <button type="button"
                      onClick={() => setOpenName((n) => (n === r.name ? null : r.name))}
                      disabled={r.offDays.length === 0}
                      title={r.offDays.length ? 'Show the days behind these figures' : undefined}
                      className="flex items-center gap-1.5 text-left disabled:cursor-default">
                      {r.offDays.length > 0 && (
                        <ChevronRight size={13} className={`shrink-0 text-slate-400 transition-transform ${openName === r.name ? 'rotate-90' : ''}`} />
                      )}
                      {(() => { const lt = locationType(empByName.get(r.name)?.location); return lt ? <span className={`h-2 w-2 rounded-full shrink-0 ${LOCATION_TYPE_STYLE[lt].dot}`} /> : null; })()}
                      {r.name}
                      {r.assumedShift && (
                        <span title={`No shift set — measured against the default ${workStart}–${workEnd}`}
                          className="text-[10px] font-medium text-slate-400 border border-slate-200 rounded px-1 py-px whitespace-nowrap">
                          default hrs
                        </span>
                      )}
                      {r.variesShift && (
                        <span title="Their schedule sets no fixed hours, so late and early cannot be measured. Set hours on the schedule — temporarily if it is only for a stretch — to start measuring them."
                          className="text-[10px] font-medium text-slate-400 border border-slate-200 rounded px-1 py-px whitespace-nowrap">
                          hours vary
                        </span>
                      )}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 hidden sm:table-cell">{r.area}</td>
                  <td className="px-4 py-2.5 text-right">{r.daysPresent}</td>
                  <td className={`px-4 py-2.5 text-right ${r.late ? 'text-amber-600 font-medium' : 'text-slate-400'}`}>{r.late || '—'}</td>
                  <td className={`px-4 py-2.5 text-right tabular-nums ${r.hoursLate ? 'text-amber-600 font-medium' : 'text-slate-400'}`}>
                    {formatHours(r.hoursLate, '—')}
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-400 hidden md:table-cell">{r.justified || '—'}</td>
                  <td className={`px-4 py-2.5 text-right hidden md:table-cell ${r.early ? 'text-amber-600' : 'text-slate-400'}`}>{r.early || '—'}</td>
                  <td className={`px-4 py-2.5 text-right tabular-nums ${r.hoursEarly ? 'text-amber-600 font-medium' : 'text-slate-400'}`}>
                    {formatHours(r.hoursEarly, '—')}
                  </td>
                  <td className={`px-4 py-2.5 text-right hidden sm:table-cell ${r.missed ? 'text-rose-600 font-medium' : 'text-slate-400'}`}>{r.missed || '—'}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{r.hours.toFixed(1)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums hidden sm:table-cell">{r.avg.toFixed(1)}</td>
                </tr>

                {/* The days behind the figures, so a number is something to act
                    on rather than something to go and verify. */}
                {openName === r.name && r.offDays.length > 0 && (
                  <tr className="border-b border-slate-100 bg-slate-50/70">
                    <td colSpan={11} className="px-4 py-3">
                      <table className="text-sm">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wide text-slate-400">
                            <th className="text-left font-medium pr-8 pb-1">Day</th>
                            <th className="text-left font-medium pr-8 pb-1">Due</th>
                            <th className="text-right font-medium pr-8 pb-1">Late</th>
                            <th className="text-right font-medium pb-1">Left early</th>
                          </tr>
                        </thead>
                        <tbody>
                          {r.offDays.map((d) => (
                            <tr key={d.date}>
                              <td className="pr-8 py-0.5 text-slate-600 whitespace-nowrap">{fmtDate(`${d.date}T12:00:00+03:00`)}</td>
                              <td className="pr-8 py-0.5 text-slate-400 tabular-nums whitespace-nowrap">
                                {d.shift.start ?? '—'}{d.shift.end ? `–${d.shift.end}` : ''}
                              </td>
                              <td className={`pr-8 py-0.5 text-right tabular-nums ${d.hoursLate ? 'text-amber-700 font-medium' : 'text-slate-300'}`}>
                                {d.hoursLate ? formatHours(d.hoursLate, '—') : '—'}
                                {d.excused && <span className="ml-1 text-[10px] text-slate-400">excused</span>}
                              </td>
                              <td className={`py-0.5 text-right tabular-nums ${d.hoursEarly ? 'text-amber-700 font-medium' : 'text-slate-300'}`}>
                                {d.hoursEarly ? formatHours(d.hoursEarly, '—') : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* records + corrections */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-slate-700">Records</h3>
          <button onClick={() => { setShowAdd((v) => !v); setOpenDay(null); }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-700">
            <Plus size={13} /> Add missing record
          </button>
        </div>

        {showAdd && (
          <div className="mb-3 p-4 rounded-xl bg-white border border-blue-200 shadow-sm">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-2">
              <label className="text-xs sm:col-span-1"><span className="block text-slate-500 mb-1">Employee</span>
                <select value={aEmp} onChange={(e) => setAEmp(e.target.value)} className={`${input} w-full`}>
                  <option value="">Pick…</option>
                  {activeEmployees.map((e) => <option key={e.id} value={e.id}>{e.full_name}{e.user_id ? '' : ' (no account)'}</option>)}
                </select></label>
              <label className="text-xs"><span className="block text-slate-500 mb-1">Date</span>
                <input type="date" value={aDate} onChange={(e) => setADate(e.target.value)} className={`${input} w-full`} /></label>
              <label className="text-xs"><span className="block text-slate-500 mb-1">Clock in</span>
                <input type="time" value={aIn} onChange={(e) => setAIn(e.target.value)} className={`${input} w-full`} /></label>
              <label className="text-xs"><span className="block text-slate-500 mb-1">Clock out (optional)</span>
                <input type="time" value={aOut} onChange={(e) => setAOut(e.target.value)} className={`${input} w-full`} /></label>
              <label className="text-xs sm:col-span-1"><span className="block text-slate-500 mb-1">Reason (required)</span>
                <input value={aReason} onChange={(e) => setAReason(e.target.value)} placeholder="e.g. forgot phone" className={`${input} w-full`} /></label>
            </div>
            <div className="flex gap-2">
              <button onClick={addRecord} className="flex items-center gap-1 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium"><Check size={12} /> Add record</button>
              <button onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-slate-600"><X size={15} /></button>
            </div>
          </div>
        )}

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 uppercase tracking-wide border-b border-slate-200">
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Employee</th>
                <th className="px-4 py-2.5">In</th>
                <th className="px-4 py-2.5">Out</th>
                <th className="px-4 py-2.5 text-right hidden sm:table-cell">Hrs</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 hidden md:table-cell">Location</th>
                <th className="px-4 py-2.5 w-px" />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-400">No records</td></tr>}
              {filtered.map((r) => {
                const st = statusOf(r);
                return (
                  <Fragment key={r.id}>
                  <tr className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                    <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{fmtDate(r.clock_in)}</td>
                    <td className="px-4 py-2 font-medium text-slate-700 whitespace-nowrap">{empOf(r)?.full_name ?? r.employee_name}</td>
                    <td className="px-4 py-2 tabular-nums whitespace-nowrap">{fmtTime(r.clock_in)}</td>
                    <td className="px-4 py-2 tabular-nums whitespace-nowrap">
                      {r.clock_out ? <>{fmtTime(r.clock_out)}{isEarlyLeave(r.clock_out, shiftEndFor(r, kuwaitDate(r.clock_in))) && <span className="text-amber-500 text-xs ml-1">{r.correction_reason?.startsWith('[early leave approved]') ? 'early · approved' : 'early'}</span>}</> : '—'}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums hidden sm:table-cell">{formatHours(hoursOf(r.clock_in, r.clock_out))}</td>
                    <td className="px-4 py-2">
                      <Badge className={statusBadge(st)}>{st}</Badge>
                      {r.correction_reason && <span className="block text-[10px] text-blue-500 mt-0.5" title={r.correction_reason}>corrected</span>}
                    </td>
                    <td className="px-4 py-2 text-xs text-slate-400 hidden md:table-cell">
                      <GeoCell r={r} />
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {/* Opens the whole day, not this one row: a split shift is
                          two records and correcting one in isolation hides the
                          other. Same panel the calendar opens. */}
                      <button onClick={() => setOpenDay(openDay === dayKey(r) ? null : dayKey(r))}
                        className={`${openDay === dayKey(r) ? 'text-blue-600' : 'text-slate-400'} hover:text-blue-600`}
                        title="Open this day"><Pencil size={14} /></button>
                    </td>
                  </tr>
                  {openDay === dayKey(r) && (
                    <tr className="bg-blue-50/40 border-b border-slate-100">
                      <td colSpan={8} className="px-4 py-3">
                        <AttendanceDayDetail
                          employee={{ full_name: r.employee_name, user_id: r.user_id, location: empByUser.get(r.user_id)?.location ?? null }}
                          date={kuwaitDate(r.clock_in)}
                          workStart={workStart}
                          onChanged={() => setReload((x) => x + 1)}
                        />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      </>)}
    </div>
  );
}

// ── Attendance calendar: one row per employee, one column per day (month or week).
// Flags a day the person missed while others were in and they had no approved leave
// ("absent without reason"). Employees can be hidden (persisted in localStorage). ──
const ymdAdd = (ymd: string, n: number) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const satOfWeek = (ymd: string) => ymdAdd(ymd, -((new Date(`${ymd}T12:00:00Z`).getUTCDay() + 1) % 7)); // Kuwait week starts Saturday
const monthFirst = (ymd: string) => `${ymd.slice(0, 8)}01`;
const monthShift = (ymd: string, n: number) => { const [y, m] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };
const monthDays = (ymd: string) => { const [y, m] = ymd.split('-').map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return Array.from({ length: last }, (_, i) => `${y}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`); };
const dowLetter = (ymd: string) => ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(`${ymd}T12:00:00Z`).getUTCDay()];
const monthLabel = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const HIDE_KEY = 'att-cal-hidden';

export function Calendar({ employees, today, workStart, onChanged }: {
  employees: EmpLite[]; today: string; workStart: string;
  /* A correction made here also changes what the List view holds, and the two
     sit behind one toggle — so the page is told as well. */
  onChanged: () => void;
}) {
  const [period, setPeriod] = useState<'month' | 'week'>('month');
  const [anchor, setAnchor] = useState(() => monthFirst(today)); // month-first or any day in the week
  const [recs, setRecs] = useState<AttendanceRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveLite[]>([]);
  const [loading, setLoading] = useState(true);
  /* Which square is open, and a counter the detail panel bumps when it writes —
     that is what makes a correction repaint the square behind it. */
  const [open, setOpen] = useState<{ emp: EmpLite; day: string; note?: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [hidden, setHidden] = useState<Set<string>>(() => { try { return new Set<string>(JSON.parse(localStorage.getItem(HIDE_KEY) || '[]')); } catch { return new Set(); } });

  const days = useMemo(() => period === 'month' ? monthDays(anchor) : Array.from({ length: 7 }, (_, i) => ymdAdd(satOfWeek(anchor), i)), [period, anchor]);
  const rangeStart = days[0], rangeEnd = days[days.length - 1];

  useEffect(() => {
    setLoading(true);
    Promise.all([
      supabase.from('attendance_records').select('*')
        .gte('clock_in', `${rangeStart}T00:00:00+03:00`).lte('clock_in', `${rangeEnd}T23:59:59+03:00`),
      supabase.from('leave_records').select('employee_id, leave_type, leave_start, leave_end, approval_status')
        .eq('approval_status', 'Approved').lte('leave_start', rangeEnd).gte('leave_end', rangeStart),
    ]).then(([r, l]) => {
      setRecs((r.data as AttendanceRecord[]) ?? []);
      setLeaves((l.data as LeaveLite[]) ?? []);
      setLoading(false);
    });
  }, [rangeStart, rangeEnd, reload]);

  const toggleHide = (id: string) => setHidden((h) => { const n = new Set(h); n.has(id) ? n.delete(id) : n.add(id); localStorage.setItem(HIDE_KEY, JSON.stringify([...n])); return n; });
  const clearHidden = () => { setHidden(new Set()); localStorage.setItem(HIDE_KEY, '[]'); };

  // Roster = HR employees + anyone who clocked in this period but has no HR record
  // (e.g. a profile that self-clocks without an employees row). Keyed by user_id.
  const roster = useMemo(() => {
    const empUserIds = new Set(employees.filter((e) => e.user_id).map((e) => e.user_id));
    const extra: EmpLite[] = [];
    const seen = new Set<string>();
    for (const r of recs) {
      if (r.user_id && !empUserIds.has(r.user_id) && !seen.has(r.user_id)) {
        seen.add(r.user_id);
        extra.push({ id: r.user_id, full_name: (r.employee_name || 'Unknown').trim(), location: null, job_title: null, status: 'Active', user_id: r.user_id });
      }
    }
    return [...employees, ...extra].sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [employees, recs]);
  const rows = useMemo(() => roster.filter((e) => !hidden.has(e.id)), [roster, hidden]);
  const hiddenList = useMemo(() => roster.filter((e) => hidden.has(e.id)), [roster, hidden]);

  const workingDays = useMemo(() => new Set(recs.map((r) => kuwaitDate(r.clock_in))), [recs]);
  const recByCell = useMemo(() => {
    const m = new Map<string, AttendanceRecord>();
    for (const r of recs) { const k = `${r.user_id}|${kuwaitDate(r.clock_in)}`; if (!m.has(k)) m.set(k, r); }
    return m;
  }, [recs]);
  const leaveOn = (empId: string, day: string) => leaves.find((l) => l.employee_id === empId && l.leave_start <= day && l.leave_end >= day);

  type Kind = 'present' | 'late' | 'leave' | 'absent' | 'off' | 'future';
  const cellFor = (e: EmpLite, day: string): { kind: Kind; label?: string } => {
    if (!e.user_id) return { kind: 'off' }; // no login → can't clock in, don't flag absent
    if (day > today) return { kind: 'future' };
    const r = recByCell.get(`${e.user_id}|${day}`);
    if (r) return { kind: r.is_late && !r.justified ? 'late' : 'present' };
    const lv = leaveOn(e.id, day);
    if (lv) return { kind: 'leave', label: lv.leave_type };
    if (workingDays.has(day)) return { kind: 'absent' };
    return { kind: 'off' };
  };
  const absentCount = useMemo(() => rows.reduce((s, e) => s + days.filter((d) => cellFor(e, d).kind === 'absent').length, 0), [rows, days, recByCell, leaves, workingDays]);

  const CELL: Record<Kind, string> = {
    present: 'bg-emerald-400', late: 'bg-amber-400', leave: 'bg-sky-300',
    absent: 'bg-rose-500', off: 'bg-slate-100', future: 'bg-transparent border border-dashed border-slate-200',
  };
  /* Why a day with no record looks the way it does, so the panel never opens
     on a bare "nothing recorded" when there is in fact an approved reason. */
  const noteFor = (c: { kind: Kind; label?: string }): string | undefined =>
    c.kind === 'leave' ? `Approved ${c.label ?? 'leave'} — no clock-in expected.`
    : c.kind === 'absent' ? 'Absent: a working day for others, with no approved leave and no clock-in.'
    : c.kind === 'off' ? 'Not a working day — nobody clocked in.'
    : undefined;

  const shift = (n: number) => setAnchor((a) => period === 'month' ? monthShift(a, n) : ymdAdd(a, n * 7));
  const goCurrent = () => setAnchor(period === 'month' ? monthFirst(today) : today);
  const switchPeriod = (p: 'month' | 'week') => { setPeriod(p); setAnchor(p === 'month' ? monthFirst(today) : today); };

  return (
    <div className="space-y-3">
      {/* What you are looking at, then what you are looking at it through. The
          two used to share one wrapping row, so on a phone the → arrow fell
          onto a second line away from its ←. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-slate-300 overflow-hidden text-xs shrink-0">
          {(['month', 'week'] as const).map((p) => (
            <button key={p} onClick={() => switchPeriod(p)} className={`px-3 py-1.5 capitalize ${period === p ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{p}</button>
          ))}
        </div>
        <button onClick={goCurrent} className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 shrink-0">
          This {period}
        </button>
        {absentCount > 0
          ? <Badge className="bg-rose-100 text-rose-700 border-rose-200 ml-auto">{absentCount} unexplained absence{absentCount > 1 ? 's' : ''}</Badge>
          : <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 ml-auto">No unexplained absences</Badge>}
      </div>

      {/* One line, always: no wrap on the row, the arrows never shrink, and the
          label truncates rather than pushing an arrow off the end. */}
      <div className="flex items-center gap-2 w-full sm:w-auto">
        <button onClick={() => shift(-1)} aria-label={`Previous ${period}`}
          className="shrink-0 px-2.5 py-1 rounded-lg border border-slate-300 text-sm hover:bg-slate-50">←</button>
        <span className="flex-1 sm:flex-none sm:min-w-[11rem] min-w-0 truncate text-center text-sm font-medium text-slate-700">
          {period === 'month' ? monthLabel(anchor) : rangeLabel(rangeStart, rangeEnd)}
        </span>
        <button onClick={() => shift(1)} aria-label={`Next ${period}`}
          className="shrink-0 px-2.5 py-1 rounded-lg border border-slate-300 text-sm hover:bg-slate-50">→</button>
      </div>

      {loading ? <Spinner /> : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="text-sm border-collapse">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-slate-200">
                <th className="text-left px-3 py-2 sticky left-0 bg-white z-10 min-w-[10rem]">Employee</th>
                {days.map((d) => (
                  <th key={d} className={`px-1 py-1 text-center ${d === today ? 'bg-slate-100' : ''}`}>
                    <div className="text-[9px] text-slate-400 leading-tight">{dowLetter(d)}</div>
                    <div className="font-semibold text-slate-600 leading-tight">{Number(d.slice(8))}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 && <tr><td colSpan={days.length + 1} className="px-3 py-6 text-center text-slate-400 text-sm">No employees to show — link accounts in HR → Employees, or unhide someone below.</td></tr>}
              {rows.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-1.5 whitespace-nowrap sticky left-0 bg-white z-10">
                    <div className="flex items-center gap-2 group">
                      <span className="font-medium text-slate-700">{e.full_name}</span>
                      {!e.user_id && <span className="text-[9px] text-slate-400 border border-slate-200 rounded px-1">no account</span>}
                      <button onClick={() => toggleHide(e.id)} title="Hide from calendar" className="text-slate-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity ml-auto">
                        <X size={13} />
                      </button>
                    </div>
                  </td>
                  {days.map((d) => {
                    const c = cellFor(e, d);
                    const what = c.label ? ` · ${c.label}`
                      : c.kind === 'absent' ? ' · Absent (no reason)'
                      : c.kind === 'late' ? ' · Late' : c.kind === 'present' ? ' · Present' : '';
                    /* A day in the future was never worked, and somebody with no
                       login cannot have a record — everything else opens, red
                       squares above all, since those are what a manager clicks. */
                    const openable = c.kind !== 'future' && !!e.user_id;
                    return (
                      <td key={d} className={`px-1 py-1 text-center ${d === today ? 'bg-slate-50' : ''}`}>
                        <button type="button" disabled={!openable}
                          onClick={() => setOpen({ emp: e, day: d, note: noteFor(c) })}
                          title={`${e.full_name} · ${d}${what}${openable ? ' — open' : ''}`}
                          aria-label={`${e.full_name}, ${d}${what}`}
                          className={`inline-block w-6 h-6 rounded ${CELL[c.kind]} ${openable
                            ? 'cursor-pointer hover:ring-2 hover:ring-slate-400 hover:ring-offset-1 focus:outline-none focus:ring-2 focus:ring-slate-600 focus:ring-offset-1'
                            : 'cursor-default'}`} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <Modal title="Attendance" onClose={() => setOpen(null)}>
          <AttendanceDayDetail
            employee={open.emp}
            date={open.day}
            workStart={workStart}
            note={open.note}
            onChanged={() => { setReload((x) => x + 1); onChanged(); }}
          />
        </Modal>
      )}

      <p className="text-[11px] text-slate-400">Tap a square to see or correct that person's day.</p>

      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">
        <span><span className="inline-block w-3 h-3 rounded bg-emerald-400 align-middle" /> Present</span>
        <span><span className="inline-block w-3 h-3 rounded bg-amber-400 align-middle" /> Late</span>
        <span><span className="inline-block w-3 h-3 rounded bg-sky-300 align-middle" /> Leave / WFH</span>
        <span><span className="inline-block w-3 h-3 rounded bg-rose-500 align-middle" /> Absent (missed a working day, no leave)</span>
        <span><span className="inline-block w-3 h-3 rounded bg-slate-100 align-middle" /> Off / no working day</span>
      </div>

      {hiddenList.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">Hidden:</span>
          {hiddenList.map((e) => (
            <button key={e.id} onClick={() => toggleHide(e.id)} className="px-2 py-0.5 rounded-full border border-slate-300 text-slate-600 hover:bg-slate-50 flex items-center gap-1">
              {e.full_name} <span className="text-blue-600">+ show</span>
            </button>
          ))}
          <button onClick={clearHidden} className="text-blue-600 hover:underline">Show all</button>
        </div>
      )}
    </div>
  );
}
