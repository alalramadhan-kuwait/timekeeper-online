/**
 * What is coming, on Today: a month with each project's photo on its launch
 * day, and the next three launches with the days left.
 *
 * It fills itself from the launch dates in Limited projects; nothing is entered
 * here. A launch opens its project there. A day holding several shows them in
 * the list, since one photo cannot say which was meant. The year at a glance,
 * and the projects with no date yet, stay on the Limited projects page.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Pill } from './TodayBoard';
import { FROM_TODAY } from './FromToday';

export interface Launch {
  id: string;
  project_name: string | null;
  brand: string | null;
  status: string | null;
  launch_date: string;
  photo_url: string | null;
}

const DAYS = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

/* Dates are plain yyyy-mm-dd, so the arithmetic is in UTC and no time zone can move a day. */
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const weekday = (d: string) => (new Date(ms(d)).getUTCDay() + 1) % 7;
const dayLabel = (d: string, today: string) =>
  `${DAYS[weekday(d)]} ${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}${d.slice(0, 4) !== today.slice(0, 4) && ms(d) - ms(today) > 300 * 86_400_000 ? ` ${d.slice(0, 4)}` : ''}`;
const stepMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};

const nameOf = (p: Launch) => p.project_name?.trim() || 'Untitled';
/** The photos are phone shots of a megabyte or two: ask storage for a thumbnail. */
const thumb = (url: string) => (url.includes('/storage/v1/object/public/')
  ? `${url.replace('/object/public/', '/render/image/public/')}?width=108&height=108&resize=cover` : url);

function Photo({ p, className }: { p: Launch; className: string }) {
  const [broken, setBroken] = useState(false);
  return p.photo_url && !broken
    ? <img src={thumb(p.photo_url)} alt="" onError={() => setBroken(true)} className={`${className} bg-slate-100 object-cover`} />
    : <span aria-hidden className={`${className} grid place-items-center bg-slate-100 text-[11px] font-bold text-slate-500`}>{nameOf(p).slice(0, 2).toUpperCase()}</span>;
}

export function MonthSteps({ month, onMonth }: { month: string; onMonth: (ym: string) => void }) {
  const btn = '-my-2 grid h-11 w-9 place-items-center rounded-xl text-slate-600 hover:bg-slate-100';
  return (
    <div className="flex items-center">
      <button type="button" aria-label="Month before" className={btn} onClick={() => onMonth(stepMonth(month, -1))}><ChevronLeft size={18} aria-hidden /></button>
      <span aria-live="polite" className="min-w-[108px] whitespace-nowrap text-center text-[14px] font-bold tabular-nums text-slate-800">
        {MONTHS[Number(month.slice(5)) - 1]} {month.slice(0, 4)}
      </span>
      <button type="button" aria-label="Next month" className={`${btn} -mr-2`} onClick={() => onMonth(stepMonth(month, 1))}><ChevronRight size={18} aria-hidden /></button>
    </div>
  );
}

export function LaunchesMonth({ launches, month, today }: { launches: Launch[]; month: string; today: string }) {
  /* A day with several launches, tapped: its launches replace the next three. */
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked?.startsWith(month) ? picked : null;

  const live = launches.filter((p) => p.status !== 'Cancelled');
  const [y, m] = month.split('-').map(Number);
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const next = live.filter((p) => p.launch_date >= today && p.status !== 'Completed')
    .sort((a, b) => a.launch_date.localeCompare(b.launch_date) || nameOf(a).localeCompare(nameOf(b)));
  const list = day ? live.filter((p) => p.launch_date === day) : next.slice(0, 3);
  const to = (p: Launch) => `/limited-projects?focus=${p.id}`;

  return (
    <>
      <div className="mt-2 grid grid-cols-7 gap-y-0.5 text-center">
        {DAYS.map((d) => <span key={d} className="pb-0.5 text-[12px] font-semibold text-slate-500">{d}</span>)}
        {days.map((d, i) => {
          const on = live.filter((p) => p.launch_date === d);
          const n = Number(d.slice(8));
          const label = `${dayLabel(d, today)}: ${on.map(nameOf).join(', ')}`;
          const face = on.length > 0 && (
            <>
              <Photo p={on[0]} className={`h-9 w-9 rounded-[10px] ring-2 ${d === day ? 'ring-slate-900' : 'ring-amber-500'}`} />
              <span className="absolute -bottom-1 -right-1.5 min-w-[20px] rounded-full bg-amber-500 px-1 text-[11px] font-extrabold leading-[17px] tabular-nums text-slate-900 ring-2 ring-white">{n}</span>
              {on.length > 1 && <span className="absolute -left-3 -top-1 rounded-full bg-slate-900 px-1 text-[11px] font-bold leading-[15px] text-white ring-2 ring-white">×{on.length}</span>}
            </>
          );
          return (
            <div key={d} className="grid h-9 place-items-center" style={i === 0 ? { gridColumnStart: weekday(d) + 1 } : undefined}>
              {on.length === 1 ? <Link to={to(on[0])} state={FROM_TODAY} aria-label={label} className="relative block h-9 w-9">{face}</Link>
                : on.length > 1 ? <button type="button" aria-label={label} aria-pressed={d === day} onClick={() => setPicked(d === day ? null : d)} className="relative block h-9 w-9">{face}</button>
                  : <span aria-current={d === today ? 'date' : undefined}
                      className={`grid h-8 w-8 place-items-center rounded-full text-[14px] tabular-nums ${d === today ? 'bg-slate-900 font-bold text-white' : d < today ? 'text-slate-400' : 'text-slate-700'}`}>{n}</span>}
            </div>
          );
        })}
      </div>
      {list.length === 0
        ? <p className="mt-2.5 border-t border-slate-100 py-3 text-[14px] text-slate-500">No launch dates ahead</p>
        : (
          <ul className="mt-2.5 border-t border-slate-100 pt-1">
            {list.map((p, i) => {
              const left = Math.round((ms(p.launch_date) - ms(today)) / 86_400_000);
              return (
                <li key={p.id}>
                  <Link to={to(p)} state={FROM_TODAY} className="-mx-2 flex min-h-[48px] items-center gap-3 rounded-xl px-2 hover:bg-slate-50">
                    <Photo p={p} className="h-9 w-9 shrink-0 rounded-lg" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold leading-5 text-slate-900">{nameOf(p)}</span>
                      <span className="block truncate text-[13px] text-slate-500">{[p.brand, dayLabel(p.launch_date, today)].filter(Boolean).join(' · ')}</span>
                    </span>
                    {left >= 0 && <Pill tone={!day && i === 0 ? 'amber' : 'grey'}>{left === 0 ? 'Today' : `${left}d`}</Pill>}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
    </>
  );
}
