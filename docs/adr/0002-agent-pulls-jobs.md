# The agent pulls jobs from the dashboard

Status: accepted

The agent asks the dashboard for work every 5 seconds over HTTPS, and the dashboard never connects to the agent. The VPS therefore needs no control endpoint or open port, and queued jobs simply wait while the agent is offline.

## Considered options

- **Dashboard calls the agent through Cloudflare Tunnel:** starts jobs immediately, but adds an API on the VPS that must be secured.
- **Tailscale:** a Worker cannot join a tailnet.
- **GitHub Actions over SSH:** gives GitHub an SSH key, and requires SSH to be reachable from its runners.

## Consequences

- A deployment can take up to 5 seconds to start.
- A crashed agent cannot report failure, so jobs need heartbeats and a scheduled check.
