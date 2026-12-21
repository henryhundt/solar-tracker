import { z } from "zod";
import { insertSiteSchema, type ScraperType } from "./schema";
import { getAlsoEnergyApiSiteId, getAlsoEnergyBrowserSiteKey } from "./alsoenergy";
import { eGaugeProviderConfigSchema } from "./egauge";

export type Account = { id: number; name: string; scraperType: ScraperType; count: number };
export type Candidate = { siteName: string; siteId: string; apiSiteId?: string | null };

const id = z.union([z.number(), z.string()]).transform(v => String(v).trim()).pipe(z.string().min(1).max(250));
const capacity = z.number().nonnegative().finite().max(1e9).nullable().optional();
export const setupSchema = insertSiteSchema.pick({ scraperType:true, credentialKey:true, timezone:true }).extend({
  savedSiteId: z.number().int().positive().optional(),
  username: z.string().trim().default(""),
  password: z.string().default(""),
  apiKey: z.string().trim().default(""),
  url: z.string().trim().max(2048).default(""),
  registers: eGaugeProviderConfigSchema.optional(),
  sites: z.array(z.object({
    siteId: id, siteName: insertSiteSchema.shape.name, apiSiteId: id.nullish(),
    dcCapacityKw: capacity, acCapacityKw: capacity, notes: z.string().trim().max(5000).optional(),
  })).min(1).max(500),
});

type Identity = { scraperType?: string; url?: string; siteIdentifier?: string | null; providerConfig?: unknown };
export function siteKeys(site: Identity): string[] {
  const id = site.siteIdentifier?.trim().toLowerCase();
  switch (site.scraperType) {
    case "alsoenergy":
      return [getAlsoEnergyBrowserSiteKey(site), getAlsoEnergyApiSiteId(site)].filter(Boolean).map(key => "ae:"+key);
    case "egauge":
      try {
        const url = new URL(site.url || "");
        return ["meter:"+url.host+url.pathname.replace(/\/+$/, "").replace(/\/(classic\.html|index\.html|lan\.html|ng)$/i,"")];
      } catch { return []; }
    case "sma_browser": return id ? ["sma:"+id] : [];
    case "solaredge_browser":
    case "solaredge_api": return id ? ["se:"+id] : [];
    default: return [];
  }
}
