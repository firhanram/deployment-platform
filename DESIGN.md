# Dashboard design

How the dashboard looks, behaves and speaks. For how the system works, see the [architecture](docs/architecture.md). Terms follow the [glossary](GLOSSARY.md).

This describes the target design. Today the app has one page that creates and lists sites.

## Purpose

The owner opens the dashboard with one of three questions, and each screen answers one first:

1. Are my sites up? The sites page
2. Did my deployment work? The site page
3. Why did it fail? The deployment page

There is one user, so there are no accounts, teams, avatars, onboarding or marketing.

## Principles

- **Show the step, not a spinner.** A deployment is a known sequence, so always show where it is.
- **Colour means status.** Everything else is neutral, so a coloured mark is always worth looking at.
- **Say what visitors see.** After a failure, state whether the previous version is still online.
- **Lead to the next action.** Every failure and empty screen offers one.

## Signature element: the deployment track

One horizontal track shows the four steps of a deployment. It appears wherever a deployment does, and it is the only expressive element in the interface.

```text
Finished     Clone ━━ Build ━━━━━━━━━━━━━━━━ Start ━━━ Health check ━━
             2s       48s                    3s        4s

In progress  Clone ━━ Build ━━━━━━━━╌╌╌╌╌╌╌╌ Start ┄┄┄ Health check ┄┄
             2s       31s

Failed       Clone ━━ Build ━━━━━━━✕         Start ┄┄┄ Health check ┄┄
             2s       22s
```

- Finished steps take width in proportion to their time, with a minimum width so that short steps stay readable. A slow build is visible at a glance.
- The current step fills with a slow moving stripe. This is the only looping animation.
- A failed step ends in a cross. Later steps stay empty.
- **Full** size, with names and times, is for the deployment page. **Compact** size, bars only, is for lists.
- Below 640 px the full track becomes a vertical list of steps.
- Screen readers get an ordered list, such as "Build, failed after 22 seconds". The current step has `aria-current="step"`.

## Visual style

### Colour

Keep the neutral tokens in `apps/web/src/styles.css` and add status colours:

| Token                         | Light                       | Dark                        | Used for                    |
| ----------------------------- | --------------------------- | --------------------------- | --------------------------- |
| `--status-live`               | `oklch(0.5 0.11 165)`       | `oklch(0.78 0.13 165)`      | Live                        |
| `--status-building`           | `oklch(0.5 0.16 255)`       | `oklch(0.75 0.12 250)`      | Building                    |
| `--destructive` (exists)      | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` | Failed, destructive actions |
| `--muted-foreground` (exists) | `oklch(0.556 0 0)`          | `oklch(0.708 0 0)`          | Queued, superseded          |

In the light theme, red and muted text fall just below 4.5:1 on the `--muted` background. Use them on `--background` only, and use `--foreground` for text on `--muted`.

Status is never shown by colour alone:

| Status       | Icon (Lucide)  | Label      |
| ------------ | -------------- | ---------- |
| `queued`     | `Clock`        | Queued     |
| `building`   | `LoaderCircle` | Building   |
| `live`       | `CircleCheck`  | Live       |
| `failed`     | `CircleX`      | Failed     |
| `superseded` | `History`      | Superseded |

The theme follows the operating system. The dark tokens exist, but nothing applies the `.dark` class yet.

### Type

| Role                          | Typeface            | Size and weight   |
| ----------------------------- | ------------------- | ----------------- |
| Page title                    | Geist               | 24 px, 600        |
| Section title                 | Geist               | 16 px, 500        |
| Body and controls             | Geist               | 14 px, 400 or 500 |
| Secondary text                | Geist               | 14 px, 400, muted |
| Logs, commits, variable names | Geist Mono (to add) | 13 px, 400        |

Use tabular numbers for times. Use sentence case everywhere. Monospace is only for text that is literally code or output.

### Layout

- One left-aligned column, 960 px at most. The log may use the full window width.
- 4 px spacing scale: 8 within a group, 16 between groups, 32 between sections.
- Lists are rows separated by a line, not a card for each item. A bordered panel marks something separate, such as the log.
- No sidebar. The header holds the product name, linking to sites, and the agent's connection state.

### Motion

- Track segments grow as steps finish, and status changes fade over 150 ms.
- Nothing animates on page load.
- With `prefers-reduced-motion`, the stripe becomes a solid fill and transitions are removed.

## Screens

| Route                          | Screen        | Milestone                |
| ------------------------------ | ------------- | ------------------------ |
| `/`                            | Sites         | v1                       |
| `/sites/new`                   | Add a site    | v1                       |
| `/sites/$slug`                 | Site          | v1                       |
| `/sites/$slug/deployments/$id` | Deployment    | v1, live log in v2       |
| `/sites/$slug/settings`        | Site settings | v1, custom domains in v2 |

### Sites

```text
Deployment Platform                                   Agent connected
─────────────────────────────────────────────────────────────────────
Sites                                                      [Add site]

