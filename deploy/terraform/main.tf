# Scraptron on one small EC2 instance, the setup docs/HOSTING.md describes by hand:
# Amazon Linux 2023 (arm64) + Docker, deploy/ec2/compose.yml (Postgres, scraptron in hosted mode, Caddy for HTTPS),
# an Elastic IP, a security group with only 80 and 443 open, Session Manager instead of SSH, and daily snapshots.

locals {
  domain      = var.domain != "" ? var.domain : "${replace(aws_eip.this.public_ip, ".", "-")}.sslip.io"
  ssh         = var.ssh_key_name != "" && var.ssh_cidr != ""
  token_param = var.github_token_parameter
  account_id  = data.aws_caller_identity.this.account_id
  # The commands in the outputs name the profile only when Terraform was given one (./tf.sh passes credentials instead).
  profile_flag = var.aws_profile != "" ? "--profile ${var.aws_profile} " : ""
  param_arn    = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/${trimprefix(local.token_param, "/")}"
  mail         = var.mail_domain != ""
  mail_from    = var.mail_from != "" ? var.mail_from : (local.mail ? "Scraptron <no-reply@${var.mail_domain}>" : "")

  # Sending email through SES from the mail domain only. Every identity, not only the domain: while SES is in the
  # sandbox it also checks the recipient's (verified) address. The condition keeps the sender to the mail domain.
  # Shared by the EC2 role and the Lightsail machine's role (lightsail.tf).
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

# The latest Amazon Linux 2023 for arm64 (Graviton), as AWS publishes it.
data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}

# --- Network -----------------------------------------------------------------------------------------------------

resource "aws_security_group" "this" {
  name        = var.name
  description = "Scraptron: HTTPS for people and workers, HTTP only for the certificate check and redirect"
  vpc_id      = data.aws_vpc.default.id

  tags = { Name = var.name }
}

resource "aws_vpc_security_group_ingress_rule" "web" {
  for_each = toset(["80", "443"])

  security_group_id = aws_security_group.this.id
  ip_protocol       = "tcp"
  from_port         = tonumber(each.value)
  to_port           = tonumber(each.value)
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_ingress_rule" "ssh" {
  count = local.ssh ? 1 : 0

  security_group_id = aws_security_group.this.id
  ip_protocol       = "tcp"
  from_port         = 22
  to_port           = 22
  cidr_ipv4         = var.ssh_cidr
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.this.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# Allocated on its own, so the instance's start script can know its address (for the sslip.io name).
resource "aws_eip" "this" {
  domain = "vpc"
  tags   = { Name = var.name }
}

resource "aws_eip_association" "this" {
  instance_id   = aws_instance.this.id
  allocation_id = aws_eip.this.id
}

# --- Permissions: Session Manager, and reading the GitHub token when there is one ---------------------------------

resource "aws_iam_role" "instance" {
  name = "${var.name}-instance"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "github_token" {
  count = local.token_param != "" ? 1 : 0

  name = "read-github-token"
  role = aws_iam_role.instance.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "ssm:GetParameter", Resource = local.param_arn }]
  })
}

# Sending email through SES from the mail domain only (the server reads the role's keys through IMDSv2).
resource "aws_iam_role_policy" "send_email" {
  count = local.mail ? 1 : 0

  name   = "send-email"
  role   = aws_iam_role.instance.id
  policy = local.send_email_policy
}

# Pulling the server image that scripts/deploy.sh pushes (that repository only).
resource "aws_iam_role_policy" "pull_image" {
  name   = "pull-image"
  role   = aws_iam_role.instance.id
  policy = local.pull_image_policy
}

resource "aws_iam_instance_profile" "this" {
  name = "${var.name}-instance"
  role = aws_iam_role.instance.name
}

# --- The instance ------------------------------------------------------------------------------------------------

resource "aws_instance" "this" {
  ami                    = data.aws_ssm_parameter.al2023_arm64.value
  instance_type          = var.instance_type
  subnet_id              = data.aws_subnets.default.ids[0]
  vpc_security_group_ids = [aws_security_group.this.id]
  iam_instance_profile   = aws_iam_instance_profile.this.name
  key_name               = local.ssh ? var.ssh_key_name : null

  # IMDSv2 only. Only from the host, unless the server sends email: then its container reads the role's keys
  # (which may only send email from the mail domain). Agents never run on this machine.
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = local.mail ? 2 : 1
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = var.disk_gb
    encrypted             = true
    delete_on_termination = true
    tags                  = { Name = var.name, Snapshot = var.snapshots ? "daily" : "no" }
  }

  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    domain      = local.domain
    repo_url    = var.repo_url
    repo_ref    = var.repo_ref
    token_param = local.token_param
    region      = var.region
    demo_days   = var.demo_days
    mail_from   = local.mail_from
    contact_to  = local.mail ? var.contact_email : ""
    site_url    = var.site_url
  })
  user_data_replace_on_change = false

  tags = { Name = var.name }

  lifecycle {
    # A newer AMI must not replace a running server with its data on it. Replace it on purpose (taint) instead.
    ignore_changes = [ami, user_data]
  }
}

# --- Backups: a daily snapshot of the disk, the last 7 kept -------------------------------------------------------

resource "aws_iam_role" "dlm" {
  count = var.snapshots ? 1 : 0

  name = "${var.name}-snapshots"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "dlm.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "dlm" {
  count = var.snapshots ? 1 : 0

  role       = aws_iam_role.dlm[0].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "daily" {
  count = var.snapshots ? 1 : 0

  description        = "${var.name} daily disk snapshot keep 7"
  execution_role_arn = aws_iam_role.dlm[0].arn
  state              = "ENABLED"

  policy_details {
    resource_types = ["VOLUME"]
    target_tags    = { Name = var.name, Snapshot = "daily" }

    schedule {
      name      = "daily"
      copy_tags = true

      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = ["03:00"]
      }

      retain_rule {
        count = 7
      }
    }
  }
}
