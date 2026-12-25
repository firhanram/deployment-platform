# Architecture

A private, single-user deployment platform. The dashboard runs on Cloudflare's free plan. The sites it deploys run on a VPS.

This describes the **target** design. Today sites can be created with a repository and production branch, and listed, on a Worker with D1. The owner can queue a deployment, or push to a site's production branch, and the agent claims it, clones the repository, builds an image, starts it and routes the site's address to it once it answers. The owner can roll a site back to a superseded deployment whose image is still kept. The owner can delete a site, and the agent takes it offline and removes its containers and images, then the Worker deletes its DNS records. The owner can follow a live site's output, its [site log](#site-logs), over a WebSocket; the dashboard does not show it yet. Adding a site creates the DNS record for its address. A failed DNS request is shown on the site and can be tried again. A site can have custom domains. The Worker creates their DNS records too, and the agent routes them once the records point to the VPS. When a deployment fails, the owner gets an email. How to prepare the VPS for it is in [Set up the VPS](./vps-setup.md). Progress is tracked in [GitHub issues](https://github.com/firhanram/deployment-platform/issues).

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
    Browser[Browser Run]
    Email[Email Service]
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
  Worker -->|capture preview| Browser
  Worker -->|failure email| Email
  Email --> Owner
  Browser -->|HTTPS| Caddy
  Agent -->|claim jobs, report status, send logs| Access
  GitHub -->|signed push webhook| Worker
  Worker -->|list repositories| GitHub
  Agent -->|clone| GitHub
  Agent --> Docker
  Agent -->|set routes| Caddy
  Docker --> Site
  Visitor -->|HTTPS| Caddy
  Caddy --> Site
```

The agent opens every connection between the two sides. Nothing connects to the agent.

| Part                 | Responsibility                              | Runs on              |
| -------------------- | ------------------------------------------- | -------------------- |
| `apps/web`           | Dashboard UI                                | Worker static assets |
| `apps/server`        | API, job queue, DNS records                 | Worker               |
| `packages/agent-api` | API definition shared by server and agent   | Library              |
| `apps/agent`         | Clones, builds, runs and routes sites       | VPS, under `systemd` |
| D1                   | Sites, deployments, jobs, domains, previews | Cloudflare           |
| Durable Object       | Build logs, one per deployment              | Cloudflare           |
| Durable Object       | Site logs while a page shows them, per site | Cloudflare           |
| Browser Run          | Takes pictures of live sites                | Cloudflare           |
| Email Service        | Emails the owner when a deployment fails    | Cloudflare           |
| Caddy                | Hostname routing and HTTPS certificates     | VPS                  |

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

| Step         | Condition                                                        |
| ------------ | ---------------------------------------------------------------- |
| Clone        | Git exits with an error                                          |
| Build        | The build exits with a non-zero code or exceeds 15 minutes       |
| Start        | `docker run` fails, or the container stops or restarts           |
| Health check | No response below 500 within 60 seconds, or Caddy refuses routes |
| Any          | No heartbeat for 3 minutes; a Cron Trigger checks every minute   |

## Building sites

The agent writes each site's Dockerfile from what its repository contains. The reasons are in [ADR 0011](./adr/0011-the-agent-writes-each-sites-dockerfile.md).

| Repository has                                     | Built as       | Served by                     |
| -------------------------------------------------- | -------------- | ----------------------------- |
| A `start` script in `package.json`                 | Node.js server | `npm start`, `pnpm start` ... |
| A `build` script and no `start` script             | Static files   | Caddy, from the build output  |
| No `package.json`, or neither script, `index.html` | Static files   | Caddy, from the root          |

- A `start` script that runs a development server, such as `react-scripts start` or `vite`, does not count.
- The package manager follows the lockfile: `pnpm-lock.yaml`, `yarn.lock`, otherwise npm. Dependencies are installed from the lockfile when there is one.
- pnpm and yarn come from corepack. A site's `packageManager` field in `package.json` picks the version. Without one, pnpm 10.34.10 or yarn 1.22.22 is used, never the newest release, so a commit builds the same way every time.
- The build output is the first of `dist`, `build` and `out` that contains an `index.html`.
- Node.js runs as the image's unprivileged `node` user, with `NODE_ENV=production`. Every container listens on port 3000, given as `PORT`.
- The clone is shallow, has no `.git` folder in the image, and is deleted after the build. The image is tagged `dp-site-<slug>:<deployment ID>`.
- Each build runs in its own BuildKit container, created with `docker buildx create` with CPU and memory limits (1 CPU and 2 GB unless `BUILD_CPUS` and `BUILD_MEMORY` say otherwise) and removed after success, failure or timeout. It gets no Docker socket, no mounts and no credentials. BuildKit's container is privileged, which under rootless Docker gives it no more than the `dp-agent` user has, and `RUN` steps inside it are not privileged.
- The agent checks every value in a job before using it, and runs git and docker with separate arguments, never through a shell. A job it cannot accept is reported as failed.
- A private repository's token reaches git only through git's environment, never its arguments.

## Running sites

The agent starts each new image next to the version already online, and moves traffic only once the new container answers.

```text
docker run   --publish 127.0.0.1:<port>:3000, restarts unless stopped, no capabilities,
             logs capped at 3 files of 10 MB
