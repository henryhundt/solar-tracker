import assert from "node:assert/strict";
import test from "node:test";
import { orderSites, productionSummary, sitePath } from "../client/src/lib/portfolio";
import type { PublicSite } from "../shared/schema";

const now = new Date("2026-04-02T00:30:00Z");
const site = (id: number, name: string, day: string) => ({
  id, name, status: "idle", lastSyncedAt: now,
  health: { localToday: day, lastReadingDay: day, lastProductionDay: day },
} as PublicSite);

test("a failed sync and stale production on one site count once, before other alerts", () => {
  const good = site(1, "A", "2026-04-02");
  const old = site(2, "B", "2026-04-02");
  old.health!.lastReadingDay = "2026-03-29";
  const failed = {...old, id: 3, name: "C", status: "error" as const};
  const never = {...good, id: 4, name: "D", lastSyncedAt:null};
  const list = orderSites([never, old, failed, good], now);
  assert.deepEqual(list.review.map(s => s.id), [3,2,4]);
  assert.deepEqual(list.all.map(s => s.id), [1,2,3,4]);
  assert.equal(sitePath(4,true), "/?site=4&view=all");
});

test("site-local dates, zero vs missing days, closed-day production, and scoped totals", () => {
  const west = site(1, "West", "2026-04-01");
  const east = site(2, "East", "2026-04-02");
  const points = [
    {siteId:1,date:"2026-03-02",energyWh:100},
    {siteId:1,date:"2026-03-03",energyWh:200},
    {siteId:1,date:"2026-03-31",energyWh:0},
    {siteId:1,date:"2026-04-01",energyWh:300},
    {siteId:1,date:"2026-04-02",energyWh:700},
    {siteId:2,date:"2026-04-01",energyWh:400},
    {siteId:2,date:"2026-04-02",energyWh:50},
  ];
  const single = productionSummary([west],points,now);
  assert.equal(single.chart.length,30);
  assert.equal(single.latest.get(1)?.date,"2026-03-03");
  assert.equal(single.chart[1].wh,null);
  assert.equal(single.chart.at(-2)?.wh,0);
  assert.equal(single.total,500);
  assert.equal(single.change,400);
  assert.equal(single.average,500/3);
  const all = productionSummary([west,east],points,now);
  assert.equal(all.total,950);
  assert.equal(all.peak.wh,700);
  assert.equal(all.reporting,2);
  assert.equal(all.latest.get(2)?.date,"2026-04-01");
  assert.equal(productionSummary([east],[],now).average,null);
});
