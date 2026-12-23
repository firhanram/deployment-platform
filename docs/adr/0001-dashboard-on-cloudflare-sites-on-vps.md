# Run the dashboard on Cloudflare and the sites on a VPS

Status: accepted

The dashboard runs as a Cloudflare Worker with D1, and the sites it deploys run in Docker on a VPS. The dashboard fits the free plan and stays available when the VPS is down, while the VPS can run builds and long-lived server-side sites, which Workers on the free plan cannot.

## Considered options

- **Everything on Cloudflare:** Containers and Workers for Platforms need a paid plan.
- **Everything on the VPS:** one place to run, but the dashboard would go down with the server it manages.
- **Coolify or Dokploy:** would replace the dashboard, and building it is the point of this project.

## Consequences

- `apps/server` moves from Node.js and local SQLite to the Workers runtime and D1, which has no interactive transactions.
- The two halves need a way to communicate. See [ADR 0002](./0002-agent-pulls-jobs.md).
