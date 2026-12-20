import test, { after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { pool } from "../../server/db";
import { storage } from "../../server/storage";
import { registerRoutes } from "../../server/routes";
import { siteHealth } from "../../server/site-health";
import { collectTelemetry } from "../../server/telemetry";
import { inverterInventory, pruneInverterBatch } from "../../server/inverter-retention";
import { inverterHistory, latestInverterReadings, saveInverterReadings } from "../../server/inverters";

process.env.ENABLE_INTERNAL_SCHEDULER = "false";
process.env.SEED_ON_BOOT = "false";
const ids: number[] = [];
after(async () => {
  await pool.query("DELETE FROM sites WHERE id=ANY($1::int[])",[ids]);
  await pool.end();
});
async function fixture(name: string) {
  const site = await storage.createSite({name,url:"",scraperType:"solaredge_api",siteIdentifier:"123",
    timezone:"America/Chicago"});
  ids.push(site.id);
  return site;
}

test("concurrent claims, edits, external replays, ordered faults, site-local totals and mounted panel refresh", async t => {
  const site = await fixture("Production fixture");
  const app = express();
  app.use(express.json());
  const server = createServer(app);
  await registerRoutes(server,app);
  app.use(express.static("dist/public"));
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Test server missing");
  const base = "http://127.0.0.1:" + address.port;
  const path = base + "/api/sites/" + site.id;
  const send = (url: string,data: unknown,method="POST") => fetch(url,{method,
    headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const claims = await Promise.all([storage.claimSiteForScrape(site.id),storage.claimSiteForScrape(site.id)]);
  assert.equal(claims.filter(Boolean).length,1);
  assert.equal((await send(path,{name:"Wrong site"},"PUT")).status,409);
  assert.equal((await storage.getSite(site.id))?.name,site.name);
  await storage.updateSite(site.id,{status:"idle",syncStartedAt:null,lastSyncedAt:new Date()});
  const power = {deviceId:"west",name:"West roof",timestamp:"2025-01-01T00:00:00Z",powerW:3000};
  for (const watts of [2000,3000,3000]) {
    assert.equal((await send(path+"/inverters",[{...power,powerW:watts}])).status,204);
  }
  const history = await inverterHistory(site.id,"external/west");
  assert.equal(history.length,1);
  assert.equal(history[0].powerW,3000);
  const snapshot = (day:number,complete:boolean,codes:string[])=>({deviceId:"west",name:"West roof",
    checkedAt:`2026-09-0${day}T00:00:00Z`,complete,faults:codes.map(code=>({code,lastReportedAt:null}))});
  const submit = async (...rows:unknown[])=>assert.equal((await send(path+"/inverters/faults",rows)).status,204);
  await submit(snapshot(3,false,[]),snapshot(1,true,["LOW"]));
  await submit(snapshot(2,true,[]));
  await submit(snapshot(3,true,[]));
  const [device] = await latestInverterReadings(site.id);
  assert.equal(device.faults?.[0].lastConfirmedAt,"2026-09-01T00:00:00.000Z");
  await submit(snapshot(4,true,[]));
  await submit(snapshot(1,true,["LOW"]));
  assert.deepEqual((await latestInverterReadings(site.id))[0].faults,[]);
  const audit = await pool.query("SELECT * FROM inverter_fault_history WHERE site_id=$1",[site.id]);
  assert.equal(audit.rowCount,3);
  for (const [start,count] of [["2026-03-08T06:00Z",23],["2026-11-01T05:00Z",25]] as const) {
    const rows = Array.from({length:count},(_,i)=>({siteId:site.id,timestamp:new Date(Date.parse(start)+i*3600000),
      energyWh:1000,powerW:1000}));
    await storage.saveHistory(site,rows);
    const summary = await (await fetch(base+"/api/readings/summary")).json();
    const daily = summary.dailyEnergy.find((row:any)=>row.siteId===site.id && row.date===start.slice(0,10));
    assert.equal(daily.energyWh,count*1000);
    const csv = await (await fetch(base+`/api/readings/export?siteId=${site.id}&from=${start}&to=${rows.at(-1)!.timestamp.toISOString()}`)).text();
    const kwh = csv.trim().split("\n").slice(1).reduce((n,line)=>n+Number(line.split(",")[4]),0);
    assert.equal(kwh,daily.energyWh/1000);
  }
  // Use old dates for the dashboard without tying the test to today's date.
  await pool.query("UPDATE readings SET timestamp=timestamp-interval '87600 hours' WHERE site_id=$1",[site.id]);
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({timezoneId:"Asia/Tokyo"});
  await page.clock.install();
  await page.goto(base);
  const card = page.getByTestId("site-card-"+site.id);
  await card.getByText("Stale production",{exact:true}).waitFor({timeout:8000});
  await page.getByRole("link",{name:/All sites/}).click();
  await card.click();
  assert.equal(await page.getByRole("link",{name:/Export CSV for this site/}).getAttribute("href"),
    "/api/readings/export?siteId="+site.id);
  await page.getByRole("heading",{name:"Inverters",exact:true}).waitFor({timeout:5000});
  await page.getByText(/Stale power reading/).waitFor({timeout:5000});
  await send(path+"/inverters",[{...power,timestamp:new Date().toISOString(),powerW:4500}]);
  await page.clock.fastForward(31000);
  await page.getByText("4.5 kW",{exact:true}).waitFor({timeout:5000});
  assert.equal(await page.getByText(/Stale power reading/).count(),0);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("link",{name:"Back to portfolio"}).click();
  assert.equal(await page.getByRole("link",{name:/All sites/}).getAttribute("aria-current"),"page");
  await page.getByRole("button",{name:"Search sites"}).click();
  await page.getByRole("combobox",{name:"Find a site"}).fill("Production fixture");
  await page.getByRole("option",{name:/Production fixture/}).click();
  await page.getByRole("heading",{name:"Production fixture", exact:true}).waitFor({timeout:5000});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("interrupted scan does not checkpoint, retry succeeds despite device failure", async t => {
  const site = await fixture("Rate limit fixture");
  const input = {...site,apiKey:"fixture"};
  let chunks = 0;
  t.mock.method(globalThis,"fetch",async (input:string)=>{
    const url = new URL(input);
    if (url.pathname.endsWith("/inventory")) return new Response("",{status:503});
    if (url.searchParams.get("timeUnit")==="HOUR" && ++chunks===2) return new Response("Rate limited",{status:429});
    const date = url.searchParams.get("startDate");
    return Response.json({energy:{values:[{date:date+" 12:00:00",value:100}]}});
  });
  const run = async () => {
    const claimed = await storage.claimSiteForScrape(site.id);
    const {scrapeClaimedSite} = await import("../../server/scraper");
    return scrapeClaimedSite({...input,...claimed,apiKey:"fixture"});
  };
  assert.equal((await run()).success,false);
  const checkpoints = async () => (await pool.query("SELECT * FROM history_refresh WHERE site_id=$1",[site.id])).rowCount;
  assert.equal(await checkpoints(),0);
  assert.equal((await storage.getReadingBounds(site.id)).count,0);
  assert.equal((await run()).success,true);
  assert.equal(await checkpoints(),1);
  assert.ok((await storage.getReadingBounds(site.id)).count>0);
  assert.equal((await siteHealth([site.id])).get(site.id)?.telemetryOutcome,"failed");
});

test("partial hardware, retention batches and offline device preservation", async () => {
  const {id} = await fixture("Retention fixture");
  const sample = {deviceId:"a",name:"East",powerW:0,timestamp:"2020-01-01T00:00:00Z"};
  const first = collectTelemetry(id);
  await first.power([sample]);
  await first.finish();
  const read = async () => (await siteHealth([id])).get(id)!;
  const success = (await read()).telemetrySuccessAt;
  assert.ok(success);
  const partial = collectTelemetry(id);
  await partial.power([sample]);
  partial.unavailable();
  await partial.finish();
  assert.equal((await read()).telemetryOutcome,"partial");
  assert.deepEqual((await read()).telemetrySuccessAt,success);
  await saveInverterReadings(id,[{...sample,deviceId:"b"},...["02","05","06"].map(d=>({...sample,timestamp:`2020-01-${d}T00:00:00Z`}))]);
  assert.equal((await inverterInventory(id)).samples,5);
  assert.equal(await pruneInverterBatch(id,"off"),0);
  assert.equal(await pruneInverterBatch(id,"90 days",1),1);
  assert.equal(await pruneInverterBatch(id,"18 months"),1);
  assert.equal((await inverterHistory(id,"a")).length,2);
  assert.equal((await latestInverterReadings(id)).length,2);
});
