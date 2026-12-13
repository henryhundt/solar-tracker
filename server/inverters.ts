import { mergeFaults } from "./fault-state";
import { pool } from "./db";
import type { InverterFaultSnapshot, InverterOverview, InverterReading } from "@shared/inverters";

export async function saveInverterReadings(siteId: number, rows: InverterReading[]) {
  if (!rows.length) return;
  const unique = new Map(rows.map(row => [JSON.stringify([row.deviceId, Date.parse(row.timestamp)]), row]));
  await pool.query(`
    INSERT INTO inverter_readings (site_id, device_id, name, timestamp, power_w)
    SELECT DISTINCT ON ("deviceId", timestamp) $1, "deviceId", name, timestamp, "powerW"
    FROM jsonb_to_recordset($2::jsonb)
      AS r("deviceId" text, name text, timestamp timestamptz, "powerW" double precision)
    ON CONFLICT (site_id, device_id, timestamp)
    DO UPDATE SET name = EXCLUDED.name, power_w = EXCLUDED.power_w
  `, [siteId, JSON.stringify(Array.from(unique.values()))]);
}

export async function saveInverterFaults(siteId: number, rows: InverterFaultSnapshot[]) {
  if (!rows.length) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize first inserts as well as updates, including concurrent external feeds.
    await client.query("SELECT id FROM sites WHERE id=$1 FOR UPDATE", [siteId]);
    const current = await client.query("SELECT device_id,checked_at,faults FROM inverter_fault_status WHERE site_id=$1", [siteId]);
    const previous = new Map(current.rows.map(r => [r.device_id, r]));
    const accepted = [];
    for (const row of rows.slice().sort((a,b) => Date.parse(a.checkedAt) - Date.parse(b.checkedAt))) {
      const old = previous.get(row.deviceId);
      const checked = new Date(row.checkedAt);
      if (old && old.checked_at >= checked) continue;
      const faults = mergeFaults(old?.faults ?? [], old?.checked_at.toISOString(), row);
      accepted.push({ ...row, checkedAt: checked.toISOString(), faults });
      previous.set(row.deviceId, {checked_at: checked, faults});
    }
    if (accepted.length) await client.query(`
      WITH incoming AS (
        SELECT * FROM jsonb_to_recordset($2::jsonb)
          AS r("deviceId" text, name text, "checkedAt" timestamptz, complete boolean, faults jsonb)
      ), audit AS (
        INSERT INTO inverter_fault_history(site_id,device_id,checked_at,complete,faults)
        SELECT $1,"deviceId","checkedAt",complete,faults FROM incoming
      )
      INSERT INTO inverter_fault_status (site_id,device_id,name,checked_at,complete,faults)
      SELECT DISTINCT ON ("deviceId") $1,"deviceId",name,"checkedAt",complete,faults FROM incoming
      ORDER BY "deviceId","checkedAt" DESC
      ON CONFLICT (site_id,device_id) DO UPDATE SET name=EXCLUDED.name,checked_at=EXCLUDED.checked_at,
        complete=EXCLUDED.complete,faults=EXCLUDED.faults
      WHERE inverter_fault_status.checked_at < EXCLUDED.checked_at
    `, [siteId, JSON.stringify(accepted)]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function latestInverterReadings(siteId: number): Promise<InverterOverview[]> {
  const result = await pool.query(`
    WITH power AS (
      SELECT DISTINCT ON (device_id) device_id, name, timestamp, power_w
      FROM inverter_readings WHERE site_id = $1 ORDER BY device_id, timestamp DESC
    ), status AS (SELECT * FROM inverter_fault_status WHERE site_id = $1)
    SELECT device_id AS "deviceId", coalesce(power.name,status.name) AS name,
      timestamp, power_w AS "powerW", checked_at AS "faultCheckedAt", complete AS "faultsComplete", faults
    FROM power FULL JOIN status USING (device_id)
    ORDER BY jsonb_array_length(faults) DESC NULLS LAST, device_id
  `, [siteId]);
  return result.rows;
}

export async function inverterHistory(siteId: number, deviceId: string): Promise<InverterReading[]> {
  const result = await pool.query(`
    SELECT device_id AS "deviceId", name, timestamp, power_w AS "powerW"
    FROM inverter_readings WHERE site_id = $1 AND device_id = $2
      AND timestamp >= (
        SELECT max(timestamp) - interval '24 hours' FROM inverter_readings
        WHERE site_id = $1 AND device_id = $2
      )
    ORDER BY timestamp
  `, [siteId, deviceId]);
  return result.rows;
}
