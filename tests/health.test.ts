import test from "node:test";
import assert from "node:assert/strict";
import { productionAlert, siteNeedsReview } from "../client/src/lib/site-health";
import { mergeFaults } from "../server/fault-state";
import { smaFaultSnapshots } from "../server/scrapers/sma-faults";
import type { SiteHealth } from "../shared/schema";
import { extractEnergyDataFromDashboardApis } from "../server/scrapers/solaredge-browser";
import type { Site } from "../shared/schema";
import type { SolarEdgeRequest } from "../server/scrapers/solaredge-session";

test("fresh sync cannot hide old measurements, zero is not missing, and two completed site days are allowed", () => {
  for (const [today, cutoff, before] of [["2026-03-10","2026-03-08","2026-03-07"],["2026-11-03","2026-11-01","2026-10-31"]]) {
    const health = {localToday:today,lastReadingDay:cutoff,lastProductionDay:cutoff} as SiteHealth;
    assert.equal(productionAlert(health),null);
    health.lastProductionDay = before;
    assert.equal(productionAlert(health),"No recent generation");
    health.lastReadingDay = before;
    assert.equal(productionAlert(health),"Stale production");
    assert.ok(siteNeedsReview({status:"idle", lastSyncedAt:new Date(), health}));
    health.lastReadingDay = null;
    assert.equal(productionAlert(health),"No production readings");
  }
});

test("an omitted warning stays unconfirmed until an explicit SMA resolution", () => {
  const report = {deviceId:"sma/2",name:"Roof",checkedAt:"2026-09-02T00:00Z",complete:false,faults:[]};
  const initial = "2026-09-01T00:00Z";
  const old = [{code:"101",lastReportedAt:initial}];
  const kept = mergeFaults(old,initial,report);
  assert.equal(kept[0].lastConfirmedAt,initial);
  assert.deepEqual(mergeFaults(kept,report.checkedAt,{...report,checkedAt:"2026-09-03T00:00Z"}),kept);
  const [outgoing] = smaFaultSnapshots([{plantId:"1",deviceId:"2",messageId:101,
    timestamp:"2026-09-04T00:00Z",traceLevel:"Warn",eventTypeExtension:"Outgoing"}],
    "1",new Map([["2","Roof"]]),"2026-09-04T01:00Z");
  assert.deepEqual(mergeFaults(kept,report.checkedAt,outgoing),[]);
});

test("missing SolarEdge intervals get a daily cross-check without double counting zeros", async () => {
  const request = {get:async (url:string) => ({ok:()=>true,json:async()=>url.includes("/energy/")
    ? {chart:{measurements:[{measurementTime:"2026-08-15T00:00:00-05:00",production:200},
      {measurementTime:"2026-08-16T00:00:00-05:00",production:500}]}}
    : {measurements:[{measurementTime:"2026-08-16T12:00:00-05:00",production:0}]}})} as unknown as SolarEdgeRequest;
  const result = await extractEnergyDataFromDashboardApis(request,{id:1,timezone:"America/Chicago"} as Site,"1",
    {start:new Date("2026-08-15T05:00Z"),end:new Date("2026-08-17T06:00Z")});
  assert.deepEqual(result.map(row=>row.energyWh),[200,0]);
});
