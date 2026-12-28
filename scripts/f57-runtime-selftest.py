"""F57.13.6: fixed-target, no-upstream smoke test."""
import base64
import http.client
import json
import os
import ssl
import sys
import re

HOST = "0a3487d4-zug-verkehr-api.77versichert-drehung.workers.dev"
ORIGIN = "https://" + HOST
DIAG = "/rmv-subway-diagnostics"
INVALID = DIAG + "?date=INVALID&time=99:99&selftest=1"
CASES = (
    ("RT01", "GET", "/health", False, False, 401),
    ("RT02", "GET", "/health", True, False, 200),
    ("RT03", "GET", "/diagnostics-f57", True, False, 200),
    ("RT04", "GET", DIAG, True, False, 403),
    ("RT05", "POST", DIAG, True, False, 403),
    ("RT06", "POST", INVALID, True, True, 400),
    ("RT07", "GET", "/app-f55", True, False, 200),
)
LIMIT = 2_000_000
MAX_REQUESTS = 7

class Budget:
    def __init__(self):
        self.attempts = 0

    def consume(self):
        require(self.attempts < MAX_REQUESTS)
        self.attempts += 1

def require(condition):
    if not condition:
        raise ValueError("assertion failed")

def request(case, auth, budget):
    require(case in CASES)
    _, method, path, authenticated, diagnostic, _ = case
    headers = {"Accept-Encoding": "identity", "Cache-Control": "no-store"}
    if authenticated:
        headers["Authorization"] = auth
    if diagnostic:
        headers.update({"Origin": ORIGIN, "X-RMV-Diagnostic": "session-v1"})
    budget.consume()
    conn = http.client.HTTPSConnection(HOST, timeout=10, context=ssl.create_default_context())
    try:
        conn.request(method, path, body=b"" if method == "POST" else None, headers=headers)
        response = conn.getresponse()
        require(response.status == case[-1])
        body = response.read(LIMIT + 1)
        require(len(body) <= LIMIT)
        return response.status, {k.lower(): v for k, v in response.getheaders()}, body
    finally:
        conn.close()

def validate(case, result):
    ident, *_, expected = case
    status, headers, body = result
    require(status == expected)
    if ident == "RT01":
        require(body == b"Preview access denied")
    elif ident == "RT02":
        require(json.loads(body) == {"status":"online","service":"zug-verkehr-api","backendRelease":"0.7.7","version":"0.7.4"})
    elif ident == "RT03":
        require(b"<title>RMV Diagnose F57.10</title>" in body and b'id="run"' in body and b'id="result"' in body)
    elif ident in ("RT04", "RT05", "RT06"):
        require(json.loads(body) == {"code":"INVALID_INPUT" if ident == "RT06" else "DIAGNOSTIC_REQUEST_DENIED"})
    elif ident == "RT07":
        require(re.search(rb"""\bAPP_VERSION\s*=\s*["']0\.9\.6-dev6["']""", body) is not None)

def security(results):
    require(len(results) == 7)
    for ident, (_, h, _) in results.items():
        require(h.get("cache-control") == "no-store")
        if ident == "RT01":
            require(h.get("www-authenticate", "").startswith("Basic "))
        if ident == "RT02":
            require(not any(k in h for k in ("access-control-allow-origin","access-control-allow-methods","access-control-allow-headers")))
        if ident in ("RT03","RT04","RT05","RT06","RT07"):
            require(h.get("x-content-type-options") == "nosniff" and h.get("referrer-policy") == "no-referrer")
        if ident in ("RT03","RT07"):
            csp = h.get("content-security-policy", "")
            require(all(x in csp for x in ("default-src 'none'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'")))

def run(auth, transport=None):
    budget = Budget()
    if transport is None:
        transport = lambda case, auth: request(case, auth, budget)
    results = {}
    attempts = 0
    current = "RT01"
    try:
        for case in CASES:
            current = case[0]
            require(attempts < MAX_REQUESTS)
            attempts += 1
            result = transport(case, auth)
            validate(case, result)
            results[current] = result
            print(f"{current} HTTP {result[0]} PASS", flush=True)
        current = "RT08"
        security(results)
        print("RT08 PASS", flush=True)
        return 0
    except Exception:
        print(f"{current} FAIL (details suppressed)", flush=True)
        return 1
    finally:
        print(f"Preview attempts: {attempts}/7; redirects followed: 0; retries: 0", flush=True)

def main():
    user = os.environ.get("PREVIEW_AUTH_USER", "")
    password = os.environ.get("PREVIEW_AUTH_PASSWORD", "")
    if not user or ":" in user or len(password) < 24:
        print("Invalid preview configuration")
        return 1
    auth = "Basic " + base64.b64encode((user + ":" + password).encode()).decode("ascii")
    return run(auth)

if __name__ == "__main__":
    sys.exit(main())
