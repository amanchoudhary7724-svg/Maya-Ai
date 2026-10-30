"""MCP client for the Apper connector (Streamable HTTP) with its own OAuth login.

`python apper_mcp.py --login` registers a local OAuth client (dynamic client
registration + PKCE), opens the browser once, and stores the tokens in
~/.apper-agent/token.json (override with APPER_TOKEN_FILE). After that the
agent refreshes silently and rotates the refresh token itself, so it does not
depend on OpenCode's copy (which rotates out from under us).

Cloudflare fronts mcp.apper.io and rejects urllib's default User-Agent, so
every request sends a real one.
"""
import base64, hashlib, json, os, secrets, sys, time, urllib.error, urllib.parse, urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

DEFAULT_URL = "https://mcp.apper.io/v1/connect"
ISSUER = "https://mcp.apper.io"
PROTOCOL = "2025-06-18"
SCOPE = "app:manage"
UA = "maya-developer-agent/1.0"
TOKEN_FILE = Path(os.environ.get("APPER_TOKEN_FILE", Path.home() / ".apper-agent" / "token.json"))
CALLBACK_PORT = int(os.environ.get("APPER_CALLBACK_PORT", "59312"))


def _request(url, data=None, headers=None, method=None):
    hdrs = {"User-Agent": UA, "Accept": "application/json"}
    hdrs.update(headers or {})
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.load(r)


def _metadata():
    for path in ("/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"):
        try:
            return _request(ISSUER + path)
        except (urllib.error.URLError, ValueError, OSError):
            continue
    raise SystemExit("Apper OAuth metadata nahi mila — network/Cloudflare check karo.")


def _load():
    try:
        return json.loads(TOKEN_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _save(store):
    TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
    TOKEN_FILE.write_text(json.dumps(store, indent=1), encoding="utf-8")
    try:
        os.chmod(TOKEN_FILE, 0o600)
    except OSError:
        pass  # Windows: best effort


def _store(tokens, client_id, token_endpoint):
    return {
        "access": tokens["access_token"],
        "refresh": tokens.get("refresh_token"),
        "expires": int(time.time() * 1000) + int(tokens.get("expires_in", 3600)) * 1000,
        "client_id": client_id,
        "token_endpoint": token_endpoint,
        "scope": tokens.get("scope", SCOPE),
    }


def _refresh(store):
    if not store.get("refresh"):
        raise SystemExit("Apper refresh token nahi hai — `python apper_mcp.py --login` chalao.")
    body = urllib.parse.urlencode({
        "grant_type": "refresh_token",
        "refresh_token": store["refresh"],
        "client_id": store["client_id"],
    }).encode()
    try:
        tokens = _request(
            store["token_endpoint"], data=body,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
    except urllib.error.HTTPError as e:
        raise SystemExit(
            f"Apper token refresh fail ({e.code}). `python apper_mcp.py --login` se dobara connect karo."
        )
    store.update(_store(tokens, store["client_id"], store["token_endpoint"]))
    _save(store)
    return store


def _access_token():
    if os.environ.get("APPER_ACCESS_TOKEN"):
        return os.environ["APPER_ACCESS_TOKEN"]
    store = _load()
    if not store:
        raise SystemExit("Apper connect nahi hai — `python apper_mcp.py --login` chalao.")
    if store["expires"] <= time.time() * 1000 + 60_000:
        store = _refresh(store)
    return store["access"]


def login():
    meta = _metadata()
    redirect_uri = f"http://127.0.0.1:{CALLBACK_PORT}/callback"
    client = _request(meta["registration_endpoint"], data=json.dumps({
        "client_name": "Maya Developer Agent",
        "redirect_uris": [redirect_uri],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
        "scope": SCOPE,
    }).encode(), headers={"Content-Type": "application/json"})
    client_id = client["client_id"]
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(48)).decode().rstrip("=")
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode()).digest()
    ).decode().rstrip("=")
    state = secrets.token_urlsafe(16)

    auth_url = meta["authorization_endpoint"] + "?" + urllib.parse.urlencode({
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "scope": SCOPE,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    })

    captured = {}

    class Callback(BaseHTTPRequestHandler):
        def do_GET(self):
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            captured.update({k: v[0] for k, v in query.items()})
            ok = "code" in captured and captured.get("state") == state
            self.send_response(200 if ok else 400)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(("<!doctype html><h3>Apper connected.</h3>"
                              if ok else "<!doctype html><h3>Login failed.</h3>").encode())

        def log_message(self, *_):
            pass

    print("Browser me Apper login karo (band ho to is URL ko kholo):\n" + auth_url)
    webbrowser.open(auth_url)
    server = HTTPServer(("127.0.0.1", CALLBACK_PORT), Callback)
    server.timeout = 60
    deadline = time.time() + 300
    while "code" not in captured and time.time() < deadline:
        server.handle_request()

    if "code" not in captured:
        raise SystemExit(f"Login cancel/fail: {captured}")
    body = urllib.parse.urlencode({
        "grant_type": "authorization_code",
        "code": captured["code"],
        "redirect_uri": redirect_uri,
        "client_id": client_id,
        "code_verifier": verifier,
    }).encode()
    tokens = _request(meta["token_endpoint"], data=body,
                      headers={"Content-Type": "application/x-www-form-urlencoded"})
    _save(_store(tokens, client_id, meta["token_endpoint"]))
    print(f"Connected. Token saved: {TOKEN_FILE}")


