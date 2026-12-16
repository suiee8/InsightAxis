"""Negative controls for passive baseline review, using synthetic responses only."""

import unittest
from unittest.mock import patch

from zap_review import classify


class Review(unittest.TestCase):
    def setUp(self):
        self.alert = {
            "pluginId": "10038",
            "alertRef": "10038-3",
            "method": "GET",
            "url": "http://127.0.0.1:3000/trading?market=demo",
        }
        self.message = {
            "responseHeader": (
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nCache-Control: private, no-store\r\n"
                "Content-Security-Policy-Report-Only: require-trusted-types-for 'script'\r\n"
                "Content-Security-Policy: default-src 'none'; script-src 'nonce-fixture' 'strict-dynamic'; "
                "frame-ancestors 'none'\r\n\r\n"
            ),
            "responseBody": '<input value="demo">',
        }

    def test_missing_policy_is_never_report_only(self):
        self.assertTrue(classify(self.alert, self.message))
        self.assertFalse(classify(dict(self.alert, alertRef="10038-1"), self.message))
        self.message["responseHeader"] = self.message["responseHeader"].replace(
            "Content-Security-Policy:", "X-Removed:"
        )
        self.assertFalse(classify(self.alert, self.message))

    def test_cacheable_content_remains_open(self):
        self.alert.update(pluginId="10049", alertRef="10049-1")
        self.assertTrue(classify(self.alert, self.message))
        self.message["responseHeader"] = self.message["responseHeader"].replace(
            "no-store", "max-age=120"
        )
        self.assertFalse(classify(self.alert, self.message))

    @patch("zap_review.HTTPConnection")
    def test_changed_attributes_remain_open(self, conn):
        self.alert.update(pluginId="10031", alertRef="10031")
        ref = conn.return_value.getresponse.return_value
        ref.status = 200
        ref.read.return_value = b'<input value="demo">'
        self.assertTrue(classify(self.alert, self.message))
        self.alert["url"] = "http://127.0.0.1:3000/trading?market=DEMO"
        self.assertTrue(classify(self.alert, self.message))
        ref.read.return_value = b'<input value="default">'
        self.assertFalse(classify(self.alert, self.message))


if __name__ == "__main__":
    unittest.main()
