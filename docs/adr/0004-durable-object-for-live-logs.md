# Stream logs through a Durable Object

Status: accepted

Build output must appear in the browser instantly, so the agent and the browser each hold a WebSocket to one Durable Object per deployment. It stores the log in its own SQLite and forwards new output to every open browser.

## Considered options

- **Poll log batches from D1:** simpler, but output appears 1 to 2 seconds late.

## Consequences

- Logs are not in D1, so deleting a deployment must also delete its Durable Object's storage.
