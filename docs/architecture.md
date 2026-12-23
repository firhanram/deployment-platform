# Architecture

A private, single-user deployment platform. The dashboard runs on Cloudflare's free plan. The sites it deploys run on a VPS.

This describes the **target** design. Today only creating and listing sites exists, on Node.js and a local SQLite file. Progress is tracked in [GitHub issues](https://github.com/firhanram/deployment-platform/issues).

Terms are defined in the [glossary](../GLOSSARY.md). The reasons behind the main choices are in the [decision records](./adr).

## System overview

```mermaid
flowchart LR
  Owner([Owner])
  Visitor([Visitor])
  GitHub[GitHub]

  subgraph Cloudflare
    Access[Cloudflare Access]
    Worker["Dashboard Worker<br/>apps/web + apps/server"]
    D1[(D1)]
    Logs["Log stream<br/>Durable Object"]
    DNS[Cloudflare DNS]
  end

  subgraph VPS
    Agent["Agent<br/>apps/agent"]
    Docker[Rootless Docker]
    Caddy[Caddy]
    Site[Site containers]
  end

  Owner --> Access
  Access --> Worker
  Worker --> D1
  Worker --> Logs
  Worker -->|create or delete record| DNS
  Agent -->|claim jobs, report status, send logs| Access
  GitHub -->|signed push webhook| Worker
  Agent -->|clone| GitHub
  Agent --> Docker
  Agent -->|set routes| Caddy
  Docker --> Site
  Visitor -->|HTTPS| Caddy
  Caddy --> Site
```

The agent opens every connection between the two sides. Nothing connects to the agent.

| Part                 | Responsibility                                           | Runs on              |
| -------------------- | -------------------------------------------------------- | -------------------- |
| `apps/web`           | Dashboard UI                                             | Worker static assets |
| `apps/server`        | API, job queue, DNS records                              | Worker               |
| `packages/agent-api` | API definition shared by server and agent                | Library              |
| `apps/agent`         | Clones, builds, runs and routes sites                    | VPS, under `systemd` |
| D1                   | Sites, deployments, jobs, domains, environment variables | Cloudflare           |
| Durable Object       | Live and stored logs, one per deployment                 | Cloudflare           |
| Caddy                | Hostname routing and HTTPS certificates                  | VPS                  |

## Deploying a site

```mermaid
sequenceDiagram
  actor Owner
  participant Dashboard
  participant Agent
  participant Docker
  participant Caddy

  Owner->>Dashboard: Deploy
  Dashboard->>Dashboard: Save deployment and job as queued
  loop Every 5 seconds
    Agent->>Dashboard: Claim a job
  end
  Dashboard-->>Agent: Deploy job
  Note over Dashboard: Deployment is building
  Agent->>Agent: Validate job, clone repository
  Agent->>Docker: Build in a temporary container
  Agent-->>Dashboard: Step progress, logs and heartbeats
  Agent->>Docker: Start the new container
  Agent->>Docker: Health check
  alt Healthy
    Agent->>Caddy: Route hostname to the new container
    Agent->>Docker: Remove the old container
    Agent->>Dashboard: Report live
  else Any step fails
    Agent->>Docker: Remove the new container
    Agent->>Dashboard: Report failed, with step and reason
  end
```

Traffic moves only after the health check passes, so a failed deployment leaves the previous version online.

### Deployment status

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> building: agent claims the job
  building --> live: health check passes
  building --> failed: a step fails or heartbeats stop
  live --> superseded: a newer deployment goes live
  superseded --> live: rollback
  failed --> [*]
  superseded --> [*]
```

A deployment fails when:

| Step         | Condition                                                          |
| ------------ | ------------------------------------------------------------------ |
| Clone        | Git exits with an error                                            |
| Build        | The build exits with a non-zero code or exceeds 15 minutes         |
| Start        | The container stops or keeps restarting                            |
| Health check | No successful response within 60 seconds                           |
| Any          | No heartbeat for a few minutes; a Cron Trigger checks every minute |

## Data model

```mermaid
erDiagram
  sites ||--o{ deployments : has
  sites ||--o{ domains : has
  sites ||--o{ env_vars : has
  sites ||--o{ jobs : has
  deployments |o--o{ jobs : "is carried out by"
  deployments ||--o{ deployment_steps : "goes through"

  sites {
    text id PK
    text name
    text slug UK
    text repository
    text productionBranch
    text createdAt
  }
  deployments {
    text id PK
    text siteId FK
    text commit
    text commitMessage
    text status
    text failedStep
    text failureReason
    text createdAt
    text finishedAt
  }
  deployment_steps {
    text deploymentId PK, FK
    text name PK
    text startedAt
    text finishedAt
  }
  agent_status {
    integer id PK
    text lastSeenAt
  }
  jobs {
    text id PK
    text siteId FK
    text deploymentId FK
    text type
    text status
    text heartbeatAt
    text createdAt
  }
  domains {
    text id PK
    text siteId FK
    text hostname UK
    text dnsRecordId
    text status
  }
  env_vars {
    text siteId PK, FK
    text name PK
    text encryptedValue
  }
```

- `jobs` is separate from `deployments` because removing a site or setting a domain is work for the agent but not a deployment.
- A job is claimed with one `UPDATE ... RETURNING` statement, so it cannot be handed out twice. D1 has no interactive transactions.
- `deployment_steps` has one row for each step a deployment reaches: clone, build, start and health check.
- `commit` and `commitMessage` are empty until the agent has cloned the repository, because the Deploy button only knows the branch.
- `agent_status` has a single row. It is updated when the agent claims jobs or sends heartbeats, at most once a minute to limit D1 writes. The dashboard shows the agent as offline after 3 minutes.
- Environment variables are encrypted with a key held as a Worker secret.
- Logs live in the Durable Object, not D1. Site files live on the VPS as Docker images.

## API

| Path                             | Caller          | Protection                                         |
| -------------------------------- | --------------- | -------------------------------------------------- |
| `/api/sites`, `/api/deployments` | Owner's browser | Access login; Worker checks the owner's email      |
| `/api/agent/*`                   | Agent           | Access service token; Worker checks its Client ID  |
| `/api/webhooks/github`           | GitHub          | Access bypass; Worker checks the webhook signature |

Agent endpoints:

| Endpoint                              | Purpose                                                               |
| ------------------------------------- | --------------------------------------------------------------------- |
| `POST /api/agent/jobs/claim`          | Take the next job, if any                                             |
| `POST /api/agent/jobs/:id/heartbeat`  | Show that the job is still being worked on                            |
| `POST /api/agent/jobs/:id/steps`      | Report that a step started or finished, with the commit after cloning |
| `POST /api/agent/jobs/:id/result`     | Report success, or the failed step and reason                         |
| `GET /api/agent/deployments/:id/logs` | Open the WebSocket that sends logs                                    |

## Live logs

```mermaid
flowchart LR
  Build[Build output] --> Agent
  Agent ==>|"WebSocket, numbered chunks"| Stream["Log stream<br/>Durable Object"]
  Stream --> Store[(Its own SQLite)]
  Stream ==>|WebSocket| Browser
```

- The agent groups output for about 100 ms, which looks instant and limits message and write usage.
- Chunks are numbered. After a disconnect, the agent resends unconfirmed chunks and the browser asks for what it missed.
- Secret values are masked before they leave the VPS. The browser shows logs as text, never as HTML.

## Domains

1. Creating a site makes the Worker create one DNS record that points its hostname to the VPS. The record ID is saved in `domains`.
2. The agent adds the hostname to Caddy, which gets the HTTPS certificate.
3. Deleting the site deletes that exact record.

Records are DNS only, not proxied, so Caddy can get certificates without extra setup. The VPS address is therefore public. Names such as `dash`, `www` and `api` are reserved, and existing records are never overwritten.

## Security

**Dashboard.** Cloudflare Access covers the whole hostname. The Worker also verifies the `Cf-Access-Jwt-Assertion` token on every API request except the webhook: signature, issuer, audience and expiry, then who the caller is. Unknown callers get 403. The `workers.dev` and preview URLs are disabled.

**Agent.** It has no open ports and accepts only known job types that contain data, never commands. It keeps its own list of allowed repositories, so a compromised dashboard cannot widen it. It runs as an unprivileged user with rootless Docker and `systemd` restrictions.

**Builds.** Each build runs in a temporary container with CPU, memory and time limits. Builds never receive the Docker socket or the agent's credentials.

**VPS.** Only ports 80 and 443 are public. SSH is reachable only through Tailscale. Site containers publish ports on `127.0.0.1` only, because Docker can bypass the host firewall.

**Public repository.** Endpoints are visible, so nothing relies on hiding them. Secrets are never committed:

| Secret                                                | Stored in                      |
| ----------------------------------------------------- | ------------------------------ |
| Environment variable encryption key                   | Worker secret                  |
| DNS API token, limited to DNS edits on one zone       | Worker secret                  |
| GitHub webhook secret                                 | Worker secret                  |
| Access service token                                  | Agent settings file on the VPS |
| GitHub read-only token, only for private repositories | Agent settings file on the VPS |

## Open questions

Decide these before building the feature they affect.

| Question                                                                                        | Affects               |
| ----------------------------------------------------------------------------------------------- | --------------------- |
| Does a site need its own Dockerfile, or does the agent supply one for static and Node.js sites? | Building sites        |
| Are a site's environment variables available during its build, or only when it runs?            | Environment variables |
| How many old images are kept for rollback?                                                      | Rollback              |

## Later ideas

Failure notifications, gVisor for builds, preview deployments per branch, and CPU and memory usage per site.
