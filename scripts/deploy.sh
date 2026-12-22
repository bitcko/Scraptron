#!/usr/bin/env bash
# Deploy Scraptron from this machine to the servers deploy/terraform made. No CI involved.
#
#   AWS_PROFILE=<profile> scripts/deploy.sh app|landing|workers|workers-all|all
#
#   app      build the server image of the public repository's main here (linux/amd64 for Lightsail, linux/arm64
#            for EC2: Terraform's server_platform), push it to ECR, and have the app machine pull it and restart the
#            server (demo accounts live on it too)
#   landing  build the landing site (a static Next.js export) from main and publish it to S3 behind CloudFront
#   workers  build scraptron for this machine's platform (e.g. Darwin-arm64) and put it on the server, so the
#            install line and self-update can hand it to workers like this one (the server is Linux)
#   workers-all  the same for every platform `make worker-binaries` builds here (Macs, Linux in Docker,
#            Windows with mingw-w64): all of dist/workers goes up together
#   all      app and landing
#
# Push to the public repository's main first: that is what gets deployed.
# Everything goes over HTTPS (AWS APIs, Session Manager): no SSH, so it works on networks that block port 22.
#
# The image is built here by default: it needs Docker (with buildx) and Docker Hub reachable from this machine.
# BUILD=server builds it on the instance instead (EC2 only: 10 to 40 minutes, and only on a t4g.small or larger;
# a t4g.micro or a Lightsail micro_3_0 has too little memory to compile the server).
set -euo pipefail

target=${1:-}
case "$target" in app | landing | workers | workers-all | all) ;; *)
  sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
  ;;
esac

root=$(git rev-parse --show-toplevel)
cd "$root"

# The deploy settings (terraform.tfvars) and Terraform's state stay out of git, so they exist only in the
# checkout that ran Terraform. Without them every lookup below comes back empty and `set -e` would end the
# script without a word, so say where to run it instead.
if [ ! -f deploy/terraform/terraform.tfvars ]; then
  main=$(cd "$(git rev-parse --git-common-dir)/.." && pwd -P)
  echo "No deploy settings here: $root/deploy/terraform/terraform.tfvars is missing." >&2
  if [ "$main" != "$(pwd -P)" ] && [ -f "$main/deploy/terraform/terraform.tfvars" ]; then
    echo "This is a git worktree. Run it from the main checkout, which has them:" >&2
    echo "  cd $main && scripts/deploy.sh $target" >&2
  else
    echo "Run it from the checkout where you ran deploy/terraform/tf.sh apply (see deploy/terraform/README.md)." >&2
  fi
  exit 1
fi
tf="$root/deploy/terraform/tf.sh"
export AWS_PROFILE=${AWS_PROFILE:-default}
# A value Terraform made (the instance, the registry). When it can't be read, say why and stop: called as
# `x=$(out name)`, a quiet failure would end the script under `set -e` without a word.
out() {
  local value err
  err=$(mktemp)
  if value=$("$tf" output -no-color -raw "$1" 2>"$err") && [ -n "$value" ]; then
    rm -f "$err"
    printf '%s' "$value"
    return
  fi
  echo "Can't read $1 from Terraform's state:" >&2
  sed 's/^/  /' "$err" >&2
  rm -f "$err"
  return 1
}
tfvar() { sed -n "s/^ *$1 *= *\"\(.*\)\".*/\1/p" deploy/terraform/terraform.tfvars 2>/dev/null | head -1; }

region=$(tfvar region)
region=${region:-eu-north-1}
repo_url=$(tfvar repo_url)
repo_url=${repo_url:-https://github.com/bitcko/Scraptron.git}
branch=$(tfvar repo_ref)
branch=${branch:-main}
build=${BUILD:-local}
case "$build" in local | server) ;; *)
  echo "BUILD is local (the default: build here) or server (build on the instance), not $build." >&2
  exit 2
  ;;
esac

# Every step needs a live AWS session, and an `aws login` session runs out after a while. Check first, so an
# expired one says so instead of failing halfway through a deploy.
if ! aws sts get-caller-identity --profile "$AWS_PROFILE" --region "$region" >/dev/null 2>&1; then
  echo "No AWS session for the profile $AWS_PROFILE, or it has expired. Sign in, then run this again:" >&2
  echo "  aws login --profile $AWS_PROFILE" >&2
  exit 1
