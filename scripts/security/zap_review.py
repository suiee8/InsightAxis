"""In-memory checks for the disposable ZAP target. Never output URLs, evidence or headers."""

from collections import Counter
from email.parser import Parser
from html.parser import HTMLParser
from http.client import HTTPConnection
from urllib.parse import parse_qs, urlsplit


class Tags(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.attributes = Counter()
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name != "nonce":
                self.attributes[tag, name, value] += 1


def unchanged_attributes(url, html):
    if url.path != "/trading":
        return False
    if url.query.count("&") > 1:
        return False
    query = parse_qs(url.query, keep_blank_values=True, max_num_fields=2)
    if set(query) != {"market"} or len(query["market"]) != 1:
        return False
    value = query["market"][0]
    if not value or len(value) > 96:
        return False
    # Fixed local reference, never use the reported authority as a fetch destination.
    conn = HTTPConnection("127.0.0.1", 3000, timeout=20)
    try:
        conn.request("GET", "/trading")
        ref = conn.getresponse()
        if ref.status != 200:
            return False
        expected = Tags(ref.read(2_000_001).decode("utf-8")).attributes
    finally:
        conn.close()
    actual = Tags(html).attributes
    # A parameter must match an existing static attribute. No additions or changes allowed.
    return (
        bool(expected)
        and actual == expected
        and any(
            content and value.casefold() in content.casefold()
            for _, _, content in actual
        )
    )


def classify(alert, msg):
    rule = str(alert["pluginId"])
    reference = alert.get("alertRef", "")
    url = urlsplit(alert["url"])
    status, _, raw = msg["responseHeader"].partition("\r\n")
    headers = Parser().parsestr(raw)
    if (
        url.scheme != "http"
        or url.netloc != "127.0.0.1:3000"
        or alert.get("method") != "GET"
    ):
        return False
    if (
        len(status.split()) < 2
        or status.split()[1] not in {"200", "404"}
        or headers.get("Set-Cookie")
    ):
        return False
    controls = {
        s.strip().lower()
        for h in headers.get_all("Cache-Control", [])
        for s in h.split(",")
    }
    csp = headers.get("Content-Security-Policy", "")
    html = headers.get_content_type() == "text/html"
    public_art = (
        url.path == "/atlas-bull.webp"
        and not url.query
        and headers.get_content_type() == "image/webp"
        and headers.get("X-Content-Type-Options") == "nosniff"
    )
    protected = (
        (html or public_art)
        and all(
            s in csp
            for s in (
                "default-src 'none'",
                "script-src 'nonce-",
                "'strict-dynamic'",
                "frame-ancestors 'none'",
            )
        )
        and not any(v in csp for v in ("'unsafe-eval'", "script-src *"))
        and not controls.intersection({"public", "immutable"})
        and "no-store" in controls
        and "private" in controls
    )
    if rule == "10038" and reference == "10038-3":
        return (
            protected
            and headers.get("Content-Security-Policy-Report-Only")
            == "require-trusted-types-for 'script'"
        )
    if rule == "10049" and reference == "10049-1":
        return protected
    if rule == "10031" and reference in {"10031", "10031-1"} and html and protected:
        return unchanged_attributes(url, msg["responseBody"])
    return False


def zap_pre_shutdown(zap):
    # All findings stay visible to ZAP. This hook supplies additional review evidence only.
    counts = Counter()
    for alert in zap.core.alerts():
        rule = str(alert["pluginId"])
        if rule not in {"10031", "10038", "10049"}:
            # Preserve only numeric rule IDs for warnings outside the reviewed set.
            # The CI log deliberately omits response contents and full scanner output.
            if alert.get("risk") != "Informational" and rule.isascii() and rule.isdecimal():
                counts[(rule, "review")] += 1
            continue
        msg = zap.core.message(alert["messageId"])
        ref = str(alert.get("alertRef", "unknown"))
        if not ref.replace("-", "").isdigit():
            ref = "unknown"
        counts[(ref, "verified" if classify(alert, msg) else "review")] += 1
    for (ref, outcome), count in sorted(counts.items()):
        print("POLICY-CHECK", ref, outcome, count)
    print("POLICY-COMPLETE")
