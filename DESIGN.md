# Dashboard design

How the dashboard looks, behaves and speaks. For how the system works, see the [architecture](docs/architecture.md). Terms follow the [glossary](GLOSSARY.md).

This describes the target design. Today the app has the sidebar, the sites page, a one-step version of adding a site, and the delete section of site settings.

The screens are drawn in `design/dashboard.pen`, on the page "Dashboard, Vercel style". The layout follows Vercel's dashboard, without its branding. The page "Dashboard" holds the earlier layout and is kept only for comparison, except for the [states](#states) not yet redrawn.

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

One track shows the four steps of a deployment. It appears wherever a deployment does, and it is the only expressive element in the interface. It comes in three sizes.

**Waterfall**, in the Steps card on the deployment page. One row per step: status icon, name, a bar on a shared time axis, and the time. Each bar starts where the previous step ended.

```text
Finished     ✓ Clone         ━                                     2s
             ✓ Build          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━        48s
             ✓ Start                                       ━━      3s
             ✓ Health check                                  ━━    4s

In progress  ✓ Clone         ━                                     2s
             ◌ Build          ╱╱╱╱╱╱╱╱╱╱╱╱╱╱╱╱╱                    31s
             ┄ Start                                          Waiting
             ┄ Health check                                   Waiting

Failed       ✓ Clone         ━━━                                   2s
             ✕ Build            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━✕  22s
             ┄ Start                                          Skipped
             ┄ Health check                                   Skipped
```

**Full**, on the site page: one horizontal track with names and times.

```text
Clone ━━ Build ━━━━━━━━━━━━━━━━ Start ━━━ Health check ━━
2s       48s                    3s        4s
```

**Compact**, bars only, on site cards and deployment rows.

- The waterfall's axis is the whole deployment. While building, it is the elapsed time plus the expected rest, so the bars leave room for what is still to come. Bars are at least 3 px wide, and faint lines mark each quarter of the axis.
- The waterfall's status icons are `CircleCheck`, `LoaderCircle`, `CircleX` and `CircleDashed`. The name of the current step takes the status colour. Steps not reached read "Waiting" while building and "Skipped" after a failure.
- In the full and compact sizes, finished steps take width in proportion to their time, with a minimum width so that each name fits on one line. A slow build is visible at a glance.
- Times under one second read "<1s".
- The current step fills with a slow moving stripe. Besides it, only the spinning icon of something in progress loops.
- A failed step ends in a cross. Later steps stay empty.
- The waterfall keeps its layout below 640 px, with a narrower name column. The full track becomes the waterfall there too.
- Screen readers get an ordered list, such as "Build, failed after 22 seconds". The current step has `aria-current="step"`.

## Visual style

### Colour

Keep the neutral tokens in `apps/web/src/styles.css`. Add these surface and status colours:

