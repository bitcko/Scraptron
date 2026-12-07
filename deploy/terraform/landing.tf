# The landing page (landing/, Next.js rendered on the server) on a Lightsail container service. Deploys run
# over HTTPS through the AWS API (scripts/deploy.sh landing): the image is built on your machine, pushed to
# its own ECR repository, and the service pulls it with its ECR puller role. No server, no SSH.
#
# HTTPS for landing_domain and www.: a Lightsail certificate. Two steps: apply, add the `landing_cert_records`
# output to DNS, wait until the certificate is issued, then set landing_attach_domains = true and apply again.

locals {
  landing = var.landing_domain != ""
}

resource "aws_ecr_repository" "landing" {
  count = local.landing ? 1 : 0

  name                 = "${var.name}-landing"
  image_tag_mutability = "MUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "landing" {
  count      = local.landing ? 1 : 0
  repository = aws_ecr_repository.landing[0].name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "keep the newest 10"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 10 }
      action       = { type = "expire" }
    }]
  })
}

resource "aws_lightsail_certificate" "landing" {
  count = local.landing ? 1 : 0

  name                      = "${var.name}-landing-cert"
  domain_name               = var.landing_domain
  subject_alternative_names = ["www.${var.landing_domain}"]
}

resource "aws_lightsail_container_service" "landing" {
  count = local.landing ? 1 : 0

  name        = "${var.name}-landing"
  power       = var.landing_power
  scale       = 1
  is_disabled = false

  private_registry_access {
    ecr_image_puller_role {
      is_active = true
    }
  }

  dynamic "public_domain_names" {
    for_each = var.landing_attach_domains ? [1] : []
    content {
      certificate {
        certificate_name = aws_lightsail_certificate.landing[0].name
        domain_names     = [var.landing_domain, "www.${var.landing_domain}"]
      }
    }
  }

  tags = { Name = "${var.name}-landing" }
}

# Only the container service's puller role may read the landing images.
resource "aws_ecr_repository_policy" "landing" {
  count      = local.landing ? 1 : 0
  repository = aws_ecr_repository.landing[0].name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "LightsailPull"
      Effect    = "Allow"
      Principal = { AWS = aws_lightsail_container_service.landing[0].private_registry_access[0].ecr_image_puller_role[0].principal_arn }
      Action    = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
    }]
  })
}
