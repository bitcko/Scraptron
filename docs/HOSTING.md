# Hosting Scraptron on one server (EC2), with workers anywhere

Like Hive: the server runs in the cloud and every worker **dials out** to it over a secure WebSocket (`wss://`). Offices and laptops need no open ports and no VPN. Agents still run on people's own machines, with their own Claude Code, Codex and git logins. The server never runs an agent.

```
 people's browsers ──https──┐
                            ▼
 ┌──────────── EC2 (one instance) ─────────────┐
 │ Caddy :443 (Let's Encrypt)  →  scraptron serve      │
 │                               (hosted mode)  │
 │                               Postgres       │
 └──────────────────────────────────────────────┘
          ▲  wss:// + https:// (outbound from each worker)
          │
 your Mac, a colleague's Mac, a Mac mini …  (scraptron worker)
```

## What hosted mode changes

`scraptron serve` with `SCRAPTRON_PUBLIC_URL=https://scraptron.example.com` (the compose file sets it):

| | On your Mac (default) | Hosted |
| --- | --- | --- |
| Listens on | 127.0.0.1 | 0.0.0.0 inside the container, behind Caddy |
| First account | made in the browser on that Mac | needs the **setup code** from the server log |
| Sign-in cookie | HttpOnly, SameSite=Strict | the same, plus `Secure` |
| `~/.scraptron/token` | works for scripts on that Mac | works only from the server itself (`docker compose exec`), never through the proxy |
| Local worker | started with the server | none: agents run on people's machines |
| CEO Manager | on the local worker | on one of **your own** workers (not a shared one); its tools call the public URL with a per-conversation token |
| Repositories | git URL or a folder | git URL, cloned by each worker with its own git credentials; or a folder on the project owner's own machine (see below) |
| Workers connect to | the worker listener (Workers → Other machines) | the public URL |
| Install line | `http://<this-mac>:4781/install.sh` | `https://scraptron.example.com/install.sh` |

Workers in both modes:
- **Heartbeat:** each side pings every 20 s. A connection silent for 60 s counts as gone (a sleeping Mac shows as offline), and the worker reconnects by itself.
- **Self-update:** when the server has a different `scraptron` for a worker's platform, the worker downloads it, checks its SHA-256 and, at the first moment no turn runs, replaces itself and restarts. Open chats don't hold it back: their agents' processes close, and the next message resumes them. A message sent during the few seconds of the restart waits for the worker instead of failing. The server looks at the binaries folder every 30 seconds (`SCRAPTRON_BINARIES_SECS`), so connected workers hear of a new build without a restart of the server. The Workers page shows **Update ready** and **Updating**.

## Before you start

- **Region:** create everything in your project's selected Region (AWS Settings → View all projects → Overview → Additional info → Region, or `region` in `~/.aws/config`). Other Regions are not available in this kind of account.
- **Spend:** one `t4g.small` (2 vCPU arm64, 2 GiB), a 20 GiB gp3 disk and a public IPv4 address cost roughly $15–20 a month on demand. Check the AWS Pricing Calculator for your Region. If your project has a spend limit, it counts against it, and hitting the limit pauses the project.
- **A DNS name** you control, e.g. `scraptron.example.com`.

## 1. The instance

1. **EC2 → Launch instance:**
   - Amazon Linux 2023, arm64, `t4g.small`;
   - 20 GiB gp3;
   - an IAM instance profile with `AmazonSSMManagedInstanceCore`, so you can use Session Manager instead of SSH.
2. **Security group:** inbound 443 and 80 from anywhere (80 is only for the certificate check and the redirect to HTTPS). Add 22 from your own IP only if you use SSH.
3. **Elastic IP:** allocate one and associate it with the instance.
4. **DNS:** an `A` record for `scraptron.example.com` pointing at the Elastic IP.

## 2. Docker and the code

On the instance (Session Manager or SSH):

```bash
sudo dnf install -y docker git
```

```bash
sudo systemctl enable --now docker
```

```bash
sudo mkdir -p /usr/local/lib/docker/cli-plugins && sudo curl -fsSL "https://github.com/docker/compose/releases/latest/download/docker-compose-linux-$(uname -m)" -o /usr/local/lib/docker/cli-plugins/docker-compose && sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
```

```bash
git clone <your scraptron repository> ~/scraptron && cd ~/scraptron
```

## 3. Settings and start

```bash
cp deploy/ec2/env.example deploy/ec2/.env
```

