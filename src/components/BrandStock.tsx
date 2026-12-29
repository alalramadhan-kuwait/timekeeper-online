/**
 * Brands on the Stock page (4.2.0): a card per brand, and one brand's page with
 * an Overview and a Reorder list.
 *
 * Every figure comes from one database function, brand_stock(): sales from the
 * till itself (net of returns, the statuses lightspeed_sale_counts() counts),
 * stock summed over every outlet (it can be negative: sold before it arrived),
 * on order from the open purchase orders. Cost and margin come back only for
 * the owners; a salesperson gets the two shops' sales only.
 *
 * Same language as Today (TodayBoard.tsx): labels and numbers, colour carries
 * the meaning, a read that failed says "Didn't load" with Retry, never a zero.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, Watch, Pencil } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { AsOf, BoardCard, Failed, HEX, Pill, Skeleton, type BoardTone } from './TodayBoard';
import { atStake, brandActions, coverText, coverTone, dayMonth, GROUPS, hhmm, modelName, n, pcs, short, signed, trend, weeksLeft, type ActionLine, type BrandGroup } from '../lib/brandStock';

/* ------------------------------------------------------------------- types */

export interface BrandCard {
  brand: string;
  logo_url: string | null;
  stock_pcs: number; stock_kd: number;
  sold30: number; kd30: number; sold_prev30: number; kd_prev30: number;
  cover_weeks: number | null;
  running_out: number;
  t_watches: number; t_straps: number; t_acc: number; t_other: number;
  dead_pcs: number; dead_kd: number;
  oversold_pcs: number; oversold_models: number; oversold_on_order: number;
  on_order_pcs: number;
  sold90?: number; run_need?: number; run_on_order?: number;
  dead_old_pcs?: number; dead_old_kd?: number; new_pcs?: number; consign_pcs?: number;
  cover_all?: number | null; cover_old?: number | null;
  is_order?: boolean; is_slow?: boolean; is_overlooked?: boolean; grp?: BrandGroup;
}

export interface ReorderRow {
  product_id: string; name: string; sku: string | null; image_url: string | null;
  sold30: number; sold90: number; stock: number; on_order: number;
  rate: number; weeks_left: number | null;
  verdict: 'now' | 'soon' | 'enough' | 'wait';
  qty: number | null;
}

interface Board {
  as_of: string | null; sales_through: string | null; today: string;
  shops_only: boolean; is_owner: boolean;
  cards: BrandCard[];
}

export interface BrandDetail extends Board {
  brand: string;
  lead_weeks: number; lead_set: boolean; can_edit_lead: boolean;
  margin30: number | null;
  channels: { online: number; avenues: number; time_gallery: number; other: number };
  running_out: { product_id: string; name: string; sku: string | null; sold30: number; stock: number; on_order: number }[];
  top90: { product_id: string; name: string; sku: string | null; sold90: number }[];
  on_order: { pcs: number; pos: number; oldest: string | null; old_pcs: number };
  lost90: number;
  reorder: ReorderRow[];
}

/* ----------------------------------------------------------------- helpers */

const TILE: Record<BoardTone, string> = {
  green: 'bg-[#dff5e8] text-[#0b5e36]',
  red: 'bg-[#fde8e6] text-[#b42318]',
  amber: 'bg-[#fff1d1] text-[#7a4b00]',
  blue: 'bg-[#e3ecfd] text-[#1d4fb0]',
  teal: 'bg-[#dcf3f1] text-[#0b6b63]',
  grey: 'bg-[#f6f7f9] text-slate-700',
};

/** A read through brand_stock() (or another per-brand function): the answer, or why not. Keeps the last good answer. */
function useBrandStock<T>(brand: string | null, fn: 'brand_stock' | 'sold_out_demand' = 'brand_stock') {
  const [data, setData] = useState<{ key: string; value: T; at: number } | null>(null);
  const [error, setError] = useState<{ key: string; msg: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const gen = useRef(0);
  const key = `${fn}:${brand ?? ''}`;
  const start = useCallback(() => {
    const g = ++gen.current;
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timed out')), 20_000));
    Promise.race([supabase.rpc(fn, brand ? { p_brand: brand } : {}), timeout]).then(
      ({ data: d, error: e }) => {
        if (g !== gen.current) return;
        if (e || !d) { setError({ key, msg: e?.message ?? 'no answer' }); setLoading(false); return; }
        setData({ key, value: d as T, at: Date.now() }); setError(null); setLoading(false);
      },
      (e: unknown) => { if (g === gen.current) { setError({ key, msg: e instanceof Error ? e.message : String(e) }); setLoading(false); } },
    );
  }, [brand, fn, key]);
  const retry = useCallback(() => { setLoading(true); start(); }, [start]);
  useEffect(() => { start(); }, [start]);
  const value = data && data.key === key ? data : null;
  return { value: value?.value ?? null, at: value?.at ?? null, error: error && error.key === key ? error.msg : null, loading, retry };
}

/* ------------------------------------------------------------------- logo */

/* The shop's brand images are squares with the logo small in the middle, so
   shown as they are the logo is a thumbnail. They are read once (the CDN allows
   it), cut to what is not background and kept as a picture for the session.
   If the cut cannot be made, the image is shown as it is. */
type Trim = { src: string; ratio: number } | 'raw' | 'broken';
const trimmed = new Map<string, Promise<Trim>>();
function trimLogo(url: string): Promise<Trim> {
  let p = trimmed.get(url);
  if (!p) {
    p = new Promise<Trim>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onerror = () => resolve('broken');
      img.onload = () => {
        try {
          const w = img.naturalWidth, h = img.naturalHeight;
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const g = c.getContext('2d');
          if (!g || !w || !h) { resolve('raw'); return; }
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, w, h).data;
          const bg = [d[0], d[1], d[2], d[3]];
          let x0 = w, y0 = h, x1 = -1, y1 = -1;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              if (Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]), Math.abs(d[i + 3] - bg[3])) > 40) {
                if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
              }
            }
          }
          if (x1 < 0) { resolve('raw'); return; }
          const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.04);
          x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
          const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
          const out = document.createElement('canvas');
          out.width = cw; out.height = ch;
          out.getContext('2d')?.drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch);
          resolve({ src: out.toDataURL('image/png'), ratio: cw / ch });
        } catch { resolve('raw'); }
      };
      img.src = url;
    });
    trimmed.set(url, p);
  }
  return p;
}

function Logo({ url, brand, height = 48, maxWidth = 180 }: { url: string | null; brand: string; height?: number; maxWidth?: number }) {
  const [got, setGot] = useState<{ url: string; t: Trim } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    trimLogo(url).then((t) => { if (live) setGot({ url, t }); });
    return () => { live = false; };
  }, [url]);
  const t = got && got.url === url ? got.t : null;
  if (!url || t === 'broken') {
    return <span className="truncate px-2 text-[20px] font-extrabold uppercase tracking-[0.08em] text-slate-800">{brand}</span>;
  }
  if (!t) return <span className="block" style={{ height }} role="img" aria-label={brand} />;
  if (t === 'raw') return <img src={url} alt={brand} style={{ height, maxWidth }} className="object-contain mix-blend-multiply" />;
  // a long logo is held to the width, a tall one to the height
  const h = Math.min(height, maxWidth / t.ratio);
  return <img src={t.src} alt={brand} style={{ height: Math.round(h), width: Math.round(h * t.ratio) }} className="mix-blend-multiply" />;
}