| Token                         | Light                       | Dark                        | Used for                    |
| ----------------------------- | --------------------------- | --------------------------- | --------------------------- |
| `--canvas`                    | `oklch(0.985 0 0)`          | `oklch(0.145 0 0)`          | Page and sidebar background |
| `--nav-active`                | `oklch(0.94 0 0)`           | `oklch(0.269 0 0)`          | Current sidebar item        |
| `--status-live`               | `oklch(0.5 0.11 165)`       | `oklch(0.78 0.13 165)`      | Live                        |
| `--status-building`           | `oklch(0.5 0.16 255)`       | `oklch(0.75 0.12 250)`      | Building                    |
| `--destructive` (exists)      | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` | Failed, destructive actions |
| `--muted-foreground` (exists) | `oklch(0.556 0 0)`          | `oklch(0.708 0 0)`          | Queued, superseded          |

In the light theme, red and muted text fall just below 4.5:1 on the `--muted` background. Use them on `--card`, `--background` or `--canvas`, and use `--foreground` for text on `--muted` and `--nav-active`.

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

- A 240 px sidebar on the left, a 56 px top bar, and the content below it. The page and sidebar use `--canvas`, and content sits on `--card`.
- Content fills the width beside the sidebar, with 32 px of padding, or 16 px below 640 px.
- Cards group related content: 8 px corners, a 1 px border and no shadow. A card can have a header with a title and actions, and a footer with a note and a button.
- Sites are cards in a grid. Deployments are rows inside one card, separated by lines.
- 4 px spacing scale: 8 within a group, 16 between groups, 24 between cards.

**Sidebar**

- The product name, then **Find a site**, which `F` focuses.
- On the sites pages: Sites, then every site with its status icon. The icon has a text equivalent for screen readers.
- On a site's pages: All sites, Overview, Deployments, Logs, Domains and Settings. Domains links to its section of the settings page.
- The agent's connection state stays at the bottom.
- Below 1024 px the sidebar is hidden, and a menu button in the top bar opens it.

**Top bar**

- Left: the current site, or "All sites", which opens a list to switch sites: a search field with focus, All sites, every site with its status icon, and **Add site**. A search without matches shows the "No search results" state inside the list.
- Centre: breadcrumbs, hidden below 640 px.
- Right: the page's main action, if it has one.

### Motion

- Track segments grow as steps finish, and status changes fade over 150 ms.
- Nothing animates on page load.
- With `prefers-reduced-motion`, the stripe becomes a solid fill, spinners stop and transitions are removed.

## Screens

| Route                          | Screen        | Milestone                |
| ------------------------------ | ------------- | ------------------------ |
| `/`                            | Sites         | v1                       |
| `/sites/new`                   | Add a site    | v1                       |
| `/sites/$slug`                 | Site          | v1                       |
| `/sites/$slug/deployments`     | Deployments   | v1                       |
| `/sites/$slug/deployments/$id` | Deployment    | v1, live log in v2       |
| `/sites/$slug/logs`            | Logs          | v2                       |
| `/sites/$slug/settings`        | Site settings | v1, custom domains in v2 |

### Sites

```text
Deployment Platform │ All sites ⌄              Sites
[Find a site     F] │────────────────────────────────────────────────────────
                    │ [Search sites                              ] [Add site]
▪ Sites             │
                    │ Status               Sites
                    │ ┌──────────────────┐ ┌────────────────┐ ┌────────────────┐
                    │ │ ✓ Online  6 of 7 │ │ Recipes        │ │ Notes          │
                    │ │ ◌ Building     1 │ │     ◌ Building │ │       ✕ Failed │
                    │ │ ✕ Failed       1 │ │ ━━ ━━━━╌╌╌ ┄ ┄ │ │ ━━ ━━━✕    ┄ ┄ │
                    │ └──────────────────┘ └────────────────┘ └────────────────┘
                    │ Needs attention      ┌────────────────┐ ┌────────────────┐
                    │ ┌──────────────────┐ │ My portfolio   │ │ Photo archive  │
