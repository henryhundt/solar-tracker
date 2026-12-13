import { inverterInventory, pruneInverterBatch } from "./inverter-retention";
import { createHash } from "node:crypto";
import { collectTelemetry } from "./telemetry";
import { readEGaugeInverters, readSolarEdgeInverters } from "./scrapers/inverter-power";
import { resolveEGaugeAccess } from "./scrapers/egauge-client";
import { scrapeSmaBrowser } from "./scrapers/sma-browser";
import type { Site } from "@shared/schema";
import { getAlsoEnergyApiSiteId, getAlsoEnergyBrowserSiteKey } from "@shared/alsoenergy";
import { buildIncrementalHistoryWindow, getHourlyHistoryCutoff } from "./history";
import { storage } from "./storage";
import { scrapeEGauge } from "./scrapers/egauge";
import { scrapeAlsoEnergy } from "./scrapers/alsoenergy";
import { scrapeSolarEdgeAPI } from "./scrapers/solaredge-api";
import { scrapeSolarEdgeBrowser } from "./scrapers/solaredge-browser";
import { scrapeAlsoEnergyBrowser } from "./scrapers/alsoenergy-browser";
import { scrapeMock } from "./scrapers/mock";

export interface ScraperResult {
  success: boolean;
  error?: string;
  readingsCount?: number;
  skipped?: boolean;
}

export async function scrapeSite(site: Site): Promise<ScraperResult> {
  const currentSite = await storage.getSite(site.id);

  if (!currentSite) {
    return { success: false, error: "Site not found" };
  }

  if (currentSite.archivedAt) {
    console.log(`Skipping archived site: ${currentSite.name} (ID: ${currentSite.id})`);
    return { success: true, skipped: true, readingsCount: 0 };
  }

  const claimedSite = await storage.claimSiteForScrape(currentSite.id);
  if (!claimedSite) {
    return {
      success: true,
      skipped: true,
      readingsCount: 0,
      error: "A sync is already in progress for this site.",
    };
  }

  return scrapeClaimedSite(claimedSite);
}

