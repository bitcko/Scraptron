"""Checks the rewrite without AWS: python3 -m unittest discover -s deploy/terraform/mail-forward"""

import email
import email.policy
import os
import sys
import types
import unittest

os.environ.update(BUCKET="b", MAIL_INBOX="info@example.com", FORWARD_TO="me@example.org")
sys.modules.setdefault("boto3", types.SimpleNamespace(client=lambda _name: None))
import forward  # noqa: E402

RAW = b"""From: Ada Lovelace <ada@engines.test>
To: info@example.com
Subject: A demo, please
Message-ID: <1@engines.test>
DKIM-Signature: v=1; d=engines.test; b=xyz
Return-Path: <bounce@engines.test>
Content-Type: text/plain; charset=utf-8

Could we see the board?
"""


class Forward(unittest.TestCase):
    def test_goes_out_from_the_inbox_and_replies_reach_the_sender(self):
        out = email.message_from_bytes(forward.forwarded(RAW, "inbound/1"), policy=email.policy.SMTP)
        self.assertEqual(email.utils.parseaddr(str(out["From"]))[1], "info@example.com")
        self.assertIn("Ada Lovelace", str(out["From"]))
        self.assertEqual(str(out["To"]), "me@example.org")
        self.assertEqual(str(out["Reply-To"]), "Ada Lovelace <ada@engines.test>")
        self.assertEqual(str(out["Subject"]), "A demo, please")
        for gone in ("DKIM-Signature", "Return-Path", "Message-ID"):
            self.assertIsNone(out[gone])
        self.assertIn("Could we see the board?", out.get_content())

    def test_a_message_too_big_is_announced(self):
        forward.MAX_BYTES = 100
        try:
            out = email.message_from_bytes(forward.forwarded(RAW, "inbound/1"), policy=email.policy.SMTP)
        finally:
            forward.MAX_BYTES = 10 * 1024 * 1024
        self.assertTrue(str(out["Subject"]).startswith("Too big to forward"))
        self.assertIn("inbound/1", out.get_content())


if __name__ == "__main__":
    unittest.main()
