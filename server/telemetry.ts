import type { InverterFaultSnapshot, InverterReading } from "@shared/inverters";
import { pool } from "./db";
import { saveInverterFaults, saveInverterReadings } from "./inverters";

export function collectTelemetry(siteId: number) {
  let failed = false;
  let attempted = false;
  const devices = new Set<string>();
  const expected = new Set<string>();
  const unavailable = () => { failed = true; attempted = true; };
  const power = async (rows: InverterReading[]) => {
    attempted = true;
    try {
      await saveInverterReadings(siteId, rows);
      rows.forEach(row => devices.add(row.deviceId));
    } catch { unavailable(); }
  };
  const faults = async (rows: InverterFaultSnapshot[]) => {
    attempted = true;
    rows.forEach(row => expected.add(row.deviceId));
    try { await saveInverterFaults(siteId, rows); } catch { unavailable(); }
  };
  async function finish() {
    const incomplete = failed || Array.from(expected).some(id => !devices.has(id));
    const outcome = devices.size ? (incomplete ? "partial" : "ok") : failed ? "failed" : "empty";
    console.log(`Inverter check for site ${siteId}: ${outcome}, ${devices.size} devices with power data`);
    await pool.query(`
      INSERT INTO telemetry_checks (site_id,checked_at,last_success_at,outcome,devices)
      VALUES ($1,now(),CASE WHEN $2::text='ok' THEN now() END,$2,$3)
      ON CONFLICT (site_id) DO UPDATE SET checked_at=excluded.checked_at, outcome=excluded.outcome,
        devices=excluded.devices, last_success_at=coalesce(excluded.last_success_at,telemetry_checks.last_success_at)
      WHERE telemetry_checks.checked_at < excluded.checked_at
    `,[siteId,outcome,devices.size]);
  }
  return { power, faults, unavailable, finish, attempted: () => attempted };
}
