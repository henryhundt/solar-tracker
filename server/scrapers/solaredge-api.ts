import { localDay, localNoon, parseLocalTimeInTimeZone } from "../provider-time";
import type { Site } from "@shared/schema";
import type { HistoryWindow } from "../history";
import { fetchWithTimeout } from "../provider-http";

interface SolarEdgeReading {
  siteId: number;
  timestamp: Date;
  energyWh: number;
  powerW: number | null;
}

interface SolarEdgeEnergyResponse {
  energy: {
    timeUnit: string;
    unit: string;
    measuredBy: string;
    values: Array<{
      date: string;
      value: number | null;
    }>;
  };
}

interface SolarEdgePowerResponse {
  power: {
    timeUnit: string;
    unit: string;
    measuredBy: string;
    values: Array<{
      date: string;
      value: number | null;
    }>;
  };
}

export interface SolarEdgeDiscoveredSite {
  siteId: string;
  siteName: string;
}

interface SolarEdgeSitesListResponse {
  sites?: {
    list?: Array<{
      id?: number | string | null;
      name?: string | null;
      siteName?: string | null;
    }>;
  };
}

interface SolarEdgeApiErrorResponse {
  title?: string | null;
  detail?: string | null;
  error?: string | null;
  message?: string | null;
}

const SOLAREDGE_API_BASE = "https://monitoringapi.solaredge.com";
const SOLAREDGE_CHUNK_DAYS = 30;

export async function scrapeSolarEdgeAPI(
  site: Site,
  apiKey: string,
  solarEdgeSiteId: string,
  historyWindow?: HistoryWindow
): Promise<SolarEdgeReading[]> {
  console.log(`[SolarEdge API] Starting scrape for ${site.name}`);
  console.log(`[SolarEdge API] Site ID: ${solarEdgeSiteId}`);

  const zone = site.timezone;
  const endInstant = historyWindow?.end ?? new Date();
  // Use UTC only for calendar arithmetic. The provider takes site dates.
  const start = new Date(historyWindow ? localDay(historyWindow.start, zone) : localDay(endInstant, zone, -1));
  const end = new Date(localDay(endInstant, zone));
  const readingsByTimestamp = new Map<number, SolarEdgeReading>();

  for (const chunk of chunkDateRange(start, end, SOLAREDGE_CHUNK_DAYS)) {
    const from = chunk.start.toISOString().slice(0, 10);
    const to = chunk.end.toISOString().slice(0, 10);
    const hourly = await fetchEnergyData(solarEdgeSiteId, apiKey, from, to);
    const days = new Set<string>();
    const seen = new Set<string>();
    for (const point of energyValues(hourly, "HOUR")) {
      if (point.value === null) continue;
      const wall = point.date.replace(" ", "T");
      const timestamp = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(wall)
        ? new Date(wall)
        : parseLocalTimeInTimeZone(wall, zone, seen.has(wall) ? "last" : "first");
      seen.add(wall);
      if (!timestamp && point.value === 0) continue; // Zero placeholder in a skipped spring hour.
      if (!timestamp || !Number.isFinite(timestamp.getTime())) throw new Error("Invalid SolarEdge hourly timestamp");
      const day = localDay(timestamp, zone);
      if (day < from || day > to || timestamp > endInstant) continue;
      days.add(day);
      readingsByTimestamp.set(timestamp.getTime(), {
        siteId: site.id, timestamp, energyWh: point.value, powerW: point.value,
      });
    }

    const span = (chunk.end.getTime() - chunk.start.getTime()) / 86400000 + 1;
    if (days.size === span) continue;
    const daily = await fetchDailyEnergy(solarEdgeSiteId, apiKey, from, to);
    for (const point of energyValues(daily, "DAY")) {
      if (point.value === null) continue;
      const day = point.date.slice(0, 10);
      if (days.has(day) || day < from || day > to) continue;
      const timestamp = localNoon(day, zone);
      if (timestamp > endInstant) continue;
      readingsByTimestamp.set(timestamp.getTime(), {
        siteId: site.id, timestamp, energyWh: point.value, powerW: null,
      });
    }
  }

  const readings = Array.from(readingsByTimestamp.values()).sort(
    (left, right) => left.timestamp.getTime() - right.timestamp.getTime()
  );

  console.log(`[SolarEdge API] Retrieved ${readings.length} readings for ${site.name}`);
  return readings;
}

