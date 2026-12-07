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

output "landing_host" {
  description = "The container service's own address: CNAME landing_domain (flattened at the apex) and www. to it."
  value       = local.landing ? trimsuffix(trimprefix(aws_lightsail_container_service.landing[0].url, "https://"), "/") : null
}

output "landing_cert_records" {
  description = "DNS records that prove the domain for the landing page's certificate."
  value = local.landing ? [for o in aws_lightsail_certificate.landing[0].domain_validation_options :
  { type = o.resource_record_type, name = trimsuffix(o.resource_record_name, "."), value = trimsuffix(o.resource_record_value, ".") }] : []
}

output "landing_repository" {
  value = local.landing ? aws_ecr_repository.landing[0].repository_url : null
}

output "dns_records" {
  description = "Every DNS record to add at your DNS host (A records DNS-only, not proxied, so Caddy can get certificates)."
  value = concat(
    [{ type = "A", name = var.domain, value = aws_eip.this.public_ip }],
    var.demo_domain != "" ? [{ type = "A", name = var.demo_domain, value = aws_eip.this.public_ip }] : [],
    local.landing ? [
      { type = "CNAME", name = var.landing_domain, value = trimsuffix(trimprefix(aws_lightsail_container_service.landing[0].url, "https://"), "/") },
      { type = "CNAME", name = "www.${var.landing_domain}", value = trimsuffix(trimprefix(aws_lightsail_container_service.landing[0].url, "https://"), "/") },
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
  )
}

output "image_repository" {
  description = "Where scripts/deploy.sh pushes the server image."
  value       = aws_ecr_repository.server.repository_url
}

output "landing_service" {
  value = local.landing ? aws_lightsail_container_service.landing[0].name : null
}
