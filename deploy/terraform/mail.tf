# Email through Amazon SES: the mail domain as a verified identity with DKIM, and a MAIL FROM subdomain so
# SPF lines up. The DNS records to add are in the `dns_records` output. A new account starts in the SES
# sandbox (mail only to verified addresses): ask for production access in the SES console once DNS is in.

resource "aws_sesv2_email_identity" "mail" {
  count = local.mail ? 1 : 0

  email_identity = var.mail_domain
}

resource "aws_sesv2_email_identity_mail_from_attributes" "mail" {
  count = local.mail ? 1 : 0

  email_identity         = aws_sesv2_email_identity.mail[0].email_identity
  mail_from_domain       = "mail.${var.mail_domain}"
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}
