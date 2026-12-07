#!/usr/bin/env bash
# Deploy Scraptron from this machine to the servers deploy/terraform made. No CI involved.
#
#   AWS_PROFILE=<profile> scripts/deploy.sh app|demo|landing|all
#
#   app      build the server image here (linux/arm64), push it to ECR, and restart the main server on EC2
#   demo     the same image, for the demo server on the same instance
#   landing  build the landing page image here, push it to ECR, and roll it out on the Lightsail container service
#   all      all three
#
# What is deployed is this checkout's HEAD (uncommitted changes are left out, and the script says so).
# Everything goes over HTTPS (AWS APIs, ECR, Session Manager): no SSH, so it works on networks that block port 22.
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

# A clean copy of HEAD to build from (no build output, no local settings).
ctx=""
context() {
  if [ -z "$ctx" ]; then
    ctx=$(mktemp -d)
    git archive HEAD | tar -x -C "$ctx"
  fi
}
cleanup() { [ -n "$ctx" ] && rm -rf "$ctx"; return 0; }
trap cleanup EXIT

login() { aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "${1%%/*}" >/dev/null; }

image=""
build_image() {
  [ -n "$image" ] && return
  local repo
  repo=$(out image_repository)
  image="$repo:$rev"
  context
  say "Building $image (linux/arm64)"
  login "$repo"
  docker buildx build --platform linux/arm64 -t "$image" --push "$ctx"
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

# landing: the image goes to its own ECR repository; the container service pulls it and switches over
# once the new container answers its health check.
deploy_landing() {
  local repo service limage site contact state
  repo=$(out landing_repository)
  service=$(out landing_service)
  limage="$repo:$rev"
  site=$(sed -n 's/^ *site_url *= *"\(.*\)".*/\1/p' deploy/terraform/terraform.tfvars 2>/dev/null | head -1)
  contact=$(sed -n 's/^ *contact_email *= *"\(.*\)".*/\1/p' deploy/terraform/terraform.tfvars 2>/dev/null | head -1)
  context
  say "Building $limage (linux/amd64)"
  login "$repo"
  docker buildx build --platform linux/amd64 -f "$ctx/landing/Dockerfile" -t "$limage" --push "$ctx"
  say "Rolling out on $service"
  aws lightsail create-container-service-deployment --region "$region" --service-name "$service" \
    --containers "$(python3 -c 'import json,sys; print(json.dumps({"landing": {"image": sys.argv[1], "ports": {"3000": "HTTP"}, "environment": {"SCRAPTRON_SITE_URL": sys.argv[2], "SCRAPTRON_CONTACT_EMAIL": sys.argv[3]}}}))' "$limage" "${site:-https://scraptron.com}" "$contact")" \
    --public-endpoint '{"containerName":"landing","containerPort":3000,"healthCheck":{"path":"/","successCodes":"200-399"}}' >/dev/null
  for _ in $(seq 1 90); do
    sleep 10
    state=$(aws lightsail get-container-services --region "$region" --service-name "$service" --query 'containerServices[0].[state,nextDeployment.state]' --output text)
    case "$state" in "RUNNING"*None*) break ;; *FAILED*) echo "The new deployment failed: $state" >&2; return 1 ;; esac
  done
  aws lightsail get-container-services --region "$region" --service-name "$service" --query 'containerServices[0].[state,currentDeployment.version,currentDeployment.state,url]' --output text
}

case "$target" in
  app) deploy_server app ;;
  demo) deploy_server demo ;;
  landing) deploy_landing ;;
  all)
    deploy_server app
    deploy_server demo
    deploy_landing
    ;;
esac
say "Done: $target at $rev"
