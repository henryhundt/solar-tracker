import type { InsertReading, Reading, Site } from "@shared/schema";
import { formatLocalTimeInTimeZone, localDay, parseLocalTimeInTimeZone } from "./provider-time";

function byDay<T extends InsertReading>(rows: T[], zone: string) {
  const days = new Map<string, T[]>();
  for (const row of rows) {
    const key = localDay(row.timestamp, zone);
    if (!days.has(key)) days.set(key, []);
    days.get(key)!.push(row);
  }
  return days;
}

function coversDay(rows: InsertReading[], day: string, site: Site) {
  const start = parseLocalTimeInTimeZone(day + "T00:00:00", site.timezone);
  if (!start) return false;
  const end = parseLocalTimeInTimeZone(localDay(start, site.timezone, 1) + "T00:00:00", site.timezone);
  if (!end) return false;
  const step = site.scraperType === "solaredge_browser" ? 900000 : 3600000;
  const times = new Set(rows.map(row => row.timestamp.getTime()));
  for (let t = start.getTime(); t < end.getTime(); t += step) {
    if (!times.has(t)) return false;
  }
  return true;
}

// Previous API fallbacks used server noon with a synthetic 12-hour average.
// Positive API hourly rows always had powerW === energyWh.
function daily(row: InsertReading, site: Site) {
  return row.powerW == null || (site.scraperType === "solaredge_api" &&
    row.energyWh > 0 && row.powerW === Math.round(row.energyWh / 12) &&
    row.timestamp.getUTCMinutes() === 0 && row.timestamp.getUTCSeconds() === 0);
}

export function reconcile(site: Site, existing: Reading[], incoming: InsertReading[], firstScan = false) {
  const writes: InsertReading[] = [];
  const remove: number[] = [];
  if (site.scraperType === "egauge") {
    // Legacy rolling XML queries can move the end of an hourly interval by
    // seconds. Match only a single sample in the same UTC hour.
    const bucket = (row: InsertReading) => Math.floor(+row.timestamp / 3600000);
    const slots = new Map<number, Reading[]>();
    for (const row of existing) {
      const key = bucket(row);
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key)!.push(row);
    }
    const seen = new Set<number>();
    for (const row of incoming) {
      const key = bucket(row);
      if (seen.has(key)) throw new Error("Overlapping eGauge hourly samples");
      seen.add(key);
      const old = slots.get(key) ?? [];
      if (old.length > 1 && !old.some(r => +r.timestamp === +row.timestamp)) {
        throw new Error("Ambiguous existing eGauge intervals");
      }
      if (old.length === 1 && +old[0].timestamp !== +row.timestamp) remove.push(old[0].id);
      writes.push(row);
    }
    return { writes, remove };
  }
  const previous = byDay(existing, site.timezone);
  for (const [day, rows] of Array.from(byDay(incoming, site.timezone))) {
    const old = previous.get(day) ?? [];
    const totals = old.filter(row => daily(row, site));
    let intervals = old.filter(row => !daily(row, site));
    const fresh = rows.filter(row => row.powerW != null);
    if (!fresh.length) {
      if (intervals.length) {
        // A legacy mixed day can already contain both representations.
        // Remove the redundant summary only if the intervals account for it.
        const sum = intervals.reduce((n, row) => n + row.energyWh, 0);
        if (totals.length && sum >= Math.max(...totals.map(row => row.energyWh))) {
          remove.push(...totals.map(row => row.id));
        }
        continue;
      }
      if (rows.length !== 1) throw new Error("Ambiguous daily production totals");
      remove.push(...totals.filter(row => +row.timestamp !== +rows[0].timestamp).map(row => row.id));
      writes.push(rows[0]);
      continue;
    }
    const beforeDay = remove.length;
    // The old production API parser used UTC host time for local clock
    // labels. Retire shifted copies only when the provider confirms every
    // positive legacy hour with the same value on the corrected grid.
    if (firstScan && site.scraperType === "solaredge_api") {
      const byClock = new Map(fresh.map(row => [
        Date.parse(formatLocalTimeInTimeZone(row.timestamp, site.timezone) + "Z"), Math.fround(row.energyWh),
      ]));
      const positive = intervals.filter(row => row.energyWh > 0);
      const current = new Set(fresh.map(row => +row.timestamp));
      if (new Set(positive.map(row => row.energyWh)).size >= 2 && positive.every(row => byClock.get(+row.timestamp) === row.energyWh)) {
        remove.push(...positive.filter(row => !current.has(+row.timestamp)).map(row => row.id));
        intervals = intervals.filter(row => current.has(+row.timestamp));
      }
    }
    if (totals.length) {
      const merged = new Map([...intervals, ...fresh].map(row => [+row.timestamp, row]));
      const sum = Array.from(merged.values()).reduce((n, row) => n + row.energyWh, 0);
      // Sparse daylight-only data may replace a total if it accounts for it.
      if (sum < Math.max(...totals.map(row => row.energyWh)) &&
          !coversDay(Array.from(merged.values()), day, site)) {
        remove.length = beforeDay;
        continue;
      }
      remove.push(...totals.map(row => row.id));
    }
    writes.push(...fresh);
  }
  return { writes, remove };
}
