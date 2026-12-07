#!/bin/sh
# Run Terraform (or OpenTofu) with an `aws login` profile, which the AWS provider can't read by itself:
# the AWS CLI hands over the session's temporary credentials as environment variables (never on a command
# line or in a file), and Terraform uses those.
#
#   AWS_PROFILE=<your profile> ./tf.sh init | plan | apply | destroy | output ...   (default: the "default" profile)
set -eu
cd "$(dirname "$0")"
profile=${AWS_PROFILE:-default}
tf=$(command -v terraform || command -v tofu || true)
[ -n "$tf" ] || { echo "Install Terraform or OpenTofu first (brew install opentofu)." >&2; exit 1; }

if ! creds=$(aws configure export-credentials --profile "$profile" --format env 2>/dev/null); then
  echo "No AWS session for the profile $profile. Sign in first: aws login --profile $profile" >&2
  exit 1
fi
eval "$creds"
unset AWS_PROFILE
export TF_VAR_aws_profile=""
exec "$tf" "$@"
