import type { InsertSite, Site } from "@shared/schema";
import { setupSchema, type Account } from "@shared/site-setup";
import { buildAlsoEnergyProviderConfig } from "@shared/alsoenergy";
import { SMA_PORTAL_URL, smaSiteIdSchema } from "@shared/sma";
import { validateEGaugeUrl } from "./scrapers/egauge-client";
import { storage } from "./storage";
import { scrapeSite } from "./scraper";

export class SetupError extends Error {}

function usable(site: Site) {
  if (site.archivedAt || site.scraperType === "egauge" || site.scraperType === "mock") return false;
  return !!(site.credentialKey || (site.scraperType === "solaredge_api" ? site.apiKey : site.username && site.password));
}

// Group matching credentials only in server memory. The browser gets a representative site ID.
export function savedAccounts(sites: Site[]) {
  const accounts = new Map<string,Account>();
  for (const site of sites.filter(usable)) {
    const key = JSON.stringify([site.scraperType,site.credentialKey || "",site.username || "",site.password || "",site.apiKey || ""]);
    const account = accounts.get(key);
    if (account) account.count++;
    else accounts.set(key,{id:site.id,name:site.name,scraperType:site.scraperType,count:1});
  }
  return Array.from(accounts.values());
}

export async function savedSite(id: number, type: string) {
  const site = await storage.getSite(id);
  if (!site || !usable(site) || site.scraperType !== type) {
    throw new SetupError("This saved account is unavailable. Choose another connection.");
  }
  return site;
}

export async function prepareImport(body: unknown): Promise<InsertSite[]> {
  const input = setupSchema.parse(body);
  const type = input.scraperType;
  if (!type || type === "mock") throw new SetupError("Choose a monitoring provider.");
  const saved = input.savedSiteId ? await savedSite(input.savedSiteId,type) : undefined;
  const source = saved ?? input;
  const credentialKey = source.credentialKey || "";
  const api = type === "solaredge_api";
  const username = !api && !credentialKey ? source.username || "" : "";
  const password = !api && !credentialKey ? source.password || "" : "";
  const apiKey = api && !credentialKey ? source.apiKey || "" : "";
  if (credentialKey && type !== "egauge") {
    const suffixes = api ? ["API_KEY"] : ["USERNAME","PASSWORD"];
    if (suffixes.some(suffix => !process.env[credentialKey+"_"+suffix])) {
      throw new SetupError("Check the stored secret prefix for this connection.");
    }
  }
  if (type !== "egauge" && !credentialKey && (api ? !apiKey : !username || !password)) {
    throw new SetupError(api ? "Enter an API key." : "Enter your username and password.");
  }
  let url = "https://monitoring.solaredge.com";
  if (type === "alsoenergy") url = saved?.url || "";
  if (type === "sma_browser") url = SMA_PORTAL_URL;
  if (type === "egauge") {
    if (!input.registers?.selectedRegisters.length) throw new SetupError("Select a production register.");
    const checked = validateEGaugeUrl(input.url);
    if (!checked.ok) throw new SetupError(checked.error);
    url = checked.baseUrl;
    const configured = credentialKey && process.env[credentialKey + "_URL"];
    if (configured) {
      const target = validateEGaugeUrl(configured);
      if (!target.ok || target.baseUrl !== url) {
        throw new SetupError("The stored secret belongs to a different meter address.");
      }
    }
  }
  return input.sites.map(row => {
    const siteIdentifier = type === "egauge" ? "" : type === "sma_browser" ? smaSiteIdSchema.parse(row.siteId) : row.siteId;
    const providerConfig = type === "egauge" ? input.registers : type === "alsoenergy"
      ? buildAlsoEnergyProviderConfig({browserSiteKey:row.siteId,apiSiteId:row.apiSiteId ?? row.siteId}) : null;
    if (type === "alsoenergy" && !providerConfig) throw new SetupError("Invalid PowerTrack site key.");
    if (api && !/^\d+$/.test(siteIdentifier)) throw new SetupError("Invalid SolarEdge site ID.");
    return { scraperType:type, name:row.siteName, siteIdentifier, providerConfig, url,
      credentialKey, username, password, apiKey, timezone:input.timezone,
      acCapacityKw:row.acCapacityKw, dcCapacityKw:row.dcCapacityKw, notes:row.notes || null };
  });
}

export async function firstSync(sites: Site[]) {
  // Limit simultaneous provider logins and use the same database claim as scheduled sync.
  for (const site of sites) {
    try { await scrapeSite(site); }
    catch { console.error("First sync could not start for site",site.id); }
  }
}
