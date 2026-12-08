terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
    # Zips the mail forwarder (inbound.tf).
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }

  # State stays on this machine (terraform.tfstate, ignored by git). It holds no secrets: the database password
  # is made on the instance and the GitHub token stays in SSM Parameter Store.
}

provider "aws" {
  # Empty: credentials come from the environment, as ./tf.sh passes them for `aws login` profiles.
  profile = var.aws_profile != "" ? var.aws_profile : null
  region  = var.region

  default_tags {
    tags = {
      Project   = "scraptron"
      ManagedBy = "terraform"
    }
  }
}