async function fetchEnergyData(
  solarEdgeSiteId: string,
  apiKey: string,
  startDate: string,
  endDate: string
): Promise<SolarEdgeEnergyResponse> {
  const url = `${SOLAREDGE_API_BASE}/site/${solarEdgeSiteId}/energy?` +
    `timeUnit=HOUR&startDate=${startDate}&endDate=${endDate}&api_key=${apiKey}`;
  
  console.log(`[SolarEdge API] Fetching hourly energy data...`);
  
  const response = await fetchWithTimeout(url);
  
  if (!response.ok) {
    throw new Error(await buildSolarEdgeApiErrorMessage(response));
  }
  
  return response.json();
}

async function fetchDailyEnergy(
  solarEdgeSiteId: string,
  apiKey: string,
  startDate: string,
  endDate: string
): Promise<SolarEdgeEnergyResponse> {
  const url = `${SOLAREDGE_API_BASE}/site/${solarEdgeSiteId}/energy?` +
    `timeUnit=DAY&startDate=${startDate}&endDate=${endDate}&api_key=${apiKey}`;
  
  console.log(`[SolarEdge API] Fetching daily energy data...`);
  
  const response = await fetchWithTimeout(url);
  
  if (!response.ok) {
    throw new Error(await buildSolarEdgeApiErrorMessage(response));
  }
  
  return response.json();
}

async function buildSolarEdgeApiErrorMessage(response: Response): Promise<string> {
  const rawBody = (await response.text()).trim();
  let detail = rawBody;

  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody) as SolarEdgeApiErrorResponse;
      detail =
        parsed.detail?.trim() ||
        parsed.message?.trim() ||
        parsed.error?.trim() ||
        parsed.title?.trim() ||
        rawBody;
    } catch (_error) {
      detail = rawBody;
    }
  } else {
    detail = response.statusText || "Unknown SolarEdge API error";
  }

  return `SolarEdge API error ${response.status}: ${detail}`;
}

function energyValues(data: SolarEdgeEnergyResponse, resolution: string) {
  const energy = data?.energy;
  if (!Array.isArray(energy?.values) || (energy.timeUnit && energy.timeUnit !== resolution)
      || (energy.unit && energy.unit.toLowerCase() !== "wh")
      || energy.values.some(row => typeof row?.date !== "string"
        || (row.value !== null && (!Number.isFinite(row.value) || row.value < 0)))) {
    throw new Error("Invalid SolarEdge energy response");
  }
  return energy.values;
}

function chunkDateRange(start: Date, end: Date, chunkDays: number): Array<{ start: Date; end: Date }> {
  const chunks: Array<{ start: Date; end: Date }> = [];
  let cursor = new Date(start);
  cursor.setUTCHours(0, 0, 0, 0);

  const endBoundary = new Date(end);
  endBoundary.setUTCHours(0, 0, 0, 0);

  while (cursor <= endBoundary) {
    const chunkStart = new Date(cursor);
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + chunkDays - 1);
    if (chunkEnd > endBoundary) {
      chunkEnd.setTime(endBoundary.getTime());
    }

    chunks.push({ start: chunkStart, end: chunkEnd });

    cursor = new Date(chunkEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return chunks;
}

export async function discoverSolarEdgeApiSites(apiKey: string): Promise<SolarEdgeDiscoveredSite[]> {
  const url = `${SOLAREDGE_API_BASE}/sites/list?size=100&api_key=${apiKey}`;
  const response = await fetchWithTimeout(url);

  if (!response.ok) {
    throw new Error(await buildSolarEdgeApiErrorMessage(response));
  }

  const data: SolarEdgeSitesListResponse = await response.json();
  const items = data.sites?.list ?? [];

  return items.flatMap((site) => {
    const siteId = site.id == null ? null : String(site.id).trim();
    if (!siteId) {
      return [];
    }

    const siteName = site.name?.trim() || site.siteName?.trim() || `Site ${siteId}`;
    return [{ siteId, siteName }];
  });
}

export async function verifySolarEdgeApiKey(
  apiKey: string
): Promise<{ valid: boolean; sites?: SolarEdgeDiscoveredSite[] }> {
  try {
    const sites = await discoverSolarEdgeApiSites(apiKey);
    return {
      valid: true,
      sites,
    };
  } catch (_error) {
    return { valid: false };
  }
}
