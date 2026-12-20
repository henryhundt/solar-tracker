import { eachDayOfInterval, format, parseISO, subDays } from "date-fns";
import type { DashboardDailyEnergyPoint, PublicSite } from "@shared/schema";
import { siteNeedsReview } from "./site-health";

export function sitePath(id: number, all: boolean) {
  return "/?site=" + id + (all ? "&view=all" : "");
}

export function orderSites(sites: PublicSite[], now: Date) {
  const sorted = [...sites].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const review = sorted.filter(site => siteNeedsReview(site, now))
    .sort((a, b) => Number(b.status === "error") - Number(a.status === "error"));
  return { review, all: sorted };
}

export const windowDays = 30;

export function productionSummary(sites: PublicSite[], points: DashboardDailyEnergyPoint[], now: Date) {
  const windows = new Map(sites.map(site => {
    const today = site.health?.localToday ?? format(now, "yyyy-MM-dd");
    const start = subDays(parseISO(today), windowDays - 1);
    return [site.id, {
      today,
      start: format(start, "yyyy-MM-dd"),
      previous: format(subDays(start, windowDays), "yyyy-MM-dd"),
    }];
  }));
  const latest = new Map<number, DashboardDailyEnergyPoint>();
  const reporting = new Set<number>();
  const daily = new Map<string, number>();
  let total = 0;
  let previous = 0;

  // Each site's calendar determines its window, including today. A missing
  // day must not lower the average or be mistaken for a measured zero.
  for (const point of points) {
    const range = windows.get(point.siteId);
    if (!range || point.date > range.today) continue;
    const last = latest.get(point.siteId);
    if (point.energyWh > 0 && point.date < range.today && (!last || point.date > last.date)) {
      latest.set(point.siteId, point);
    }
    if (point.date >= range.start) {
      reporting.add(point.siteId);
      total += point.energyWh;
      daily.set(point.date, (daily.get(point.date) ?? 0) + point.energyWh);
    } else if (point.date >= range.previous) {
      previous += point.energyWh;
    }
  }
  const ranges = Array.from(windows.values());
  const start = ranges.map(r => r.start).sort()[0];
  const end = ranges.map(r => r.today).sort().at(-1);
  const dates = start && end ? eachDayOfInterval({ start: parseISO(start), end: parseISO(end) }) : [];
  const chart = dates.map(day => {
    const date = format(day, "yyyy-MM-dd");
    return { date, label: format(day, "MMM d"), wh: daily.get(date) ?? null };
  });
  const peak = chart.reduce((best, day) => (day.wh ?? -1) > (best.wh ?? -1) ? day : best, chart[0]);
  return {
    chart, latest, peak, total, reporting: reporting.size, days: daily.size,
    average: daily.size ? total / daily.size : null,
    change: previous && daily.size ? (total / previous - 1) * 100 : null,
  };
}
