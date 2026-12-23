import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { migrationsDirectory } from "./migrations.ts";

const applyMigrations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const files = readdirSync(migrationsDirectory)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const statements = readFileSync(join(migrationsDirectory, file), "utf8")
      .split(/;\s*$/m)
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "");
    for (const statement of statements) {
      yield* sql.unsafe(statement);
    }
  }
});

// The same migration files D1 applies on deploy, run against an in-memory SQLite database.
export const testDatabaseLayer = Layer.effectDiscard(applyMigrations).pipe(
  Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
);
