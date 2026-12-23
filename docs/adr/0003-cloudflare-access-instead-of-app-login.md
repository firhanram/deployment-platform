# Use Cloudflare Access instead of a login in the app

Status: accepted

Cloudflare Access protects the dashboard with an emailed one-time PIN and allows only the owner's email, so the app has no sign-in page, users or sessions. The Worker also verifies the Access token on every request, because Access only protects traffic that passes through it.

## Considered options

- **GitHub OAuth in the app:** works on any host, but adds session code to maintain for a single user.
- **GitHub as the Access login method:** needs an OAuth app and adds little over the one-time PIN.

## Consequences

- The dashboard is as secure as the owner's email inbox and Cloudflare account.
- The agent uses an Access service token, which expires and must be renewed.
- GitHub cannot pass Access, so exactly `/api/webhooks/github` bypasses it and relies on the webhook signature.
- Leaving Cloudflare would mean building a login first.
