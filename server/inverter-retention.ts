import { pool } from "./db";

// Leave the newest 24-hour chart for every device intact, including offline units.
export async function inverterInventory(siteId: number) {
  const result = await pool.query(`
    SELECT count(*)::int AS samples, count(DISTINCT device_id)::int AS devices,
      min(timestamp) AS oldest, max(timestamp) AS newest,
      count(*) FILTER (WHERE timestamp < now() - interval '90 days')::int AS older90,
      count(*) FILTER (WHERE timestamp < now() - interval '18 months')::int AS older18months
    FROM inverter_readings WHERE site_id=$1`, [siteId]);
  return result.rows[0];
}

export async function pruneInverterBatch(siteId: number, policy = process.env.INVERTER_RETENTION, limit = 1000) {
  if (policy !== "90 days" && policy !== "18 months") return 0;
  const result = await pool.query(`
    WITH latest AS (
      SELECT device_id,max(timestamp) AS newest FROM inverter_readings WHERE site_id=$1 GROUP BY device_id
    ), candidates AS (
      SELECT r.site_id,r.device_id,r.timestamp FROM inverter_readings r JOIN latest l USING (device_id)
      WHERE r.site_id=$1 AND r.timestamp < now() - $2::interval
        AND r.timestamp < l.newest - interval '24 hours'
      ORDER BY r.device_id,r.timestamp LIMIT $3 FOR UPDATE OF r SKIP LOCKED
    )
    DELETE FROM inverter_readings r USING candidates c
    WHERE (r.site_id,r.device_id,r.timestamp)=(c.site_id,c.device_id,c.timestamp)
  `,[siteId,policy,limit]);
  return result.rowCount ?? 0;
}
