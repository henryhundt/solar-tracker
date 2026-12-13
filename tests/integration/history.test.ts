import test from "node:test";
import assert from "node:assert/strict";
import { pool } from "../../server/db";
import { storage } from "../../server/storage";
import { extractEnergyDataFromDashboardApis } from "../../server/scrapers/solaredge-browser";
import type { SolarEdgeRequest } from "../../server/scrapers/solaredge-session";

test("partial history, resolution transitions, idempotency and rollback", async t => {
  const { rows: [site] } = await pool.query(`INSERT INTO sites (name,url,timezone,scraper_type)
    VALUES ('History integration fixture','','America/Chicago','solaredge_browser')
    RETURNING id,timezone,scraper_type AS "scraperType"`);
  t.after(async () => { await pool.query("DELETE FROM sites WHERE id=$1", [site.id]); await pool.end(); });
  const row = (date: string, energyWh: number, powerW: number | null) =>
    ({siteId:site.id,timestamp:new Date(date),energyWh,powerW});
  const old = row("2026-06-02T05:00Z", 1200, null);
  const missing = row("2026-07-12T16:45Z", 100, 400);
  await storage.saveHistory(site,[old,missing]);
  const request = {get:async (url:string) => ({ok:()=>true,json:async()=>url.includes("/energy/")
    ? {chart:{measurements:[]}} : {measurements:[{measurementTime:"2026-07-12T12:00:00-05:00",production:1000}]}})} as unknown as SolarEdgeRequest;
  const incoming = await extractEnergyDataFromDashboardApis(request, site, "123", {
    start:new Date("2026-06-01T05:00Z"),end:new Date("2026-07-12T20:00Z"),
  });
  await storage.saveHistory(site,incoming);
  await storage.saveHistory(site,incoming);
  const totals = async () => (await storage.getReadings(site.id)).map(r => r.energyWh);
  assert.deepEqual(await totals(), [250,100,1200]);
  const replacement = row("2026-06-02T18:00Z",1200,4800);
  await assert.rejects(storage.saveHistory(site,[replacement,replacement],"failed"), (error: any) => error.cause?.code === "21000");
  assert.equal(await storage.lastRefresh(site.id,"failed"),null);
  assert.deepEqual(await totals(), [250,100,1200]);
  await storage.saveHistory(site,[replacement],"ok");
  assert.ok(await storage.lastRefresh(site.id,"ok"));
  assert.equal(await storage.lastRefresh(site.id,"new-source"),null);
  assert.deepEqual(await totals(), [250,100,1200]);
  assert.equal((await storage.getReadings(site.id)).at(-1)?.powerW,4800);
});
