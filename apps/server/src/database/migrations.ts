import { SqliteMigrator } from "@effect/sql-sqlite-node";
import { createSitesTable } from "../features/sites/sites.migration.ts";

export const MigrationsLayer = SqliteMigrator.layer({
  loader: SqliteMigrator.fromRecord({
    "0001_create_sites": createSitesTable,
  }),
});
