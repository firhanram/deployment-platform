# Create one DNS record per site instead of a wildcard

Status: accepted

The Worker creates a DNS record when a site is added and deletes it when the site is removed, so only hostnames that belong to a site resolve. A wildcard would need no API calls, but would send every possible name to the VPS.

## Consequences

- The Worker holds an API token that can edit DNS for the whole zone, including the dashboard's own record. It must reject reserved names, never overwrite existing records, and delete only records it created.
- Creating a site can fail at the DNS step and must be retryable.
- The number of sites is capped by the zone's DNS record limit.