Agent connected     │ │ ✕ Notes          │ │         ✓ Live │ │         ✓ Live │
Seen 20 seconds ago │ └──────────────────┘ └────────────────┘ └────────────────┘
```

- **Status** counts the sites that are online, building, failed and not deployed. A site can count twice: one whose latest deployment failed is still online if an earlier version is.
- **Needs attention** lists failed deployments with the reason, whether the previous version is online, and **View log**. It is hidden when nothing has failed.
- The whole card opens the site. Each card shows the site's name, address, status, repository, latest commit message, when and from which branch it was deployed, and a footer with the compact track and the deployment's duration. After a failure the footer says whether the previous version is still online. A site without deployments shows **Deploy**.
- Sites with a building or failed latest deployment come first, then the most recently deployed.
- Search appears once there are more than five sites.
- The grid has two columns, and one below 1024 px. Below 640 px **Needs attention** is hidden, because failed sites already come near the top.

### Add a site

Two steps on one page, in a card 520 px wide and centred in the content area.

1. **Choose a repository.** The [connected GitHub repositories](docs/architecture.md#repositories), most recently updated first, with a search field that has focus when the page opens. Each row shows the name, a lock if it is private, when it was last updated, and **Choose**. The list scrolls inside the card after six rows.
2. **Check the details.** The chosen repository with **Change**, then the name and the production branch. The name is filled in from the repository, so `garden-journal` becomes "Garden journal", and has focus. The address appears under it as it is typed. The branch starts as the repository's default branch. **Add site** creates the site, starts its first deployment and opens its page.

- The owner never types a repository URL.
- **Change** returns to the list and replaces the name and branch only if they have not been edited.
- A repository that already has a site can be chosen again, for example to deploy another branch.
- The lock has the text equivalent "Private". Each **Choose** button is announced with its repository's name.

### Site

```text
My portfolio ⌄                    Overview                          [Deploy]
────────────────────────────────────────────────────────────────────────────
┌──────────────────────────────────────────────────────────────────────────┐
│ Live deployment                                      [View log] [Visit]  │
├──────────────────────────────────────────────────────────────────────────┤
│ ┌──────────────────────┐  Status        Created         Duration         │
│ │                      │  ✓ Live        2 hours ago     57s              │
│ │     Site preview     │  Domains (+)                                    │
│ │                      │  my-portfolio.example.com ↗                     │
│ │                      │  Source                                         │
│ └──────────────────────┘  main, 9edba12 Listen on localhost by default   │
├──────────────────────────────────────────────────────────────────────────┤
│ Clone ━━ Build ━━━━━━━━━━━━━━━━━━━━━━━━━━━ Start ━━━ Health check ━━━━   │
└──────────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────────────┐
│ Earlier deployments                                                      │
├──────────────────────────────────────────────────────────────────────────┤
│ Add playwright tests    ● Failed 24s      ⊸ 1d85d52  ⑂ main  Dec 23  ··· │
│ Add react app           ● Superseded 41s  ⊸ 35031c4  ⑂ main  Dec 22  ··· │
└──────────────────────────────────────────────────────────────────────────┘
```

- **Deploy** is the only primary button. While a deployment is queued or building, it is disabled and the track shows why.
- The first card shows the live deployment. While a newer deployment is queued or building, or after it fails, that deployment appears above it with its status and track. This case is not drawn in the new layout yet.
- On the live deployment, **Memory** follows **Duration**: the memory its container uses, a neutral bar and the share of what is available, such as "1% of 3.8 GB". Without a reading from the last 3 minutes it reads "Not measured yet". Not drawn yet.
- **Domains** lists the site's address, then its custom domains with their state until they are ready. The plus button (v2) opens [Add a custom domain](#add-a-custom-domain). Its accessible name and tooltip are "Add custom domain". Before v2 the group is labelled "Address" and has no button.
- Each deployment row shows the commit message, which opens the deployment, then a status dot with the status and duration, the commit, the branch and the date. Below 768 px the commit is hidden, and below 1024 px the branch too.
- The row's **···** menu holds, in this order: **View deployment** (**View log** after a failure), **Roll back to this version**, then **Copy commit hash** and **View commit on GitHub**. Every row has the same items. One that does not apply is disabled and stays focusable, and a tooltip says why, such as "Image removed to save space" or "Another deployment is running".
- **Roll back** (v2) is available only on superseded deployments whose image still exists. It asks for confirmation and names the commit.

### Deployments

Every deployment of the site, newest first, in the same rows as **Earlier deployments**. The live one reads "Live".

### Deployment

```text
Notes ⌄                   Deployments / 4be81c7
────────────────────────────────────────────────────────────────────────────
┌──────────────────────────────────────────────────────────────────────────┐
│ Deployment details                                       [Deploy again]  │
├──────────────────────────────────────────────────────────────────────────┤
│ ┌──────────────────────┐  Build failed                                   │
│ │     No preview.      │  npm run build exited with code 1.              │
│ │    The build did     │  The previous version is still online.          │
│ │     not finish.      │  Status        Created         Duration         │
│ └──────────────────────┘  ✕ Failed      5 minutes ago   24s              │
└──────────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────────────┐
│ ⌄ Steps                                                             24s  │
│ ✓ Clone          ━━                                                  2s  │
│ ✕ Build            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━✕    22s  │
│ ┄ Start                                                         Skipped  │
│ ┄ Health check                                                  Skipped  │
└──────────────────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────────────────┐
│ ⌄ Log                                                             24s ✕  │
│ [Copy] [Follow log] 11 lines                          [Find in log   ⌘F] │
│ 09:47:33  src/main.tsx(4,10): error TS2305: Module has no export         │
│ 09:47:34  npm run build exited with code 1                               │
└──────────────────────────────────────────────────────────────────────────┘
```

- The outcome and reason come before the log, so reading the log is optional.
- On a live deployment, **Visit** is the primary button and **Deploy again** is secondary.
- **Steps** and **Log** can be collapsed. Both start open.
- Each log line starts with its time. **Find in log** searches the whole log, and `⌘F` or `Ctrl+F` focuses it only while focus is inside the log.
- The log follows new output while scrolled to the end. Scrolling up stops it, and **Follow log** starts it again.
- A failed deployment opens with the end of the log in view.
- Before v2 there is no log card, and **View log** is labelled **View deployment**. The failed step and reason still appear.
- Lost connection: "Connection lost. Reconnecting…" appears above the log, and existing lines stay.
- Log lines are not announced to screen readers one by one. Step changes are, politely.

### Logs

The site log: what the live deployment's container prints while it runs. The [architecture](docs/architecture.md#site-logs) describes how it reaches the page. Not drawn yet.

```text
My portfolio ⌄                      Logs
────────────────────────────────────────────────────────────────────────────
┌──────────────────────────────────────────────────────────────────────────┐
│ Log                                                   Deployment 9edba12 │
├──────────────────────────────────────────────────────────────────────────┤
│ [Copy] [Follow log] 214 lines                         [Find in log   ⌘F] │
│ 10:02:11  GET / 200 4ms                                                  │
│▎10:02:12  Warning: NODE_ENV is not set                                   │
│ 10:02:15  The container was not running. It started again.               │
│                                                  [↓ Jump to newest line] │
└──────────────────────────────────────────────────────────────────────────┘
```

- One card that cannot be collapsed and fills the height of the window. It is the build log's card, with the same toolbar, times, **Find in log**, following and lost-connection message, so both logs behave the same.
- The header names the deployment the lines come from, linking to it. A new session, after a deployment or a rollback, replaces every line shown.
- Output the site wrote to `stderr` has a neutral bar at its left edge, and screen readers hear "Error output" before it. It is not red: programs write warnings and progress there too. Lines from the agent, such as how many lines it skipped, are in the regular typeface and muted.
- While scrolled up, **Jump to newest line** sits in the log's corner and starts following again. The build log has it too.
- The page keeps the newest 5,000 lines, and **Copy** copies all of them.
- Lines are not announced one by one. The messages above the log are, politely.

| Situation                  | What appears                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| Connecting                 | A placeholder after 300 ms, then "Loading the log…" in the card                                     |
| Not deployed               | "Not deployed yet. The log starts once a deployment is live." and **Deploy**                        |
| No live deployment         | "No deployment is live, so nothing is writing a log." with **Deploy** and **View deployments**      |
| Agent not connected        | "The agent is not connected. New lines appear once it is back." above the log. Existing lines stay. |
| Agent not connected, empty | "The log starts once the agent is back." in the card                                                |
| Waiting for output         | "Waiting for output…" in the card                                                                   |
| Lost connection            | "Connection lost. Reconnecting…" above the log, retried after 1, 2, 4 and 8 seconds, then every 10  |
| Site deleted               | "This site was deleted, so its log has stopped." and **All sites**                                  |

- **Deploy** opens the new deployment's page.
- Without a live deployment no container runs, so the page says so instead of that the agent is offline.

### Site preview

A picture of the site's home page, shown on the site and deployment pages. It is taken about a minute after a deployment goes live and shows the site at that moment. The [architecture](docs/architecture.md#site-previews) describes how.

On the site page it sits in the live deployment's card. A newer deployment's card shows it only while the site has never been live, and otherwise its details use the full width. The deployment page always shows it.

| Situation         | What appears                                                           |
| ----------------- | ---------------------------------------------------------------------- |
| Queued, building  | "The preview appears once this is live."                               |
| Live, not ready   | "Taking a picture of the site…"                                        |
| Live, ready       | The picture, linking to the site                                       |
| Superseded        | The picture from when it was live, without a link                      |
| Superseded, none  | "No picture was taken while this was live."                            |
| Capture failed    | "The preview could not be captured." and **Try again**                 |
| Deployment failed | "No preview." and the failed step, such as "The build did not finish." |

- A missing preview never changes the deployment's status and is never shown in red.
- The box keeps the picture's 16:10 shape in every situation, so the page does not jump.
- While a live deployment's picture is being taken, the page checks again every 10 seconds.
- The failed step reads "The clone did not finish.", "The build did not finish.", "The site did not start." or "The health check did not pass."
- The picture has empty alternative text. Its link is hidden from keyboards and screen readers, because the address beside it goes to the same place.
- "Live, not ready", "Superseded" and "Capture failed" are not drawn yet.

### Add a custom domain

A dialog (v2), opened from **Domains** on the site page or from the site's settings. It gives a site a second name under the platform's own domain, or the main domain itself. The dashboard does not search for, sell or connect other domains.

Two choices under the label **Domain**:

- **A name under example.com**, chosen first. One field, which has focus, takes the name, and `.example.com` is fixed beside it. The field shows only while this choice is chosen.
- **example.com**, with the hint "Only one site can use it." While a site holds it, the choice is disabled and the hint names who holds it: "Used by _site name_." or "Used by this site." Not drawn yet.

**Add custom domain** creates the DNS record, closes the dialog and shows the domain in the list. The main domain is listed like any other custom domain.

| State      | Meaning                                                            |
| ---------- | ------------------------------------------------------------------ |
| Setting up | The DNS record exists and the agent is adding the domain and HTTPS |
| Ready      | Visitors can use the domain, and its name is a link                |
| Failed     | The reason and **Try again**. Not drawn yet.                       |
| Removing   | The agent is taking the domain offline. Not drawn yet.             |

- The owner never creates or deletes a DNS record.
- The site's own address keeps working.
- The [errors](#states) for the name appear under the field, and are not drawn yet.

### Site settings

Sections on one page, each a card saved separately from its footer:

1. **Source:** repository and production branch. **Change** opens the same repository list as [adding a site](#add-a-site), in a dialog.
2. **Domains:** the site's address, and in v2 custom domains with their state. **Add custom domain** opens the [same dialog](#add-a-custom-domain) as the site page. **Remove** appears only on custom domains, in any state, because the site's address always stays. It asks for confirmation, names the domain and says which address keeps working. Each **Remove** button is announced with its domain.
3. **Delete site:** what will be removed, confirmed by typing the site's name

Environment variables are postponed. `design/dashboard.pen` still draws their section, their sidebar link and their mention in the delete confirmation. Leave all three out until the feature is planned again.

## States

| Situation              | What appears                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| No sites               | "No sites yet. Add a GitHub repository to deploy your first site." and **Add site**                                      |
| No deployments         | "Not deployed yet." and **Deploy**                                                                                       |
| No search results      | "No sites match "blog"." and **Clear search**                                                                            |
| No repositories        | "No repositories found. Give the dashboard access to one on GitHub." and **Open GitHub**, which opens the app's settings |
| No matching repository | "No repositories match "blog"." and **Clear search**                                                                     |
| GitHub unavailable     | "Your repositories could not be loaded from GitHub." and **Try again**                                                   |
| Loading                | Placeholders shaped like the cards or rows after 300 ms, so quick loads do not flash                                     |
| Agent offline          | "The agent has not connected for 4 minutes. New deployments will wait until it is back." above the content on every page |
| DNS record failed      | "The address could not be created: a record with this name already exists." and **Try again**                            |
| Name already used      | "portfolio.example.com is already used. Choose another name."                                                            |
| Name reserved          | "dash.example.com is reserved. Choose another name."                                                                     |
| Access session expired | "Your session has ended." and **Sign in again**, which reloads the page                                                  |

## Writing

- Use glossary terms: site, deployment, roll back. In the interface, say "address" for a site's hostname on the platform's own domain.
- Name the action on the button and keep the word throughout: **Deploy**, then "Deployment queued".
- For errors, say what happened, then what to do. Do not apologise.
- Lists show the date, such as "Dec 23", with the year only when it is not the current one. Hover and focus show how long ago it was and the exact time in UTC and in the viewer's time zone. Elsewhere, use relative times with the exact time on hover.

| Instead of           | Write                                                       |
| -------------------- | ----------------------------------------------------------- |
| Submit               | Add site                                                    |
| Something went wrong | Build failed. npm run build exited with code 1.             |
| Are you sure?        | Delete My portfolio? Its address stops working immediately. |
| Job claimed          | Building                                                    |

## Components

| Component            | Status          | Used for                            |
| -------------------- | --------------- | ----------------------------------- |
| Button, Input, Label | Exists          | Forms and actions                   |
| Card                 | Exists          | Sites, details, steps, log, forms   |
| Alert dialog         | Add from shadcn | Delete, remove, roll back           |
| Dialog               | Add from shadcn | Custom domain, change repository    |
| Tooltip              | Exists          | Exact times, disabled menu items    |
| Dropdown menu        | Exists          | A deployment row's actions          |
| Skeleton             | Add from shadcn | Loading                             |
| `StatusLabel`        | Build           | Icon and label for a status         |
| `DeploymentTrack`    | Build           | The track: waterfall, full, compact |
| `LogViewer`          | Exists          | Build logs and site logs            |
| `AgentStatus`        | Build           | Sidebar state and offline message   |
| `AppSidebar`         | Build           | Navigation, on every page           |
| `SiteSwitcher`       | Build           | Changing site from the top bar      |
| `SiteCard`           | Build           | A site in the grid                  |
| `RepositoryPicker`   | Build           | Choosing a GitHub repository        |
| `SitePreview`        | Build           | Picture of the live site            |

## Accessibility

- Text has at least 4.5:1 contrast, and icons and track segments at least 3:1, in both themes.
- Everything works by keyboard, with visible focus. Dialogs return focus to the button that opened them.
- Pages work at 320 px wide. Cards and rows stack, and only the log scrolls sideways.
- A "Skip to content" link comes before the sidebar. The current sidebar item has `aria-current="page"`.
- The `F` shortcut does nothing while typing in a field.
- Touch targets are at least 24 px, and primary actions at least 40 px on touch screens.

## Data behind the design

The [architecture](docs/architecture.md#data-model) defines these:

- **Deployment track:** `deployment_steps`, with the start and end time of each step
- **Agent connection:** `agent_status`, shown as offline after 3 minutes
- **Memory:** `site_usage`, the agent's latest reading for each live site
- **Site status counts:** the latest deployment of each site, and whether it has a live one
- **Commit and message:** saved with the deployment once the repository is cloned. Until then, show the branch name.
- **Site preview:** `previews`, with its status and image
- **Log times:** the agent adds the time it read each line, and the log stream keeps it with the line
