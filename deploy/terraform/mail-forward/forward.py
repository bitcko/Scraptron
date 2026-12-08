"""Forwards mail that Amazon SES received for the inbox (MAIL_INBOX, e.g. info@example.com) to a person's own
address (FORWARD_TO).

SES stores each message in the S3 bucket first (receipt rule, prefix PREFIX), then calls this. The copy goes
out from the inbox's own address, because SES may only send from verified addresses, with the original sender
as Reply-To, so answering reaches them. Spam and viruses (SES's verdicts) are not forwarded; they stay in the
bucket until it expires them.
"""

import email
import email.policy
import email.utils
import os

import boto3

BUCKET = os.environ["BUCKET"]
PREFIX = os.environ.get("PREFIX", "inbound/")
INBOX = os.environ["MAIL_INBOX"]
FORWARD_TO = os.environ["FORWARD_TO"]

# SES sends at most 10 MB of raw mail; anything bigger is announced instead of forwarded.
MAX_BYTES = 10 * 1024 * 1024

# Headers that belong to the original delivery and would make the copy fail checks or bounce to the wrong place.
DROP = {"dkim-signature", "domainkey-signature", "return-path", "sender", "message-id", "from", "reply-to", "to", "cc", "bcc"}

s3 = boto3.client("s3")
ses = boto3.client("ses")


def forwarded(raw: bytes, key: str) -> bytes:
    """The message as it goes to FORWARD_TO: same subject, body and attachments, from the inbox."""
    msg = email.message_from_bytes(raw, policy=email.policy.SMTP)
    sender = str(msg.get("From", ""))
    reply_to = str(msg.get("Reply-To", "")) or sender
    name, address = email.utils.parseaddr(sender)
    for header in {h.lower() for h in msg.keys()} & DROP:
        del msg[header]
    msg["From"] = email.utils.formataddr((f"{name or address or 'Someone'} via {INBOX}", INBOX))
    msg["To"] = FORWARD_TO
    if reply_to:
        msg["Reply-To"] = reply_to
    data = msg.as_bytes()
    if len(data) <= MAX_BYTES:
        return data
    note = email.message.EmailMessage()
    note["From"] = INBOX
    note["To"] = FORWARD_TO
    note["Subject"] = f"Too big to forward: {msg.get('Subject', '(no subject)')}"
    if reply_to:
        note["Reply-To"] = reply_to
    note.set_content(f"{INBOX} received a message from {sender} that is too big to forward ({len(raw)} bytes).\n\nIt is in the S3 bucket {BUCKET} as {key}.\n")
    return note.as_bytes()


def handler(event, _context):
    for record in event.get("Records", []):
        ses_event = record["ses"]
        receipt = ses_event["receipt"]
        message_id = ses_event["mail"]["messageId"]
        if any(receipt.get(v, {}).get("status") == "FAIL" for v in ("spamVerdict", "virusVerdict")):
            print(f"not forwarded (spam or virus): {message_id}")
            continue
        key = f"{PREFIX}{message_id}"
        raw = s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()
        ses.send_raw_email(Source=INBOX, Destinations=[FORWARD_TO], RawMessage={"Data": forwarded(raw, key)})
        print(f"forwarded: {message_id}")