health check every second for up to 60 s: the container still running, and GET / answering below 500
switch       write live-sites.json, then load Caddy's routes from it
clean up     remove the previous container; on any failure, remove the new container and its image
```

- Each container gets its own port from 20000 to 29999, kept in the label `dp.port`. Docker keeps a fixed port when it restarts a container, so Caddy's route stays right.
- `live-sites.json`, in the agent's state directory, records which container serves each site. It is the source of truth for routing: Caddy's routes are made from it.
- The agent owns one Caddy server, `dp`, listening on 443. It holds one route per live site, from `<slug>.<domain>` to the site's port. The domain is the dashboard's hostname without its first label, as in the dashboard. Caddy gets each hostname's certificate and redirects HTTP to HTTPS.
- Caddy loads only its Caddyfile when it restarts or reloads, so it forgets the routes. The agent compares them with `live-sites.json` every 30 seconds and loads them again if they differ.
- When the agent starts, it starts any stopped live container, removes site containers that are not live, such as one left by a deployment it was stopped in the middle of, and restores the routes. If `live-sites.json` is missing it removes nothing.
- If Caddy refuses the new routes, the agent puts back the previous file and routes, and the deployment fails at the health check.
- Every minute the agent reads each live container's memory with `docker stats` and sends it in one report to `POST /api/agent/usage`, which lists every live site. The dashboard keeps only the latest reading of each site and drops sites missing from the report. A container has no memory limit of its own, so the available memory Docker reports is the VPS's.
- Images of earlier deployments are kept for rollback: the live deployment's and the 2 newest others of each site, or as many as `ROLLBACK_IMAGES` says. After a deployment or rollback goes live, the agent removes the rest and reports which deployments lost their image, so the dashboard stops offering them.

## Rolling back

A rollback makes a superseded deployment live again from its kept image, without a clone or build.

1. **Roll back** on a superseded deployment queues a `rollback` job, after the same check that nothing else of the site is queued, building or rolling back. Deploying waits for a rollback the same way.
2. The agent checks that the image still exists, then starts it, runs the health check and switches Caddy exactly as for a deployment. The previous version stays online until the health check passes.
3. On success the deployment is `live` again and the previous one `superseded`. On failure the deployment stays `superseded`, its image is kept so it can be tried again, and the reason is saved for the dashboard. If the image is gone, the deployment is marked as having none.

A rollback does not change the deployment's steps, commit or times: they describe its original build. Its progress is kept in `rollbackStatus` (`queued`, `running` or `failed`) beside the status, which stays `superseded` until the switch.

## Deleting a site

```mermaid
sequenceDiagram
  actor Owner
  participant Dashboard
  participant Agent
  participant Cloudflare

  Owner->>Dashboard: Delete, after typing the site's name
  Dashboard->>Dashboard: Mark the site removing, queue a remove job
  Agent->>Dashboard: Claim the remove job
  Agent->>Agent: Remove the route, then every container and image of the site
  alt Every part removed
    Agent->>Dashboard: Report success
    Dashboard->>Cloudflare: Delete each saved DNS record
    alt Every record deleted
      Dashboard->>Dashboard: Delete the site, its deployments and jobs
    else A record could not be deleted
      Dashboard->>Dashboard: Mark the deletion failed
    end
  else A part could not be removed
    Agent->>Dashboard: Report failed, with the reason
    Dashboard->>Dashboard: Mark the deletion failed
  end
