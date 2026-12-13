import test from "node:test";
import assert from "node:assert/strict";
import { buildIncrementalHistoryWindow, getHourlyHistoryCutoff } from "../server/history";
import { parseLocalTimeInTimeZone as parse, localDay } from "../server/provider-time";
import { scrapeSolarEdgeAPI } from "../server/scrapers/solaredge-api";
import { reconcile } from "../server/reconcile";
import type { Site } from "../shared/schema";

const timezone = "America/Chicago";
const site = { id: 7, scraperType: "solaredge_api", timezone } as Site;
const row = (hour: number, energyWh: number, powerW: number | null = energyWh) => ({
  id: hour, siteId: 7, timestamp: new Date(Date.UTC(2026, 6, 12, hour)), energyWh, powerW,
});

test("site wall time respects DST changes, gaps and both folds", () => {
  assert.equal(parse("2026-03-08T03:30", timezone)?.toISOString(), "2026-03-08T08:30:00.000Z");
  assert.equal(parse("2026-11-01T03:30", timezone)?.toISOString(), "2026-11-01T09:30:00.000Z");
  assert.equal(parse("2026-03-08T02:30", timezone), null);
  assert.equal(parse("2026-02-30T10:00", timezone), null);
  assert.equal(parse("2026-11-01T01:30", timezone)?.getUTCHours(), 6);
  assert.equal(parse("2026-11-01T01:30", timezone, "last")?.getUTCHours(), 7);
  assert.equal(localDay(new Date("2026-03-09T04:30Z"), timezone, -1), "2026-03-07");
});

test("a successful scan allows a younger site to use 48 elapsed hours and periodically repair gaps", () => {
  const now = new Date("2026-11-02T12:00Z");
  const bounds = { earliest: new Date("2026-05-01"), latest: now, count: 500 };
  assert.equal(+buildIncrementalHistoryWindow(bounds, now, new Date("2026-11-01")).start, +now - 48 * 3600000);
  for (const refresh of [null, new Date("2026-09-01")]) {
    assert.deepEqual(buildIncrementalHistoryWindow(bounds, now, refresh).start, getHourlyHistoryCutoff(now));
  }
  assert.equal(getHourlyHistoryCutoff(new Date("2026-08-31T12:00Z")).toISOString(), "2025-02-28T12:00:00.000Z");
});

test("SolarEdge asks for site calendar days and only falls back on missing days", async t => {
  const calls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    const timeUnit = url.searchParams.get("timeUnit");
    const values = timeUnit === "HOUR" ? [{date:"2026-07-12 12:00:00",value:450}]
      : [{date:"2026-07-12",value:999}, {date:"2026-07-13 00:00:00",value:500}];
    return Response.json({ energy: { timeUnit, unit: "Wh", values } });
  });
  const rows = await scrapeSolarEdgeAPI(site, "fixture", "123", {
    start: new Date("2026-07-13T01:00Z"), end: new Date("2026-07-14T03:00Z"),
  });
  assert.equal(calls[0].searchParams.get("startDate"), "2026-07-12");
  assert.equal(calls[0].searchParams.get("endDate"), "2026-07-13");
  assert.deepEqual(rows.map(r => [r.timestamp.toISOString(), r.energyWh, r.powerW]), [
    ["2026-07-12T17:00:00.000Z",450,450], ["2026-07-13T17:00:00.000Z",500,null],
  ]);
});

test("both occurrences of a repeated SolarEdge clock hour survive", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ energy: {
    values: [10, 20].map(value => ({date:"2026-11-01 01:00:00",value})),
  }}));
  const rows = await scrapeSolarEdgeAPI(site, "fixture", "123", {
    start: new Date("2026-11-01T05:00Z"), end: new Date("2026-11-01T12:00Z"),
  });
  assert.deepEqual(rows.map(r => r.timestamp.getUTCHours()), [6, 7]);
});

test("an incomplete interval feed cannot displace an existing daily total", () => {
  for (const total of [row(17,1200,null),row(12,1200,100)]) {
    assert.deepEqual(reconcile(site,[total],[row(18,50)]), {writes:[],remove:[]});
    assert.deepEqual(reconcile(site,[total],[row(17,600),row(18,600)]).remove,[total.id]);
  }
  assert.deepEqual(reconcile(site,[row(14,100)],[row(17,1200,null)]),{writes:[],remove:[]});
});

test("eGauge reconciles scheduler jitter without dropping absent hours", () => {
  const shifted = row(14,100);
  shifted.timestamp.setUTCMinutes(15);
  const plan = reconcile({...site,scraperType:"egauge"},[shifted,row(15,200)],[row(14,105)]);
  assert.deepEqual(plan.remove,[14]);
  assert.deepEqual(plan.writes,[row(14,105)]);
});

test("a verified old UTC clock copy is retired on the first API scan", () => {
  assert.deepEqual(reconcile(site,[row(12,500),row(13,450)],[row(17,500),row(18,450)],true).remove,[12,13]);
  assert.deepEqual(reconcile(site,[row(12,500)],[row(17,500)],true).remove,[]);
  assert.deepEqual(reconcile(site,[row(12,400)],[row(17,500)],true).remove,[]);
  assert.deepEqual(reconcile(site,[row(12,500)],[row(17,500)]).remove,[]);
});

test("PowerTrack variable-length days preserve the following day's first hour", async () => {
  const {buildReadingsFromChartChunk} = await import("../server/scrapers/alsoenergy-browser");
  const startInclusive = new Date("2026-03-08T06:00Z");
  const next = new Date("2026-03-09T05:00Z");
  const output = buildReadingsFromChartChunk(7,
    {series:[{dataXy:[{x:+startInclusive,y:0},{x:+next,y:0}]}]},
    {series:[{units:10,dataBinned:Array(47*4).fill(1)}]},
    {startInclusive,endExclusive:new Date("2026-03-10T05:00Z")},timezone);
  assert.equal(output.length,47);
  assert.deepEqual(output[23].timestamp,next);
});
