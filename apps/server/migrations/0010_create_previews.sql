CREATE TABLE previews (
  deploymentId TEXT PRIMARY KEY REFERENCES deployments (id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  image BLOB,
  capturedAt TEXT,
  claimedAt TEXT
);

CREATE INDEX previews_by_status ON previews (status);

INSERT INTO previews (deploymentId, status)
SELECT id, 'pending' FROM deployments WHERE status = 'live';