/* ------------------------------------------------------------------ cards */

type SortKey = 'action' | 'sales' | 'stock' | 'cover' | 'running' | 'dead' | 'oversold' | 'name';
type SortDir = 'desc' | 'asc';
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'action', label: 'Action needed' },
  { key: 'sales', label: 'Sales 30d' },
  { key: 'stock', label: 'Stock' },
  { key: 'cover', label: 'Cover' },
  { key: 'running', label: 'Running out' },
  { key: 'dead', label: 'Not selling' },
  { key: 'oversold', label: 'Oversold' },
  { key: 'name', label: 'Name' },
];
const SORT_STORE = 'tk:brands-sort-v2';

/** The figure a brand is sorted by; a brand with no cover (no sales) has endless cover. */
function sortValue(c: BrandCard, k: SortKey): number {
  switch (k) {
    case 'sales': return n(c.kd30);
    case 'stock': return n(c.stock_kd);
    case 'cover': return c.cover_weeks == null ? Number.POSITIVE_INFINITY : n(c.cover_weeks);
    case 'running': return n(c.running_out);
    case 'dead': return n(c.dead_kd);
    case 'oversold': return n(c.oversold_pcs);
    default: return 0;
  }
}

function readSort(): { key: SortKey; dir: SortDir } {
  try {
    const v = JSON.parse(localStorage.getItem(SORT_STORE) ?? 'null') as { key?: string; dir?: string } | null;
    if (v && SORTS.some((s) => s.key === v.key) && (v.dir === 'asc' || v.dir === 'desc')) return { key: v.key as SortKey, dir: v.dir };
  } catch { /* private window or bad value: use the default */ }
  return { key: 'action', dir: 'desc' };
}

const TEXT_TONE: Record<BoardTone, string> = {
  green: 'text-[#0e8a4f]', red: 'text-[#d92d20]', amber: 'text-[#b26b00]', blue: 'text-[#1d4fb0]', teal: 'text-[#0b6b63]', grey: 'text-slate-500',
};

const GROUP_STYLE: Record<BrandGroup, { dot: string; chip: string; on: string }> = {
  order: { dot: 'bg-[#d92d20]', chip: 'text-[#b42318]', on: 'bg-[#fde8e6] border-[#f3b4ad] text-[#b42318]' },
  slow: { dot: 'bg-[#d08700]', chip: 'text-[#8a5300]', on: 'bg-[#fff1d1] border-[#f0cf86] text-[#7a4b00]' },
  overlooked: { dot: 'bg-[#6941c6]', chip: 'text-[#5b34b0]', on: 'bg-[#efe9fd] border-[#c9b8f3] text-[#4a2a96]' },
  good: { dot: 'bg-[#12a150]', chip: 'text-[#0b6b3a]', on: 'bg-[#dff5e8] border-[#9fdcb8] text-[#0b5e36]' },
};
const LINE_TONE: Record<ActionLine['tone'], string> = {
  red: 'text-[#b42318]', amber: 'text-[#8a5300]', violet: 'text-[#5b34b0]', green: 'text-[#0b6b3a]', grey: 'text-slate-500',
};
const groupOf = (c: BrandCard): BrandGroup => c.grp ?? 'good';