fi

say() { printf '\n== %s\n' "$*"; }

# Registry logins go to a throwaway Docker config, not the macOS keychain (its helper can hang on a hidden
# prompt). Docker Desktop's socket is named so the throwaway config still finds the engine.
DOCKER_CONFIG=$(mktemp -d)
printf '{"cliPluginsExtraDirs": ["%s/.docker/cli-plugins", "/usr/local/lib/docker/cli-plugins"]}\n' "$HOME" >"$DOCKER_CONFIG/config.json"
export DOCKER_CONFIG
if [ -z "${DOCKER_HOST:-}" ] && [ -S "$HOME/.docker/run/docker.sock" ]; then export DOCKER_HOST="unix://$HOME/.docker/run/docker.sock"; fi

# The commit the servers will build: the public repository's branch, as it is now.
published=$(git ls-remote "$repo_url" "refs/heads/$branch" | cut -f1)
[ -n "$published" ] || { echo "Can't read $branch of $repo_url." >&2; exit 1; }
say "Deploying $target: $branch of $repo_url at ${published:0:7}"

# Runs a bash script on the app machine through Session Manager and prints its output. AWS-RunShellScript runs
# its commands with sh, which is dash on Ubuntu (Lightsail), so the script goes over in base64 and runs in bash
# (as an argument, not on stdin, which docker compose exec would read).
on_instance() {
  local instance=$1 script=$2 id status
  id=$(aws ssm send-command --region "$region" --instance-ids "$instance" --document-name AWS-RunShellScript \
    --timeout-seconds 600 --parameters "$(python3 -c 'import base64,json,sys; print(json.dumps({"commands": ["bash -c \"$(echo " + base64.b64encode(sys.stdin.read().encode()).decode() + " | base64 -d)\""], "executionTimeout": ["5400"]}))' <<<"$script")" \
    --query Command.CommandId --output text)
  while :; do
    sleep 15
    status=$(aws ssm get-command-invocation --region "$region" --command-id "$id" --instance-id "$instance" --query Status --output text 2>/dev/null || echo Pending)
    case "$status" in Pending | InProgress | Delayed) printf '.' ;; *) break ;; esac
  done
  echo
  aws ssm get-command-invocation --region "$region" --command-id "$id" --instance-id "$instance" --query '[StandardOutputContent,StandardErrorContent]' --output text | tail -40
  [ "$status" = Success ] || { echo "Failed on the instance ($status)." >&2; return 1; }
}

# The app machine's id for Session Manager: i-… on EC2, mi-… on Lightsail (once it has joined).
app_instance() {
  local id
  if id=$(out instance_id 2>/dev/null); then
    printf '%s' "$id"
    return
  fi
  echo "The app machine has no Session Manager id yet. On Lightsail it gets one a few minutes after it starts;" >&2
  echo "then run: AWS_PROFILE=$AWS_PROFILE deploy/terraform/tf.sh apply -refresh-only" >&2
  return 1
}

# BUILD=local: a clean copy of the published commit to build from (no build output, no local settings), so the
# image is the code the instance checks out, whatever this checkout has.
ctx=""
cleanup() {
  [ -n "$ctx" ] && rm -rf "$ctx"
  [ -n "${DOCKER_CONFIG:-}" ] && rm -rf "$DOCKER_CONFIG"
  return 0
}
trap cleanup EXIT
image=""
build_here() {
  [ -n "$image" ] && return
  local repo platform
  repo=$(out image_repository)
  image="$repo:${published:0:12}"
  ctx=$(mktemp -d)
  git fetch -q "$repo_url" "$branch"
  git archive "$published" | tar -x -C "$ctx"
  platform=$(out server_platform)
  say "Building $image here ($platform)"
  aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "${repo%%/*}" >/dev/null
  docker buildx build --platform "$platform" -t "$image" --push "$ctx"
}

