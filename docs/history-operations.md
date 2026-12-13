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

## 5. Inverter reliability

- Start with server/inverters.ts and the SMA and SolarEdge fault collectors. Keep the last known active code with its original observed time when a partial report omits it. Mark it unconfirmed. Clear only on a newer complete snapshot or explicit resolution. Test an old report arriving after a newer one.
- Track telemetry success and failure independently of production sync. Show stale power, partial coverage and last successful check in InverterPanel. Refresh open panels after external submissions. Verify a failed device fetch leaves site energy intact.
- Agree on inverter retention before deleting any data. Measure per-site row counts and age distribution, test batched pruning on a copy, and preserve latest device state and fault history. Verify query plans for the 24-hour view.

## 6. Regression coverage

CI runs unit tests, mocked browser tests and tests/integration/history.test.ts on migrated PostgreSQL 16. For a local database run the build, set DATABASE_URL to a disposable database, run npm run migrate twice, then run node --import tsx --test tests/integration/*.test.ts. Use synthetic credentials and fixtures.

Extend coverage with concurrent sync claims, site edits during collection, partial hardware responses, repeated external submissions and out-of-order fault clears. Compare daily summary, CSV and database totals for the same 23-hour and 25-hour site days with the browser and server in different zones. Include an interrupted multi-chunk scan and a retry after provider rate limiting. Confirm no checkpoint advances on failure and reruns are idempotent.
