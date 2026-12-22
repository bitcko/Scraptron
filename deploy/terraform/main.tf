# What the app machine (lightsail.tf) and the landing site (landing.tf) share: the account, the mail settings and
# the role policies. The app ran on EC2 until 2026-12-22; it runs on Lightsail now (micro_3_0, ~$7 a month).

locals {
  # The app's public name: var.domain, or the static IP as an sslip.io name when there is none.
  domain     = local.lightsail_domain
  account_id = data.aws_caller_identity.this.account_id
  # The commands in the outputs name the profile only when Terraform was given one (./tf.sh passes credentials instead).
  profile_flag = var.aws_profile != "" ? "--profile ${var.aws_profile} " : ""
  mail         = var.mail_domain != ""
  mail_from    = var.mail_from != "" ? var.mail_from : (local.mail ? "Scraptron <no-reply@${var.mail_domain}>" : "")

  # Sending email through SES from the mail domain only. Every identity, not only the domain: while SES is in the
  # sandbox it also checks the recipient's (verified) address. The condition keeps the sender to the mail domain.
  # Used by the Lightsail machine's role (lightsail.tf).
  send_email_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["ses:SendEmail", "ses:SendRawEmail"]
      Resource  = ["arn:aws:ses:${var.region}:${local.account_id}:identity/*", "arn:aws:ses:${var.region}:${local.account_id}:configuration-set/*"]
      Condition = { StringLike = { "ses:FromAddress" = "*@${var.mail_domain}" } }
    }]
  })

  # Pulling the server image that scripts/deploy.sh pushes (that repository only).
  pull_image_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"], Resource = aws_ecr_repository.server.arn },
    ]
  })
}

data "aws_caller_identity" "this" {}
