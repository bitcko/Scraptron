variable "aws_profile" {
  description = "The AWS CLI profile to deploy with (from ~/.aws/config). Empty: credentials come from the environment, as ./tf.sh passes them (it reads AWS_PROFILE)."
  type        = string
  default     = ""
}

variable "region" {
  description = "The project's selected Region. Other Regions aren't available in this kind of account."
  type        = string
  default     = "eu-north-1"
}

variable "name" {
  description = "A name for the instance and everything around it."
  type        = string
  default     = "scraptron"
}

variable "instance_type" {
  description = "A small arm64 instance. t4g.micro (1 GiB) runs Scraptron when images are built elsewhere (scripts/deploy.sh does by default); building on the instance (BUILD=server) needs t4g.small (2 GiB, with the swap file this sets up) or larger."
  type        = string
  default     = "t4g.small"
}

variable "disk_gb" {
  description = "Size of the root disk (gp3, encrypted). It holds Docker images, the build cache and the data."
  type        = number
  default     = 30
}

variable "domain" {
  description = "The DNS name people and workers use. Empty: <elastic-ip>.sslip.io, which needs no DNS setup."
  type        = string
  default     = ""
}

variable "repo_url" {
  description = "The git repository to clone and build on the instance (https)."
  type        = string
  default     = "https://github.com/bitcko/Scraptron.git"
}

variable "repo_ref" {
  description = "The branch or tag to deploy."
  type        = string
  default     = "main"
}

variable "github_token_parameter" {
  description = "Name of an SSM SecureString holding a read-only GitHub token, only for a private repository (a fork you keep private). Empty for a public one."
  type        = string
  default     = ""
}

variable "ssh_key_name" {
  description = "An existing EC2 key pair for SSH. Empty: no SSH, use Session Manager."
  type        = string
  default     = ""
}

variable "ssh_cidr" {
  description = "Who may reach port 22 when ssh_key_name is set, e.g. your own address with /32."
  type        = string
  default     = ""

  validation {
    condition     = var.ssh_cidr == "" || can(cidrhost(var.ssh_cidr, 0))
    error_message = "ssh_cidr must be a CIDR block such as 203.0.113.7/32, or empty."
  }
}

variable "snapshots" {
  description = "Take a daily snapshot of the disk and keep the last 7."
  type        = bool
  default     = true
}

variable "demo_days" {
  description = "Demo accounts on the server: admins make them from contact requests, and they close and are deleted after this many days. 0: off. Real accounts never close."
  type        = number
  default     = 3
  validation {
    condition     = var.demo_days >= 0 && var.demo_days <= 365
    error_message = "demo_days is 0 (off) to 365."
  }
}

variable "mail_domain" {
  description = "Send email (reset links, invites, demo account reminders) through Amazon SES from this domain. Empty: no email. The outputs list the DNS records to add."
  type        = string
  default     = ""
}

variable "mail_from" {
  description = "The sender, e.g. \"Scraptron <no-reply@example.com>\". Empty: Scraptron <no-reply@mail_domain>."
  type        = string
  default     = ""
}

variable "site_url" {
  description = "The public website; emails link to its /install page."
  type        = string
  default     = "https://scraptron.com"
}

variable "landing_domain" {
  description = "Serve the landing page (landing/, a static Next.js export) from a private S3 bucket behind CloudFront at this name (and www.). Empty: none."
  type        = string
  default     = ""
}

variable "landing_attach_domain" {
  description = "Put landing_domain and www. on the CloudFront distribution. Turn on once the certificate is issued (landing_cert_records in DNS, landing_cert_status = ISSUED)."
  type        = bool
  default     = false
}

variable "landing_price_class" {
  description = "Which CloudFront edge locations serve the site. PriceClass_200 covers Europe, the Middle East, Africa, Asia and the Americas; PriceClass_All adds South America and Oceania at a higher price."
  type        = string
  default     = "PriceClass_200"
  validation {
    condition     = contains(["PriceClass_100", "PriceClass_200", "PriceClass_All"], var.landing_price_class)
    error_message = "landing_price_class must be PriceClass_100, PriceClass_200 or PriceClass_All."
  }
}

variable "contact_email" {
  description = "Where the landing page's contact form goes, e.g. info@example.com. The server emails each message there through SES (SCRAPTRON_CONTACT_TO) when mail_domain is set; the page also offers it for writing directly (SCRAPTRON_CONTACT_EMAIL). Empty: none."
  type        = string
  default     = ""
}

variable "recaptcha_site_key" {
  description = "The contact form's reCAPTCHA v3 site key (public; google.com/recaptcha/admin). The landing page asks Google for a token with it. Put the secret key in the server's .env as SCRAPTRON_RECAPTCHA_SECRET by hand: it never goes into user data. Empty: no reCAPTCHA."
  type        = string
  default     = ""
}

variable "mail_inbox" {
  description = "Receive email at this address through SES, e.g. info@example.com (on mail_domain). Kept 90 days in a private S3 bucket. Its MX record is in the dns_records output and replaces any other mail host for that domain. Empty: SES receives nothing."
  type        = string
  default     = ""
  validation {
    condition     = var.mail_inbox == "" || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.mail_inbox))
    error_message = "mail_inbox must be an email address, e.g. info@example.com."
  }
}

variable "mail_forward_to" {
  description = "Forward what mail_inbox receives to this address (your own inbox), with the sender as Reply-To. While SES is in the sandbox, verify this address in SES first. Empty: mail stays in the bucket only."
  type        = string
  default     = ""
}

variable "lightsail_bundle" {
  description = "Run the app on a Lightsail instance of this bundle (lightsail.tf): micro_3_0 (1 GiB, ~$7 a month) fits Scraptron when images are built elsewhere, as scripts/deploy.sh does. Empty: no Lightsail machine. Read only when the machine is made; a bigger one is made from a snapshot by hand."
  type        = string
  default     = ""
}

variable "app_host" {
  description = "Which machine serves the app: ec2 or lightsail. The outputs (instance_id, public_ip, url, dns_records) and scripts/deploy.sh follow it."
  type        = string
  default     = "ec2"

  validation {
    condition     = contains(["ec2", "lightsail"], var.app_host)
    error_message = "app_host is ec2 or lightsail."
  }
}
