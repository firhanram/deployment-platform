# Capture site previews from the Worker

Status: accepted

The dashboard shows a picture of each site's home page. The Worker takes it with Cloudflare's headless browser (Browser Run) through a binding, after a deployment goes live, and stores it in D1. The Cron Trigger that already runs every minute takes one picture per run, so a slow or failed capture never delays or fails a deployment.

## Considered options

- **The agent takes the picture on the VPS:** no Cloudflare limits, but it needs a browser of several hundred megabytes there, a new job type and an upload endpoint, and it competes with builds for memory.
- **Capture as soon as the agent reports success:** faster, but a new site's DNS record and certificate may not be ready, and retries would need a separate mechanism anyway.
- **Store pictures in R2:** made for files, but adds another service for a few small images. Move there if pictures outgrow D1.
- **Show the live site in an iframe:** no capture, but it loads every site's code in the dashboard page, and sites can refuse to be framed.

## Consequences

- A preview appears about a minute after a deployment goes live, or later if several are waiting.
- The free plan allows 10 minutes of browser time a day and one request every 10 seconds. When the daily limit is reached, pictures wait until the next UTC day.
- The picture shows the site when the deployment went live, not now.
- Sites that need a login show their login page, because the browser is given no credentials.
- Cloudflare lists free limits for Browser Run but does not say outright that the binding works on the free Workers plan. Confirm this with a small test before building the feature.
