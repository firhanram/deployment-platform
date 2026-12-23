# Deploy any repository the dashboard sends

Status: accepted

The agent deploys whichever repository a job names, without checking it against a list on the VPS. This replaces the list of allowed repositories in [ADR 0005](./0005-restrict-what-the-agent-can-do.md) and [ADR 0008](./0008-connect-to-github-with-a-github-app.md). Adding a site no longer needs a second, manual step on the VPS.

## Considered options

- **A list of repositories on the VPS:** a compromised dashboard cannot widen what is deployed, but every new site needs the owner to edit the list over SSH, and a forgotten entry makes deployments fail.
- **A list of GitHub accounts on the VPS, such as `owner/*`:** blocks other people's repositories without a step per site, but still adds a setting to keep in step with the dashboard.

## Consequences

- A compromised dashboard can make the VPS clone, build and run any public repository, and any private repository the agent's GitHub token can read. Cloudflare Access in front of the dashboard is what prevents this.
- What a deployed repository can reach is still limited by rootless Docker, the agent's `systemd` restrictions and the limits on each build, so the VPS should still run nothing else.
- The agent's GitHub token decides which private repositories can be deployed, so it should cover only those meant for deployment.
