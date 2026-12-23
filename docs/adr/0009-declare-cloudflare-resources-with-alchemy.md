# Declare Cloudflare resources with Alchemy

Status: accepted

The Worker, its D1 database and its static assets are declared in TypeScript with Alchemy, in `apps/server/alchemy.run.ts`. Alchemy is built on Effect, like the server, so the Worker's bindings and the resources behind them live in one typed program, and the same Stack runs on Cloudflare, under `alchemy dev` and in tests.

## Considered options

- **Wrangler:** Cloudflare's own tool, but resources would live in a `wrangler.jsonc` beside the code, and migrations, local runs and tests would each need their own setup.

## Consequences

- Alchemy v2 is in beta, so upgrades can break the Stack.
- Migrations are `.sql` files in `apps/server/migrations`. Alchemy applies them on deploy, and unit tests apply the same files to an in-memory SQLite database.
- `@effect/sql-d1` reports every D1 failure as an unknown error, so the server cannot rely on constraint errors. It detects conflicts with `ON CONFLICT DO NOTHING RETURNING` instead.
- Deploys keep their state in Cloudflare. Local development and tests use local state and need no account.
