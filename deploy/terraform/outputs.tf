output "url" {
  description = "Where Scraptron answers once the build has finished (10 to 40 minutes after the first apply)."
  value       = "https://${local.domain}"
}

output "public_ip" {
  description = "The Elastic IP. Point your domain's A record here when you set var.domain."
  value       = aws_eip.this.public_ip
}

output "instance_id" {
  value = aws_instance.this.id
}

output "connect" {
  description = "Open a shell on the instance without SSH."
  value       = "aws ssm start-session ${local.profile_flag}--region ${var.region} --target ${aws_instance.this.id}"
}

output "setup_code" {
  description = "Read the one-time code for the first (owner) account."
  value       = "aws ssm start-session ${local.profile_flag}--region ${var.region} --target ${aws_instance.this.id}, then: sudo cat /srv/scraptron/scraptron/setup-code"
}

output "build_log" {
  description = "Follow the first start."
  value       = "sudo tail -f /var/log/scraptron-setup.log"
}

output "demo_url" {
  value = var.demo_domain != "" ? "https://${var.demo_domain}" : null
}

output "landing_ip" {
  description = "The landing page's static IP: point landing_domain and www. here."
  value       = local.landing ? aws_lightsail_static_ip.landing[0].ip_address : null
}


output "dns_records" {
  description = "Every DNS record to add at your DNS host (A records DNS-only, not proxied, so Caddy can get certificates)."
  value = concat(
    [{ type = "A", name = var.domain, value = aws_eip.this.public_ip }],
    var.demo_domain != "" ? [{ type = "A", name = var.demo_domain, value = aws_eip.this.public_ip }] : [],
    local.landing ? [
      { type = "A", name = var.landing_domain, value = aws_lightsail_static_ip.landing[0].ip_address },
      { type = "A", name = "www.${var.landing_domain}", value = aws_lightsail_static_ip.landing[0].ip_address },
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

output "landing_instance" {
  value = local.landing ? aws_lightsail_instance.landing[0].name : null
}

output "mail_bucket" {
  description = "Where SES keeps the mail mail_inbox receives (90 days)."
  value       = local.inbox ? aws_s3_bucket.inbox[0].id : null
}
