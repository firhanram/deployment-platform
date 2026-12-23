# Restrict the agent with fixed jobs and rootless Docker

Status: accepted

The agent accepts only a closed set of jobs that carry data, never commands, and it runs as an unprivileged user with rootless Docker. Allowing only certain commands is not enough on its own, because access to a normal Docker daemon is equivalent to root on the VPS.

## Considered options

- **A generic "run command" job:** flexible, but a compromised dashboard could run anything.
- **Standard Docker:** easier to set up, but gives the agent root-equivalent access.
- **gVisor for builds:** stronger isolation, but slower. It can be added later, since only the owner's repositories are built.

## Consequences

- Every new capability needs a new job type in both the server and the agent.
- ~~The allowed repositories are configured on the VPS, separately from the dashboard.~~ Replaced by [ADR 0010](./0010-deploy-any-repository-the-dashboard-sends.md): the agent deploys any repository the dashboard sends.
- A compromised agent could still affect deployed sites and their environment variables, so nothing else important should run on the VPS.
