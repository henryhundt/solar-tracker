import { pool } from "./db";
import type { SiteHealth } from "@shared/schema";

// Use the entire retained series, independently of dashboard filters and sync time.
export async function siteHealth(ids: number[], now = new Date()) {
  const result = await pool.query<SiteHealth & {id: number}>(`
    SELECT s.id,
      to_char($2::timestamptz AT TIME ZONE s.timezone,'YYYY-MM-DD') AS "localToday",
      to_char(latest.timestamp AT TIME ZONE s.timezone,'YYYY-MM-DD') AS "lastReadingDay",
      to_char(positive.timestamp AT TIME ZONE s.timezone,'YYYY-MM-DD') AS "lastProductionDay",
      t.checked_at AS "telemetryCheckedAt", t.last_success_at AS "telemetrySuccessAt",
      t.outcome AS "telemetryOutcome", t.devices AS "telemetryDevices"
    FROM sites s
    LEFT JOIN telemetry_checks t ON t.site_id=s.id
    LEFT JOIN LATERAL (SELECT timestamp FROM readings WHERE site_id=s.id AND timestamp <= $2
      ORDER BY timestamp DESC LIMIT 1) latest ON true
    LEFT JOIN LATERAL (SELECT timestamp FROM readings WHERE site_id=s.id AND timestamp <= $2
      AND energy_wh>0 ORDER BY timestamp DESC LIMIT 1) positive ON true
    WHERE s.id=ANY($1::int[])
  `, [ids, now]);
  return new Map(result.rows.map(({id,...health}) => [id,health]));
}
