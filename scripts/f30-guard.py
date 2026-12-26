import json, os, re, urllib.request, sys

EXPECTED = "aa6aaad7-1bc2-4f08-a62d-5d239f7be536"

def verify(data):
    if data.get("success") is not True:
        raise ValueError("API failure")
    d = data["result"]["deployments"][0]
    v = d["versions"]
    if len(v) != 1 or v[0]["version_id"] != EXPECTED or v[0]["percentage"] != 100:
        raise ValueError("Unexpected active version")
    if not re.fullmatch(r"[0-9a-f-]{36}", d["id"]):
        raise ValueError("Invalid deployment ID")
    return d["id"]

def main():
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    if not re.fullmatch(r"[0-9a-fA-F]{32}", account):
        raise ValueError("Invalid account")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/workers/scripts/zug-verkehr-api/deployments"
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]})
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=20) as response:
        print(verify(json.load(response)))

if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Active deployment verification failed; stop and inspect dashboard")