# app. The instance moves /opt/scraptron to the published commit (its .env stays: git ignores it), then
# builds the image there (or pulls the one built here), and restarts only that server and Caddy.
deploy_server() {
  local which=$1 service var instance get
  case "$which" in app) service=scraptron var=SCRAPTRON_APP_IMAGE ;; esac
  if [ "$build" = server ] && [ "$(out app_host)" = lightsail ]; then
    echo "BUILD=server isn't possible on Lightsail: 1 GiB can't compile the server. Build here (the default)." >&2
    exit 2
  fi
  instance=$(app_instance)
  if [ "$build" = local ]; then
    build_here
    get="aws ecr get-login-password --region '$region' | docker login --username AWS --password-stdin '${image%%/*}' >/dev/null
sed -i '/^$var=/d' .env && echo '$var=$image' >> .env
\$dc pull $service"
  else
    get="sed -i '/^$var=/d' .env && echo '$var=scraptron-server:${published:0:12}' >> .env
if ! docker image inspect 'scraptron-server:${published:0:12}' >/dev/null 2>&1; then
  echo \"building scraptron-server:${published:0:12} (10 to 40 minutes on this instance)\"
  docker build -q -t 'scraptron-server:${published:0:12}' /opt/scraptron
fi"
  fi
  say "Updating $which on $instance (build: $build)"
  # The instance fetches the very commit this deploy built, not the branch: a local build can take half an
  # hour, and a branch that moved meanwhile would no longer have that commit at depth 1.
  on_instance "$instance" "set -euo pipefail
cd /opt/scraptron
git fetch -q --depth 1 origin '$published'
git reset -q --hard '$published'
cd deploy/ec2
mkdir -p /srv/scraptron/scraptron/worker-binaries
chown -R 10001 /srv/scraptron/scraptron
dc='docker compose -f compose.yml --env-file .env'
$get
\$dc up -d --no-build $service
\$dc up -d --no-build caddy
\$dc ps --format '{{.Service}} {{.Status}}'
docker image prune -f >/dev/null"
}

# landing: builds the published commit as a static site (Next.js export, landing/out) with the public values
# Terraform gives (landing_build_env), uploads it to the private S3 bucket and clears CloudFront's cache.
# Hashed assets (/_next/static) are kept a year; pages a few minutes in browsers, until the next deploy at
# CloudFront. Nothing secret goes into the site: the contact form posts to the Scraptron server.
deploy_landing() {
  local bucket dist cf domain env dir live inv
  bucket=$(out landing_bucket)
  dist=$(out landing_distribution_id)
  cf=$(out landing_cloudfront_domain)
  domain=$(tfvar landing_domain)
  env=$("$tf" output -no-color -json landing_build_env)
  dir=$(mktemp -d)
  say "Building the landing site at ${published:0:7}"
  git fetch -q "$repo_url" "$branch"
  git archive "$published" landing web/src | tar -x -C "$dir"
  (
    cd "$dir/landing"
    # Only the four public build values, from Terraform's output (never the environment of this shell).
    eval "$(python3 -c 'import json,shlex,sys; e=json.load(sys.stdin); [print("export %s=%s" % (k, shlex.quote(e[k]))) for k in ("SCRAPTRON_SITE_URL","SCRAPTRON_CONTACT_API","SCRAPTRON_CONTACT_EMAIL","SCRAPTRON_RECAPTCHA_SITE_KEY")]' <<<"$env")"
    export NEXT_TELEMETRY_DISABLED=1
    npm ci --no-audit --no-fund --silent
    npm run build >/dev/null
    mkdir -p out/.well-known
    printf '%s\n' "$published" >out/.well-known/landing-rev
  )
  say "Uploading to s3://$bucket"
  aws s3 sync "$dir/landing/out/_next/static" "s3://$bucket/_next/static" --region "$region" --only-show-errors \
    --cache-control 'public, max-age=31536000, immutable'
  aws s3 sync "$dir/landing/out" "s3://$bucket" --region "$region" --only-show-errors --delete --exclude '_next/static/*' \
    --exclude '*.txt' --cache-control 'public, max-age=300, s-maxage=31536000'
  # robots.txt, llms.txt and llms-full.txt: S3 would call them text/plain with no charset, and the docs' curly
  # quotes and arrows would show garbled. --delete stays with the sync above, so a .txt the site dropped stays
  # in the bucket until removed by hand.
  aws s3 cp "$dir/landing/out" "s3://$bucket" --recursive --region "$region" --only-show-errors \
    --exclude '*' --include '*.txt' --exclude '_next/*' --content-type 'text/plain; charset=utf-8' \
    --cache-control 'public, max-age=300, s-maxage=31536000'
  # Assets of older builds are kept (pages still open may load them); versioning drops them after 30 days.
  inv=$(aws cloudfront create-invalidation --distribution-id "$dist" --paths '/*' --query Invalidation.Id --output text)
  say "Clearing CloudFront's cache ($inv)"
  aws cloudfront wait invalidation-completed --distribution-id "$dist" --id "$inv"
  rm -rf "$dir"
  live=$(curl -fsS --max-time 10 "https://$cf/.well-known/landing-rev" | tr -d '[:space:]' || true)
  [ "$live" = "$published" ] || { echo "https://$cf answers ${live:0:7}, not ${published:0:7}." >&2; return 1; }
  echo "https://$cf runs ${published:0:7} (https://$domain once its DNS points there)"
}

