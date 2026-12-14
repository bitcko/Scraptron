# The landing page (landing/, exported by Next.js as a static site) in a private S3 bucket behind CloudFront.
# scripts/deploy.sh landing builds it, syncs out/ to the bucket and clears CloudFront's cache.
#
# Security:
#   - The bucket is private: all public access blocked, objects owned by the bucket, encrypted, TLS only.
#     Only this CloudFront distribution may read it (Origin Access Control, signed requests).
#   - Versioned, so a bad deploy can be rolled back; old versions go after 30 days.
#   - HTTPS only (HTTP redirects), TLS 1.2 or newer, and security headers on every answer (HSTS, a
#     Content-Security-Policy, no framing, nosniff, a strict referrer policy).
#   - No secrets anywhere: the contact form posts from the visitor's browser to the Scraptron server, which
#     sends the email with its own AWS role (src/routes/contact.rs); the site only serves files.
#
# The certificate for landing_domain (and www.) must be in us-east-1: CloudFront only takes certificates
# from there. Two steps, because ACM waits for its DNS records:
#   1. apply with landing_attach_domain = false: the site answers at the cloudfront.net name, and
#      landing_cert_records lists the CNAMEs to add (DNS only).
#   2. once the certificate is issued, landing_attach_domain = true and apply again; then point the domain
#      at landing_cloudfront_domain (dns_records).

locals {
  landing     = var.landing_domain != ""
  landing_www = "www.${var.landing_domain}"
  # Where the contact form goes: the Scraptron server, which must list this site as SCRAPTRON_SITE_URL.
  contact_api = local.mail && var.contact_email != "" ? "https://${local.domain}/api/contact" : ""
}

provider "aws" {
  alias   = "us_east_1"
  profile = var.aws_profile != "" ? var.aws_profile : null
  region  = "us-east-1"

  default_tags {
    tags = {
      Project   = "scraptron"
      ManagedBy = "terraform"
    }
  }
}

# --- The bucket ---------------------------------------------------------------------------------------------------

resource "aws_s3_bucket" "landing" {
  count  = local.landing ? 1 : 0
  bucket = "${var.name}-site-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "landing" {
  count                   = local.landing ? 1 : 0
  bucket                  = aws_s3_bucket.landing[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "landing" {
  count  = local.landing ? 1 : 0
  bucket = aws_s3_bucket.landing[0].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "landing" {
  count  = local.landing ? 1 : 0
  bucket = aws_s3_bucket.landing[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "landing" {
  count  = local.landing ? 1 : 0
  bucket = aws_s3_bucket.landing[0].id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "landing" {
  count      = local.landing ? 1 : 0
  bucket     = aws_s3_bucket.landing[0].id
  depends_on = [aws_s3_bucket_versioning.landing]
  rule {
    id     = "old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 30
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# Only this distribution reads the files; nobody may use plain HTTP.
resource "aws_s3_bucket_policy" "landing" {
  count      = local.landing ? 1 : 0
  bucket     = aws_s3_bucket.landing[0].id
  depends_on = [aws_s3_bucket_public_access_block.landing]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "CloudFrontReads"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.landing[0].arn}/*"
        Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.landing[0].arn } }
      },
      {
        Sid       = "TlsOnly"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.landing[0].arn, "${aws_s3_bucket.landing[0].arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
    ]
  })
}

# --- The certificate (us-east-1, for CloudFront) ------------------------------------------------------------------

resource "aws_acm_certificate" "landing" {
  count                     = local.landing ? 1 : 0
  provider                  = aws.us_east_1
  domain_name               = var.landing_domain
  subject_alternative_names = [local.landing_www]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# --- CloudFront ---------------------------------------------------------------------------------------------------

resource "aws_cloudfront_origin_access_control" "landing" {
  count                             = local.landing ? 1 : 0
  name                              = "${var.name}-site"
  description                       = "Signed reads of the landing site bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# www. → the bare domain, old addresses, and clean addresses → the exported .html files.
resource "aws_cloudfront_function" "landing" {
  count   = local.landing ? 1 : 0
  name    = "${var.name}-site"
  runtime = "cloudfront-js-2.0"
  comment = "Redirects and clean addresses for the static landing site"
  publish = true
  code    = file("${path.module}/../../landing/cloudfront/site-function.js")
}

resource "aws_cloudfront_response_headers_policy" "landing" {
  count = local.landing ? 1 : 0
  name  = "${var.name}-site-security"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = false
      preload                    = false
      override                   = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    content_security_policy {
      content_security_policy = join("; ", [
        "default-src 'self'",
        # Next's exported pages carry small inline scripts (no per-request nonce on a static site).
        "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://www.google.com https://www.gstatic.com",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://www.google-analytics.com https://www.googletagmanager.com https://www.google.com https://www.gstatic.com",
        "font-src 'self' data:",
        "connect-src 'self' https://${local.domain} https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://www.google.com",
        "frame-src https://www.google.com https://recaptcha.google.com",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "upgrade-insecure-requests",
      ])
      override = true
    }
  }

  custom_headers_config {
    items {
      header   = "permissions-policy"
      value    = "camera=(), microphone=(), geolocation=(), payment=()"
      override = true
    }
  }

  remove_headers_config {
    items {
      header = "server"
    }
  }
}

resource "aws_cloudfront_distribution" "landing" {
  count               = local.landing ? 1 : 0
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  comment             = "${var.name} landing site"
  default_root_object = "index.html"
  price_class         = var.landing_price_class
  aliases             = var.landing_attach_domain ? [var.landing_domain, local.landing_www] : []

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.landing[0].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.landing[0].id
  }

  default_cache_behavior {
    target_origin_id           = "site"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized
    response_headers_policy_id = aws_cloudfront_response_headers_policy.landing[0].id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.landing[0].arn
    }
  }

  # A missing file: S3 answers 403 to CloudFront (it may not list the bucket), so show the site's 404 page.
  custom_error_response {
    error_code            = 403
    response_code         = 404
    response_page_path    = "/404.html"
    error_caching_min_ttl = 60
  }
  custom_error_response {
    error_code            = 404
    response_code         = 404
    response_page_path    = "/404.html"
    error_caching_min_ttl = 60
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = !var.landing_attach_domain
    acm_certificate_arn            = var.landing_attach_domain ? aws_acm_certificate.landing[0].arn : null
    ssl_support_method             = var.landing_attach_domain ? "sni-only" : null
    minimum_protocol_version       = var.landing_attach_domain ? "TLSv1.2_2021" : "TLSv1"
  }

  tags = { Name = "${var.name}-landing" }
}
