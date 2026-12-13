import type { SiteHealth } from "@shared/schema";

const STALE_SYNC_HOURS = 36;
export type SyncHealth = "fresh" | "stale" | "never";
export function getSyncHealth(lastSyncedAt?: Date | string | null, now = new Date()): SyncHealth {
  if (!lastSyncedAt || !Number.isFinite(+new Date(lastSyncedAt))) return "never";
  return +now - +new Date(lastSyncedAt) > STALE_SYNC_HOURS * 3600000 ? "stale" : "fresh";
}

// Date labels already use the meter's timezone. UTC arithmetic counts calendar
// boundaries without making the client's timezone or DST part of the result.
export function productionAlert(health?: SiteHealth) {
  if (!health) return null;
  const cutoff = Date.parse(health.localToday) - 2 * 86400000;
  if (!health.lastReadingDay) return "No production readings";
  if (Date.parse(health.lastReadingDay) < cutoff) return "Stale production";
  if (!health.lastProductionDay || Date.parse(health.lastProductionDay) < cutoff) return "No recent generation";
  return null;
}

export function siteNeedsReview(
  site: { status: string; lastSyncedAt?: Date | string | null; health?: SiteHealth },
  now = new Date()
) {
  return site.status === "error" || getSyncHealth(site.lastSyncedAt, now) !== "fresh" || !!productionAlert(site.health);
}