Edit `deploy/ec2/.env`:
- `SCRAPTRON_DOMAIN`: your DNS name;
- `POSTGRES_PASSWORD`: from `openssl rand -hex 24`.

```bash
sudo mkdir -p /srv/scraptron/scraptron/worker-binaries && sudo chown -R 10001 /srv/scraptron/scraptron
```

```bash
sudo docker compose -f deploy/ec2/compose.yml --env-file deploy/ec2/.env up -d --build
```

The first build takes a few minutes (web app and Rust release build). Caddy gets the certificate on the first request.

## 4. The owner account

```bash
sudo docker compose -f deploy/ec2/compose.yml --env-file deploy/ec2/.env exec scraptron cat /data/setup-code
```

Open `https://scraptron.example.com`, enter that code, your email, name and password. You are the first admin. The code stops working once the account exists.

## 5. Worker binaries (Macs, Linux, Windows)

The server image is Linux, but its own binary needs a database, so workers get theirs from the binaries folder. Build them on a Mac (Linux builds need Docker; Windows needs `brew install mingw-w64` and `rustup target add x86_64-pc-windows-gnu`) and copy them up:

```bash
make worker-binaries
```

```bash
scp dist/workers/scraptron-* ec2-user@scraptron.example.com:/tmp/ && ssh ec2-user@scraptron.example.com 'sudo mv /tmp/scraptron-* /srv/scraptron/scraptron/worker-binaries/ && sudo chown 10001 /srv/scraptron/scraptron/worker-binaries/*'
```

Do the same after each update. Connected workers hear of the new files within 30 seconds and install them between turns; nothing needs a restart. Copy each file in whole (to a temporary name, then `mv`): the server ignores a file changed in the last two seconds, but a copy that takes longer could be offered half written.

## 6. Workers

Each person, on their own Mac, Linux machine or Windows PC:
1. Install Claude Code and/or Codex and git, and sign in to them. Make sure `git clone` works for your repositories (SSH key or credential helper).
2. **Workers → Add a machine** in Scraptron, pick the system, then paste the line it shows into Terminal (macOS, Linux) or PowerShell (Windows). Put `SCRAPTRON_SERVICE=1` before `bash` (or `$env:SCRAPTRON_SERVICE='1';` first on Windows) to start it at login.

The machine shows **Online** in a few seconds. Share it with others from **Workers → Share**.

## 7. Projects

Use a git URL (`git@github.com:you/app.git` or `https://…`) for a project any of your workers can run. A folder path works too, for its owner only: pick the machine it is on under Runs on. That machine's worker clones the folder; agents push their branches and open pull requests on the folder's own remote (`origin`), and **Merge** merges into the folder (`folder`). Its agents run only on the owner's machines.

**Bringing your local data:** `pg_dump` the local database (`127.0.0.1:5445`, database `scraptron`) and restore it into the server's Postgres before the first start, then change folder repositories to git URLs. Or start fresh and recreate the projects.

## Email and a demo server (optional)

