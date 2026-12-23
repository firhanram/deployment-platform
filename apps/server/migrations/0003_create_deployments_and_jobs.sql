CREATE TABLE deployments (
  id TEXT PRIMARY KEY,
  siteId TEXT NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  branch TEXT NOT NULL,
  "commit" TEXT NOT NULL DEFAULT '',
  commitMessage TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  failedStep TEXT,
  failureReason TEXT,
  createdAt TEXT NOT NULL,
  finishedAt TEXT
);

CREATE INDEX deployments_by_site ON deployments (siteId, createdAt);

CREATE TABLE deployment_steps (
  deploymentId TEXT NOT NULL REFERENCES deployments (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  startedAt TEXT NOT NULL,
  finishedAt TEXT,
  PRIMARY KEY (deploymentId, name)
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  siteId TEXT NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  deploymentId TEXT REFERENCES deployments (id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  heartbeatAt TEXT,
  createdAt TEXT NOT NULL
);

CREATE INDEX jobs_by_status ON jobs (status, createdAt);

CREATE TABLE agent_status (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lastSeenAt TEXT NOT NULL
);
