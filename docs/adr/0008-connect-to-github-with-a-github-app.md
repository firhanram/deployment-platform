# Connect to GitHub with a GitHub App

Status: accepted

The dashboard connects to GitHub through a private GitHub App that the owner installs on their own account. It lists repositories for adding a site and sends the push webhooks. The owner chooses on GitHub which repositories it can see, and the Worker uses tokens that expire after an hour.

## Considered options

- **A fine-grained read-only access token:** quicker to set up, but it is a long-lived secret to renew by hand, and each repository needs its own webhook.
- **A GitHub OAuth app:** acts as the owner, and its access to private repositories includes writing to them.
- **Typing the repository URL:** needs no credential, but is slower and easy to get wrong.

## Consequences

- The app has read-only access to repository metadata and contents. GitHub requires contents access to send push events. Tokens for listing repositories are requested with metadata access only.
- The app's private key is a Worker secret. Anyone who has it can read the contents of every repository the app can see, so install the app only on repositories meant for deployment.
- GitHub issues the key in PKCS#1 format, but Web Crypto in Workers imports PKCS#8, so it must be converted once.
- One webhook address and secret cover every repository. Pushes to repositories without a site are ignored.
- The agent does not use the app. It keeps its own read-only token for cloning private repositories. It has no list of allowed repositories ([ADR 0010](./0010-deploy-any-repository-the-dashboard-sends.md)).
