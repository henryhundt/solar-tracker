import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { pool } from "../../server/db";
import { storage } from "../../server/storage";
import { waitForBackgroundTasks } from "../../server/sync-runtime";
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
  const site = await storage.createSite({name,url:"",scraperType:"solaredge_api",siteIdentifier:String(123+ids.length),
    timezone:"America/Chicago"});
  ids.push(site.id);
  return site;
}

async function startApp(t: TestContext) {
  const app = express();
  app.use(express.json());
  const server = createServer(app);
  await registerRoutes(server,app);
  app.use(express.static("dist/public"));
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Test server missing");
  return "http://127.0.0.1:" + address.port;
}

test("site directory edits, links to inverters and protects history through archive and restore", async t => {
  const site = await storage.createSite({
    name:"Directory fixture", scraperType:"solaredge_api", siteIdentifier:"456789",
    url:"https://example.org/", timezone:"America/Chicago", apiKey:"test-key",
  });
  ids.push(site.id);
  await storage.addReadings([{ siteId:site.id, timestamp:new Date(), energyWh:500, powerW:500 }]);
  const base = await startApp(t);
  const path = base + "/api/sites/" + site.id;
  const rejectDelete = async () => {
    const response = await fetch(path, { method:"DELETE" });
    assert.equal(response.status,409);
    assert.match((await response.json()).message,/archive/i);
    assert.equal((await storage.getReadingBounds(site.id)).count,1);
  };
  await rejectDelete();

  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const button = (name:string | RegExp) => page.getByRole("button",{name,exact:typeof name === "string"});
  const item = (name:string) => page.getByRole("menuitem",{name});
  const tab = (name:string) => page.getByRole("tab",{name});
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.goto(base, {waitUntil:"domcontentloaded"});
  await page.getByRole("navigation",{name:"Main"}).getByText("Manage sites").click();
  const search = page.getByRole("searchbox",{name:"Search sites"});
  await search.fill("456789");
  const row = page.getByTestId("directory-site-"+site.id);
  await row.waitFor();
  assert.equal(await page.getByTestId(/^directory-site-/).count(),1);
  await button(/^Needs review/).click();
  await row.getByText(site.name).click();
  await page.getByTestId("input-edit-dc-capacity-kw").fill("125.5");
  await tab("Connection").click();
  await page.getByText("Monitoring Provider",{exact:true}).waitFor();
  assert.equal(await page.locator("#edit-apiKey").inputValue(),"");
  await tab("Notes").click();
  await page.getByTestId("input-edit-site-notes").fill("Service visit");
  await button("Save changes").click();
  await row.getByText(/125.5 kW/).waitFor();
  const saved = await storage.getSite(site.id);
  assert.equal(saved?.apiKey,"test-key");
  assert.equal(saved?.notes,"Service visit");
  assert.equal(saved?.acCapacityKw,null);
  const menu = button("More actions for "+site.name);
  await menu.click();
  assert.equal(await item("Delete permanently").count(),0);
  await item("View inverters").click();
  await page.locator("#inverters:focus").waitFor();
  assert.equal(new URL(page.url()).searchParams.get("site"),String(site.id));
  await page.setViewportSize({width:360,height:760});
  await page.getByRole("navigation",{name:"Main"}).getByText("Manage sites").click();
  await row.waitFor();
  await fits();
  await button("Add site").click();
  const claims:number[] = [];
  t.mock.method(storage,"claimSiteForScrape",async (id:number) => { claims.push(id); return undefined; });
  await button(/SMA Sunny Portal/).click();
  await button("Continue").click();
  await fits();
  await page.getByTestId("input-name").fill("Added SMA fixture");
  await page.getByTestId("input-username").fill("fixture");
  await page.getByTestId("input-password").fill("test-only");
  await button("Review site").click();
  await page.getByText(/Enter the numeric SMA system ID/).waitFor();
  await page.getByTestId("input-site-identifier").fill("9001234");
  await button("Review site").click();
  await page.getByLabel("Site time zone").selectOption("America/Denver");
  const created = page.waitForResponse(r => r.url().endsWith("/api/setup/import"));
  await page.getByRole("dialog").getByRole("button",{name:"Add site",exact:true}).click();
  const response = await created;
  assert.equal(response.status(),201);
  const [added] = (await response.json()).created;
  ids.push(added.id);
  assert.equal(added.scraperType,"sma_browser");
  assert.equal(added.timezone,"America/Denver");
  await button("Done").click();
  await waitForBackgroundTasks(5000);
  assert.deepEqual(claims,[added.id]);
  t.mock.restoreAll();
  await button("Edit Added SMA fixture").waitFor();
  await menu.click();
  await item("Archive site").click();
  await button("Archive site").click();
  await row.waitFor({state:"detached"});
  assert.equal(await storage.claimSiteForScrape(site.id),undefined);
  assert.ok(!(await storage.getSites()).some(s => s.id === site.id));
  await search.fill("Directory fixture");
  await row.getByText(site.name).click();
  assert.equal(await page.locator("#edit-name").getAttribute("readonly"),"");
  await tab("Notes").click();
  assert.equal(await page.getByTestId("input-edit-site-notes").inputValue(),"Service visit");
  const csv = await page.getByRole("link",{name:"Export CSV"}).getAttribute("href");
  assert.equal(csv,"/api/readings/export?siteId="+site.id);
  assert.equal((await (await fetch(base+csv)).text()).trim().split("\n").length,2);
  await button("Restore").click();
  await button("Restore site").click();
  await button("Edit "+site.name).waitFor();
  await rejectDelete();
  await menu.click();
  await item("Archive site").click();
  await button("Archive site").click();
  await row.waitFor({state:"detached"});
  await button(/^Archived/).click();
  await menu.click();
  await item("Delete permanently").click();
  await page.getByRole("alertdialog").getByText(/cannot be undone/).waitFor();
  await button("Cancel").click();
  assert.equal((await storage.getReadingBounds(site.id)).count,1);
  await menu.click();
  await item("Delete permanently").click();
  await button("Delete permanently").click();
  await row.waitFor({state:"detached"});
  assert.equal(await storage.getSite(site.id),undefined);
  assert.equal((await storage.getReadingBounds(site.id)).count,0);
});

