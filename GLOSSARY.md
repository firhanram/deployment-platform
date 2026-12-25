# Deployment Platform

A private platform that one person uses to build and host their own sites.

## Language

**Owner**:
The one person allowed to use the dashboard.
_Avoid_: User, admin, account

**Dashboard**:
The private web app and API where the owner manages sites.
_Avoid_: Platform, control panel

**Agent**:
The program on the VPS that carries out jobs for the dashboard. It is not an AI agent.
_Avoid_: Runner, worker

**Site**:
A project the owner hosts, linked to one repository.
_Avoid_: App, project

**Deployment**:
One attempt to put a specific commit of a site online.
_Avoid_: Build, release

**Job**:
One piece of work the dashboard asks the agent to do, such as deploying or removing a site.
_Avoid_: Task, command

**Build**:
The part of a deployment that turns a site's code into something that can run.

**Build log**:
The output of one deployment's build, kept with that deployment.
_Avoid_: Deployment log

**Site log**:
The output of the container serving a site's live deployment, while it runs.
_Avoid_: Runtime log, container log, app log

**Live**:
The state of the one deployment currently serving a site's visitors.
_Avoid_: Active, deployed

**Superseded**:
The state of a deployment that was live until a newer one replaced it.
_Avoid_: Old, inactive

**Rollback**:
Making a superseded deployment live again without a new build.
_Avoid_: Revert, redeploy

**Site preview**:
A picture of a site's home page, taken after a deployment goes live.
_Avoid_: Screenshot, thumbnail, preview deployment

**Custom domain**:
An extra hostname the owner chooses for a site: a name under the platform's own domain, or the main domain itself.
_Avoid_: Alias, external domain

**Main domain**:
The platform's own domain, such as `example.com`, used by itself as a site's custom domain. Only one site can hold it.
_Avoid_: Apex, root domain, naked domain
