# One server, workers anywhere

Run the server in the cloud and let each person's machines connect out to it over `wss://`. No open ports or VPN on the machines; agents still run on them, with their own sign-ins.

## What hosted mode changes

Set `SCRAPTRON_PUBLIC_URL=https://scraptron.example.com` and the server runs in **hosted mode**:

| | On your machine | Hosted |
| --- | --- | --- |
| First account | made in the browser | needs the **setup code** from the server |
| Sign-in cookie | HttpOnly, SameSite=Strict | the same, plus `Secure` |
| Local worker | starts with the server | none: agents run on people's machines |
| Repositories | git URL or a folder | git URL, or a folder on the project owner's own machine |
| Workers connect to | the worker listener (`:4781`) | the public address |

## On one EC2 instance with Terraform

`deploy/terraform` makes, in one `apply`: a small arm64 instance (`t4g.small`), an Elastic IP, a security group with only 80 and 443 open, Session Manager instead of SSH, a daily disk snapshot, and starts Postgres, Scraptron and Caddy (automatic HTTPS) on it.

Cheaper: set `lightsail_bundle = "micro_3_0"` and `app_host = "lightsail"` for a Lightsail machine (1 GiB, about $7 a month with its address and disk). It joins Session Manager as a hybrid node, so it gets short-lived keys and stores none, and `scripts/deploy.sh app` builds the image on your machine (1 GiB can't compile it). See `deploy/terraform/README.md`.

```bash
cd deploy/terraform && cp terraform.tfvars.example terraform.tfvars
```

```bash
AWS_PROFILE=<your profile> ./tf.sh init && AWS_PROFILE=<your profile> ./tf.sh apply
```

The first build on the instance takes 10 to 40 minutes. Then read the setup code on the instance (`sudo cat /srv/scraptron/scraptron/setup-code`), open the address `./tf.sh output -raw url` prints, and create the owner account.

> **Note:** roughly $15–20 a month on demand: the instance, the Elastic IP, the disk and snapshots. Use your own domain for a server you keep: the shared `sslip.io` name is fine for a try, but certificates for it are rate-limited across everyone who uses it.

## By hand, on any Linux server

`deploy/ec2/compose.yml` runs the same three containers with Docker Compose. Copy `deploy/ec2/env.example` to `deploy/ec2/.env`, set the domain and a database password, and start it:

```bash
sudo docker compose -f deploy/ec2/compose.yml --env-file deploy/ec2/.env up -d --build
```

## Workers

Each person adds their machines from **Workers → Add a machine**, as in [add a second machine](/docs/get-started/second-machine); the install line points at the public address. Workers update themselves from the server: put new builds in the server's `worker-binaries` folder and connected workers hear of them within 30 seconds, with no restart of the server. Each installs between turns, so a turn under way finishes first and open chats go on afterwards.

Then invite the people who work with you: see [people and roles](/docs/running/people). For copies of everything, see [backups](/docs/running/backups).

## Updates and backups

- **Update:** on the server, `git pull` and run the `up -d --build` line again.
- **Backups:** `scraptron backup --out FILE` writes everything to one file, and `scraptron restore FILE --replace` brings it back over a database that has accounts. On this setup the server runs in a container, so run them there: `docker compose exec scraptron scraptron backup --out …`. The Terraform setup also keeps 7 daily disk snapshots.
