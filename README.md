# Deployment Platform

Turborepo monorepo. Requires Node.js 24.11.1+ and pnpm.

| App           | Stack                                                              |
| ------------- | ------------------------------------------------------------------ |
| `apps/web`    | React, Vite, TanStack Router/Query/Form/Store, Tailwind, shadcn/ui |
| `apps/server` | Effect, Cloudflare Worker and D1, deployed with Alchemy            |
| `apps/e2e`    | Playwright                                                         |

See the [architecture](docs/architecture.md), [dashboard design](DESIGN.md), [decision records](docs/adr) and [glossary](GLOSSARY.md) for the planned design.

## Commands

```bash
pnpm install
pnpm dev        # web on :5173, API on :3000
pnpm dev:web    # web only
pnpm dev:server # API only, a local Worker and D1 database
pnpm build
pnpm test       # Vitest unit tests, against in-memory SQLite
pnpm test:stack # the whole Worker in workerd, against a local D1 database
pnpm e2e        # Playwright, against the Worker serving the built web app
pnpm typecheck
pnpm lint
pnpm format
pnpm run deploy # build the web app and deploy the Worker to Cloudflare (`pnpm deploy` is a pnpm built-in)
```

Before the first e2e run: `pnpm e2e:install`.

The web dev server proxies `/api` to `API_URL` (default `http://localhost:3000`).
The local Worker listens on `PORT` (default `3000`).

## Cloudflare

`apps/server/alchemy.run.ts` declares the infrastructure: one Worker that serves the API under `/api` and the built
web app as static assets, and its D1 database. Deploying applies new migrations from `apps/server/migrations`.

Connect Alchemy to Cloudflare once, then deploy:

```bash
pnpm --filter @dp/server exec alchemy profile edit --add Cloudflare
pnpm run deploy
```

Deploys keep their state in Cloudflare. `pnpm dev`, `pnpm test:stack` and `pnpm e2e` run everything locally, with
`ALCHEMY_STATE=local`, and need no Cloudflare account.

The API has no authentication yet. Until [the caller is verified](https://github.com/firhanram/deployment-platform/issues/2),
anyone with the Worker's address can use it.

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

apps/server/migrations/   numbered SQL files, applied to D1 on deploy and to SQLite in tests
```

To add a server feature, register its API in `src/api.ts` and its layers in `src/app.ts`, and add its tables as a new
file in `migrations`.
