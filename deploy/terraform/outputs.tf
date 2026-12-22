output "url" {
  description = "Where Scraptron answers (on Lightsail, once scripts/deploy.sh app has started it)."
  value       = "https://${local.app_domain}"
}

output "public_ip" {
  description = "The app machine's address (Elastic IP on EC2, static IP on Lightsail). Point your domain's A record here."
  value       = local.app_ip
}

output "app_host" {
  description = "Which machine serves the app: ec2 or lightsail."
  value       = var.app_host
}

output "server_platform" {
  description = "What scripts/deploy.sh builds the server image (and the worker-binaries carrier image) for."
  value       = local.on_lightsail ? "linux/amd64" : "linux/arm64"
}

# On Lightsail: the managed-instance id (mi-…) the machine got when it joined Session Manager. Empty until it has
# joined; then run ./tf.sh apply (or apply -refresh-only) once more.
output "instance_id" {
  value = local.on_lightsail ? local.lightsail_instance_id : aws_instance.this.id
}

output "lightsail_ip" {
  description = "The Lightsail machine's static IP, while both machines exist."
  value       = local.lightsail ? local.lightsail_ip : null
}

output "connect" {
  description = "Open a shell on the app machine without SSH."
  value       = "aws ssm start-session ${local.profile_flag}--region ${var.region} --target ${local.on_lightsail ? (local.lightsail_instance_id != "" ? local.lightsail_instance_id : "<not joined yet>") : aws_instance.this.id}"
}

output "setup_code" {
  description = "Read the one-time code for the first (owner) account."
  value       = "Open a shell (the connect output), then: sudo cat /srv/scraptron/scraptron/setup-code"
}

output "build_log" {
  description = "Follow the first start."
  value       = "sudo tail -f /var/log/scraptron-setup.log"
}

output "landing_cloudfront_domain" {
  description = "The landing site's CloudFront name: it answers there at once; point landing_domain and www. here (CNAME, DNS only) once landing_attach_domain is on."
  value       = local.landing ? aws_cloudfront_distribution.landing[0].domain_name : null
}

output "landing_cert_records" {
  description = "Add these CNAMEs (DNS only) so ACM can issue the landing site's certificate; then set landing_attach_domain = true and apply again."
  value = local.landing ? [for o in aws_acm_certificate.landing[0].domain_validation_options :
  { type = o.resource_record_type, name = o.resource_record_name, value = o.resource_record_value }] : []
}

output "landing_cert_status" {
  value = local.landing ? aws_acm_certificate.landing[0].status : null
}

output "landing_bucket" {
  description = "Where scripts/deploy.sh landing puts the exported site."
  value       = local.landing ? aws_s3_bucket.landing[0].id : null
}

output "landing_distribution_id" {
  description = "The CloudFront distribution scripts/deploy.sh landing clears after each upload."
  value       = local.landing ? aws_cloudfront_distribution.landing[0].id : null
}

output "landing_build_env" {
  description = "What the landing site is built with (scripts/deploy.sh landing): all public, nothing secret."
  value = local.landing ? {
    SCRAPTRON_SITE_URL           = "https://${var.landing_domain}"
    SCRAPTRON_CONTACT_API        = local.contact_api
    SCRAPTRON_CONTACT_EMAIL      = var.contact_email
    SCRAPTRON_RECAPTCHA_SITE_KEY = var.recaptcha_site_key
  } : null
}

output "dns_records" {
  description = "Every DNS record to add at your DNS host (DNS only, not proxied: Caddy and CloudFront need the traffic)."
  value = concat(
    [{ type = "A", name = var.domain, value = local.app_ip }],
    # The landing site: Cloudflare flattens a CNAME at the bare domain. Only once landing_attach_domain is on.
    local.landing && var.landing_attach_domain ? [
      { type = "CNAME", name = var.landing_domain, value = aws_cloudfront_distribution.landing[0].domain_name },
      { type = "CNAME", name = local.landing_www, value = aws_cloudfront_distribution.landing[0].domain_name },
    ] : [],
    local.mail ? concat(
      [for t in aws_sesv2_email_identity.mail[0].dkim_signing_attributes[0].tokens :
      { type = "CNAME", name = "${t}._domainkey.${var.mail_domain}", value = "${t}.dkim.amazonses.com" }],
      [
        { type = "MX", name = "mail.${var.mail_domain}", value = "10 feedback-smtp.${var.region}.amazonses.com" },
        { type = "TXT", name = "mail.${var.mail_domain}", value = "v=spf1 include:amazonses.com ~all" },
        { type = "TXT", name = "_dmarc.${var.mail_domain}", value = "v=DMARC1; p=quarantine" },
      ]
    ) : [],
    # Receiving: replaces any other MX record of that domain.
    local.inbox ? [{ type = "MX", name = local.inbox_domain, value = "10 inbound-smtp.${var.region}.amazonaws.com" }] : [],
  )
}

output "image_repository" {
  description = "Where scripts/deploy.sh pushes the server image."
  value       = aws_ecr_repository.server.repository_url
}

output "mail_bucket" {
  description = "Where SES keeps the mail mail_inbox receives (90 days)."
  value       = local.inbox ? aws_s3_bucket.inbox[0].id : null
}
