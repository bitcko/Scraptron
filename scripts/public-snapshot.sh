#!/bin/sh
# Make the first commit of the public repository: the files of one commit of this (private) repository, with none
# of its history, in a new folder. It checks for secrets and private notes first, and never pushes.
#
#   scripts/public-snapshot.sh <new-folder> [ref]        (ref: default HEAD)
#
# Then look at the folder, and push it yourself to the new public repository (docs/PUBLIC-RELEASE.md).
set -eu

out=${1:?Usage: scripts/public-snapshot.sh <new-folder> [ref]}
ref=${2:-HEAD}
root=$(git rev-parse --show-toplevel)

if [ -e "$out" ]; then
  echo "$out already exists. Give a new folder." >&2
  exit 1
fi

# Private notes that must never be in the public tree (they stay in the private repository's history).
private="docs/research/open-source-enterprise-plan.md docs/research/scraptron-vs-paperclip.md .env deploy/ec2/.env"
for p in $private; do
  if git -C "$root" cat-file -e "$ref:$p" 2>/dev/null; then
    echo "$p is in $ref. Remove it before publishing." >&2
    exit 1
  fi
done

mkdir -p "$out"
git -C "$root" archive --format=tar "$ref" | tar -x -C "$out"

# Secrets that look like real ones: provider keys, private keys, tokens. Test values (example.com, "a long password")
# don't match. A hit stops the snapshot: check the line, and remove the secret from the source and rotate it.
patterns='sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{40,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|aws_secret_access_key *= *[A-Za-z0-9/+]{30,}|ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{20,}|xox[abpr]-[0-9A-Za-z-]{20,}|AIza[0-9A-Za-z_-]{35}|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----|scr_[A-Za-z0-9]{32,}'
if hits=$(grep -rInE "$patterns" "$out" --exclude-dir=node_modules --exclude=package-lock.json --exclude=Cargo.lock); then
  echo "Possible secrets found; nothing was committed:" >&2
  echo "$hits" | cut -c1-200 >&2
  rm -rf "$out"
  exit 1
fi

git -C "$out" init -q -b main
git -C "$out" add -A
git -C "$out" commit -q -m "Scraptron: first public release

The code as of $(git -C "$root" rev-parse --short "$ref") of the private repository, without its history."
echo "Made $out ($(git -C "$out" ls-files | wc -l | tr -d ' ') files, one commit). Nothing was pushed."
echo "Next: read docs/PUBLIC-RELEASE.md, then add the public repository as a remote and push."
