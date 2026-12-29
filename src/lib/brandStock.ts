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
  if (pct > 300) return { text: `▲ was ${short(before)} KD`, tone: 'green' };
  if (Math.round(pct) === 0) return { text: '0%', tone: 'grey' };
  return pct > 0 ? { text: `▲ ${Math.round(pct)}%`, tone: 'green' } : { text: `▼ ${Math.round(-pct)}%`, tone: 'red' };
}