export async function scrapeClaimedSite(currentSite: Site): Promise<ScraperResult> {
  const telemetry = collectTelemetry(currentSite.id);
  let recorded = false;
  const recordCheck = async () => {
    if (recorded) return;
    recorded = true;
    await telemetry.finish().catch(() => console.warn(`Could not record telemetry check for site ${currentSite.id}`));
  };
  try {
    console.log(`Starting scrape for site: ${currentSite.name} (${currentSite.scraperType})`);
    const readingBounds = await storage.getReadingBounds(currentSite.id);
    const sourceKey = createHash("sha256").update(JSON.stringify([
      currentSite.scraperType, currentSite.siteIdentifier, currentSite.timezone,
      currentSite.url, currentSite.providerConfig, currentSite.credentialKey,
    ])).digest("hex");
    const refreshed = await storage.lastRefresh(currentSite.id, sourceKey);
    const historyWindow = buildIncrementalHistoryWindow(readingBounds, new Date(), refreshed);

    let username = currentSite.username;
    let password = currentSite.password;
    let url = currentSite.url;
    let apiKey = currentSite.apiKey;

    if (currentSite.credentialKey) {
      username = process.env[`${currentSite.credentialKey}_USERNAME`] || username;
      password = process.env[`${currentSite.credentialKey}_PASSWORD`] || password;
      url = process.env[`${currentSite.credentialKey}_URL`] || url;
      apiKey = process.env[`${currentSite.credentialKey}_API_KEY`] || apiKey;
    }

    let readings: Array<{
      siteId: number;
      timestamp: Date;
      energyWh: number;
      powerW: number | null;
    }> = [];

    const { power: saveInverters, faults: saveFaults, unavailable } = telemetry;
    switch (currentSite.scraperType) {
      case "egauge":
        if (!url) {
          throw new Error("eGauge requires a device URL");
        }
        readings = await scrapeEGauge(currentSite, url, username ?? "", password ?? "", historyWindow);
        break;

      case "solaredge_api":
        if (!apiKey) {
          throw new Error("SolarEdge API requires an API key");
        }
        if (!currentSite.siteIdentifier) {
          throw new Error("SolarEdge API requires a Site ID in the Site Identifier field");
        }
        readings = await scrapeSolarEdgeAPI(currentSite, apiKey, currentSite.siteIdentifier, historyWindow);
        break;

      case "solaredge_browser":
        if (!username || !password) {
          throw new Error("SolarEdge Browser automation requires username and password");
        }
        readings = await scrapeSolarEdgeBrowser(currentSite, username, password, historyWindow, saveInverters, saveFaults, unavailable);
        break;

      case "sma_browser":
        if (!username || !password) throw new Error("SMA requires SMA ID username and password.");
        readings = await scrapeSmaBrowser(currentSite, username, password, historyWindow, saveInverters, saveFaults, unavailable);
        break;

      case "alsoenergy":
        if (!username || !password) {
          throw new Error("Also Energy requires username and password");
        }
        try {
          if (getAlsoEnergyApiSiteId(currentSite)) {
            readings = await scrapeAlsoEnergy(currentSite, url ?? "", username, password, apiKey, historyWindow, saveInverters, unavailable);
          } else {
            readings = await scrapeAlsoEnergyBrowser(currentSite, username, password, historyWindow, saveInverters, unavailable);
          }
        } catch (error: any) {
          if (!getAlsoEnergyBrowserSiteKey(currentSite)) {
            throw error;
          }

          console.log(`[AlsoEnergy] API path unavailable for ${currentSite.name}, falling back to browser scraper: ${error.message}`);
          readings = await scrapeAlsoEnergyBrowser(currentSite, username, password, historyWindow, saveInverters, unavailable);
        }
        break;

      case "mock":
        readings = await scrapeMock(currentSite, historyWindow);
        break;

      default:
        throw new Error(`Unsupported scraper type: ${String(currentSite.scraperType)}`);
    }

    const full = +historyWindow.start === +getHourlyHistoryCutoff(historyWindow.end);
    const summaryOnly = currentSite.scraperType === "alsoenergy" && readings.every(row => row.powerW === null);
    const stored = await storage.saveHistory(currentSite, readings, full && !summaryOnly ? sourceKey : undefined);
    console.log(`Stored ${stored} production readings for site ${currentSite.id}`);

    try {
      if (currentSite.scraperType === "solaredge_api" && apiKey) {
        await readSolarEdgeInverters(currentSite, apiKey, saveInverters, unavailable);
      } else if (currentSite.scraperType === "egauge") {
        const rows = await readEGaugeInverters(currentSite, resolveEGaugeAccess({ url, username, password }));
        await saveInverters(rows);
      } else if (currentSite.scraperType === "mock") {
        const latest = readings.at(-1);
        if (latest && latest.powerW !== null) {
          const watts = latest.powerW;
          await saveInverters([0.55, 0.45].map((share, index) => ({
            deviceId: `mock/${index + 1}`, name: `Demo inverter ${index + 1}`,
            timestamp: latest.timestamp.toISOString(), powerW: Math.round(watts * share),
          })));
        }
      }
    } catch {
      unavailable();
      console.warn(`Inverter telemetry unavailable for site ${currentSite.id}`);
    }

    await recordCheck();
    try {
      console.log(`Inverter inventory for site ${currentSite.id}`, await inverterInventory(currentSite.id));
      await pruneInverterBatch(currentSite.id);
    } catch {
      console.warn(`Inverter maintenance unavailable for site ${currentSite.id}`);
    }
    const cutoff = getHourlyHistoryCutoff();
    const prunedReadings = await storage.pruneReadingsBefore(currentSite.id, cutoff);
    if (prunedReadings > 0) {
      console.log(`Pruned ${prunedReadings} reading(s) older than ${cutoff.toISOString()} for ${currentSite.name}`);
    }

    await storage.updateSite(currentSite.id, { 
      status: "idle", 
      syncStartedAt: null,
      lastSyncedAt: new Date(),
      lastError: null
    });

    return { success: true, readingsCount: stored };

  } catch (error: unknown) {
    if (telemetry.attempted()) await recordCheck();
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`Scrape failed for site ${currentSite.id}:`, error);
    await storage.updateSite(currentSite.id, { 
      status: "error", 
      syncStartedAt: null,
      lastError: message,
    });
    return { success: false, error: message };
  }
}
