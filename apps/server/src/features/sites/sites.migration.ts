import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const createSitesTable = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE sites (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      createdAt TEXT NOT NULL
    )
  `;
});
