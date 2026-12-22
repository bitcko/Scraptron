# Scraptron on a Lightsail instance: about $7 a month for micro_3_0, with its address, a 40 GB disk and 2 TB of
# traffic included (EC2 t4g.micro with an Elastic IP and EBS is about $13). On when lightsail_bundle is set.
#
# Lightsail has no instance role. Instead the machine joins Session Manager as a hybrid node: its agent gets the
# short-lived keys of the role below and keeps them fresh, so deploys (scripts/deploy.sh over Session Manager),
# image pulls and email all work without a long-lived key stored anywhere. The activation can register one
# machine only, so its code is worthless once the machine has joined.
#
# app_host says which machine serves the app (the outputs, DNS and scripts/deploy.sh follow it). Both can exist
# while moving: see "Moving from EC2" in README.md.

locals {
  lightsail        = var.lightsail_bundle != ""
  on_lightsail     = var.app_host == "lightsail"
  lightsail_ip     = local.lightsail ? aws_lightsail_static_ip.app[0].ip_address : ""
  lightsail_domain = var.domain != "" ? var.domain : (local.lightsail ? "${replace(local.lightsail_ip, ".", "-")}.sslip.io" : "")
  app_ip           = local.on_lightsail ? local.lightsail_ip : aws_eip.this.public_ip
  app_domain       = local.on_lightsail ? local.lightsail_domain : local.domain
  # The machine's Session Manager id (mi-…): empty until it has joined.
  lightsail_instance_id = local.lightsail ? try(tolist(data.aws_ssm_instances.app[0].ids)[0], "") : ""
}

# --- The machine's role (assumed by Session Manager for the hybrid node) ------------------------------------------

resource "aws_iam_role" "lightsail" {
  count = local.lightsail ? 1 : 0

  name = "${var.name}-lightsail"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ssm.amazonaws.com" }
      Action    = "sts:AssumeRole"
      # Only Session Manager acting for this account (the confused-deputy guard AWS documents for hybrid roles).
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:ssm:${var.region}:${local.account_id}:*" }
      }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "lightsail_ssm" {
  count = local.lightsail ? 1 : 0

  role       = aws_iam_role.lightsail[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "lightsail_send_email" {
  count = local.lightsail && local.mail ? 1 : 0

  name   = "send-email"
  role   = aws_iam_role.lightsail[0].id
  policy = local.send_email_policy
}

resource "aws_iam_role_policy" "lightsail_pull_image" {
  count = local.lightsail ? 1 : 0

  name   = "pull-image"
  role   = aws_iam_role.lightsail[0].id
  policy = local.pull_image_policy
}

# One registration, for the one machine. AWS lets it be used for 24 hours.
resource "aws_ssm_activation" "app" {
  count = local.lightsail ? 1 : 0

  name               = "${var.name}-lightsail"
  description        = "Scraptron app on Lightsail"
  iam_role           = aws_iam_role.lightsail[0].name
  registration_limit = 1

  depends_on = [aws_iam_role_policy_attachment.lightsail_ssm]

  lifecycle {
    # Once used, a new activation would not re-register the running machine: keep this one.
    ignore_changes = [expiration_date]
  }
}

# The managed-instance id (mi-…) the machine gets when it joins. Empty until then: run ./tf.sh apply again.
data "aws_ssm_instances" "app" {
  count = local.lightsail ? 1 : 0

  filter {
    name   = "ActivationIds"
    values = [aws_ssm_activation.app[0].id]
  }
}

# --- The machine --------------------------------------------------------------------------------------------------

resource "aws_lightsail_static_ip" "app" {
  count = local.lightsail ? 1 : 0
  name  = "${var.name}-app-ip"
}

resource "aws_lightsail_instance" "app" {
  count = local.lightsail ? 1 : 0

  name              = "${var.name}-app"
  availability_zone = "${var.region}a"
  blueprint_id      = "ubuntu_24_04"
  bundle_id         = var.lightsail_bundle

  user_data = templatefile("${path.module}/lightsail-data.sh.tftpl", {
    domain          = local.lightsail_domain
    repo_url        = var.repo_url
    repo_ref        = var.repo_ref
    region          = var.region
    demo_days       = var.demo_days
    mail_from       = local.mail_from
    contact_to      = local.mail ? var.contact_email : ""
    site_url        = var.site_url
    activation_id   = aws_ssm_activation.app[0].id
    activation_code = aws_ssm_activation.app[0].activation_code
  })

  # Daily snapshots, the last 7 kept (Lightsail's own; replaces DLM on EC2).
  add_on {
    type          = "AutoSnapshot"
    snapshot_time = "03:00"
    status        = var.snapshots ? "Enabled" : "Disabled"
  }

  tags = { Name = var.name }

  lifecycle {
    # Any of these would replace the machine with its data on it. A bigger bundle is made from a snapshot by
    # hand (Lightsail console: snapshot → Create new instance), then the static IP is moved to it.
    ignore_changes = [user_data, blueprint_id, bundle_id]
  }
}

resource "aws_lightsail_static_ip_attachment" "app" {
  count = local.lightsail ? 1 : 0

  static_ip_name = aws_lightsail_static_ip.app[0].name
  instance_name  = aws_lightsail_instance.app[0].name
}

# 80 (certificate check, redirect) and 443 for everyone; 22 only from Lightsail's browser console.
resource "aws_lightsail_instance_public_ports" "app" {
  count = local.lightsail ? 1 : 0

  instance_name = aws_lightsail_instance.app[0].name

  port_info {
    protocol   = "tcp"
    from_port  = 80
    to_port    = 80
    cidrs      = ["0.0.0.0/0"]
    ipv6_cidrs = ["::/0"]
  }

  port_info {
    protocol   = "tcp"
    from_port  = 443
    to_port    = 443
    cidrs      = ["0.0.0.0/0"]
    ipv6_cidrs = ["::/0"]
  }

  port_info {
    protocol          = "tcp"
    from_port         = 22
    to_port           = 22
    cidr_list_aliases = ["lightsail-connect"]
  }
}
