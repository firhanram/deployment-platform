ALTER TABLE deployments ADD COLUMN failureEmail TEXT;
ALTER TABLE deployments ADD COLUMN failureEmailAttempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX deployments_by_failure_email ON deployments (finishedAt)
WHERE failureEmail = 'pending';
