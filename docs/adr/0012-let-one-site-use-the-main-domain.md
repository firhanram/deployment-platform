# Let one site use the main domain

Status: accepted

A site can have the platform's own domain, such as `example.com`, as a custom domain. It is handled like any other custom domain: one DNS-only `A` record to the VPS, created by the Worker and routed by the agent once it points there. Only one site can hold it at a time.

## Considered options

- **A redirect from the main domain to a site's address:** needs no code, but visitors see the site's address instead of the main domain, and the record must be proxied.
- **The main domain as a setting of the platform:** clearer about there being only one, but it would need its own table, API and screen, and could not reuse the custom domain states.

## Consequences

- The Worker treats only `A`, `AAAA` and `CNAME` records with the same name as a conflict. The main domain usually also has `MX`, `TXT` or `CAA` records, which stay untouched.
- An existing `A`, `AAAA` or `CNAME` record on the main domain must be deleted by hand before the domain can be added. The platform still never overwrites a record.
- `www` is not set up. It stays reserved, and any redirect from it to the main domain is configured in Cloudflare.
- The dashboard's own hostname is unaffected, because it is one label under the main domain and its label is reserved.
