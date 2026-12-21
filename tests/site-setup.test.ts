import test from "node:test";
import assert from "node:assert/strict";
import { siteKeys, setupSchema } from "../shared/site-setup";

test("SolarEdge login and API access share an identity, SMA has its own", () => {
  const keys = (scraperType:string) => siteKeys({scraperType,siteIdentifier:" 2345 "});
  assert.deepEqual(keys("solaredge_browser"),keys("solaredge_api"));
  assert.notDeepEqual(keys("sma_browser"),keys("solaredge_api"));
});

test("AlsoEnergy checks PowerTrack keys and legacy numeric API IDs", () => {
  const scraperType = "alsoenergy";
  const both = siteKeys({scraperType,siteIdentifier:"s321",providerConfig:{apiSiteId:"172"}});
  assert.deepEqual(both,["ae:S321","ae:172"]);
  assert.ok(both.includes(siteKeys({scraperType,siteIdentifier:"172"})[0]));
});

test("meter matching ignores display pages, query strings and scheme but keeps device paths", () => {
  const keys = (url:string) => siteKeys({scraperType:"egauge",url});
  assert.deepEqual(keys("http://EXAMPLE.org/proxy/meter/classic.html?v=1"),keys("https://example.org/proxy/meter/"));
  assert.notDeepEqual(keys("https://example.org/a"),keys("https://example.org/b"));
});

test("imports reject invalid time zones, empty selections and negative capacities", () => {
  const site = {siteName:"Test",siteId:"900"};
  const body = {scraperType:"solaredge_api",timezone:"America/Denver",sites:[site]};
  assert.ok(setupSchema.safeParse(body).success);
  for (const change of [{timezone:"invalid"}, {sites:[]}, {sites:[{...site,dcCapacityKw:-10}]}]) {
    assert.ok(!setupSchema.safeParse({...body,...change}).success);
  }
});