test("concurrent claims, edits, external replays, ordered faults, site-local totals and mounted panel refresh", async t => {
  const site = await fixture("Production fixture");
  const base = await startApp(t);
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

test("saved account discovery, explicit selections, duplicate protection and first sync", async t => {
  const source = await storage.createSite({name:"School portal",url:"",siteIdentifier:"50001",
    scraperType:"solaredge_api",apiKey:"synthetic-secret"});
  const archived = await storage.createSite({name:"Old campus",url:"",siteIdentifier:"50002",
    scraperType:"solaredge_browser"});
  ids.push(source.id,archived.id);
  await storage.archiveSite(archived.id);
  const base = await startApp(t);
  const request = globalThis.fetch;
  const accounts = await (await request(base+"/api/setup/accounts")).text();
  assert.ok(!accounts.includes("synthetic-secret"));
  assert.ok(JSON.parse(accounts).some((row: {id:number})=>row.id===source.id));
  const claims:number[] = [];
  t.mock.method(storage,"claimSiteForScrape",async (id:number)=>{claims.push(id);return undefined;});
  t.mock.method(globalThis,"fetch",async (url:string)=>{
    const path = new URL(url);
    assert.ok(path.pathname.endsWith("/sites/list"));
    assert.equal(path.searchParams.get("api_key"),"synthetic-secret");
    return Response.json({sites:{list:["School portal","Old campus","Gym","Library"].map((name,i)=>({id:50001+i,name}))}});
  });
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:390,height:780}});
  page.setDefaultTimeout(9000);
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.getByRole("navigation",{name:"Main"}).getByText("Manage sites").click();
  await page.getByTestId("button-add-site").click();
  const dialog = page.getByRole("dialog");
  const click = (name:string)=>dialog.getByRole("button",{name,exact:true}).click();
  await dialog.getByRole("button",{name:/SolarEdge.*saved account/}).click();
  await click("Continue");
  await dialog.getByRole("combobox").selectOption(String(source.id));
  await click("Find sites");
  await dialog.getByText("0 selected").waitFor();
  await dialog.getByText(/Archived · Restore/).waitFor();
  assert.equal(await dialog.getByRole("checkbox",{disabled:true}).count(),2);
  await click("Select all available");
  await dialog.getByText("Capacity and notes (optional)").first().click();
  await dialog.getByLabel("DC capacity (kW)").first().fill("44.5");
  await dialog.getByLabel("System notes").first().fill("East roof");
  await dialog.getByRole("combobox").selectOption("America/New_York");
  const imported = page.waitForResponse(r=>r.url().endsWith("/api/setup/import"));
  await click("Add 2 sites");
  const response = await imported;
  assert.equal(response.status(),201);
  const result = await response.json();
  const added = result.created.map((site:{id:number})=>site.id);
  ids.push(...added);
  assert.equal(added.length,2);
  assert.ok(!JSON.stringify(result).includes("synthetic-secret"));
  await click("Done");
  await waitForBackgroundTasks(5000);
  assert.deepEqual(claims,added);
  const gym = await storage.getSite(added[0]);
  assert.equal(gym?.apiKey,"synthetic-secret");
  assert.equal(gym?.timezone,"America/New_York");
  assert.equal(gym?.dcCapacityKw,44.5);
  assert.equal(gym?.notes,"East roof");
  const post = (siteIds:string[],scraperType="solaredge_api")=>request(base+"/api/setup/import",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({savedSiteId:source.id,scraperType,sites:siteIds.map(siteId=>({siteId,siteName:"Test"}))}),
  });
  assert.equal((await post(["50005","50002"])).status,409);
  assert.equal((await post(["50005"],"sma_browser")).status,400);
  const race = await Promise.all([post(["50005"]),post(["50005"])]);
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
  ids.push((await race.find(r=>r.status===201)!.json()).created[0].id);
  await waitForBackgroundTasks(5000);
  assert.equal(claims.length,3);
});
