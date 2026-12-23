import * as Cloudflare from "@alchemy.run/cloudflare";
import { migrationsDirectory } from "./migrations.ts";

export const Database = Cloudflare.D1.Database("Database", {
  migrations: migrationsDirectory,
});
