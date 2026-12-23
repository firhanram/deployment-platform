# Deployment Platform

Turborepo monorepo. Requires Node.js 22.19+ and pnpm.

| App           | Stack                                                              |
| ------------- | ------------------------------------------------------------------ |
| `apps/web`    | React, Vite, TanStack Router/Query/Form/Store, Tailwind, shadcn/ui |
| `apps/server` | Effect, SQLite (`node:sqlite`)                                     |
| `apps/e2e`    | Playwright                                                         |

See the [architecture](docs/architecture.md), [dashboard design](DESIGN.md), [decision records](docs/adr) and [glossary](GLOSSARY.md) for the planned design.

## Commands

```bash
pnpm install
pnpm dev        # web on :5173, API on :3000
pnpm dev:web    # web only
pnpm dev:server # API only
pnpm build
pnpm test       # Vitest
pnpm e2e        # Playwright, against the built web app
pnpm typecheck
pnpm lint
pnpm format
```

Before the first e2e run: `pnpm e2e:install`.

The web dev server proxies `/api` to `API_URL` (default `http://localhost:3000`).
The server reads `HOST` (default `127.0.0.1`), `PORT` (default `3000`) and `DATABASE_FILE` (default `data/app.db`,
relative to `apps/server`).

## Docker

Run from the repository root:

```bash
docker build -f apps/server/Dockerfile -t deployment-platform-server .
docker run --rm -p 127.0.0.1:3000:3000 -v deployment-platform-data:/data deployment-platform-server
```

The API has no authentication yet, so keep the port bound to `127.0.0.1`.

The SQLite database is stored in the `deployment-platform-data` volume.

## Structure

Code is grouped by feature, and each feature is split by responsibility.

```
apps/web/src/features/<feature>/
  components/   UI only
  hooks/        connects UI to data, state and rules
  model/        types and business rules, no React
  api/          HTTP calls and TanStack Query
  store/        client state (TanStack Store)

apps/server/src/features/<feature>/
  *.api.ts         HTTP contract
  *.handlers.ts    HTTP to service
  *.service.ts     business logic
  *.repository.ts  SQL
  *.model.ts       schemas and domain errors
  *.migration.ts   tables
```

To add a server feature, register its API in `src/api.ts`, its layers in `src/app.ts`
and its migration in `src/database/migrations.ts`.