# workers: the binary rides in a one-file image (FROM scratch, nothing to download) through the ECR repository
# the instance can already pull from, and is copied into the server's worker-binaries folder.
# Puts the worker files in $1 (named scraptron-<OS>-<arch>) on the server, replacing each one whole.
upload_workers() {
  local src=$1 name=$2 repo tag dir instance
  repo=$(out image_repository)
  tag="$repo:$name-$(git rev-parse --short HEAD)"
  dir=$(mktemp -d)
  mkdir "$dir/w"
  cp "$src"/scraptron-* "$dir/w/"
  printf 'FROM scratch\nCOPY w /w\nCMD ["/w"]\n' >"$dir/Dockerfile"
  aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "${repo%%/*}" >/dev/null
  docker buildx build --platform "$(out server_platform)" -t "$tag" --push "$dir"
  rm -rf "$dir"
  instance=$(app_instance)
  say "Putting $(ls "$src" | tr '\n' ' ')on $instance"
  on_instance "$instance" "set -euo pipefail
aws ecr get-login-password --region '$region' | docker login --username AWS --password-stdin '${repo%%/*}' >/dev/null
docker pull -q '$tag'
c=\$(docker create '$tag')
t=\$(mktemp -d)
docker cp \"\$c:/w/.\" \"\$t/\"
for d in /srv/scraptron/scraptron/worker-binaries; do
  mkdir -p \"\$d\"
  for f in \"\$t\"/scraptron-*; do
    n=\$(basename \"\$f\")
    cp \"\$f\" \"\$d/\$n.new\"
    chmod 755 \"\$d/\$n.new\"
    mv \"\$d/\$n.new\" \"\$d/\$n\"
  done
  chown -R 10001 \"\$d\"
done
rm -rf \"\$t\"
docker rm \"\$c\" >/dev/null
docker rmi -f '$tag' >/dev/null
ls -la /srv/scraptron/scraptron/worker-binaries"
}

deploy_workers() {
  local os arch plat dir
  os=$(uname -s)
  arch=$(uname -m)
  [ "$os" = Darwin ] && [ "$arch" = aarch64 ] && arch=arm64
  plat="$os-$arch"
  say "Building scraptron for $plat"
  cargo build --release --locked
  dir=$(mktemp -d)
  cp target/release/scraptron "$dir/scraptron-$plat"
  upload_workers "$dir" "worker-$plat"
  rm -rf "$dir"
}

# Every platform this machine can build: what `make worker-binaries` leaves in dist/workers.
deploy_all_workers() {
  say "Building scraptron for every platform this machine can"
  rm -rf dist/workers
  make worker-binaries
  ls dist/workers/scraptron-* >/dev/null 2>&1 || { echo "Nothing was built in dist/workers." >&2; exit 1; }
  upload_workers dist/workers workers-all
}

case "$target" in
  workers) deploy_workers ;;
  workers-all) deploy_all_workers ;;
  app) deploy_server app ;;
  landing) deploy_landing ;;
  all)
    deploy_server app
    deploy_landing
    ;;
esac
say "Done: $target at ${published:0:7}"