class ApperMCP:
    def __init__(self, url=None, token=None):
        self.url = url or os.environ.get("APPER_URL", DEFAULT_URL)
        self.token = token or _access_token()
        self.session_id = None
        self._id = 0
        self._initialize()

    def _post(self, payload):
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "Authorization": f"Bearer {self.token}",
            "User-Agent": UA,
        }
        if self.session_id:
            headers["Mcp-Session-Id"] = self.session_id
        req = urllib.request.Request(self.url, data=json.dumps(payload).encode(), headers=headers)
        with urllib.request.urlopen(req, timeout=90) as r:
            self.session_id = r.headers.get("Mcp-Session-Id") or self.session_id
            ctype = r.headers.get("Content-Type", "")
            raw = r.read().decode("utf-8", "replace")
        if not raw.strip():
            return None
        if "text/event-stream" in ctype:
            messages = []
            for line in raw.splitlines():
                if line.startswith("data:"):
                    try:
                        messages.append(json.loads(line[5:].strip()))
                    except ValueError:
                        continue
            for message in messages:
                if "id" in payload and message.get("id") == payload["id"]:
                    return message
            raise RuntimeError("Apper MCP: event stream me matching response nahi mila")
        return json.loads(raw)

    def _initialize(self):
        self._id += 1
        resp = self._post({
            "jsonrpc": "2.0", "id": self._id, "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL,
                "capabilities": {},
                "clientInfo": {"name": "maya-developer-agent", "version": "1.0"},
            },
        })
        if resp and resp.get("error"):
            raise SystemExit(f"Apper MCP initialize fail: {resp['error']}")
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def list_tools(self):
        self._id += 1
        resp = self._post({"jsonrpc": "2.0", "id": self._id, "method": "tools/list", "params": {}})
        if resp.get("error"):
            raise SystemExit(f"Apper MCP tools/list fail: {resp['error']}")
        return resp["result"]["tools"]

    def call_tool(self, name, arguments):
        self._id += 1
        resp = self._post({
            "jsonrpc": "2.0", "id": self._id, "method": "tools/call",
            "params": {"name": name, "arguments": arguments or {}},
        })
        if resp.get("error"):
            return f"ERROR: {json.dumps(resp['error'])}"
        result = resp.get("result", {})
        parts = [c.get("text", "") for c in result.get("content", []) if c.get("type") == "text"]
        text = "\n".join(p for p in parts if p) or json.dumps(result)
        return ("ERROR: " if result.get("isError") else "") + text


if __name__ == "__main__":
    if "--login" in sys.argv:
        login()
    else:
        mcp = ApperMCP()
        print(f"Connected. {len(mcp.list_tools())} tools available.")
