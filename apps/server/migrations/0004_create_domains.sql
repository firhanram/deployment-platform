CREATE TABLE domains (
  id TEXT PRIMARY KEY,
  siteId TEXT NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  hostname TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  dnsRecordId TEXT,
  status TEXT NOT NULL,
  failureReason TEXT,
  updatedAt TEXT NOT NULL
);

CREATE UNIQUE INDEX domains_one_address_per_site ON domains (siteId)
WHERE kind = 'address';