```

- Deleting is refused while a deployment of the site is queued or building or a rollback is queued or running, and neither can be queued once deleting has started, so nothing can put the site back online.
- The agent takes the route out first, so visitors stop reaching the site even if removing a container or image then fails.
- Each part is looked up again every time, and parts already gone are skipped. A failed deletion is retried by deleting again, which queues a new remove job.
- Deleting again while the removal is queued or running does nothing.
- The site's address and custom domains are deleted with the site, and the agent stops routing them. The Worker deletes their DNS records only after the agent reports success, and deletes the rows last, because they hold the record IDs. A record Cloudflare no longer has counts as deleted, so deleting again after a failure is safe.

## Data model

```mermaid
erDiagram
  sites ||--o{ deployments : has
  sites ||--o{ domains : has
  sites ||--o{ jobs : has
  deployments |o--o{ jobs : "is carried out by"
  deployments ||--o{ deployment_steps : "goes through"
  deployments ||--o| previews : "is pictured in"
  sites ||--o| site_usage : "is measured in"

  sites {
    text id PK
    text name
    text slug UK
    text repository
    text productionBranch
    text createdAt
    text deletion
    text deletionFailure
  }
  deployments {
    text id PK
    text siteId FK
    text branch
    text commit
    text commitMessage
    text status
    text failedStep
    text failureReason
    text deliveryId
    text createdAt
    text finishedAt
    text imageRemovedAt
    text rollbackStatus
    text rollbackFailureReason
    text failureEmail
    integer failureEmailAttempts
  }
  deployment_steps {
    text deploymentId PK, FK
    text name PK
    text startedAt
    text finishedAt
  }
  previews {
    text deploymentId PK, FK
    text status
    integer attempts
    blob image
    text capturedAt
    text claimedAt
  }
  agent_status {
    integer id PK
    text lastSeenAt
  }
  site_usage {
    text siteId PK, FK
    integer memoryBytes
    integer memoryLimitBytes
    text measuredAt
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
    text kind
    text dnsRecordId
    text status
    text failureReason
    text createdAt
    text updatedAt
  }
```

- `jobs` is separate from `deployments` because removing a site is work for the agent but not a deployment. `type` is `deploy`, `rollback` or `remove`.
- `sites.deletion` is empty, `removing` or `failed`, and `deletionFailure` holds the agent's reason.
- A job is claimed with one `UPDATE ... RETURNING` statement, so it cannot be handed out twice. D1 has no interactive transactions.
- `deployment_steps` has one row for each step a deployment reaches: clone, build, start and health check.
- `commit` and `commitMessage` are empty until the agent has cloned the repository, because the Deploy button only knows the branch. `branch` is copied from the site when the deployment is queued, so changing the production branch later does not change what an earlier deployment built.
- The owner cannot queue a deployment while another one of the same site is queued or building, or a rollback of it is queued or running. One `INSERT ... SELECT ... WHERE NOT EXISTS` statement checks and inserts. Queueing a rollback is one `UPDATE ... WHERE NOT EXISTS` statement in the same way.
- `imageRemovedAt` is set when the agent reports that a deployment's image was removed. Only superseded deployments without it can be rolled back to.
- `deliveryId` is the GitHub delivery that queued a deployment, empty for the Deploy button. It is unique per site, so a delivery GitHub sends again queues nothing.
- `agent_status` has a single row. It is updated when the agent claims jobs or sends heartbeats, at most once a minute to limit D1 writes. The dashboard shows the agent as offline after 3 minutes.
- `site_usage` has at most one row for each live site: the agent's latest reading of its container's memory. Each report is written with two statements whatever the number of sites, an upsert from the report's JSON and a delete of the rows it did not write. The dashboard ignores a reading older than 3 minutes.
- `failureEmail` is empty for deployments that did not fail, and otherwise `pending`, `sending`, `sent`, `failed` or `skipped`, as described in [Failure emails](#failure-emails).
- `previews` has at most one row for each deployment that has gone live, with the status `pending`, `ready` or `failed`. It is a separate table so that listing deployments never reads images.
- `domains.kind` is `address` or `custom`. A site has one address and any number of custom domains. `dnsRecordId` holds the ID of the record the Worker created for the address or custom domain. It is empty when no record was created, such as for a custom domain added before the Worker created their records, and such a record is never deleted.
- Build logs live in the Durable Object, not D1. Site logs are kept by Docker on the VPS. Site files live on the VPS as Docker images.

## API

| Path                             | Caller          | Protection                                         |
| -------------------------------- | --------------- | -------------------------------------------------- |
| `/api/sites`, `/api/deployments` | Owner's browser | Access login; Worker checks the owner's email      |
| `/api/agent-status`              | Owner's browser | Access login; Worker checks the owner's email      |
| `/api/repositories`              | Owner's browser | Access login; Worker checks the owner's email      |
| `/api/domains`                   | Owner's browser | Access login; Worker checks the owner's email      |
| `/api/usage`                     | Owner's browser | Access login; Worker checks the owner's email      |
| `/api/sites/:id/logs`            | Owner's browser | Access login; owner's email and dashboard `Origin` |
| `/api/agent/*`                   | Agent           | Access service token; Worker checks its Client ID  |
| `/api/webhooks/github`           | GitHub          | Access bypass; Worker checks the webhook signature |

Agent endpoints:

| Endpoint                              | Purpose                                                            |
| ------------------------------------- | ------------------------------------------------------------------ |
| `POST /api/agent/jobs/claim`          | Take the next job, if any                                          |
| `POST /api/agent/jobs/:id/heartbeat`  | Show that the job is still being worked on                         |
| `POST /api/agent/jobs/:id/steps`      | Report that a deployment step started or finished, with the commit |
| `POST /api/agent/jobs/:id/result`     | Report success, or the reason, the failed step and removed images  |
| `GET /api/agent/deployments/:id/logs` | Open the WebSocket that sends logs                                 |
| `GET /api/agent/sites/:slug/logs`     | Open the WebSocket that says when to send a live site's output     |
| `GET /api/agent/domains`              | List the custom domains, with their site and status                |
| `POST /api/agent/domains/:id/status`  | Report a custom domain ready, failed or removed                    |
| `POST /api/agent/usage`               | Report the memory of every live site's container                   |

## Repositories

The owner chooses a site's repository from a list instead of typing its URL. The list comes from a private GitHub App installed on the owner's account. The reasons are in [ADR 0008](./adr/0008-connect-to-github-with-a-github-app.md).

- `GET /api/repositories` asks GitHub for the repositories the app is installed on, reading every page of results and sorting them by last push. It returns each one's full name, default branch, whether it is private and when it was last pushed to. Nothing is stored in D1.
- The Worker signs a short-lived request with the app's private key and exchanges it for an installation token, limited to reading metadata. Neither is ever sent to the browser.
- The app is identified by `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`, in PKCS#8 format. Without them the list reports GitHub as unavailable, and local development lists a fixed set of example repositories.
- `sites.repository` holds the full name, such as `example/garden-journal`. When a site is created or its source changes, the Worker checks that the app can access that repository.
- The agent deploys the repository a job names, without a list of its own on the VPS. The reasons are in [ADR 0010](./adr/0010-deploy-any-repository-the-dashboard-sends.md).

## Push deployments

A push to a site's production branch queues a deployment, as the Deploy button does. GitHub sends one signed webhook for every repository the GitHub App is installed on.

1. The Worker reads the raw body and checks its `X-Hub-Signature-256` HMAC with `GITHUB_WEBHOOK_SECRET`, before parsing it. A missing or wrong signature gets 401, and a Worker without the secret answers 503.
2. Only `push` events to a branch are used. Tags, deleted branches and other events are answered 200 and ignored, and `ping` gets `pong`.
3. Every site whose repository (ignoring case) and production branch match gets a deployment and a job, saved with the delivery's `X-GitHub-Delivery` ID. Other repositories and branches queue nothing.
4. A site that already has a queued deployment gets no second one: that deployment clones the branch when it starts, so it includes the push. A push during a build is queued after it, so the newest commit still goes out.

Access lets GitHub through to `/api/webhooks/github` and the paths below it. The Worker skips its token check only when the path is exactly `/api/webhooks/github`, so other spellings that its router accepts, such as `/api/Webhooks/github`, still need an Access token.

## Live logs

```mermaid
flowchart LR
  Build[Build output] --> Agent
  Agent ==>|"WebSocket, numbered chunks"| Stream["Log stream<br/>Durable Object"]
  Stream --> Store[(Its own SQLite)]
  Stream ==>|WebSocket| Browser
```

- The agent groups output for about 100 ms, which looks instant and limits message and write usage. Each line carries the time the agent read it.
- Chunks are numbered from 1. The stream stores a chunk only if it is the next one, and answers with the last number it has, also when the agent connects. After a disconnect, the agent resends what was not confirmed, and the browser reconnects with `?after=<last number shown>`, so no line is lost or repeated.
- The agent ends the log once the stream has every chunk, before it reports the result, so a page that sees the result already has the whole log.
- Secret values are masked line by line before they leave the VPS: the Access client ID and secret, and the GitHub token, also in the encoded form git sends. Terminal colours and control characters are removed. The browser shows logs as text, never as HTML.
- Lines are cut at 2,000 characters, chunks at 128 KB and a whole log at 2 MB, after which one line says the rest was not kept. The agent and the stream both apply these limits.
- The browser opens `GET /api/deployments/:id/logs`. The Worker checks the owner, that the request's `Origin` is the dashboard's own, and that the deployment exists. The agent opens `GET /api/agent/deployments/:id/logs`, which is accepted only while the deployment is building. A newer agent connection replaces an older one.

## Site logs

A site log is the output of the container serving a site. Docker keeps it on the VPS, and the dashboard only relays it while a page shows it. The reasons are in [ADR 0014](./adr/0014-stream-site-logs-only-while-watched.md).

```mermaid
sequenceDiagram
  participant Docker
  participant Agent
  participant Stream as Site log stream<br/>Durable Object
  actor Owner

  Agent->>Stream: Connect, for each live site
  Stream-->>Agent: Stop: no page is open
  Owner->>Stream: Open the site's log
  Stream-->>Agent: Start
  Agent->>Docker: docker logs --follow --tail 100
  Agent->>Stream: Session of the live deployment
  loop Output, at most every half second
    Docker-->>Agent: Lines
    Agent->>Stream: Lines
    Stream-->>Owner: Lines
  end
  Owner--xStream: Close the last page
  Stream-->>Agent: Stop
  Agent->>Docker: Stop docker logs
```

- Every 10 seconds the agent opens a WebSocket to `GET /api/agent/sites/:slug/logs` for each site in `live-sites.json` that has none, and closes those of sites no longer there. The Worker refuses a site that does not exist or is being deleted. A newer connection replaces an older one.
- The connection idles until the stream says `start`, when the first page opens, or `stop`, when the last one closes. On connecting, the agent is told which. The agent pings every 30 seconds; the stream answers without waking, and a ping left unanswered makes the agent reconnect. A lost connection also stops the output, since no page can see it.
- Each run of `docker logs` is a session: it starts with the container's newest 100 lines, and a new session replaces what a page shows. A deployment or rollback removes the old container, which ends `docker logs`, and the agent starts a session for the new one. If the container stops and Docker starts it again, the session goes on from the line after the last one sent, with a line from the agent saying it was not running.
- Lines keep their source, `stdout` or `stderr`, and the time Docker gives them. Lines the agent writes itself have the source `agent`.
- The agent sends at most one batch every half second, of at most 1,000 lines and 128 KB, and drops the rest with a line saying how many were skipped. Lines are cut at 2,000 characters, and terminal colours and control characters are removed. The stream applies the same limits. The browser shows site logs as text, never as HTML.
- The stream keeps the current session's last 1,000 lines, at most 256 KB, in memory, and sends them to a page that opens mid-session. It stores nothing. If it is evicted from memory, the next page to open asks the agent for a new session.
- The browser opens `GET /api/sites/:id/logs`. The Worker checks the owner, that the request's `Origin` is the dashboard's own, and that the site exists. The stream sends the browser `agent` with whether the agent is connected, `session` with the deployment ID and the lines so far, and `lines` with new ones.
- Deleting a site disconnects its stream's pages and agent, after the agent has removed the site.

## Site previews

The reasons are in [ADR 0007](./adr/0007-capture-site-previews-in-the-worker.md).

```mermaid
sequenceDiagram
  participant Agent
  participant Worker
  participant D1
  participant Browser as Browser Run
  participant Site

  Agent->>Worker: Report live
  Worker->>D1: Mark live, add pending preview
  Note over Worker: Cron Trigger, every minute
  Worker->>D1: Take the oldest pending preview
  Worker->>Browser: Capture the site's address
  Browser->>Site: Load the home page
  Browser-->>Worker: JPEG
  Worker->>D1: Save image, mark ready
```

- The picture is a 1280 × 800 JPEG of the top of the home page, taken once the page has loaded. Taking longer than 30 seconds, or an image over 1 MB, counts as a failed attempt. The size limit keeps rows well within what D1 allows.
- Each run claims one preview and counts the attempt before capturing, so overlapping runs do not take the same one. The claim sets `claimedAt`, and a claim older than 2 minutes counts as abandoned, such as by a Worker stopped mid-capture, so the preview can be claimed again. After three failed attempts the preview is `failed`. Reaching the browser limit, a `429` from Browser Run, does not count as an attempt. A site whose address is not ready counts as a failed attempt.
- The Worker checks that the deployment is still live before capturing and again before saving. If it is not, the row is deleted, because the address now shows another version.
- A rollback reuses the picture the deployment already has. If it has none, a new pending row is added, and a failed one is set back to pending.
- The migration that adds `previews` adds a pending row for each deployment that is live then.
- The Worker builds the URL only from the site's address in `domains`, never from a request, and sends no cookies or credentials.
- Pictures are served from `GET /api/deployments/:id/preview`, behind the same Access login and owner check as the rest of the API, with a fixed `image/jpeg` type and `nosniff`.
- `POST /api/deployments/:id/preview` sets a failed preview back to pending, for **Try again**. It is refused unless the deployment is live.
- Deleting a deployment or its site deletes its pictures.

## Failure emails

The reasons are in [ADR 0013](./adr/0013-email-failed-deployments-from-the-cron.md).

```mermaid
sequenceDiagram
  participant Agent
  participant Worker
  participant D1
  participant Email as Email Service
  actor Owner

  Agent->>Worker: Report failed, with step and reason
  Worker->>D1: Mark failed, email pending
  Note over Worker: Cron Trigger, every minute
  Worker->>D1: Take the oldest pending email
  Worker->>Email: Send
  Email-->>Owner: Build failed: Garden Journal
  Worker->>D1: Mark sent
```

- Only a deployment that fails sends an email, whether the agent reports it or the Cron finds its heartbeats stopped. A deployment that goes live, a rollback and a site deletion send none.
- The email names the site, the branch, the commit when the agent had cloned it, the failed step and the reason, and links to `https://<DASHBOARD_HOSTNAME>/sites/<slug>/deployments/<id>`. It has a plain text and a simple HTML part, and the HTML escapes every value.
- `failureEmail` is set to `pending` by the same statement that marks the deployment failed, which matches only a deployment still building. A report sent again matches nothing, so a deployment never has a second email.
- Each Cron run first fails stalled jobs, then claims pending emails one at a time with one `UPDATE ... RETURNING` statement, which counts the attempt and sets `sending`. Overlapping runs never take the same email.
- A sent email is `sent`. A failed send is logged and goes back to `pending` for the next run, which ends the current one. After 3 attempts it is `failed`. An email left `sending`, because the Worker stopped part way, is never tried again, so none is sent twice.
- Sending never changes the deployment's status, reason or times.
- The recipient is `OWNER_EMAIL` and the sender `NOTIFICATION_FROM`, an address on a domain onboarded to Email Sending. Without either, or without `DASHBOARD_HOSTNAME`, pending emails become `skipped` and the run logs how many. Locally, with `ALCHEMY_STATE=local`, nothing is sent.
- The `send_email` binding is limited to `OWNER_EMAIL`, so the Worker cannot email anyone else. On the Workers Free plan, Email Service also sends only to verified addresses, so the owner verifies it once.

## Domains

1. Creating a site or a custom domain makes the Worker create one DNS record that points its hostname to the VPS. The record ID is saved in `domains`.
2. The agent adds the hostname to Caddy, which gets the HTTPS certificate.
3. Deleting the site deletes exactly the records saved for it.

Records are DNS only, not proxied, so Caddy can get certificates without extra setup. The VPS address is therefore public. Names such as `dash`, `platform`, `www` and `api` are reserved, and existing records are never overwritten. Only an `A`, `AAAA` or `CNAME` record with the same name counts as existing, so `MX`, `TXT` and `CAA` records beside it stay.

### The site's address

- The address is `<slug>.<domain>`, where the domain is the dashboard's hostname without its first label. The record is an `A` record to `VPS_IPV4`, in the zone `DNS_ZONE`, which defaults to that domain.
- Before creating it, the Worker lists the records with that name. If one exists, the address fails with "a record with this name already exists" and nothing is written.
- Each record carries the comment `deployment-platform domain <domain ID>`. A record with its own comment is taken back instead of refused, so a request that stopped after creating the record but before saving its ID can be retried.
- The address row is `configuring` while the record is created, then `ready` with the record ID, or `failed` with the reason. The site is kept either way.
- `POST /api/domains/address` with a site ID creates the address again, for **Try again**. It is refused while another request is creating it, unless that request started more than 2 minutes ago. It also creates the address of a site added before DNS records existed.
- Alchemy creates the Worker's API token with only `DNS Read` and `DNS Write`, on that one zone. Locally, with `ALCHEMY_STATE=local`, no record is created and the address is under `localhost`.

### Custom domains

The owner can give a site more names under the platform's own domain, such as `portfolio.example.com` beside `my-portfolio.example.com`. One site can also have the [main domain](../GLOSSARY.md), `example.com` itself, as a custom domain ([ADR 0012](./adr/0012-let-one-site-use-the-main-domain.md)).

1. The owner enters a name, or chooses the main domain. The Worker checks that a name is a single valid DNS label, is not reserved and is not used by another site's address or another custom domain, and saves it in `domains` as `configuring`. The main domain skips the label checks, and its unique `hostname` keeps it to one site. The check and the insert are one statement, and `hostname` is unique, so a name belongs to one site only. Adding a site also refuses an address that is already a custom domain.
2. The Worker creates the domain's DNS record the same way as the site's address: an `A` record to `VPS_IPV4`, DNS only, with the owner comment, never over an existing record. The record ID is saved in `domains`. If the request fails, the domain is `failed` with the reason, and **Try again** creates the record again.
3. Every 30 seconds the agent reads `GET /api/agent/domains`, the custom domains with their site and status. It is a list of what should be routed rather than a job, because a domain can wait for its DNS record for hours, and jobs run one at a time.
4. The agent adds a `configuring` domain to Caddy only when its site is live and the name resolves, through public resolvers, to exactly the addresses of the site's own address. So Caddy never asks for a certificate before the record points to the VPS.
5. Caddy gets the certificate by itself. When Caddy on the VPS presents a valid certificate for the name, the agent reports `ready`. If Caddy refuses the route, it reports `failed` with the reason, and **Try again** sets the domain back to `configuring` without creating the record again.

- The agent saves the routed custom domains in `live-sites.json` with the live containers, so they survive restarts of Caddy and the agent. A domain is served by whichever container serves its site.
- The agent accepts only the sites' zone itself or hostnames one label under it, because they end up in Caddy's config.
- Removing a custom domain marks it `removing`. The agent takes it out of Caddy and reports it removed. The Worker then deletes the domain's DNS record, if it saved one, and only then the row, so the name cannot be reused while Caddy still routes it. If the record cannot be deleted, the row stays `removing` with the reason, and the agent's next report, 30 seconds later, tries again.
- If the agent reports a domain removed before its new record's ID is saved, the Worker deletes that record straight away, since no row is left to delete it later.
- The Worker refuses to remove a site's address this way.
- The Worker's DNS token covers only this one zone, so domains in other zones are not supported.
- If the site has nothing live yet, the hostname stays `configuring` until its first deployment succeeds.
- A deployment or rollback moves the site's address and all its custom domains to the new container together.

## Security

**Dashboard.** Cloudflare Access covers the whole hostname. The Worker also verifies the `Cf-Access-Jwt-Assertion` token on every API request except the webhook: signature, issuer, audience and expiry, then who the caller is. Unknown callers get 403. The `workers.dev` and preview URLs are disabled.

**Agent.** It has no open ports and accepts only known job types that contain data, never commands. It deploys any repository the dashboard sends, so Cloudflare Access is what keeps others from choosing one. It runs as an unprivileged user with rootless Docker and `systemd` restrictions.

**Builds.** Each build runs in a temporary container with CPU, memory and time limits. Builds never receive the Docker socket or the agent's credentials.

**VPS.** Only ports 80 and 443 are public. SSH is reachable only through Tailscale. Site containers publish ports on `127.0.0.1` only, because Docker can bypass the host firewall.

**Public repository.** Endpoints are visible, so nothing relies on hiding them. Secrets are never committed:

| Secret                                                | Stored in                      |
| ----------------------------------------------------- | ------------------------------ |
| DNS API token, limited to DNS edits on one zone       | Worker secret, made by Alchemy |
| GitHub webhook secret                                 | Worker secret                  |
| GitHub App private key                                | Worker secret                  |
| Access service token                                  | Agent settings file on the VPS |
| GitHub read-only token, only for private repositories | Agent settings file on the VPS |

## Open questions

Decide these before building the feature they affect. None are open.

## Later ideas

gVisor for builds, preview deployments per branch, CPU usage per site, a history of memory usage, and searching or downloading a site log.

**Environment variables per site** are postponed, so sites that need them cannot be configured from the dashboard yet. The plan so far is to store them in D1, encrypted with a key held as a Worker secret. Still to decide: are they available during a site's build, or only when it runs?
