# The landing page (landing/, Next.js rendered on the server) on a small Lightsail instance: Ubuntu, Node 22,
# Caddy for HTTPS (landing_domain and www.), a static IP, and only 80 and 443 open (22 only for the Lightsail
# browser console).
#
# It keeps itself up to date: a timer checks the repository every 2 minutes and rebuilds the page when the
# deployed branch changed, so publishing is a push (scripts/deploy.sh landing waits for it). No SSH needed.

locals {
  landing = var.landing_domain != ""
}

resource "aws_lightsail_instance" "landing" {
  count = local.landing ? 1 : 0

  name              = "${var.name}-landing"
  availability_zone = "${var.region}a"
  blueprint_id      = "ubuntu_24_04"
  bundle_id         = var.landing_bundle
  user_data = templatefile("${path.module}/landing-data.sh.tftpl", {
    domain        = var.landing_domain
    repo_url      = var.repo_url
    repo_ref      = var.repo_ref
    contact_email = var.contact_email
    recaptcha_key = var.recaptcha_site_key
    # The contact form sends through the server's email when it has both; to the demo server when admins make
    # demo accounts from its requests there.
    contact_api = local.mail && var.contact_email != "" ? (var.demo_domain != "" && !var.demo_signup ? "https://${var.demo_domain}/api/contact" : "https://${local.domain}/api/contact") : ""
  })

  tags = { Name = "${var.name}-landing" }

  lifecycle {
    ignore_changes = [user_data]
  }
}

# Lightsail names are shared by every kind of resource, so the IP has its own.
resource "aws_lightsail_static_ip" "landing" {
  count = local.landing ? 1 : 0
  name  = "${var.name}-landing-ip"
}

resource "aws_lightsail_static_ip_attachment" "landing" {
  count          = local.landing ? 1 : 0
  static_ip_name = aws_lightsail_static_ip.landing[0].name
  instance_name  = aws_lightsail_instance.landing[0].name
}

resource "aws_lightsail_instance_public_ports" "landing" {
  count         = local.landing ? 1 : 0
  instance_name = aws_lightsail_instance.landing[0].name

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
    cidrs             = []
    ipv6_cidrs        = []
    cidr_list_aliases = ["lightsail-connect"]
  }

  lifecycle {
    ignore_changes = [port_info]
  }
}
