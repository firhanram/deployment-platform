# Stream site logs only while a page shows them

Status: accepted

The owner can see a site log: the output of the container serving a site. Docker already keeps it on the VPS, capped at 3 files of 10 MB, so the dashboard stores none of it. One Durable Object per site relays it. The agent holds an idle WebSocket to the object of each live site, and the object tells the agent to start `docker logs --follow --tail 100` when the first page opens and to stop when the last one closes. Each run starts a session from the container's newest lines, and the object keeps the current session's last 1,000 lines, at most 256 KB, in memory for a page that opens later.

## Considered options

- **One object per live deployment:** a page would have to reconnect to another object at every deployment and rollback, and deleting a site would mean finding every deployment's object. With one per site the page stays connected and the session simply changes.
- **One object for every site:** one agent connection instead of one per live site, but it would keep every site's lines and pages in one place, unlike the build logs, and it is not needed at a few dozen sites.
- **Store the lines in the object's SQLite:** they would survive the object being evicted, but every batch would be a row written, which a busy site would turn into tens of thousands a day on the free plan. Docker already has the lines, so an evicted object instead asks the agent for a new session.
- **The agent polls for watched sites:** fits the agent pulling jobs, but a page would wait up to the poll interval, the Worker would need to record watchers in D1, and it still could not tell when a page closed.
- **Always stream every live site:** simplest for the agent, but it costs requests and writes for output nobody reads.

## Consequences

- The agent still opens every connection. An idle connection costs nothing: the object answers the agent's pings without waking, and only a page opening wakes it.
- A page that opens, or reopens after the agent or the object restarted, starts from the newest 100 lines again, not from where it left off.
- The agent sends at most one batch every half second, of at most 1,000 lines and 128 KB. It skips what does not fit and says how many lines it skipped, so a site that prints without pause cannot run up requests.
- Deleting a site disconnects its object's pages and drops what it holds. Since nothing is stored, a failure there does not stop the deletion.
