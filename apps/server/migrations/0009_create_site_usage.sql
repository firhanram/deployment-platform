CREATE TABLE site_usage (
  siteId TEXT PRIMARY KEY REFERENCES sites (id) ON DELETE CASCADE,
  memoryBytes INTEGER NOT NULL,
  memoryLimitBytes INTEGER NOT NULL,
  measuredAt TEXT NOT NULL
);
