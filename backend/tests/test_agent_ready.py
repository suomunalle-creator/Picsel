# Agent-readiness of the Node.js server (server-node/site.js, server-node/mcp.js): info pages, Markdown
# on request, Link headers, sitemap lastmod, real 404s, robots Content-Signal, llms.txt links, the MCP
# Server Card and the read-only /mcp endpoint. The Python backend does not serve these: skipped there.
import os
import re

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"


def _has_site_pages():
    try:
        r = requests.get(f"{BASE_URL}/.well-known/mcp/server-card.json", timeout=10)
        return r.headers.get("content-type", "").startswith("application/json")
    except requests.RequestException:
        return False


pytestmark = pytest.mark.skipif(not _has_site_pages(), reason="agent-ready pages are served by server-node only")


def test_info_pages_and_homepage_links():
    home = requests.get(f"{BASE_URL}/", headers={"Accept": BROWSER}).text
    for path in ("/about", "/contact", "/terms", "/privacy"):
        assert f'href="{path}"' in home, path
        r = requests.get(f"{BASE_URL}{path}", headers={"Accept": BROWSER})
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/html"), path
    assert 'href="mailto:' in home


def test_homepage_json_ld_types():
    home = requests.get(f"{BASE_URL}/").text
    ld = re.search(r'<script type="application/ld\+json">(.*?)</script>', home, re.S).group(1)
    for t in ("Organization", "ContactPoint", "WebSite", "WebPage", "WebApplication"):
        assert f'"@type":"{t}"' in ld, t
    assert '"email":' in ld


def test_markdown_negotiation_and_link_header():
    html = requests.get(f"{BASE_URL}/", headers={"Accept": BROWSER})
    assert html.headers["content-type"].startswith("text/html")
    assert "Accept" in html.headers["vary"]
    link = html.headers["link"]
    assert 'rel="alternate"; type="text/markdown"' in link and "/llms.txt>" in link
    md = requests.get(f"{BASE_URL}/", headers={"Accept": "text/markdown"})
    assert md.status_code == 200 and md.headers["content-type"].startswith("text/markdown")
    assert md.text.startswith("# Picsel")
    about = requests.get(f"{BASE_URL}/about.md")
    assert about.headers["content-type"].startswith("text/markdown") and "](mailto:" in about.text


def test_missing_pages_are_404():
    r = requests.get(f"{BASE_URL}/this-page-does-not-exist-123", headers={"Accept": BROWSER})
    assert r.status_code == 404 and 'id="root"' not in r.text
    assert requests.get(f"{BASE_URL}/nope/deeper.html").status_code == 404
    assert requests.get(f"{BASE_URL}/?sq=A1").status_code == 200  # share links still open the app


def test_sitemap_lastmod_robots_and_llms():
    sm = requests.get(f"{BASE_URL}/sitemap.xml").text
    assert sm.count("<url>") >= 5 and sm.count("<lastmod>") == sm.count("<url>")
    robots = requests.get(f"{BASE_URL}/robots.txt").text
    assert re.search(r"^Content-Signal: .*search=yes", robots, re.M)
    llms = requests.get(f"{BASE_URL}/llms.txt").text
    assert llms.startswith("# Picsel\n") and "\n> " in llms
    assert len(re.findall(r"\[[^\]]+\]\(https://[^)]+\)", llms)) >= 5


def test_server_card():
    card = requests.get(f"{BASE_URL}/.well-known/mcp/server-card.json").json()
    assert card["name"] and card["version"] and card["capabilities"]["tools"] is not None
    assert card["remotes"][0]["url"].endswith("/mcp") and card["remotes"][0]["type"] == "streamable-http"


def _rpc(method, params=None, version="2025-06-18", rid=1):
    body = {"jsonrpc": "2.0", "id": rid, "method": method, **({"params": params} if params is not None else {})}
    return requests.post(f"{BASE_URL}/mcp", json=body,
                         headers={"Accept": "application/json, text/event-stream", "MCP-Protocol-Version": version})


def test_mcp_read_only_server():
    init = _rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}})
    assert init.json()["result"]["protocolVersion"] == "2025-06-18"
    names = [t["name"] for t in _rpc("tools/list").json()["result"]["tools"]]
    assert names == ["get_picsel_info", "get_lobby_stats", "get_square_link"]
    stats = _rpc("tools/call", {"name": "get_lobby_stats", "arguments": {}}).json()["result"]
    assert stats["structuredContent"]["board_squares"] == 240 * 240
    link = _rpc("tools/call", {"name": "get_square_link", "arguments": {"square": "dh120"}}).json()["result"]
    assert link["structuredContent"]["url"].endswith("/?sq=DH120")
    assert _rpc("tools/call", {"name": "get_square_link", "arguments": {"square": "ZZ999"}}).json()["result"]["isError"]
    bad = _rpc("tools/list", version="1900-01-01")
    assert bad.status_code == 400 and bad.json()["error"]["code"] == -32022
    assert requests.get(f"{BASE_URL}/mcp").status_code == 405
