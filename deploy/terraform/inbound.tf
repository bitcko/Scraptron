# Receiving email through SES at one address (mail_inbox, e.g. info@example.com): SES keeps every message in a
# private S3 bucket for 90 days, and a small Lambda forwards it to mail_forward_to, from the inbox's own address
# with the sender as Reply-To. The domain's MX record (in the dns_records output) must point at SES, which
# replaces any other mail host for that domain.

locals {
  inbox        = local.mail && var.mail_inbox != ""
  forward      = local.inbox && var.mail_forward_to != ""
  inbox_domain = local.inbox ? split("@", var.mail_inbox)[1] : ""
  rule_set     = "${var.name}-inbound"
}

resource "aws_s3_bucket" "inbox" {
  count  = local.inbox ? 1 : 0
  bucket = "${var.name}-mail-${local.account_id}"
}

resource "aws_s3_bucket_public_access_block" "inbox" {
  count                   = local.inbox ? 1 : 0
  bucket                  = aws_s3_bucket.inbox[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "inbox" {
  count  = local.inbox ? 1 : 0
  bucket = aws_s3_bucket.inbox[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "inbox" {
  count  = local.inbox ? 1 : 0
  bucket = aws_s3_bucket.inbox[0].id
  rule {
    id     = "expire-mail"
    status = "Enabled"
    filter {
      prefix = "inbound/"
    }
    expiration {
      days = 90
    }
  }
}

# Only SES, for this account's rule set, may write mail into the bucket; nobody may read it over plain HTTP.
resource "aws_s3_bucket_policy" "inbox" {
  count  = local.inbox ? 1 : 0
  bucket = aws_s3_bucket.inbox[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "SesWritesMail"
        Effect    = "Allow"
        Principal = { Service = "ses.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.inbox[0].arn}/inbound/*"
        Condition = {
          StringEquals = { "aws:SourceAccount" = local.account_id }
          ArnLike      = { "aws:SourceArn" = "arn:aws:ses:${var.region}:${local.account_id}:receipt-rule-set/${local.rule_set}:receipt-rule/*" }
        }
      },
      {
        Sid       = "HttpsOnly"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.inbox[0].arn, "${aws_s3_bucket.inbox[0].arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      },
    ]
  })
  depends_on = [aws_s3_bucket_public_access_block.inbox]
}

# An account has one active rule set per Region: this one becomes it.
resource "aws_ses_receipt_rule_set" "inbound" {
  count         = local.inbox ? 1 : 0
  rule_set_name = local.rule_set
}

resource "aws_ses_active_receipt_rule_set" "inbound" {
  count         = local.inbox ? 1 : 0
  rule_set_name = aws_ses_receipt_rule_set.inbound[0].rule_set_name
}

resource "aws_ses_receipt_rule" "inbox" {
  count         = local.inbox ? 1 : 0
  name          = "inbox"
  rule_set_name = aws_ses_receipt_rule_set.inbound[0].rule_set_name
  recipients    = [var.mail_inbox]
  enabled       = true
  scan_enabled  = true
  tls_policy    = "Optional"

  s3_action {
    position          = 1
    bucket_name       = aws_s3_bucket.inbox[0].id
    object_key_prefix = "inbound/"
  }

  dynamic "lambda_action" {
    for_each = local.forward ? [1] : []
    content {
      position        = 2
      function_arn    = aws_lambda_function.forward[0].arn
      invocation_type = "Event"
    }
  }

  depends_on = [aws_s3_bucket_policy.inbox, aws_lambda_permission.ses]
}

# --- Forwarding ----------------------------------------------------------------------------------------------------

data "archive_file" "forward" {
  count       = local.forward ? 1 : 0
  type        = "zip"
  source_file = "${path.module}/mail-forward/forward.py"
  output_path = "${path.module}/.build/mail-forward.zip"
}

resource "aws_iam_role" "forward" {
  count = local.forward ? 1 : 0
  name  = "${var.name}-mail-forward"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

# Reads the stored mail, sends only from the inbox's address, and writes its own log.
resource "aws_iam_role_policy" "forward" {
  count = local.forward ? 1 : 0
  name  = "forward-mail"
  role  = aws_iam_role.forward[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.inbox[0].arn}/inbound/*" },
      {
        Effect    = "Allow"
        Action    = "ses:SendRawEmail"
        Resource  = "arn:aws:ses:${var.region}:${local.account_id}:identity/*"
        Condition = { StringEquals = { "ses:FromAddress" = var.mail_inbox } }
      },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.forward[0].arn}:*" },
    ]
  })
}

resource "aws_cloudwatch_log_group" "forward" {
  count             = local.forward ? 1 : 0
  name              = "/aws/lambda/${var.name}-mail-forward"
  retention_in_days = 30
}

resource "aws_lambda_function" "forward" {
  count            = local.forward ? 1 : 0
  function_name    = "${var.name}-mail-forward"
  role             = aws_iam_role.forward[0].arn
  runtime          = "python3.12"
  architectures    = ["arm64"]
  handler          = "forward.handler"
  filename         = data.archive_file.forward[0].output_path
  source_code_hash = data.archive_file.forward[0].output_base64sha256
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      BUCKET     = aws_s3_bucket.inbox[0].id
      PREFIX     = "inbound/"
      MAIL_INBOX = var.mail_inbox
      FORWARD_TO = var.mail_forward_to
    }
  }

  depends_on = [aws_cloudwatch_log_group.forward, aws_iam_role_policy.forward]
}

resource "aws_lambda_permission" "ses" {
  count          = local.forward ? 1 : 0
  statement_id   = "AllowSesInvoke"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.forward[0].function_name
  principal      = "ses.amazonaws.com"
  source_account = local.account_id
  source_arn     = "arn:aws:ses:${var.region}:${local.account_id}:receipt-rule-set/${local.rule_set}:receipt-rule/inbox"
}
