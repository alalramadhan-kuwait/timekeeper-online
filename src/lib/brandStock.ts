/**
 * Pure helpers for the Stock page's brand cards and brand page (4.2.0).
 * The figures themselves come from brand_stock(); these only word and colour them.
 */
import type { BoardTone } from '../components/TodayBoard';

export const n = (v: unknown) => Number(v ?? 0);
export const pcs = (v: number) => Math.round(v).toLocaleString('en-US');
/** 35.6k, 750: the short money form used on Today. */
export const short = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(v)));
export const signed = (v: number) => (v < 0 ? `−${pcs(-v)}` : pcs(v));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuwait' });

/** "Dennison - Mini Bark Mesh Bracelet" under Dennison is "Mini Bark Mesh Bracelet". */
export function modelName(name: string, brand: string): string {
  const b = brand.toLowerCase();
  const s = name.trim();
  if (!s.toLowerCase().startsWith(b)) return s;
  const rest = s.slice(brand.length).replace(/^[\s\-–—:|]+/, '');
  return rest || s;
}

/** Cover: red under 4 weeks (order now), green 4–26, amber over 26 (too much). */
export function coverTone(weeks: number | null): { tone: BoardTone; label: string } {
  if (weeks == null) return { tone: 'grey', label: 'no sales' };
  if (weeks < 4) return { tone: 'red', label: 'order now' };
  if (weeks <= 26) return { tone: 'green', label: 'healthy' };
  return { tone: 'amber', label: 'too much' };
}
export const coverText = (weeks: number | null) => (weeks == null ? '—' : weeks < 1 ? '<1 wk' : `${Math.round(weeks)} wk`);

/** Sold KD against the 30 days before: ▲ green, ▼ red. */
export function trend(now: number, before: number): { text: string; tone: BoardTone } | null {
  if (before <= 0) return now > 0 ? { text: '▲ new', tone: 'green' } : null;
  const pct = ((now - before) / before) * 100;
  if (pct > 300) return { text: `▲ from ${short(before)} KD`, tone: 'green' };
  if (Math.round(pct) === 0) return { text: '0%', tone: 'grey' };
  return pct > 0 ? { text: `▲ ${Math.round(pct)}%`, tone: 'green' } : { text: `▼ ${Math.round(-pct)}%`, tone: 'red' };
}


/* ------------------------------------------------ Brands by action (4.11.0) */

export type BrandGroup = 'order' | 'slow' | 'overlooked' | 'good';

/** The brand fields the action wording reads (all from brand_stock()). */
export interface ActionFacts {
  grp?: BrandGroup; is_order?: boolean; is_slow?: boolean; is_overlooked?: boolean;
  stock_pcs: number; stock_kd: number; sold30: number; kd30: number;
  cover_all?: number | null; cover_old?: number | null;
  run_need?: number; run_on_order?: number;
  dead_old_pcs?: number; dead_old_kd?: number; new_pcs?: number; consign_pcs?: number;
  oversold_pcs: number; on_order_pcs: number;
}

export const GROUPS: { key: BrandGroup; label: string; hint: string }[] = [
  { key: 'order', label: 'Order now', hint: 'Selling out: order these' },
  { key: 'slow', label: 'Slow, stop buying', hint: 'Too much stock for what sells' },
  { key: 'overlooked', label: 'Overlooked', hint: 'Stock that nobody bought in 90 days' },
  { key: 'good', label: 'Good', hint: 'Nothing to do' },
];

const plural = (k: number, one: string, many = `${one}s`) => `${pcs(k)} ${k === 1 ? one : many}`;
export const weeksLeft = (w: number) => (w < 1 ? 'under a week' : plural(Math.round(w), 'week'));

export interface ActionLine { text: string; tone: 'red' | 'amber' | 'violet' | 'green' | 'grey' }

/** One plain line per thing to do, the urgent one first. */
export function brandActions(c: ActionFacts): ActionLine[] {
  const out: ActionLine[] = [];
  const stock = n(c.stock_pcs), newPcs = n(c.new_pcs), dead = n(c.dead_old_pcs);
  const consign = stock > 0 && n(c.consign_pcs) >= stock / 2;
  if (c.is_order) {
    const need = n(c.run_need), coming = n(c.run_on_order);
    if (need > 0) out.push({ text: `Order ${plural(need, 'model')} that ${need === 1 ? 'is' : 'are'} running out${coming > 0 ? ` (${pcs(coming)} more already on order)` : ''}`, tone: 'red' });
    else if (stock + n(c.on_order_pcs) <= 0) out.push({ text: `Sold ${pcs(n(c.sold30))} in 30 days and none left: order more`, tone: 'red' });
    else out.push({ text: `Only ${weeksLeft(n(c.cover_all))} of stock left${n(c.on_order_pcs) > 0 ? ', counting what is on order' : ''}: order more`, tone: 'red' });
  }
  if (c.is_overlooked) {
    const old = stock - newPcs;
    out.push({ text: consign ? `No sale in 90 days on ${plural(old, 'piece')}: return them to the supplier` : `No sale in 90 days on ${plural(old, 'piece')}: put them on display or discount them`, tone: 'violet' });
  } else if (c.is_slow) {
    if (consign) out.push({ text: dead > 0 ? `Return ${plural(dead, 'piece')} with no sale in 90 days to the supplier` : 'Selling slowly: ask the supplier to take some back', tone: 'amber' });
    else if (n(c.stock_kd) > 0 && n(c.dead_old_kd) >= 0.4 * n(c.stock_kd)) out.push({ text: `Stop buying: ${pcs(dead)} of ${plural(stock, 'piece')} had no sale in 90 days`, tone: 'amber' });
    else if (n(c.sold30) === 0) out.push({ text: 'Stop buying: no sale in the last 30 days', tone: 'amber' });
    else out.push({ text: `Stop buying: ${weeksLeft(n(c.cover_old))} of stock at the current pace`, tone: 'amber' });
  }
  if (out.length === 0) out.push({ text: newPcs > 0 && newPcs >= stock / 2 ? `Nothing to do: ${plural(newPcs, 'new piece')} from the last 60 days, give them time` : 'Nothing to do', tone: 'green' });
  if (n(c.oversold_pcs) > 0) out.push({ text: `Check the count: ${pcs(n(c.oversold_pcs))} sold beyond system stock`, tone: 'grey' });
  return out;
}

/** What is at stake, for ordering inside a group: sales for order and good, the stuck stock for the others. */
export function atStake(c: ActionFacts): number {
  const g = c.grp ?? 'good';
  if (g === 'order' || g === 'good') return n(c.kd30);
  return n(c.dead_old_kd) || n(c.stock_kd);
}
