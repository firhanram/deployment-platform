# Set up the VPS

How to prepare a fresh VPS to run the agent. The reasons for the restrictions are in [ADR 0005](./adr/0005-restrict-what-the-agent-can-do.md), and the [architecture](./architecture.md#security) lists what each part may reach.

The commands are for **Debian 13** (trixie), run by an admin user with `sudo`. Use a VPS that runs nothing else, because a compromised agent can affect everything it deploys.

When you finish:

- The agent runs as `dp-agent`, an unprivileged user, under a restricted `systemd` service.
- Docker runs rootless, as `dp-agent`. There is no root Docker daemon.
- Caddy serves the sites, and only the agent can change its routes.
- Secrets live in `/etc/dp-agent/credentials`, outside the repository clone, and only the agent's service can read them.
- Only ports 80 and 443 are public. SSH is reachable only through Tailscale.

The files this guide installs are in [`deploy/vps`](../deploy/vps).

## 1. Update the system

Debian leaves out `sudo` if you set a root password during installation. If so, add it as root first, then log in again as your admin user:

```bash
su -
apt install -y sudo
usermod -aG sudo <admin user>
exit
```

Then:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y ca-certificates curl gnupg git ufw uidmap slirp4netns dbus-user-session systemd-container unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades
```

## 2. Clone the repository

The clone belongs to the admin user. The agent can read it but not change it.

```bash
sudo mkdir /opt/deployment-platform
sudo chown "$USER": /opt/deployment-platform
git clone https://github.com/firhanram/deployment-platform.git /opt/deployment-platform
```

## 3. Reach SSH through Tailscale

Do this before the firewall, or you can lock yourself out. Skip it if `tailscale status` already lists the VPS and you can SSH to its Tailscale address.

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale ip -4
```

From your own computer, on the same tailnet, open a **new** SSH session to the address `tailscale ip -4` printed. Keep the current session open until the new one works.

Then turn off root and password logins. Skip this if `sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication) '` already prints `no` for both. Make sure your admin user can log in with a key first:

```bash
printf 'PermitRootLogin no\nPasswordAuthentication no\n' | sudo tee /etc/ssh/sshd_config.d/10-hardening.conf
sudo sshd -t && sudo systemctl reload ssh
```

## 4. Open only ports 80 and 443

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw allow in on tailscale0
sudo ufw enable
sudo ufw status verbose
```

`443/udp` is for HTTP/3. If your provider has its own firewall, allow the same ports there too.

If ufw was already set up, `sudo ufw status numbered` may list older rules, such as `22/tcp` or `OpenSSH` from anywhere. Delete each one with `sudo ufw delete <number>`, so SSH is reachable only on `tailscale0`.

Rootless Docker does not change the firewall rules, unlike root Docker. Sites still publish their ports on `127.0.0.1` only, and Caddy forwards to them.

## 5. Install Node.js

The agent needs Node.js 24.11.1 or later. Git came with step 1.

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
sudo corepack enable
node --version
git --version
```

## 6. Install Caddy

Caddy needs ports 80 and 443 for the sites and their certificates. Check that nothing else, such as nginx or Apache, already listens on them:

```bash
sudo ss -tlnp '( sport = :80 or sport = :443 )'
```

If a process is listed, move anything it serves elsewhere, then stop and remove it, for example `sudo systemctl disable --now nginx && sudo apt remove -y nginx nginx-common`.

```bash
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

Caddy's admin API listens on `localhost:2019` by default, where any local user could change the routes. The repository's Caddyfile moves it to a socket that only the `caddy` group can use:

```bash
sudo install -D -m 0644 /opt/deployment-platform/deploy/vps/caddy-admin-socket.conf /etc/systemd/system/caddy.service.d/admin-socket.conf
sudo install -m 0644 /opt/deployment-platform/deploy/vps/Caddyfile /etc/caddy/Caddyfile
sudo systemctl daemon-reload
sudo systemctl restart caddy
sudo ls -l /run/caddy/admin.sock
```

The socket should be `srw-rw----` and owned by `caddy caddy`.

The agent adds sites through the socket, and they are not written to the Caddyfile. Restarting or reloading Caddy loads only the Caddyfile and drops them, until the agent sets them again within 30 seconds. Don't add sites to the Caddyfile: the agent's own server listens on port 443, and a second one there stops Caddy from loading the routes.

## 7. Create the agent's user

```bash
sudo useradd --create-home --shell /usr/sbin/nologin dp-agent
sudo loginctl enable-linger dp-agent
grep dp-agent /etc/subuid /etc/subgid
id -u dp-agent
```

`useradd` gives the user its subordinate UID and GID ranges, which rootless Docker needs. Both files should list `dp-agent`. If either does not, add a range that no other user has:

```bash
sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 dp-agent
```

Lingering keeps the user's `systemd` instance, and so its Docker daemon, running without a login. Note the UID for step 9.

## 8. Install rootless Docker

The agent must not use a root Docker daemon, because access to it is equivalent to root ([ADR 0005](./adr/0005-restrict-what-the-agent-can-do.md)). First check whether Docker is already installed:

```bash
systemctl is-active docker
dpkg -l docker.io docker-ce 2>/dev/null | grep ^ii
sudo docker ps -a
```

- `inactive` and no packages: Docker is not installed. Continue below.
- `active`: a root daemon is running, and the steps below turn it off. `sudo docker ps -a` lists the containers that will stop. Move anything you need first, or use another VPS ([ADR 0005](./adr/0005-restrict-what-the-agent-can-do.md) asks for one that runs nothing else).
- `docker.io` is installed: that's Debian's own package. It and Debian's `docker-cli`, `docker-buildx` and `docker-compose` install the same files as Docker's packages, so remove whichever are installed first. Images and volumes in `/var/lib/docker` stay on disk, but the rootless daemon doesn't use them:

  ```bash
  sudo apt remove -y $(dpkg-query -W -f '${Package} ${Status}\n' docker.io docker-cli docker-buildx docker-compose docker-doc podman-docker containerd runc 2>/dev/null | awk '/ installed$/ {print $1}')
  ```

Install Docker from Docker's repository, then turn off the root daemon:

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-ce-rootless-extras
sudo systemctl disable --now docker.service docker.socket containerd.service
sudo rm -f /var/run/docker.sock
```

By default a user's containers can be given memory limits but not CPU or disk limits. Builds need all three, so let user services control them:

```bash
sudo install -D -m 0644 /opt/deployment-platform/deploy/vps/delegate.conf /etc/systemd/system/user@.service.d/delegate.conf
sudo systemctl daemon-reload
```

Then set up Docker as `dp-agent`. `machinectl` opens a full login session, which the setup tool needs:

```bash
sudo machinectl shell dp-agent@ /bin/bash
dockerd-rootless-setuptool.sh install
systemctl --user enable --now docker
docker info --format '{{.SecurityOptions}}'
cat /sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers
exit
```

`docker info` should list `rootless`, and the controllers should include `cpu`, `io`, `memory` and `pids`.

## 9. Add the settings and secrets

Settings and secrets live in `/etc/dp-agent`, outside the clone, so pulling or rebuilding never touches them, and the agent cannot change them.

```bash
sudo install -d -m 0750 -o root -g dp-agent /etc/dp-agent
sudo install -d -m 0700 -o root -g root /etc/dp-agent/credentials
sudo install -m 0640 -o root -g dp-agent /opt/deployment-platform/deploy/vps/agent.env.example /etc/dp-agent/agent.env
sudoedit /etc/dp-agent/agent.env
```

In `agent.env`, set:

- `DASHBOARD_URL`: the dashboard's address, `https://` and the `DASHBOARD_HOSTNAME` you deployed with.
- `DOCKER_HOST`: replace `1001` with the UID from step 7.
- `BUILD_CPUS` and `BUILD_MEMORY`, optional: the limits for each build, 1 CPU and `2g` unless set. Leave room for the sites already running.
- `ROLLBACK_IMAGES`, optional: how many images of earlier deployments each site keeps for rollback, from 0 to 20. 2 unless set. Each image takes disk space.

The agent signs in to the dashboard with the Access service token `AgentToken`, which `pnpm run deploy` creates. Cloudflare shows a token's secret only when it is created or rotated, and the deploy does not print it. In Cloudflare Zero Trust, open **Access controls → Service credentials → Service Tokens** and select the token whose name starts with `DeploymentPlatform-AgentToken`. Copy its client ID, which ends in `.access`, then rotate its secret and copy the new one before leaving the page. Don't delete the token or create another: the dashboard's Access policy and the Worker's check use this one.

Write each secret to its own file. `read -s` keeps them out of the shell history and off the screen:

```bash
read -rs -p 'Client ID: ' v && printf %s "$v" | sudo install -m 0600 /dev/stdin /etc/dp-agent/credentials/access-client-id; echo
read -rs -p 'Client secret: ' v && printf %s "$v" | sudo install -m 0600 /dev/stdin /etc/dp-agent/credentials/access-client-secret; echo
read -rs -p 'GitHub token (leave empty for public repositories only): ' v && printf %s "$v" | sudo install -m 0600 /dev/stdin /etc/dp-agent/credentials/github-token; echo
unset v
sudo ls -l /etc/dp-agent/credentials
```

The GitHub token is only for cloning private repositories. Use a fine-grained token with read-only **Contents** access to just the repositories you deploy. The agent deploys whatever repository the dashboard sends ([ADR 0010](./adr/0010-deploy-any-repository-the-dashboard-sends.md)), so this token limits which private ones it can clone.

The files are readable only by root. When the agent starts, `systemd` copies them into a private directory that only the agent's service can read, and the agent reads them from `$CREDENTIALS_DIRECTORY`. They are never in its environment, so the builds it starts do not inherit them.

## 10. Install the service

```bash
sudo install -m 0644 /opt/deployment-platform/deploy/vps/dp-agent.service /etc/systemd/system/dp-agent.service
sudo systemctl daemon-reload
systemd-analyze security dp-agent.service
```

The service runs as `dp-agent` with no capabilities, a read-only file system except its own `/var/lib/dp-agent`, no access to devices or kernel settings, and a system call filter. `systemd-analyze security` scores it. The parts it still flags are needed: network access to reach the dashboard and GitHub, and writable executable memory for Node.js.

Build and start the agent:

```bash
cd /opt/deployment-platform
pnpm install --frozen-lockfile
pnpm --filter @dp/agent build
sudo systemctl enable --now dp-agent
journalctl -u dp-agent -f
```

To update, pull, build again and run `sudo systemctl restart dp-agent`.

## 11. Check the result

From a computer that is **not** on your tailnet, scan the VPS's public address. Only 80 and 443 should be open:

```bash
nmap -Pn -p- <public address>
```

On the VPS:

```bash
sudo ss -tulpn
systemctl status caddy
sudo -u dp-agent ls /etc/dp-agent/credentials
```

`ss` may show `sshd` on all addresses, but the firewall blocks it outside Tailscale. The last command should fail with "Permission denied", because only the agent's service sees the secrets.

## 12. Update the agent from GitHub Actions

The `Deploy` workflow updates the agent when a merge to `main` changes it. It joins your tailnet as `tag:ci`, then uses Tailscale SSH to log in as the admin user that owns the clone and run [`update-agent.sh`](../deploy/vps/update-agent.sh). The script fast-forwards the clone to the merged commit, rebuilds the agent and restarts it.

Tailscale SSH gives the workflow a full shell as that user, so anyone holding the `TS_OAUTH_*` secrets has one too. The user's `sudo` still asks for a password for everything except restarting the agent.

Let the admin user restart the agent without a password, and nothing else:

```bash
echo "$USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart dp-agent" | sudo tee /etc/sudoers.d/dp-agent-restart
sudo chmod 0440 /etc/sudoers.d/dp-agent-restart
sudo visudo -c
```

Turn on Tailscale SSH:

```bash
sudo tailscale set --ssh
```

In the Tailscale admin console:

1. Under **Access controls**, add `tag:ci` and `tag:vps` to `tagOwners`, let `tag:ci` reach the VPS on port 22, and let it log in as the admin user. The SSH rule's action must be `accept`: `check` asks for a login in a browser, which the workflow can't do.

   ```json
   "grants": [{ "src": ["tag:ci"], "dst": ["tag:vps"], "ip": ["tcp:22"] }],
   "ssh": [{ "action": "accept", "src": ["tag:ci"], "dst": ["tag:vps"], "users": ["<admin user>"] }]
   ```

   Then tag the VPS, on the VPS: `sudo tailscale set --advertise-tags=tag:vps`. SSH rules name devices by tag or user, not by address.

2. Under **Settings → Trust credentials**, create an OAuth client with the **Auth Keys** write scope and the `tag:ci` tag. Save its ID and secret as `TS_OAUTH_CLIENT_ID` and `TS_OAUTH_SECRET`.

The [README](../README.md#github-actions) lists the secrets to add.

Changes to the other files in `deploy/vps`, such as the service or the Caddyfile, still need installing by hand.
