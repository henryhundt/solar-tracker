CREATE TABLE history_refresh (
  site_id integer PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  source_key text NOT NULL,
  refreshed_at timestamptz NOT NULL
);
