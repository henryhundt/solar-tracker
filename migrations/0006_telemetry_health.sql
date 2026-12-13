CREATE TABLE telemetry_checks (
  site_id integer PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL,
  last_success_at timestamptz,
  outcome text NOT NULL CHECK (outcome IN ('ok','partial','failed','empty')),
  devices integer NOT NULL
);
CREATE TABLE inverter_fault_history (
  site_id integer NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  checked_at timestamptz NOT NULL,
  complete boolean NOT NULL,
  faults jsonb NOT NULL,
  PRIMARY KEY(site_id, device_id, checked_at)
);
INSERT INTO inverter_fault_history SELECT site_id,device_id,checked_at,complete,faults FROM inverter_fault_status;
CREATE INDEX readings_positive_time_idx ON readings(site_id, timestamp DESC) WHERE energy_wh > 0;
