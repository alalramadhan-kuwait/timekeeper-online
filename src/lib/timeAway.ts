/** Time away from the office: early leaves and days finished from home. */

/** What time_away_month() returns for one employee and month. */
export interface TimeAway {
  early_count: number;
  early_minutes: number;
  home_count: number;
  pending: number;
}

/** Minutes from one HH:MM to a later one; 0 or less when it is not later. */
export function minutesBetween(from: string, to: string): number {
  const m = (t: string) => {
    const [h, mm] = t.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(mm) ? h * 60 + mm : NaN;
  };
  const d = m(to) - m(from);
  return Number.isFinite(d) ? d : 0;
}

/** 90 → "1h 30m", 45 → "45m", 120 → "2h". */
export function awayLabel(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60), r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export const AWAY_KINDS = ['Early leave', 'Finish from home'] as const;
