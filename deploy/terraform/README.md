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
