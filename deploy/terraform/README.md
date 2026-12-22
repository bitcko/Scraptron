# Scraptron on Lightsail (Terraform)

What [docs/HOSTING.md](../../docs/HOSTING.md) does by hand, in one `apply`: a Lightsail instance (`micro_3_0`: Ubuntu 24.04, 1 GiB, 2 vCPU burstable, 40 GB, 2 TB of traffic and a static IP included) running `deploy/ec2/compose.yml` (Postgres, Scraptron in hosted mode, Caddy with a Let's Encrypt certificate), only ports 80 and 443 open (22 only for Lightsail's browser console), Session Manager for deploys and shells, and daily snapshots (7 kept). The landing page (S3 + CloudFront) and email (SES) are here too.

Works with `terraform` or `tofu` (checked with OpenTofu: `validate` passes, AWS provider 5.100.0 locked). Defaults: the AWS CLI profile in `AWS_PROFILE` (or `default`), Region `eu-north-1`.

The app ran on an EC2 `t4g.micro` until 2026-12-22 (~$13 a month with its Elastic IP and disk); `micro_3_0` is about **$7**. Measured load fits: 3% CPU on average, ~480 MB of memory in use; about 10–20 active people.

## How the machine works

- **No instance role on Lightsail**, so the machine joins **Session Manager as a hybrid node** (`aws_ssm_activation`, one registration). Its agent keeps the short-lived keys of the `scraptron-lightsail` role (Session Manager, SES from the mail domain, ECR pull of the one repository) fresh in `/root/.aws/credentials`; a systemd path unit (and a 10-minute timer) copies them read-only to `/srv/scraptron/aws/credentials` for the server's email. No long-lived key anywhere.
- **Nothing is built on the machine** (1 GiB can't compile Rust): `lightsail-data.sh.tftpl` installs Docker, joins Session Manager and writes `.env`; `scripts/deploy.sh app` builds the `linux/amd64` image on your machine, pushes it to ECR and has the machine pull and start it.
- Lightsail runs user data with `sh` after its own start script, so the template writes the setup out and runs it with bash, and removes it after (it holds the one-use activation code). It also restarts `ssh`, which Lightsail's own step misses on Ubuntu 24.04, so the browser console works.
- 1 GiB: a 2 GiB swap file, Postgres with `shared_buffers=128MB` and `max_connections=50` (`deploy/ec2/compose.yml`), container logs capped at 30 MB each. Move up to `small_3_0` (~$12) when memory stays above 80%, swap above 500 MB, or the CPU burst balance keeps falling: Lightsail console → snapshot → *Create new instance* with the bigger bundle, then move the static IP to it (Terraform ignores bundle changes so it never replaces the machine).

## Cost

About **$8 a month**: the `micro_3_0` bundle ($7, with its static IP, disk and traffic) and snapshots (~$0.05 per GB-month). The landing page is under $1. Check the Lightsail console for your Region. If the project has a spend limit, this counts against it, and reaching the limit pauses the project.

## Before you apply

1. Sign in: `aws login --profile <your profile>` (or `aws sso login --profile <your profile>`), then `export AWS_PROFILE=<your profile>`.
2. Check the project's Region in AWS Settings → View all projects → Overview → Additional info → Region. It must match `region`.
3. `cp terraform.tfvars.example terraform.tfvars` and change what you need. With `domain = ""` the server answers at `https://<ip-with-dashes>.sslip.io`, so no DNS is needed. The repository must be public (the machine clones it without a token).

## Apply

A profile that signs in with `aws login` can't be read by the AWS provider by itself, so run Terraform through `./tf.sh`: it asks the AWS CLI for the session's temporary credentials and passes them through the environment (never on a command line or in a file). It uses `terraform`, or `tofu` when that is what you have. It uses the profile in `AWS_PROFILE` (or `default`).

```bash
./tf.sh init
```

```bash
./tf.sh apply
```

The machine sets itself up in about 5 minutes and joins Session Manager. Its id (`mi-…`) is known only then, so read it in:

```bash
./tf.sh apply -refresh-only
```

Then start Scraptron (the image is built here, `linux/amd64`; the first build takes a while on an Apple Silicon Mac):

```bash
AWS_PROFILE=<your profile> ../../scripts/deploy.sh app
```

Point your domain's A record at `./tf.sh output -raw public_ip` (DNS only, not proxied: Caddy needs the traffic for its certificate). Follow the setup with `./tf.sh output -raw connect`, then `sudo cat /var/log/scraptron-setup.log`.

## First account

On the machine (`./tf.sh output -raw connect`): `sudo cat /srv/scraptron/scraptron/setup-code`. Open `./tf.sh output -raw url`, enter the code, and create the owner account. Then follow steps 5 to 7 of [HOSTING.md](../../docs/HOSTING.md) for worker binaries (`scripts/deploy.sh workers-all`), workers and projects.

## Email (Amazon SES)

- **Sending:** `mail_domain` and `mail_from` (e.g. `Scraptron <info@example.com>`). Add the `dns_records` (DKIM, MAIL FROM, DMARC). A new account is in the SES sandbox and only mails verified addresses: ask for production access in the SES console.
- **Contact form:** `contact_email` (e.g. `info@example.com`): the server mails the website's contact form there (`SCRAPTRON_CONTACT_TO`); the landing page is built to post to it from the visitor's browser (`SCRAPTRON_CONTACT_API`), and the server takes that only from `site_url` and its `www.` (`SCRAPTRON_SITE_URL`).
- **Receiving:** `mail_inbox` (e.g. `info@example.com`) makes SES receive that address into a private S3 bucket (90 days, `mail_bucket` output), and `mail_forward_to` forwards each message to your own inbox through a small Lambda (`mail-forward/forward.py`, from the inbox's address, the sender as Reply-To, spam and viruses dropped). Add the MX record from `dns_records`: it **replaces any other mail host** of the domain (for example Cloudflare Email Routing). While in the sandbox, verify `mail_forward_to` in SES first. Test the forwarder with `python3 -m unittest discover -s deploy/terraform/mail-forward`.
- **reCAPTCHA:** make a v3 key at google.com/recaptcha/admin for the landing domain. `recaptcha_site_key` goes to the landing page (`SCRAPTRON_RECAPTCHA_SITE_KEY`); the secret key goes into the server's `/opt/scraptron/deploy/ec2/.env` as `SCRAPTRON_RECAPTCHA_SECRET` by hand (never in user data), then restart the server. With the secret set, the contact form refuses messages without a token Google passes, so set the site key first.
- **A machine made before these settings** keeps its old `.env` (`user_data` changes are ignored). Add `SCRAPTRON_CONTACT_TO=info@example.com` (and the new `SCRAPTRON_MAIL_FROM`) to `/opt/scraptron/deploy/ec2/.env` and restart the server.

## Landing page (S3 + CloudFront)

With `landing_domain` (e.g. `example.com`) the landing page (`landing/`, a static Next.js export) is served from a **private** S3 bucket behind CloudFront: all public access blocked, encrypted, versioned (old versions go after 30 days), TLS only, and readable only by its CloudFront distribution (Origin Access Control). CloudFront answers over HTTPS only (TLS 1.2 or newer) with security headers (HSTS, a Content-Security-Policy, no framing, nosniff, a strict referrer policy), and a small function (`landing/cloudfront/site-function.js`) sends `www.` to the bare domain, old addresses to their new places and clean addresses to the exported files. Nothing secret is in the site: the contact form posts from the visitor's browser to the Scraptron server, which sends the email with its own role.

1. `./tf.sh apply` with `landing_attach_domain = false` (the default). The site answers at `landing_cloudfront_domain` (a `*.cloudfront.net` name).
2. Publish it: `AWS_PROFILE=<profile> ../../scripts/deploy.sh landing`, and check the `cloudfront.net` address.
3. Add `landing_cert_records` (CNAMEs, DNS only) at your DNS host. When `./tf.sh output landing_cert_status` says `ISSUED`, set `landing_attach_domain = true` and apply again.
4. Point `landing_domain` and `www.` at `landing_cloudfront_domain` (CNAMEs, DNS only; Cloudflare flattens the one at the bare domain). `dns_records` lists them.

The certificate is in us-east-1 because CloudFront takes certificates only from there; everything else stays in `region`. Cost at a small site's traffic: under $1 a month (S3 storage and requests; CloudFront's free tier covers 1 TB and 10 million requests a month).

## Updates

```bash
AWS_PROFILE=<your profile> ../../scripts/deploy.sh app
```

builds `main` here, and the machine moves its checkout to that commit, pulls the image and restarts the server and Caddy. After a change to worker code, also `scripts/deploy.sh workers-all`.

## What is where

| | |
| --- | --- |
| Code | `/opt/scraptron` |
| Settings (domain, database password made on the machine) | `/opt/scraptron/deploy/ec2/.env`, readable by root only |
| Data (Postgres, setup code, worker binaries, certificates) | `/srv/scraptron` |
| The role's short-lived keys, for the server's email | `/srv/scraptron/aws/credentials` (uid 10001, read-only) |
| Setup log | `/var/log/scraptron-setup.log` |

## Security

- Only 80 and 443 are open; 22 only from Lightsail's browser console.
- No long-lived AWS key on the machine or in Terraform: the hybrid node's role keys expire and are replaced by the agent. The role may use Session Manager, send email from the mail domain and pull the one image repository, nothing else.
- The database password is generated on the machine and is not in Terraform state. The activation code is in state and was in the user data, but it registers one machine only and is used up.

## Remove everything

```bash
./tf.sh destroy
```

This deletes the machine, its disk and its static IP. Its daily snapshots go with it; take a manual one first (Lightsail console → Snapshots) if you want to keep the data.