- **Email (Amazon SES):** set `SCRAPTRON_MAIL_FROM="Scraptron <info@example.com>"` in `deploy/ec2/.env`. The domain must be a verified SES identity in your Region (with DKIM), and the instance role needs `ses:SendEmail` from it; the server reads the role's keys through IMDSv2 (hop limit 2). Reset links and invites then go by email. A new SES account is in the sandbox: it only mails verified addresses, and the role's policy must cover the recipient's identity too (the Terraform policy allows `identity/*` and keeps the sender to the domain), until you ask for production access.
- **Contact form:** `SCRAPTRON_CONTACT_TO=info@example.com` in `.env` turns on `POST /api/contact`: the website's form (landing page, built with `SCRAPTRON_CONTACT_API=https://<your server>/api/contact`) is sent from the visitor's browser and mailed there with the visitor as Reply-To. The landing page is a static site, so the server lets exactly that website's origin post to `/api/contact` (CORS, no cookies): `SCRAPTRON_SITE_URL` and its `www.`, nothing else of the API. Only that address is ever mailed, and it is limited per sender and per caller. With `SCRAPTRON_RECAPTCHA_SECRET` (a reCAPTCHA v3 secret key) a message also needs a token Google passes (score at least `SCRAPTRON_RECAPTCHA_MIN_SCORE`, 0.5); give the landing page the matching site key (`SCRAPTRON_RECAPTCHA_SITE_KEY`) first, or every message is refused.
- **Receiving mail (Terraform):** `mail_inbox = "info@example.com"` makes SES receive that address (kept 90 days in a private S3 bucket), and `mail_forward_to` forwards it to your own inbox from the inbox's address with the sender as Reply-To. Point the domain's MX at `inbound-smtp.<region>.amazonaws.com` (in `dns_records`): it replaces any other mail host of the domain.
- **Demo server on the same instance:** add `COMPOSE_PROFILES=demo`, `SCRAPTRON_CADDYFILE=Caddyfile.demo`, `SCRAPTRON_DEMO_DOMAIN` and `SCRAPTRON_DEMO_DAYS` (7) to `.env`. It has its own database (`scraptron_demo`) and data folder (`/srv/scraptron/demo`), and its own setup code (`/srv/scraptron/demo/setup-code`). Visitors sign up at `/signup`; their accounts close and are deleted after the set days. With `SCRAPTRON_DEMO_SIGNUP=off` (and `SCRAPTRON_CONTACT_TO`) nobody signs up: the landing page's contact form sends to the demo server (`SCRAPTRON_CONTACT_API=https://<demo domain>/api/contact`; scraptron.com uses app.scraptron.com when it is unset), and an admin makes each account from the **Demo requests** page (`/demo-requests`) and sends the visitor the sign-in details shown there (the sign-in page then has only sign-in and a forgotten password). Terraform: `demo_signup = false`.
- `deploy/terraform` does all of this with `demo_domain`, `mail_domain` and `landing_domain` (the landing page as a static site in a private S3 bucket behind CloudFront, with an ACM certificate in us-east-1: apply, add `landing_cert_records` to DNS, then `landing_attach_domain = true` and apply again; see [deploy/terraform/README.md](../deploy/terraform/README.md)), and prints the DNS records to add.

## Deploying from your machine

`scripts/deploy.sh` deploys the public repository's `main` (push first); nothing runs in CI (the repository has no GitHub workflows).

```bash
AWS_PROFILE=<your profile> scripts/deploy.sh app
```

- `app` / `demo`: builds the server image of `main` on your machine (linux/arm64, Docker with buildx, Docker Hub reachable from your network) and pushes it to ECR; then, through Session Manager, the EC2 instance moves its checkout to `main`, pulls that image and restarts only that server and Caddy. `BUILD=server` builds the image on the instance instead (10 to 40 minutes, and only on a t4g.small or larger; a t4g.micro has too little memory to compile the server).
- `workers`: builds `scraptron` for this machine's platform (for example Darwin-arm64) and puts it in both servers' `worker-binaries`, so the install line and self-update can hand it to Macs like this one. It travels as a one-file image through the same ECR repository.
- `workers-all`: the same for every platform `make worker-binaries` can build on this machine (both Macs, Linux aarch64 and x86_64 in Docker, Windows with mingw-w64). Every file in `dist/workers` goes up in one image, and each replaces its old file whole. Run it after a change to worker code, so every kind of worker gets it. Connected workers pick the new files up by themselves, between turns: no server restart is needed.
- `landing`: builds `main`'s landing page here as a static site (`next build`, `output: 'export'`) with the public values Terraform gives (`landing_build_env`), uploads `landing/out` to the private S3 bucket (hashed assets kept a year, pages a few minutes in browsers), clears CloudFront's cache and checks that `https://<cloudfront name>/.well-known/landing-rev` shows the new commit. Needs Node 22 here.
- Everything goes over HTTPS (no SSH), so it works on networks that block port 22.
- It checks the AWS session first. An `aws login` session runs out after a while; when it has, the script says so and stops before deploying anything: run `aws login --profile <your profile>` and start it again.

## Updates, backups, logs

- **Update the server:** `git pull`, then rerun the `up -d --build` command. Rebuild and copy the worker binaries (step 5).
- **Backups:** the data lives in `/srv/scraptron` (Postgres, the setup code, worker binaries, Caddy's certificates). Take a nightly `pg_dump` from the `db` container, or EBS snapshots with Data Lifecycle Manager.
- **Logs:** `sudo docker compose -f deploy/ec2/compose.yml logs -f scraptron`.

## Security notes

- Only Caddy is reachable (80 and 443). Postgres and `scraptron` are on the compose network only.
- TLS ends at Caddy on the instance, so nothing travels unencrypted between people, workers and the server.
- Worker tokens are shown once and stored as hashes; replace or remove a machine from the Workers page.
- On Linux and Windows machines agents are not kept from the worker's own files (no system sandbox there): run `scraptron worker` as a user of its own.
- Agents use the logins of the machine they run on; sharing a worker shares those logins' use (but never the tokens themselves).
