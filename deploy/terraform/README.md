# Scraptron on one small EC2 instance (Terraform)

What [docs/HOSTING.md](../../docs/HOSTING.md) does by hand, in one `apply`: a `t4g.small` (arm64, Amazon Linux 2023) running `deploy/ec2/compose.yml` (Postgres, Scraptron in hosted mode, Caddy with a Let's Encrypt certificate), an Elastic IP, only ports 80 and 443 open, Session Manager instead of SSH, and a daily disk snapshot (7 kept).

Works with `terraform` or `tofu` (checked with OpenTofu: `validate` passes, AWS provider 5.100.0 locked). Defaults: the AWS CLI profile in `AWS_PROFILE` (or `default`), Region `eu-north-1`.

## Cost

Roughly **$15–20 a month** on demand: the instance (~$12), the Elastic IP (~$3.60), 30 GiB gp3 (~$2.50) and snapshots (cents). Check the AWS Pricing Calculator for your Region. If the project has a spend limit, this counts against it, and reaching the limit pauses the project.

## Before you apply

1. Sign in: `aws login --profile <your profile>` (or `aws sso login --profile <your profile>`), then `export AWS_PROFILE=<your profile>`.
2. Check the project's Region in AWS Settings → View all projects → Overview → Additional info → Region. It must match `region`.
3. Only for a private repository (a private fork): the instance needs a **read-only** token to clone it. Make a fine-grained GitHub token with *Contents: read* on this repository only, copy it, and store it in SSM (it goes in through stdin, not on the command line):

   ```bash
   pbpaste | aws ssm put-parameter --profile <your profile> --region eu-north-1 --type SecureString --name /scraptron/github-token --value file:///dev/stdin
   ```

   and set `github_token_parameter = "/scraptron/github-token"` in `terraform.tfvars`.

4. `cp terraform.tfvars.example terraform.tfvars` and change what you need. With `domain = ""` the server answers at `https://<ip-with-dashes>.sslip.io`, so no DNS is needed.

## Apply

A profile that signs in with `aws login` can't be read by the AWS provider by itself, so run Terraform through `./tf.sh`: it asks the AWS CLI for the session's temporary credentials and passes them through the environment (never on a command line or in a file). It uses `terraform`, or `tofu` when that is what you have. It uses the profile in `AWS_PROFILE` (or `default`).

```bash
./tf.sh init
```

```bash
./tf.sh plan
```

```bash
./tf.sh apply
```

The first build runs on the instance and takes **10 to 40 minutes** (web app and a Rust release build on 2 vCPUs). Follow it:

```bash
aws ssm start-session --region eu-north-1 --target "$(./tf.sh output -raw instance_id)"
```

then `sudo tail -f /var/log/scraptron-setup.log`.

## First account

On the instance: `sudo cat /srv/scraptron/scraptron/setup-code`. Open `./tf.sh output -raw url`, enter the code, and create the owner account. Then follow steps 5 to 7 of [HOSTING.md](../../docs/HOSTING.md) for worker binaries, workers and projects.

## Email (Amazon SES)

- **Sending:** `mail_domain` and `mail_from` (e.g. `Scraptron <info@example.com>`). Add the `dns_records` (DKIM, MAIL FROM, DMARC). A new account is in the SES sandbox and only mails verified addresses: ask for production access in the SES console.
- **Contact form:** `contact_email` (e.g. `info@example.com`): the server mails the website's contact form there (`SCRAPTRON_CONTACT_TO`); the landing page is built to post to it from the visitor's browser (`SCRAPTRON_CONTACT_API`), and the server takes that only from `site_url` and its `www.` (`SCRAPTRON_SITE_URL`).
- **Receiving:** `mail_inbox` (e.g. `info@example.com`) makes SES receive that address into a private S3 bucket (90 days, `mail_bucket` output), and `mail_forward_to` forwards each message to your own inbox through a small Lambda (`mail-forward/forward.py`, from the inbox's address, the sender as Reply-To, spam and viruses dropped). Add the MX record from `dns_records`: it **replaces any other mail host** of the domain (for example Cloudflare Email Routing). While in the sandbox, verify `mail_forward_to` in SES first. Test the forwarder with `python3 -m unittest discover -s deploy/terraform/mail-forward`.
- **reCAPTCHA:** make a v3 key at google.com/recaptcha/admin for the landing domain. `recaptcha_site_key` goes to the landing page (`SCRAPTRON_RECAPTCHA_SITE_KEY`); the secret key goes into the server's `/opt/scraptron/deploy/ec2/.env` as `SCRAPTRON_RECAPTCHA_SECRET` by hand (never in user data), then restart the server. With the secret set, the contact form refuses messages without a token Google passes, so set the site key first.
- **An instance made before these settings** keeps its old `.env` and service files (`user_data` changes are ignored). Add `SCRAPTRON_CONTACT_TO=info@example.com` (and the new `SCRAPTRON_MAIL_FROM`) to `/opt/scraptron/deploy/ec2/.env` and restart the server.

## Landing page (S3 + CloudFront)

With `landing_domain` (e.g. `example.com`) the landing page (`landing/`, a static Next.js export) is served from a **private** S3 bucket behind CloudFront: all public access blocked, encrypted, versioned (old versions go after 30 days), TLS only, and readable only by its CloudFront distribution (Origin Access Control). CloudFront answers over HTTPS only (TLS 1.2 or newer) with security headers (HSTS, a Content-Security-Policy, no framing, nosniff, a strict referrer policy), and a small function (`landing/cloudfront/site-function.js`) sends `www.` to the bare domain, old addresses to their new places and clean addresses to the exported files. Nothing secret is in the site: the contact form posts from the visitor's browser to the Scraptron server, which sends the email with its own role.

1. `./tf.sh apply` with `landing_attach_domain = false` (the default). The site answers at `landing_cloudfront_domain` (a `*.cloudfront.net` name).
2. Publish it: `AWS_PROFILE=<profile> ../../scripts/deploy.sh landing`, and check the `cloudfront.net` address.
3. Add `landing_cert_records` (CNAMEs, DNS only) at your DNS host. When `./tf.sh output landing_cert_status` says `ISSUED`, set `landing_attach_domain = true` and apply again.
4. Point `landing_domain` and `www.` at `landing_cloudfront_domain` (CNAMEs, DNS only; Cloudflare flattens the one at the bare domain). `dns_records` lists them.

The certificate is in us-east-1 because CloudFront takes certificates only from there; everything else stays in `region`. Cost at a small site's traffic: under $1 a month (S3 storage and requests; CloudFront's free tier covers 1 TB and 10 million requests a month).

**Moving from the Lightsail landing instance** (made by an older version of this folder): do steps 1–4 while the old instance still serves the domain, with `-target` so the apply doesn't remove it yet:

```bash
./tf.sh apply -target=aws_cloudfront_distribution.landing -target=aws_s3_bucket_policy.landing -target=aws_s3_bucket_lifecycle_configuration.landing -target=aws_s3_bucket_server_side_encryption_configuration.landing -target=aws_s3_bucket_ownership_controls.landing
```

Once the domain points at CloudFront and the site answers there, a plain `./tf.sh apply` deletes the Lightsail instance and its static IP.

## Updates

On the instance:

```bash
cd /opt/scraptron && sudo git pull && sudo docker compose -f deploy/ec2/compose.yml --env-file deploy/ec2/.env up -d --build
```

(For a private repository, `git pull` needs the token again: see how `user-data.sh.tftpl` passes it through a credential helper.)

## What is where

| | |
| --- | --- |
| Code | `/opt/scraptron` |
| Settings (domain, database password made on the instance) | `/opt/scraptron/deploy/ec2/.env`, readable by root only |
| Data (Postgres, setup code, worker binaries, certificates) | `/srv/scraptron` |
| Setup log | `/var/log/scraptron-setup.log` |

## Security

- Only 80 and 443 are open; 22 only if you set `ssh_key_name` and `ssh_cidr`.
- IMDSv2 only, hop limit 1: containers can't use the instance's role.
- The disk is encrypted. The database password is generated on the instance and is not in Terraform state.
- The instance role can use Session Manager and read the one SSM parameter named in `github_token_parameter`, nothing else.

## Remove everything

```bash
./tf.sh destroy
```

This deletes the instance and its disk. Snapshots made by the daily policy stay until you delete them (EC2 → Snapshots, tag `Name = scraptron`).