/** One brand as a row: what to do first, then the plain facts behind it. */
function BrandRow({ c, onOpen, showGroup }: { c: BrandCard; onOpen: (brand: string) => void; showGroup: boolean }) {
  const t = trend(n(c.kd30), n(c.kd_prev30));
  const [first, ...more] = brandActions(c);
  const g = groupOf(c);
  const cover = c.cover_weeks == null ? null : n(c.cover_weeks);
  return (
    <li className="border-b border-slate-100 last:border-0">
      <button type="button" onClick={() => onOpen(c.brand)} aria-label={`${c.brand}: ${first.text}. Open`}
        className="grid min-h-[64px] w-full grid-cols-[76px_minmax(0,1fr)] items-center gap-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900">
        <span className="flex h-10 w-[76px] items-center justify-center overflow-hidden [&>span]:!whitespace-normal [&>span]:!px-0 [&>span]:text-center [&>span]:!text-[12px] [&>span]:leading-tight">
          <Logo url={c.logo_url} brand={c.brand} height={34} maxWidth={76} />
        </span>
        <span className="flex min-w-0 flex-col gap-[3px] leading-tight">
          <span className={`flex items-start gap-1.5 text-[14px] font-bold ${LINE_TONE[first.tone]}`}>
            {showGroup && <span aria-hidden className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${GROUP_STYLE[g].dot}`} />}
            <span>{first.text}</span>
          </span>
          {more.map((l) => <span key={l.text} className={`text-[12.5px] font-semibold ${LINE_TONE[l.tone]}`}>{l.text}</span>)}
          <span className="text-[12.5px] text-slate-600 tabular-nums">
            <b className="text-slate-900">{pcs(n(c.stock_pcs))}</b> in stock
            {cover != null && n(c.stock_pcs) > 0 && <> · {weeksLeft(cover)} of stock</>}
            {n(c.on_order_pcs) > 0 && <> · <b className="text-slate-900">{pcs(n(c.on_order_pcs))}</b> on order</>}
          </span>
          <span className="text-[12.5px] text-slate-600 tabular-nums">
            <b className="text-slate-900">{pcs(n(c.sold30))}</b> sold in 30 days · {short(n(c.kd30))} KD
            {t && <b className={`ml-1 ${TEXT_TONE[t.tone]}`}>{t.text}</b>}
          </span>
        </span>
      </button>
    </li>
  );
}

function Meanings() {
  return (
    <details className="rounded-2xl border border-slate-200/80 bg-white px-4 py-2 text-[13px] text-slate-600 shadow-sm">
      <summary className="min-h-[36px] cursor-pointer py-1.5 font-semibold text-slate-800">What do these mean?</summary>
      <ul className="flex flex-col gap-1.5 pb-2 pl-1">
        <li><b className="text-[#b42318]">Order now</b>: a model that sold 3 or more in 30 days has 2 or fewer left and nothing on order, or the brand's stock (with what is on order) lasts under 8 weeks.</li>
        <li><b className="text-[#8a5300]">Slow, stop buying</b>: 40% or more of the stock's value had no sale in 90 days, or the stock lasts over 26 weeks at the current pace, or nothing sold in 30 days.</li>
        <li><b className="text-[#5b34b0]">Overlooked</b>: there is stock and not one sale in 90 days.</li>
        <li><b className="text-[#0b6b3a]">Good</b>: none of the above.</li>
        <li><b>New</b>: pieces that arrived in the last 60 days are never called slow or overlooked.</li>
        <li><b>Consignment</b>: when most of a brand is consignment, the advice is to return pieces to the supplier.</li>
        <li><b>Sold in 30 days</b>: pieces and their KD in the last 30 days; ▲/▼ compares the KD with the 30 days before ("▲ from 115 KD" when it was very small).</li>
        <li><b>Weeks of stock</b>: how long today's stock lasts at the last 30 days' pace.</li>
        <li><b>On order</b>: pieces on open purchase orders not yet received; they count before anything is called running out.</li>
        <li><b>Check the count</b>: more pieces were sold than the system had in stock; count them on the shelf.</li>
      </ul>
    </details>
  );
}

export function BrandCards({ onOpen }: { onOpen: (brand: string) => void }) {
  const { value, at, error, loading, retry } = useBrandStock<Board>(null);
  const [sort, setSortState] = useState(readSort);
  const [only, setOnly] = useState<BrandGroup | null>(null);
  const setSort = (next: { key: SortKey; dir: SortDir }) => {
    setSortState(next);
    try { localStorage.setItem(SORT_STORE, JSON.stringify(next)); } catch { /* not kept: fine */ }
  };
  const all = useMemo(() => value?.cards ?? [], [value]);
  const counts = useMemo(() => {
    const m: Record<BrandGroup, number> = { order: 0, slow: 0, overlooked: 0, good: 0 };
    for (const c of all) m[groupOf(c)] += 1;
    return m;
  }, [all]);
  const cards = useMemo(() => {
    const list = all.filter((c) => !only || groupOf(c) === only);
    const sign = sort.dir === 'asc' ? 1 : -1;
    if (sort.key === 'action') list.sort((a, b) => atStake(b) - atStake(a) || a.brand.localeCompare(b.brand));
    else if (sort.key === 'name') list.sort((a, b) => sign * a.brand.localeCompare(b.brand));
    else list.sort((a, b) => {
      const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
      return (x === y ? 0 : x < y ? -sign : sign) || n(b.kd30) - n(a.kd30) || a.brand.localeCompare(b.brand);
    });
    return list;
  }, [all, sort, only]);

  if (!value) {
    return (
      <BoardCard id="brands" label="Brands" busy={loading}>
        {error ? <Failed error={error} busy={loading} onRetry={retry} /> : <Skeleton rows={4} />}
      </BoardCard>
    );
  }
  const byAction = sort.key === 'action';
  const dirLabel = sort.key === 'name' ? (sort.dir === 'asc' ? 'A → Z' : 'Z → A') : (sort.dir === 'desc' ? 'High → low' : 'Low → high');
  const list = (rows: BrandCard[], showGroup: boolean) => (
    <ul className="grid grid-cols-1 rounded-[20px] border border-slate-200/80 bg-white px-3 shadow-sm lg:grid-cols-2 lg:gap-x-6">
      {rows.map((c) => <BrandRow key={c.brand} c={c} onOpen={onOpen} showGroup={showGroup} />)}
    </ul>
  );
  return (
    <section aria-label="Brands" className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="group" aria-label="Show brands that need">
        {GROUPS.map((g) => {
          const on = only === g.key;
          return (
            <button key={g.key} type="button" aria-pressed={on} onClick={() => setOnly(on ? null : g.key)}
              className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 text-left text-[13px] font-semibold ${on ? GROUP_STYLE[g.key].on : 'border-slate-200 bg-white text-slate-700'}`}>
              <span className="flex items-center gap-1.5"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${GROUP_STYLE[g.key].dot}`} />{g.label}</span>
              <b className="text-[17px] tabular-nums">{counts[g.key]}</b>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-semibold text-slate-500 sm:flex-none">
          Sort
          <select id="brands-sort" value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, dir: e.target.value === 'name' ? 'asc' : sort.dir })}
            className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-[16px] font-semibold text-slate-900 sm:max-w-[220px] sm:flex-none">
            {SORTS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </label>
        {!byAction && (
          <button type="button" onClick={() => setSort({ ...sort, dir: sort.dir === 'desc' ? 'asc' : 'desc' })}
            aria-label={`Order: ${dirLabel}. Tap to reverse`}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-semibold text-slate-800 hover:bg-slate-50">
            <span aria-hidden className="text-[16px] leading-none">{sort.dir === 'desc' ? '↓' : '↑'}</span>{dirLabel}
          </button>
        )}
      </div>
      {(value.shops_only || (error && at)) && (
        <div className="flex flex-wrap items-center gap-2">
          {value.shops_only && <Pill tone="blue">Shops only</Pill>}
          {error && at && <AsOf at={hhmm(at)} busy={loading} onRetry={retry} error={error} />}
        </div>
      )}
      {cards.length === 0
        ? <BoardCard id="brands-none" label="Brands"><p className="mt-2 text-[15px] text-slate-500">{only ? 'No brands here' : 'No stock or sales'}</p></BoardCard>
        : byAction
          ? GROUPS.filter((g) => cards.some((c) => groupOf(c) === g.key)).map((g) => {
              const rows = cards.filter((c) => groupOf(c) === g.key);
              return (
                <div key={g.key} className="flex flex-col gap-1.5">
                  <h3 className="flex items-baseline gap-2 px-1 pt-1 text-[15px] font-bold">
                    <span className={GROUP_STYLE[g.key].chip}>{g.label}</span>
                    <span className="tabular-nums text-slate-400">{rows.length}</span>
                    <span className="text-[12.5px] font-normal text-slate-500">{g.hint}</span>
                  </h3>
                  {list(rows, false)}
                </div>
              );
            })
          : list(cards, true)}
      <Meanings />
    </section>
  );
}

/* ----------------------------------------------------------- brand detail */

const VERDICT: Record<ReorderRow['verdict'], { label: string; tone: BoardTone }> = {
  now: { label: 'Order now', tone: 'red' },
  soon: { label: 'Soon', tone: 'amber' },
  enough: { label: 'Enough', tone: 'green' },
  wait: { label: 'Wait', tone: 'grey' },
};

function Figure({ value, label, tone }: { value: string; label: string; tone?: BoardTone }) {
  return (
    <div className="flex flex-col items-center">
      <span className={`text-[22px] font-extrabold tabular-nums ${tone === 'green' ? 'text-[#0e8a4f]' : tone === 'red' ? 'text-[#d92d20]' : tone === 'amber' ? 'text-[#b26b00]' : ''}`}>{value}</span>
      <span className="text-[12px] text-slate-500">{label}</span>
    </div>
  );
}

function SmallTile({ label, big, sub, tone = 'white' }: { label: string; big: string; sub: ReactNode; tone?: 'white' | BoardTone }) {
  const cls = tone === 'white' ? 'bg-white text-slate-900 border border-slate-200/80' : TILE[tone];
  return (
    <div className={`flex min-w-0 flex-col rounded-[16px] p-3 shadow-sm ${cls}`}>
      <span className={`text-[12px] font-bold uppercase tracking-[0.04em] ${tone === 'white' ? 'text-slate-500' : ''}`}>{label}</span>
      <span className="text-[22px] font-extrabold tabular-nums">{big}</span>
      <span className={`text-[13px] tabular-nums ${tone === 'white' ? 'text-slate-500' : ''}`}>{sub}</span>
    </div>
  );
}

function Overview({ d }: { d: BrandDetail }) {
  const card = d.cards[0];
  const cover = coverTone(card?.cover_weeks == null ? null : n(card.cover_weeks));
  const ch = d.channels;
  const parts = [
    ...(d.shops_only ? [] : [{ key: 'online', label: 'Online + WA', v: n(ch.online), color: HEX.blue }]),
    { key: 'avenues', label: 'Avenues', v: n(ch.avenues), color: HEX.green },
    { key: 'tg', label: 'Time Gallery', v: n(ch.time_gallery), color: '#b26b00' },
    ...(n(ch.other) !== 0 ? [{ key: 'other', label: 'Other', v: n(ch.other), color: HEX.grey }] : []),
  ];
  const chTotal = parts.reduce((s, p) => s + Math.max(p.v, 0), 0);
  const topMax = Math.max(1, ...d.top90.map((t) => n(t.sold90)));
  const oldPo = d.on_order.oldest && n(d.on_order.old_pcs) > 0;
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <BoardCard id="brand-out" label={`Running out · ${d.running_out.length}`}
        lead={<span className="h-2.5 w-2.5 rounded-full" style={{ background: d.running_out.length ? HEX.red : HEX.grey }} aria-hidden />}>
        {d.running_out.length === 0
          ? <p className="mt-2 text-[15px] font-semibold text-slate-500">None</p>
          : (
            <ul className="mt-1">
              {d.running_out.map((o) => (
                <li key={o.product_id} className="grid min-h-[44px] grid-cols-[minmax(0,1fr)_auto_64px] items-center gap-2 border-b border-slate-100 last:border-0">
                  <span className="py-1.5 text-[15px] font-semibold leading-tight">{modelName(o.name, d.brand)}{o.sku ? <span className="font-normal text-slate-400"> · {o.sku}</span> : null}</span>
                  <span className="text-right text-[13px] text-slate-500 tabular-nums">{pcs(n(o.sold30))} sold</span>
                  <Pill tone={n(o.stock) < 0 ? 'red' : 'amber'}>{signed(n(o.stock))}</Pill>
                </li>
              ))}
            </ul>
          )}
        {d.running_out.some((o) => n(o.stock) < 0) && <p className="mt-1.5 text-[12px] text-slate-500">− = sold, not received</p>}
      </BoardCard>

      <BoardCard id="brand-where" label="Where it sells · 30d">
        {chTotal === 0
          ? <p className="mt-2 text-[15px] font-semibold text-slate-500">No sales</p>
          : (
            <>
              <div className="mt-2.5 flex h-3.5 gap-[3px]" aria-hidden>
                {parts.filter((p) => p.v > 0).map((p) => <span key={p.key} className="block rounded" style={{ flex: `${p.v} 1 0`, background: p.color }} />)}
              </div>
              <div className="mt-2.5 grid gap-1.5 text-[13px]" style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}>
                {parts.map((p) => (
                  <span key={p.key}><b className="text-[17px] tabular-nums" style={{ color: p.color }}>{pcs(p.v)}</b><br />{p.label}</span>
                ))}
              </div>
            </>
          )}
        {d.shops_only && <p className="mt-2"><Pill tone="blue">Shops only</Pill></p>}
      </BoardCard>

      <BoardCard id="brand-top" label="Top · 90 days">
        {d.top90.length === 0
          ? <p className="mt-2 text-[15px] font-semibold text-slate-500">No sales</p>
          : (
            <ul className="mt-1">
              {d.top90.map((t) => (
                <li key={t.product_id} className="grid min-h-[40px] grid-cols-[minmax(0,1fr)_96px_40px] items-center gap-2">
                  <span className="py-1 text-[15px] font-semibold leading-tight">{modelName(t.name, d.brand)}{t.sku ? <span className="font-normal text-slate-400"> · {t.sku}</span> : null}</span>
                  <span className="relative block h-2 rounded-full bg-[#edf1f5]" aria-hidden>
                    <span className="absolute inset-y-0 left-0 block rounded-full bg-slate-900" style={{ width: `${Math.round((n(t.sold90) / topMax) * 100)}%` }} />
                  </span>
                  <span className="text-right text-[14px] font-extrabold tabular-nums">{pcs(n(t.sold90))}</span>
                </li>
              ))}
            </ul>
          )}
      </BoardCard>

      <div className="grid grid-cols-2 gap-2 self-start">
        <SmallTile label="On order" big={pcs(n(d.on_order.pcs))}
          tone={oldPo ? 'amber' : 'white'}
          sub={n(d.on_order.pos) === 0 ? 'no open POs'
            : <>pcs · {n(d.on_order.pos)} {n(d.on_order.pos) === 1 ? 'PO' : 'POs'}{d.on_order.oldest && <><br />oldest {dayMonth(d.on_order.oldest)}</>}</>} />
        <SmallTile label="Stock" big={pcs(n(card?.stock_pcs))} sub={`pcs · ${short(n(card?.stock_kd))} KD`} />
        <SmallTile label="Not selling" big={pcs(n(card?.dead_pcs))} sub={`pcs · ${short(n(card?.dead_kd))} KD`} tone={n(card?.dead_pcs) > 0 ? 'amber' : 'white'} />
        <SmallTile label="Lost sales" big={pcs(n(d.lost90))} sub="90 days" />
        <SmallTile label="Cover" big={coverText(card?.cover_weeks == null ? null : n(card.cover_weeks))} sub={cover.label} tone={cover.tone} />
        {n(card?.oversold_pcs) > 0 && <SmallTile label="Oversold" big={pcs(n(card?.oversold_pcs))} sub={`pcs · ${n(card?.oversold_models)} models`} tone="red" />}
      </div>
    </div>
  );
}

function Photo({ url, name }: { url: string | null; name: string }) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-[#f6f7f9] text-slate-300" aria-label="No photo" role="img">
        <Watch size={28} strokeWidth={1.75} aria-hidden />
      </span>
    );
  }
  return <img src={url} alt={name} loading="lazy" onError={() => setBroken(true)} className="h-16 w-16 shrink-0 rounded-xl bg-[#f6f7f9] object-contain" />;
}

function weeksText(r: ReorderRow): string {
  if (r.verdict === 'wait') return 'no sale 30d';
  if (n(r.stock) < 0 && n(r.stock) + n(r.on_order) <= 0) return 'oversold';
  if (r.weeks_left == null) return '—';
  const w = n(r.weeks_left);
  return w < 1 ? '<1 wk left' : w > 52 ? '52+ wk left' : `${Math.floor(w)} wk left`;
}

const PLAN_NOTE: Record<PlanLine['status'], { text: (l: PlanLine) => string; cls: string }> = {
  in: { text: () => 'in budget', cls: 'text-[#0b5e36]' },
  part: { text: (l) => `+${pcs(n(l.qty_over))} over budget`, cls: 'text-[#b42318]' },
  over: { text: (l) => `+${pcs(n(l.qty_over))} over budget`, cls: 'text-[#b42318]' },
  slow: { text: () => 'slow seller', cls: 'text-slate-500' },
  consignment: { text: () => 'consignment', cls: 'text-[#1d4fb0]' },
  no_cost: { text: (l) => `+${pcs(n(l.qty_over))} no cost`, cls: 'text-[#b42318]' },
  outside: { text: () => 'outside budget', cls: 'text-[#1d4fb0]' },
};

function ReorderLine({ r, brand, plan }: { r: ReorderRow; brand: string; plan?: PlanLine }) {
  const v = VERDICT[r.verdict];
  const name = modelName(r.name, brand);
  const qty = plan ? n(plan.qty_in) : n(r.qty);
  const note = plan ? PLAN_NOTE[plan.status] : null;
  return (
    <li className="grid grid-cols-[64px_minmax(0,1fr)_96px] items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
      <Photo url={r.image_url} name={name} />
      <div className="flex min-w-0 flex-col gap-[3px]">
        <span className="text-[15px] font-semibold leading-tight">{name}{r.sku ? <span className="font-normal text-slate-400"> · {r.sku}</span> : null}</span>
        <span className="text-[12.5px] text-slate-600 tabular-nums">
          Sold <b>{pcs(n(r.sold30))}</b> · Stock <b className={n(r.stock) < 0 ? 'text-[#b42318]' : ''}>{signed(n(r.stock))}</b>
          {n(r.on_order) > 0 && <> · On order <b>{pcs(n(r.on_order))}</b></>} · {weeksText(r)}
        </span>
        {plan && (
          <span className="flex items-center gap-1.5 text-[12px] text-slate-500 tabular-nums">
            <MeterBars m={plan.meter} />
            <span>{METER[plan.meter].label} demand{plan.per_piece != null && plan.meter !== 'slow' ? ` · ${pcs(Math.max(n(plan.per_piece), 1))} d/pc` : ''}
              {plan.unit_cost != null && plan.status !== 'slow' && <> · {pcs(n(plan.unit_cost))} KD each</>}</span>
          </span>
        )}
      </div>
      <div className="flex flex-col items-center gap-[3px] text-center">
        <Pill tone={v.tone} className="w-full !px-1 !text-[12px]">{v.label}</Pill>
        <span className="text-[18px] font-extrabold tabular-nums">{qty ? `+${pcs(qty)}` : plan ? '0' : '—'}</span>
        {note && <span className={`text-[11px] font-semibold leading-tight ${note.cls}`}>{note.text(plan!)}</span>}
        {plan && (plan.status === 'over' || plan.status === 'part' || plan.status === 'no_cost') && <span className="text-[10.5px] leading-tight text-slate-500">needs an owner's OK</span>}
      </div>
    </li>
  );
}

function LeadTime({ d, onSaved }: { d: BrandDetail; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [weeks, setWeeks] = useState(String(d.lead_weeks));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const w = Math.round(Number(weeks));
    if (!Number.isFinite(w) || w < 1 || w > 52) { setErr('1–52'); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.from('brand_lead_times').upsert({ brand: d.brand, weeks: w, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) { setErr("Didn't save"); return; }
    setEditing(false); onSaved();
  };
  if (!editing) {
    return (
      <div className="flex min-h-[44px] items-center gap-2 px-1 text-[14px] text-slate-600">
        <span>Lead time <b className="text-slate-900 tabular-nums">{d.lead_weeks} wk</b>{!d.lead_set && <span className="text-slate-400"> · default</span>}</span>
        {d.can_edit_lead && (
          <button type="button" onClick={() => { setWeeks(String(d.lead_weeks)); setEditing(true); }} aria-label="Change lead time"
            className="ml-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-semibold text-slate-700 hover:bg-slate-50">
            <Pencil size={14} aria-hidden /> Edit
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex min-h-[44px] flex-wrap items-center gap-2 px-1 text-[14px]">
      <label className="flex items-center gap-2">Lead time
        <input type="number" inputMode="numeric" min={1} max={52} value={weeks} onChange={(e) => setWeeks(e.target.value)}
          className="h-11 w-20 rounded-xl border border-slate-300 px-3 text-[16px] tabular-nums" /> wk
      </label>
      {err && <span className="font-bold text-[#b42318]">{err}</span>}
      <div className="ml-auto flex gap-2">
        <button type="button" onClick={() => setEditing(false)} className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 font-semibold text-slate-700">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="min-h-[44px] rounded-xl bg-slate-900 px-4 font-semibold text-white disabled:opacity-60">Save</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------- sold-out demand */

type DemandMeter = 'strong' | 'medium' | 'slow' | 'unknown';
interface DemandRow {
  product_id: string; name: string; sku: string | null; image_url: string | null; photo_similar: boolean;
  stock: number; on_order: number; sold90: number;
  arrived: string | null; approx: boolean | null; pcs: number | null; last_sale: string | null;
  days: number | null; per_piece: number | null; presold: boolean; meter: DemandMeter;
}
interface Demand { brand: string; today: string; shops_only: boolean; items: DemandRow[] }

const METER: Record<DemandMeter, { label: string; tone: BoardTone; bars: number; color: string }> = {
  strong: { label: 'Strong', tone: 'green', bars: 3, color: 'bg-[#1f9d55]' },
  medium: { label: 'Medium', tone: 'amber', bars: 2, color: 'bg-[#e8a317]' },
  slow: { label: 'Slow', tone: 'red', bars: 1, color: 'bg-[#d64545]' },
  unknown: { label: 'No delivery', tone: 'grey', bars: 0, color: 'bg-slate-300' },
};

function MeterBars({ m }: { m: DemandMeter }) {
  const v = METER[m];
  return (
    <span className="flex items-end gap-[3px]" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className={`w-[9px] rounded-[3px] ${i < v.bars ? v.color : 'bg-slate-200'}`} style={{ height: 8 + i * 6 }} />
      ))}
    </span>
  );
}

/** "3 pcs in ~200 days", "Sold before it came", or why there is no answer. */
function stayedText(r: DemandRow): string {
  if (!r.arrived || r.pcs == null) return 'No delivery on record';
  const p = `${pcs(n(r.pcs))} ${n(r.pcs) === 1 ? 'pc' : 'pcs'}`;
  if (r.presold) return `${p} · sold before it came`;
  const d = n(r.days);
  return `${p} in ${r.approx ? '~' : ''}${pcs(d)} ${d === 1 ? 'day' : 'days'}`;
}

function DemandLine({ r, brand }: { r: DemandRow; brand: string }) {
  const v = METER[r.meter];
  const name = modelName(r.name, brand);
  return (
    <li className="grid grid-cols-[64px_minmax(0,1fr)_88px] items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
      <Photo url={r.image_url} name={r.photo_similar ? `${name} (similar model)` : name} />
      <div className="flex min-w-0 flex-col gap-[3px]">
        <span className="text-[15px] font-semibold leading-tight">{name}{r.sku ? <span className="font-normal text-slate-400"> · {r.sku}</span> : null}</span>
        <span className="text-[12.5px] text-slate-600 tabular-nums">
          <b className="text-slate-900">{stayedText(r)}</b>
          {r.arrived && <> · came {r.approx ? '~' : ''}{dayMonth(r.arrived)}</>}
          {r.last_sale && <> · last sold {dayMonth(r.last_sale)}</>}
        </span>
        <span className="text-[12.5px] text-slate-600 tabular-nums">
          Sold 90d <b className="text-slate-900">{pcs(n(r.sold90))}</b>
          {n(r.on_order) > 0 && <> · On order <b className="text-slate-900">{pcs(n(r.on_order))}</b></>}
          {r.photo_similar && <span className="text-slate-400"> · similar photo</span>}
        </span>
      </div>
      <div className="flex flex-col items-center gap-1.5 text-center">
        <MeterBars m={r.meter} />
        <Pill tone={v.tone} className="w-full !px-1 !text-[12px]">{v.label}</Pill>
        {r.per_piece != null && !r.presold && <span className="text-[11.5px] leading-none text-slate-500 tabular-nums">{r.approx ? '~' : ''}{pcs(Math.max(n(r.per_piece), 1))} d/pc</span>}
      </div>
    </li>
  );
}

/** Watches of the brand that ran out: how long the last delivery lasted, and how easy they are to sell. */
function SoldOutDemand({ brand }: { brand: string }) {
  const { value: d, error, loading, retry } = useBrandStock<Demand>(brand, 'sold_out_demand');
  const [all, setAll] = useState(false);
  const items = d?.items ?? [];
  const shown = all ? items : items.slice(0, 8);
  const count = (m: DemandMeter) => items.filter((r) => r.meter === m).length;
  return (
    <section aria-label="Sold out" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-1">
        <h2 className="text-[16px] font-bold">Sold out · how fast they went</h2>
        {items.length > 0 && (
          <span className="flex gap-1.5">
            {(['strong', 'medium', 'slow'] as const).filter((m) => count(m) > 0).map((m) => (
              <Pill key={m} tone={METER[m].tone} className="!text-[12px]">{count(m)} {METER[m].label.toLowerCase()}</Pill>
            ))}
          </span>
        )}
      </div>
      <p className="px-1 text-[12.5px] text-slate-500">Days from the last delivery to its last sale, per piece. Up to 7 days a piece is strong, up to 30 medium, more is slow. ~ means the delivery date is approximate.</p>
      <div className="rounded-[20px] border border-slate-200/80 bg-white px-3 shadow-sm">
        {!d ? (
          error ? <Failed error={error} busy={loading} onRetry={retry} /> : <div className="py-3"><Skeleton rows={3} /></div>
        ) : items.length === 0 ? (
          <p className="py-4 text-[15px] font-semibold text-slate-500">Nothing sold out that sold in the last year</p>
        ) : (
          <>
            <ul>{shown.map((r) => <DemandLine key={r.product_id} r={r} brand={brand} />)}</ul>
            {items.length > 8 && (
              <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all}
                className="flex min-h-[48px] w-full items-center justify-center border-t border-slate-100 text-[14px] font-semibold text-slate-600">
                {all ? 'Show fewer' : `Show all ${pcs(items.length)}`}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/* ----------------------------------------------------------- buying plan */

interface PlanLine {
  product_id: string; brand: string; need: number; meter: DemandMeter; per_piece: number | null;
  status: 'in' | 'part' | 'over' | 'slow' | 'consignment' | 'no_cost' | 'outside'; why: 'brand' | 'budget' | null;
  qty_in: number; qty_over: number; unit_cost: number | null;
}
interface Plan {
  hidden?: boolean; month: string; is_owner: boolean; cap_pct: number;
  provisional?: boolean; budget_source?: 'quarter' | 'monthly_x3'; half_alert?: boolean | null; mid?: string;
  budget: number | null; cap_kd: number | null; used: number | null; left: number | null; planned: number | null; over_kd: number | null;
  stock_cost: number | null; stock_goal: number | null;
  brand_used: number | null; brand_planned: number | null; brand_over: number | null;
  brand_outside?: boolean; outside_kd?: number | null; brand_outside_kd?: number | null; outside_brands?: string[];
  lines: PlanLine[];
}

/** "Q1 2027" for the first day of a quarter (yyyy-mm-dd). */
const quarterName = (iso: string) => `Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1} ${iso.slice(0, 4)}`;
function firstOfQuarter(today: string, add: number): string {
  const y = Number(today.slice(0, 4)), m = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + add * 3;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

function usePlan(brand: string, month: string) {
  const [state, setState] = useState<{ key: string; plan: Plan | null; error: string | null }>({ key: '', plan: null, error: null });
  const [tick, setTick] = useState(0);
  const key = `${brand}|${month}|${tick}`;
  useEffect(() => {
    let live = true;
    supabase.rpc('reorder_plan', { p_month: month, p_brand: brand }).then(({ data, error }) => {
      if (live) setState({ key, plan: error ? null : (data as Plan), error: error ? error.message : null });
    });
    return () => { live = false; };
  }, [brand, month, key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { plan: state.key === key ? state.plan : null, error: state.key === key ? state.error : null, loading: state.key !== key, reload };
}

const kd = (v: number | null) => (v == null ? '—' : `${pcs(n(v))} KD`);

function BudgetEdit({ plan, onDone }: { plan: Plan; onDone: (saved: boolean) => void }) {
  const [budget, setBudget] = useState(String(n(plan.budget)));
  const [cap, setCap] = useState(String(n(plan.cap_pct)));
  const [goal, setGoal] = useState(String(n(plan.stock_goal)));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const b = Number(budget), c = Number(cap), g = Number(goal);
    if (!(b >= 0) || !(c > 0 && c <= 100) || !(g >= 0)) { setErr('Limit and goal 0 or more; brand limit 1–100%'); return; }
    setBusy(true); setErr(null);
    const now = new Date().toISOString();
    const [qr, sr] = await Promise.all([
      supabase.from('buying_budget_quarters')
        .upsert({ quarter_start: plan.month, kd: Math.round(b), provisional: false, updated_at: now }, { onConflict: 'quarter_start' }),
      supabase.from('buying_budget')
        .update({ brand_cap_pct: c, stock_goal_kd: Math.round(g), updated_at: now }).eq('id', true),
    ]);
    setBusy(false);
    if (qr.error || sr.error) { setErr("Didn't save"); return; }
    onDone(true);
  };
  const field = (id: string, label: string, v: string, set: (s: string) => void, unit: string) => (
    <label htmlFor={id} className="flex items-center justify-between gap-2 text-[14px]">
      <span>{label}</span>
      <span className="flex items-center gap-1.5">
        <input id={id} type="number" inputMode="numeric" value={v} onChange={(e) => set(e.target.value)}
          className="h-11 w-28 rounded-xl border border-slate-300 px-3 text-right text-[16px] tabular-nums text-slate-900" />
        <span className="w-6 text-slate-500">{unit}</span>
      </span>
    </label>
  );
  return (
    <div className="flex flex-col gap-2 border-t border-slate-100 pt-2">
      {field('budget-quarter', `${quarterName(plan.month)} limit at cost`, budget, setBudget, 'KD')}
      {field('budget-cap', 'Most one brand may take', cap, setCap, '%')}
      {field('budget-goal', 'Owned stock goal at cost', goal, setGoal, 'KD')}
      {err && <span className="text-[13px] font-bold text-[#b42318]">{err}</span>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone(false)} className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 font-semibold text-slate-700">Cancel</button>
        <button type="button" onClick={save} disabled={busy} className="min-h-[44px] rounded-xl bg-slate-900 px-4 font-semibold text-white disabled:opacity-60">Save</button>
      </div>
    </div>
  );
}

/** The month's buying budget: owners see the money, managers only which lines fit. */
function BudgetStrip({ brand, plan, error, loading, month, months, onMonth, onSaved }: {
  brand: string; plan: Plan | null; error: string | null; loading: boolean;
  month: string; months: string[]; onMonth: (m: string) => void; onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const tabs = (
    <div className="grid w-full grid-cols-2 rounded-xl bg-slate-100 p-0.5" role="tablist" aria-label="Budget quarter">
      {months.map((m, i) => (
        <button key={m} type="button" role="tab" aria-selected={month === m} onClick={() => onMonth(m)}
          className={`min-h-[40px] rounded-[10px] px-3 text-[13px] font-semibold ${month === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
          {i === 0 ? 'This quarter' : 'Next quarter'} · {quarterName(m).slice(0, 2)}
        </button>
      ))}
    </div>
  );
  if (!plan) {
    return (
      <section aria-label="Buying budget" className="flex flex-col gap-2 rounded-[20px] border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
        {tabs}
        {error ? <p className="text-[14px] font-semibold text-[#b42318]">Budget didn't load</p> : <Skeleton rows={2} />}
      </section>
    );
  }
  const inLines = plan.lines.filter((l) => l.status === 'in' || l.status === 'part');
  const overLines = plan.lines.filter((l) => l.status === 'over' || l.status === 'part' || l.status === 'no_cost');
  if (!plan.is_owner) {
    return (
      <section aria-label="Buying budget" className="flex flex-col gap-2 rounded-[20px] border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
        {tabs}
        {plan.brand_outside ? <p className="text-[14px] text-slate-700">{brand} is outside the {quarterName(plan.month)} buying budget: suggested quantities in full.</p> : <p className="text-[14px] text-slate-700">{quarterName(plan.month)} budget: <b>{inLines.length}</b> {inLines.length === 1 ? 'model fits' : 'models fit'}
          {overLines.length > 0 && <>, <b className="text-[#b42318]">{overLines.length}</b> over budget (owner's OK)</>}.</p>}
      </section>
    );
  }
  const budget = n(plan.budget), used = n(plan.used), planned = n(plan.planned);
  const left = n(plan.left);
  const scale = Math.max(budget, used + planned, 1);
  const goal = n(plan.stock_goal), stock = n(plan.stock_cost);
  const bTotal = n(plan.brand_used) + n(plan.brand_planned);
  return (
    <section aria-label="Buying budget" className={`flex flex-col gap-2.5 rounded-[20px] border border-slate-200/80 bg-white px-4 py-3 shadow-sm ${loading ? 'opacity-70' : ''}`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">{tabs}</div>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} aria-label="Change budget"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">
            <Pencil size={16} aria-hidden />
          </button>
        )}
      </div>
      <div className="flex flex-col">
        <span className={`text-[24px] font-extrabold leading-tight tabular-nums ${left < 0 ? 'text-[#b42318]' : 'text-slate-900'}`}>
          {left < 0 ? `${pcs(-left)} KD over` : `${pcs(left)} KD left`}
        </span>
        <span className="text-[13px] text-slate-500 tabular-nums">
          of the {quarterName(plan.month)} limit, {kd(budget)} at cost
          {plan.provisional && <b className="ml-1.5 rounded-md bg-[#fff4e0] px-1.5 py-0.5 text-[11.5px] font-semibold text-[#8a5300]">{plan.budget_source === 'monthly_x3' ? 'no quarter limit set · 3 × monthly' : 'provisional'}</b>}
        </span>
      </div>
      {plan.half_alert && (
        <p role="alert" className="rounded-xl bg-[#fdecea] px-3 py-2 text-[13px] font-semibold text-[#b42318]">
          Half the {quarterName(plan.month)} limit is already used, before the middle of the quarter.
        </p>
      )}
      <div className="relative flex h-3 overflow-hidden rounded-full bg-[#edf1f5]" aria-hidden>
        <span className="block h-full bg-slate-500" style={{ width: `${Math.min(used, scale) / scale * 100}%` }} />
        <span className="block h-full bg-[#1f9d55]" style={{ width: `${planned / scale * 100}%` }} />
        {used + planned < budget ? null : <span className="absolute inset-y-0 border-r-2 border-slate-900" style={{ left: `${budget / scale * 100}%` }} />}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-slate-600 tabular-nums">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-slate-500 align-middle" />Used {kd(used)}</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-[#1f9d55] align-middle" />Suggested {kd(planned)}</span>
        {n(plan.over_kd) > 0 && <span className="font-semibold text-[#b42318]">Over budget {kd(n(plan.over_kd))} · owner's OK</span>}
        {n(plan.outside_kd) > 0 && <span className="text-[#1d4fb0]">Outside budget ({(plan.outside_brands ?? []).map((b) => b.replace(/ - .*$/, '')).join(', ')}) {kd(n(plan.outside_kd))}</span>}
      </div>
      {plan.brand_outside ? (
        <p className="text-[12.5px] text-slate-600 tabular-nums">
          <b className="text-[#1d4fb0]">{brand} is outside the budget</b> · suggested {kd(plan.brand_outside_kd ?? 0)} at cost, not counted above
        </p>
      ) : (
        <p className="text-[12.5px] text-slate-600 tabular-nums">
          {brand}: <b className="text-slate-900">{pcs(bTotal)}</b> of {kd(plan.cap_kd)} ({n(plan.cap_pct)}% limit)
          {n(plan.brand_over) > 0 && <span className="font-semibold text-[#b42318]"> · {kd(plan.brand_over)} over</span>}
        </p>
      )}
      <p className="border-t border-slate-100 pt-2 text-[12.5px] text-slate-600 tabular-nums">
        Owned stock at cost <b className="text-slate-900">{kd(stock)}</b> · goal {kd(goal)}
        {stock > goal ? <b className="text-[#b26b00]"> · {pcs(stock - goal)} KD above</b> : <b className="text-[#0e8a4f]"> · {pcs(goal - stock)} KD under</b>}
      </p>
      {editing && <BudgetEdit plan={plan} onDone={(saved) => { setEditing(false); if (saved) onSaved(); }} />}
    </section>
  );
}

function Reorder({ d, onSaved }: { d: BrandDetail; onSaved: () => void }) {
  const [showWait, setShowWait] = useState(false);
  const months = useMemo(() => [firstOfQuarter(d.today, 0), firstOfQuarter(d.today, 1)], [d.today]);
  const [month, setMonth] = useState(months[0]);
  const showPlan = !d.shops_only;
  const { plan: rawPlan, error: planErr, loading: planLoading, reload } = usePlan(d.brand, month);
  const plan = showPlan && rawPlan && !rawPlan.hidden ? rawPlan : null;
  const byId = useMemo(() => new Map((plan?.lines ?? []).map((l) => [l.product_id, l])), [plan]);
  const active = d.reorder.filter((r) => r.verdict !== 'wait');
  const waiting = d.reorder.filter((r) => r.verdict === 'wait');
  const toOrder = plan
    ? d.reorder.filter((r) => n(byId.get(r.product_id)?.qty_in) > 0)
    : d.reorder.filter((r) => r.qty && (r.verdict === 'now' || r.verdict === 'soon'));
  const total = plan ? toOrder.reduce((s, r) => s + n(byId.get(r.product_id)?.qty_in), 0) : toOrder.reduce((s, r) => s + n(r.qty), 0);
  const overPcs = plan ? plan.lines.reduce((s, l) => s + n(l.qty_over), 0) : 0;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3">
      <div className="flex items-baseline justify-between rounded-2xl bg-slate-900 px-4 py-3 text-white">
        <span className="text-[14px] font-semibold">To order{plan ? <span className="block text-[12px] font-normal text-slate-300">{overPcs > 0 ? `+${pcs(overPcs)} pcs over budget` : 'within budget'}</span> : null}</span>
        <span className="text-[26px] font-extrabold tabular-nums">{pcs(total)} <span className="text-[14px] font-semibold text-slate-300">pcs · {toOrder.length} {toOrder.length === 1 ? 'model' : 'models'}</span></span>
      </div>
      {showPlan && (rawPlan == null || !rawPlan.hidden) && (
        <BudgetStrip brand={d.brand} plan={plan} error={planErr} loading={planLoading} month={month} months={months} onMonth={setMonth} onSaved={reload} />
      )}
      <LeadTime d={d} onSaved={onSaved} />
      {d.shops_only && <p><Pill tone="blue">Shops only</Pill></p>}
      <div className="rounded-[20px] border border-slate-200/80 bg-white px-3 shadow-sm">
        {active.length === 0 && waiting.length === 0 && <p className="py-4 text-[15px] font-semibold text-slate-500">No models</p>}
        <ul>{active.map((r) => <ReorderLine key={r.product_id} r={r} brand={d.brand} plan={byId.get(r.product_id)} />)}</ul>
        {waiting.length > 0 && (
          <>
            <button type="button" onClick={() => setShowWait((v) => !v)} aria-expanded={showWait}
              className={`flex min-h-[48px] w-full items-center justify-between text-[14px] font-semibold text-slate-600 ${active.length ? 'border-t border-slate-100' : ''}`}>
              <span><Pill tone="grey">Wait</Pill> <span className="ml-1 tabular-nums">{pcs(waiting.length)} models · {pcs(waiting.reduce((s, r) => s + Math.max(n(r.stock), 0), 0))} pcs</span></span>
              <span>{showWait ? 'Hide' : 'Show'}</span>
            </button>
            {showWait && <ul className="border-t border-slate-100">{waiting.map((r) => <ReorderLine key={r.product_id} r={r} brand={d.brand} plan={byId.get(r.product_id)} />)}</ul>}
          </>
        )}
      </div>
      <SoldOutDemand brand={d.brand} />
    </div>
  );
}

export function BrandPage({ brand, tab, onTab, onBack }: {
  brand: string; tab: 'overview' | 'reorder'; onTab: (t: 'overview' | 'reorder') => void; onBack: () => void;
}) {
  const { value: d, at, error, loading, retry } = useBrandStock<BrandDetail>(brand);
  const card = d?.cards[0];
  const t = card ? trend(n(card.kd30), n(card.kd_prev30)) : null;
  const cover = coverTone(card?.cover_weeks == null ? null : n(card.cover_weeks));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack}
          className="-ml-1 inline-flex min-h-[44px] items-center gap-1 rounded-xl px-1 text-[15px] font-semibold text-slate-600 hover:text-slate-900">
          <ChevronLeft size={20} strokeWidth={2.5} aria-hidden /> Brands
        </button>
        <div className="ml-auto flex items-center gap-2">
          {d && error && at && <AsOf at={hhmm(at)} busy={loading} onRetry={retry} error={error} />}
        </div>
      </div>

      {!d ? (
        <BoardCard id="brand" label={brand} busy={loading}>
          {error ? <Failed error={error} busy={loading} onRetry={retry} /> : <Skeleton rows={4} />}
        </BoardCard>
      ) : (
        <>
          <section aria-label={brand} className="flex flex-col gap-3 rounded-[20px] border border-slate-200/80 bg-white px-4 py-3.5 shadow-sm">
            <div className="flex h-14 items-center justify-center"><Logo url={card?.logo_url ?? null} brand={brand} height={54} maxWidth={240} /></div>
            {card ? (
              <div className="grid grid-cols-3 gap-2 text-center">
                <Figure value={pcs(n(card.sold30))} label="sold 30d" />
                <Figure value={short(n(card.kd30))} label={t ? `KD 30d · ${t.text}` : 'KD 30d'} />
                {d.is_owner && d.margin30 != null
                  ? <Figure value={`${Math.round(n(d.margin30))}%`} label="margin 30d" tone={n(d.margin30) >= 40 ? 'green' : n(d.margin30) >= 20 ? 'amber' : 'red'} />
                  : <Figure value={coverText(card.cover_weeks == null ? null : n(card.cover_weeks))} label="cover" tone={cover.tone} />}
              </div>
            ) : <p className="text-center text-[15px] font-semibold text-slate-500">No stock or sales</p>}
          </section>

          <div className="grid grid-cols-2 rounded-2xl bg-slate-200/70 p-1" role="tablist" aria-label="Brand view">
            {(['overview', 'reorder'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => onTab(k)}
                className={`min-h-[44px] rounded-xl text-[15px] font-semibold capitalize ${tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                {k}
              </button>
            ))}
          </div>

          {tab === 'overview' ? <Overview d={d} /> : <Reorder d={d} onSaved={retry} />}
        </>
      )}
      <p className="sr-only" aria-live="polite">{loading ? 'Loading' : ''}</p>
    </div>
  );
}
