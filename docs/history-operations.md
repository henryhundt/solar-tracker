# History refresh and follow-up work

## Production behavior

Migration 0005 creates a per-site refresh record. It leaves existing readings unchanged. Deploy the web and scheduled services together. The first sync scans the 18-month retention window. After a successful scan, subsequent requests overlap the latest sample by 48 elapsed hours. A source configuration change, empty database or 30 days since the last scan triggers another full scan. This allows late data to return without assuming production existed before commissioning. Failed writes and AlsoEnergy summary-only responses do not record a full scan. A scan records a successful request and write, not proof that a provider has supplied every interval.

SolarEdge requests use site calendar dates. Explicit offsets take precedence. For a repeated offset-free hour, SolarEdge API readings use the first occurrence then the second in response order. Daily fallback values have null power. The first API refresh can retire old UTC-host copies where two or more distinct positive values and every positive legacy hour agree with the provider. Old rows without enough evidence can remain. Compare suspicious dates with provider exports before any manual repair. No migration guesses historical timestamps or restores readings previously deleted.

Check the deployed web health endpoint and both Railway deployment statuses. After sync, compare the site's most recent completed local days against provider totals. A read-only check for mixed representations on SolarEdge sites follows. Investigate any returned rows before changing history.

```sql
SELECT r.site_id, (r.timestamp AT TIME ZONE s.timezone)::date AS day,
       sum(r.energy_wh) FILTER (WHERE r.power_w IS NULL) AS summary_wh,
       sum(r.energy_wh) FILTER (WHERE r.power_w IS NOT NULL) AS interval_wh
FROM readings r JOIN sites s ON s.id = r.site_id
WHERE s.scraper_type IN ('solaredge_api','solaredge_browser')
GROUP BY 1,2 HAVING bool_or(r.power_w IS NULL) AND bool_or(r.power_w IS NOT NULL);
```

If the release fails, pause scheduled runs and redeploy the prior web revision. Leave the additive table and migration ledger intact. The previous sync worker replaces whole ranges, so keep it paused until a safe worker is available. Redeploying code cannot undo data writes.

## Inverter checks and regression suite

See [inverter operations](inverter-readings.md) for the freshness policy and retention settings. Migration 0006 adds collection status, a fault history initialized from existing checks, and a positive production index. A successful sync reflects completion of a provider request. Check Last reading and Last positive day when investigating stale sites. For SolarEdge, compare the daily dashboard cross-check, latest positive timestamp and inverter check in the service logs before drawing conclusions about an outage.

CI runs unit tests, browser fixtures, a production build, migrations twice and integration tests against PostgreSQL 16. For local integration tests use an isolated, disposable database with DATABASE_URL set and no admin credentials. Install the locked dependencies and Playwright Chromium, run npm run build, run npm run migrate twice, then run node --import tsx --test tests/integration/*.test.ts. These tests start a local web server, create sites and exercise the real storage and route handlers. Never use production for the integration suite.
