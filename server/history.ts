import type { ReadingBounds } from "./storage";

export interface HistoryWindow {
  start: Date;
  end: Date;
}

export const HOURLY_HISTORY_MONTHS = 18;
export const HOURLY_HISTORY_OVERLAP_HOURS = 48;

export function getHourlyHistoryCutoff(now = new Date()): Date {
  const cutoff = new Date(now);
  const day = cutoff.getUTCDate();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - HOURLY_HISTORY_MONTHS, 1);
  const lastDay = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
  cutoff.setUTCDate(Math.min(day, lastDay));
  return cutoff;
}

export function buildIncrementalHistoryWindow(
  bounds: ReadingBounds,
  now = new Date(),
  refresh?: Date | null
): HistoryWindow {
  const end = new Date(now);
  const cutoff = getHourlyHistoryCutoff(now);

  if (!bounds.latest) {
    return { start: cutoff, end };
  }

  // A completed provider scan covers dates before commissioning, even
  // when there are no readings. Recheck monthly for late corrections.
  if (refresh === undefined ? !bounds.earliest || bounds.earliest > cutoff
    : !refresh || now.getTime() - refresh.getTime() >= 30 * 86400000) {
    return { start: cutoff, end };
  }

  const start = new Date(Math.min(bounds.latest.getTime(), now.getTime()) - HOURLY_HISTORY_OVERLAP_HOURS * 3600000);

  return {
    start: start < cutoff ? cutoff : start,
    end,
  };
}
