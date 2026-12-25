# Email failed deployments from the Cron Trigger

Status: accepted

When a deployment fails, the owner gets one email naming the site, branch, commit, failed step and reason, with a link to the deployment's page. The Worker sends it with Cloudflare Email Service through a `send_email` binding that Alchemy declares, limited to `OWNER_EMAIL`. The statement that marks the deployment failed also marks its email pending, and the Cron Trigger that already runs every minute sends pending emails. So sending never delays or changes the agent's report.

## Considered options

- **`ctx.waitUntil` after the agent's report:** the email goes out a few seconds sooner, but a failed send would need its own retry, a deployment failed by the Cron would need the same code in a second place, and work in `waitUntil` is lost if the Worker is stopped.
- **Send inside the agent's request:** the simplest, but a slow or failing Email Service would slow the report or make the agent send it again.
- **Email Service's REST API with an API token:** works from anywhere, but needs another secret, where the binding needs none.
- **Another email provider, such as Resend:** no domain to onboard on Cloudflare, but another account and secret, and the platform otherwise stays on Cloudflare.
- **A separate table for emails:** room for more kinds of notification later, but the deployment and its email could not be marked in one statement, which D1 needs to avoid a lost or repeated email without transactions.

## Consequences

- An email arrives up to a minute after the failure.
- A send that fails is tried again on the next two runs, then given up and logged. One claimed but never finished, because the Worker stopped while sending, is not tried again: the owner gets at most one email per deployment, even if that means none.
- Without `NOTIFICATION_FROM`, failures are marked skipped and logged, so local development and tests send nothing, and setting the sender later does not send old failures.
- The owner must onboard a sending domain and verify `OWNER_EMAIL` as a destination address. On the Workers Free plan, Email Service sends only to verified addresses, and these sends do not count towards its quota.
- Rollbacks that fail send no email. The live version stays online, and the dashboard shows the reason.
