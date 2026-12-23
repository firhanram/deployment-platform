ALTER TABLE deployments ADD COLUMN imageRemovedAt TEXT;
ALTER TABLE deployments ADD COLUMN rollbackStatus TEXT;
ALTER TABLE deployments ADD COLUMN rollbackFailureReason TEXT;
