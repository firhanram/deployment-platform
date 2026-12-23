# The agent writes each site's Dockerfile

Status: accepted

The agent decides how to build a site from the files in its repository and writes the Dockerfile itself. A repository needs no Docker setup to be deployed, and any Dockerfile it has is ignored.

## Considered options

- **The site's own Dockerfile:** works for any stack, but every repository needs one before its first deployment, and the build runs whatever it says.
- **The site's Dockerfile when it has one, otherwise the agent's:** the most flexible, but two ways to build means twice the behaviour to explain and test.

## Consequences

- Only static sites and Node.js sites are supported: a plain `index.html`, a Node.js build that makes static files, or a Node.js server started with `npm start`. Anything else fails the build with a reason.
- The generated Dockerfile is made only from fixed text. The agent reads which files exist and the names of `package.json` scripts, and copies nothing from the repository into it.
- Every site's container listens on port 3000.
- Supporting another kind of site means changing the agent.
