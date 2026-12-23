ALTER TABLE domains ADD COLUMN createdAt TEXT NOT NULL DEFAULT '';

UPDATE domains SET createdAt = updatedAt;

CREATE INDEX domains_by_site ON domains (siteId, createdAt);
