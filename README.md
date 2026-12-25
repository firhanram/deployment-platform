# Deployment Platform

Turborepo monorepo. Requires Node.js 24.11.1+ and pnpm.

| App           | Stack                                                              |
| ------------- | ------------------------------------------------------------------ |
| `apps/web`    | React, Vite, TanStack Router/Query/Form/Store, Tailwind, shadcn/ui |
| `apps/server` | Effect, Cloudflare Worker and D1, deployed with Alchemy            |
| `apps/agent`  | Effect on Node.js, runs on the VPS                                 |
| `apps/e2e`    | Playwright                                                         |

`packages/agent-api` defines the agent endpoints with Effect's `HttpApi`. The server implements them, and the agent
calls them with a client built from the same definition.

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
web app as static assets, its D1 database, and the Cloudflare Access application and agent service token that protect
it. Deploying applies new migrations from `apps/server/migrations`.

Before the first deploy:

1. Create a Zero Trust team in the Cloudflare dashboard and keep the One-time PIN login method enabled.
2. Copy `apps/server/.env.example` to `apps/server/.env` and fill in the dashboard's hostname (in a zone on your
   account), the team domain, your email, the VPS's public IPv4 address and a random GitHub webhook secret
   (`openssl rand -hex 32`). The file is git-ignored, so none of these are committed.
3. Connect Alchemy to Cloudflare: `pnpm --filter @dp/server exec alchemy profile edit --add Cloudflare`. The profile
   needs permission to edit Workers, D1, DNS, Access and account API tokens. Alchemy creates the Worker's DNS token,
   limited to DNS in the sites' zone.
4. Optionally, to get an email when a deployment fails:
   1. Under **Compute & AI → Email Service → Email Sending**, onboard a domain in your account, such as the dashboard's
      own. Cloudflare adds its SPF, DKIM, DMARC and bounce records, which can take up to 15 minutes to work.
   2. Under **Compute & AI → Email Service → Email Routing → Destination Addresses**, add your `OWNER_EMAIL` and open
      the link Cloudflare sends to it.
      On the Workers Free plan, Email Service sends only to verified addresses, and the Worker's binding is limited to
      this one.
   3. Set `NOTIFICATION_FROM` in `apps/server/.env` to an address on the onboarded domain, such as
      `deployments@example.com`. Without it, nothing is sent.

Then run `pnpm run deploy`.

The Worker is served only on its hostname: its `workers.dev` and preview URLs are turned off. Access lets only your
email and the agent's service token through, and the Worker verifies the Access token again on every `/api` request.
The owner can use everything except `/api/agent/*`, and the agent only `/api/agent/*`.

A second Access application lets GitHub reach `/api/webhooks/github`, which checks GitHub's signature instead. The
Worker still asks for an Access token on every other path, including paths below the webhook's.

## GitHub

Pushes to a site's production branch deploy it. In the settings of the GitHub App
([ADR 0008](docs/adr/0008-connect-to-github-with-a-github-app.md)), turn on the webhook with:

- **Webhook URL:** `https://<dashboard hostname>/api/webhooks/github`
- **Secret:** the `GITHUB_WEBHOOK_SECRET` from `apps/server/.env`
- **Permissions:** Contents, read-only, which GitHub needs to send push events
- **Events:** Push

Adding a site lists the repositories the app is installed on. Set `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` in
`apps/server/.env`, from the app's **General** settings. GitHub downloads the private key in PKCS#1 format, so convert it
once with `openssl pkcs8 -topk8 -nocrypt -in downloaded.pem -out app-key.pem`. Without them, the dashboard says your
repositories could not be loaded.

GitHub's ping and the delivery log under **Advanced** show whether the Worker accepted a delivery and why it ignored
one.

Deploys keep their state in Cloudflare. `pnpm dev`, `pnpm test:stack` and `pnpm e2e` run everything locally, with
`ALCHEMY_STATE=local`, and need no Cloudflare account. In that mode every request to `localhost` is signed in as the
owner. A deploy refuses to run with `ALCHEMY_STATE=local`.

## GitHub Actions

`.github/workflows/deploy.yml` runs on every push to `main`. It deploys the Worker to the Alchemy stage
`live_firhanramadhan`, the one `pnpm run deploy` uses from the owner's Mac, then, if the
push changed the agent (`apps/agent`, `packages/agent-api` or the workspace's dependencies), updates the agent on the
VPS ([set up the VPS, step 12](docs/vps-setup.md#12-update-the-agent-from-github-actions)).

Add these repository secrets under **Settings → Secrets and variables → Actions**:

| Secret                  | Value                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | An API token that can edit Workers, D1, DNS, Access and account API tokens             |
| `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account ID                                                              |
| `DASHBOARD_HOSTNAME`    | As in `apps/server/.env`                                                               |
| `ACCESS_TEAM_DOMAIN`    | As in `apps/server/.env`                                                               |
| `OWNER_EMAIL`           | As in `apps/server/.env`                                                               |
| `VPS_IPV4`              | As in `apps/server/.env`                                                               |
| `GH_WEBHOOK_SECRET`     | `GITHUB_WEBHOOK_SECRET` from `apps/server/.env` (GitHub reserves the `GITHUB_` prefix) |
| `GH_APP_ID`             | `GITHUB_APP_ID` from `apps/server/.env`                                                |
| `GH_APP_PRIVATE_KEY`    | `GITHUB_APP_PRIVATE_KEY` from `apps/server/.env`                                       |
| `DNS_ZONE`              | Optional, as in `apps/server/.env`                                                     |
| `NOTIFICATION_FROM`     | Optional, as in `apps/server/.env`                                                     |
| `TS_OAUTH_CLIENT_ID`    | The Tailscale OAuth client's ID                                                        |
| `TS_OAUTH_SECRET`       | The Tailscale OAuth client's secret                                                    |
| `VPS_SSH_HOST`          | The VPS's Tailscale IP address or MagicDNS name                                        |
| `VPS_SSH_USER`          | The admin user that owns `/opt/deployment-platform`                                    |

## VPS

The agent runs on a VPS, as an unprivileged user with rootless Docker and Caddy. [Set up the VPS](docs/vps-setup.md)
covers installing them, the agent's `systemd` service and its secrets. The files it installs are in `deploy/vps`.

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
