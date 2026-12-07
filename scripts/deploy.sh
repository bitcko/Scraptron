#!/usr/bin/env bash
# Deploy Scraptron from this machine to the servers deploy/terraform made. No CI involved.
#
#   AWS_PROFILE=<profile> scripts/deploy.sh app|demo|landing|all
#
#   app      build the server image here (linux/arm64), push it to ECR, and restart the main server on EC2
#   demo     the same image, for the demo server on the same instance
#   landing  send this checkout's code to the Lightsail instance, build the landing page there, restart it
#   all      all three
#
# What is deployed is this checkout's HEAD (uncommitted changes are left out, and the script says so).
# Settings come from `deploy/terraform` outputs; nothing secret is passed on a command line: the registry
# password goes through stdin, and the servers keep their own .env.
set -euo pipefail

target=${1:-}
case "$target" in app | demo | landing | all) ;; *)
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac

root=$(git rev-parse --show-toplevel)
cd "$root"
tf="$root/deploy/terraform/tf.sh"
export AWS_PROFILE=${AWS_PROFILE:-default}
out() { "$tf" output -raw "$1" 2>/dev/null; }

region=$(sed -n 's/^ *region *= *"\(.*\)".*/\1/p' deploy/terraform/terraform.tfvars 2>/dev/null | head -1)
region=${region:-eu-north-1}
rev=$(git rev-parse --short HEAD)
if [ -n "$(git status --porcelain)" ]; then
  echo "Note: uncommitted changes are not deployed (deploying $rev)." >&2
fi

say() { printf '\n== %s\n' "$*"; }

# Runs a shell script on the EC2 instance through Session Manager and prints its output.
on_instance() {
  local instance=$1 script=$2 id status
  id=$(aws ssm send-command --region "$region" --instance-ids "$instance" --document-name AWS-RunShellScript \
    --timeout-seconds 1800 --parameters "$(python3 -c 'import json,sys; print(json.dumps({"commands": [sys.stdin.read()], "executionTimeout": ["1800"]}))' <<<"$script")" \
    --query Command.CommandId --output text)
  while :; do
    sleep 5
    status=$(aws ssm get-command-invocation --region "$region" --command-id "$id" --instance-id "$instance" --query Status --output text 2>/dev/null || echo Pending)
    case "$status" in Pending | InProgress | Delayed) ;; *) break ;; esac
  done
  aws ssm get-command-invocation --region "$region" --command-id "$id" --instance-id "$instance" --query '[StandardOutputContent,StandardErrorContent]' --output text
  [ "$status" = Success ] || { echo "Failed on the instance ($status)." >&2; return 1; }
}

image=""
build_image() {
  [ -n "$image" ] && return
  local repo registry
  repo=$(out image_repository)
  registry=${repo%%/*}
  image="$repo:$rev"
  say "Building $image (linux/arm64)"
  aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "$registry" >/dev/null
  git archive --format=tar HEAD | docker buildx build --platform linux/arm64 -t "$image" --push -
}

# app or demo: the instance gets this checkout's deploy/ec2 files (not .env), pulls the image, restarts.
deploy_server() {
  local which=$1 service var instance files
  case "$which" in app) service=scraptron var=SCRAPTRON_APP_IMAGE ;; demo) service=demo var=SCRAPTRON_DEMO_IMAGE ;; esac
  build_image
  instance=$(out instance_id)
  files=$(git archive --format=tar.gz HEAD:deploy/ec2 | base64 | tr -d '\n')
  say "Restarting $which on $instance with $image"
  on_instance "$instance" "set -euo pipefail
cd /opt/scraptron/deploy/ec2
echo '$files' | base64 -d | tar -xz
registry='${image%%/*}'
aws ecr get-login-password --region '$region' | docker login --username AWS --password-stdin \"\$registry\" >/dev/null
sed -i '/^$var=/d' .env && echo '$var=$image' >> .env
mkdir -p /srv/scraptron/demo/worker-binaries && chown -R 10001 /srv/scraptron/demo
dc='docker compose -f compose.yml --env-file .env'
\$dc pull $service
\$dc up -d --no-build $service
\$dc up -d --no-build caddy
\$dc ps --format '{{.Service}} {{.Status}}'
docker image prune -f >/dev/null"
}

# landing: this checkout's code over SSH; port 22 opens to this machine's address only while it runs.
deploy_landing() {
  local name ip me key
  name=$(out landing_instance)
  ip=$(out landing_ip)
  key=${LIGHTSAIL_KEY:-$HOME/.ssh/LightsailDefaultKey-$region.pem}
  [ -f "$key" ] || { echo "No SSH key at $key (Lightsail → Account → SSH keys → download the default key for $region)." >&2; return 1; }
  me=$(curl -fsS https://checkip.amazonaws.com | tr -d '[:space:]')
  say "Opening SSH on $name to $me/32 for this deploy"
  aws lightsail open-instance-public-ports --region "$region" --instance-name "$name" \
    --port-info "fromPort=22,toPort=22,protocol=TCP,cidrs=$me/32" >/dev/null
  # Closed again however this ends.
  trap 'aws lightsail close-instance-public-ports --region "$region" --instance-name "$name" --port-info "fromPort=22,toPort=22,protocol=TCP,cidrs='"$me"'/32" >/dev/null && echo "SSH closed again."' EXIT
  sleep 10
  say "Building the landing page on $ip ($rev)"
  git archive --format=tar.gz HEAD | ssh -i "$key" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 "ubuntu@$ip" "set -euo pipefail
command -v rsync >/dev/null || sudo apt-get install -y -qq rsync
tmp=\$(mktemp -d); tar -xz -C \"\$tmp\"
sudo rsync -a --delete --exclude /.git --exclude /landing/node_modules --exclude /landing/.next \"\$tmp\"/ /opt/scraptron/
rm -rf \"\$tmp\"
sudo chown -R landing /opt/scraptron
cd /opt/scraptron/landing
sudo -u landing npm ci --no-audit --no-fund --loglevel=error
sudo -u landing env NEXT_TELEMETRY_DISABLED=1 npm run build
sudo systemctl restart landing
sleep 3; curl -fsS -o /dev/null -w 'landing answers %{http_code}\n' http://127.0.0.1:3000/"
}

case "$target" in
  app) deploy_server app ;;
  demo) deploy_server demo ;;
  landing) deploy_landing ;;
  all) deploy_server app && deploy_server demo && deploy_landing ;;
esac
say "Done: $target at $rev"
