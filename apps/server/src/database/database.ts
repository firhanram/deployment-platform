import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Config, Effect, Layer } from "effect";
import { MigrationsLayer } from "./migrations.ts";

export const databaseLayer = (filename: string) =>
  MigrationsLayer.pipe(Layer.provideMerge(SqliteClient.layer({ filename })));

export const DatabaseLive = Layer.unwrap(
  Effect.gen(function* () {
    const filename = yield* Config.String("DATABASE_FILE").pipe(
      Config.withDefault("data/app.db"),
    );
    yield* Effect.sync(() => mkdirSync(dirname(filename), { recursive: true }));
    return databaseLayer(filename);
  }),
);