[Search sites                        ]
─────────────────────────────────────────────────────────────────────
My portfolio                     ✓ Live         ━━ ━━━━━━━━ ━━ ━━
my-portfolio.example.com         2 hours ago
─────────────────────────────────────────────────────────────────────
Notes                            ✕ Failed       ━━ ━━━✕
notes.example.com                5 minutes ago, previous version online
─────────────────────────────────────────────────────────────────────
```

Sites with a building or failed latest deployment come first, then the most recently deployed. Search appears once there are more than five sites.

### Add a site

One form: name, repository, production branch (`main` by default). The address appears under the name as it is typed. **Add site** creates the site and opens its page, ready for the first deployment.

### Site

```text
Sites / My portfolio
My portfolio                                      [Settings] [Deploy]
my-portfolio.example.com ↗

Latest deployment
✓ Live      9edba12  Listen on localhost by default       2 hours ago
Clone ━━ Build ━━━━━━━━━━━━━━━━━━━━━━ Start ━━━ Health check ━━
2s       48s                          3s        4s

Earlier deployments
─────────────────────────────────────────────────────────────────────
✕ Failed      1d85d52  Add playwright tests    Build failed   3 hours ago
↺ Superseded  35031c4  Add react app           [Roll back]    Yesterday
```

- **Deploy** is the only primary button. While a deployment is queued or building, it is disabled and the track shows why.
- **Roll back** (v2) appears only on superseded deployments whose image still exists. It asks for confirmation and names the commit.

### Deployment

```text
Sites / My portfolio / 1d85d52
✕ Build failed                                         [Deploy again]
npm run build exited with code 1. The previous version is still online.

Clone ━━ Build ━━━━━━━━━━━✕     Start ┄┄┄ Health check ┄┄
2s       22s

Log                                                [Copy] [Follow log]
┌───────────────────────────────────────────────────────────────────┐
│ 41  > vite build                                                  │
│ 42  src/main.tsx(4,10): error TS2305: Module has no export        │
│ 43  npm run build exited with code 1                              │
└───────────────────────────────────────────────────────────────────┘
```

- The outcome and reason come before the log, so reading the log is optional.
- The log follows new output while scrolled to the end. Scrolling up stops it, and **Follow log** starts it again.
- A failed deployment opens with the end of the log in view.
- Before v2 there is no log panel. The failed step and reason still appear.
- Lost connection: "Connection lost. Reconnecting…" appears above the log, and existing lines stay.
- Log lines are not announced to screen readers one by one. Step changes are, politely.

### Site settings

Sections on one page, each saved separately:

1. **Source:** repository and production branch
2. **Environment variables:** names with hidden values. A saved value can be replaced or deleted, never shown. After saving: "Saved. Deploy to use the new value."
3. **Domains:** the site's address, and in v2 custom domains with the DNS record to create and its state
4. **Delete site:** what will be removed, confirmed by typing the site's name

## States

| Situation              | What appears                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| No sites               | "No sites yet. Add a GitHub repository to deploy your first site." and **Add site**                                      |
| No deployments         | "Not deployed yet." and **Deploy**                                                                                       |
| No search results      | "No sites match "blog"." and **Clear search**                                                                            |
| Loading                | Row-shaped placeholders after 300 ms, so quick loads do not flash                                                        |
| Agent offline          | "The agent has not connected for 4 minutes. New deployments will wait until it is back." above the content on every page |
| DNS record failed      | "The address could not be created: a record with this name already exists." and **Try again**                            |
| Access session expired | "Your session has ended." and **Sign in again**, which reloads the page                                                  |

## Writing

- Use glossary terms: site, deployment, roll back. In the interface, say "address" for a site's hostname on the platform's own domain.
- Name the action on the button and keep the word throughout: **Deploy**, then "Deployment queued".
- For errors, say what happened, then what to do. Do not apologise.
- Use relative times in lists, with the exact time on hover and focus.

| Instead of           | Write                                                       |
| -------------------- | ----------------------------------------------------------- |
| Submit               | Add site                                                    |
| Something went wrong | Build failed. npm run build exited with code 1.             |
| Are you sure?        | Delete My portfolio? Its address stops working immediately. |
| Job claimed          | Building                                                    |

## Components

| Component            | Status          | Used for                          |
| -------------------- | --------------- | --------------------------------- |
| Button, Input, Label | Exists          | Forms and actions                 |
| Card                 | Exists          | Replaced by rows in the site list |
| Alert dialog         | Add from shadcn | Delete, roll back                 |
| Skeleton, Tooltip    | Add from shadcn | Loading, exact times              |
| `StatusLabel`        | Build           | Icon and label for a status       |
| `DeploymentTrack`    | Build           | The track, full and compact       |
| `LogViewer`          | Build, v2       | Live and stored logs              |
| `AgentStatus`        | Build           | Header state and offline message  |

## Accessibility

- Text has at least 4.5:1 contrast, and icons and track segments at least 3:1, in both themes.
- Everything works by keyboard, with visible focus. Dialogs return focus to the button that opened them.
- Pages work at 320 px wide. Site rows stack, and only the log scrolls sideways.
- Touch targets are at least 24 px, and primary actions at least 40 px on touch screens.

## Data behind the design

The [architecture](docs/architecture.md#data-model) defines these:

- **Deployment track:** `deployment_steps`, with the start and end time of each step
- **Agent connection:** `agent_status`, shown as offline after 3 minutes
- **Commit and message:** saved with the deployment once the repository is cloned. Until then, show the branch name.
