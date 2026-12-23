ALTER TABLE deployments ADD COLUMN deliveryId TEXT;

CREATE UNIQUE INDEX deployments_by_delivery ON deployments (siteId, deliveryId);
