# Realtime nudges over /api/ws: auth, origin check, lobby broadcast, booth message nudge.
import asyncio
import json
import os
import uuid
from urllib.parse import urlparse

import requests
import websockets
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
WS_URL = f"{BASE_URL.replace('http', 'ws', 1)}/api/ws"
ORIGIN = f"{urlparse(BASE_URL).scheme}://{urlparse(BASE_URL).netloc}"


def join(prefix):
    r = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"})
    assert r.status_code == 200
    d = r.json()
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def connect(token, origin=ORIGIN):
    return websockets.connect(WS_URL, additional_headers={"Cookie": f"picsel_session={token}", "Origin": origin})


async def next_nudge(ws, timeout=3):
    return json.loads(await asyncio.wait_for(ws.recv(), timeout))


def test_rejects_without_session():
    async def run():
        try:
            async with websockets.connect(WS_URL, additional_headers={"Origin": ORIGIN}):
                return False
        except websockets.exceptions.InvalidStatus:
            return True
    assert asyncio.run(run())


def test_rejects_foreign_origin():
    t, _ = join("WSO")

    async def run():
        try:
            async with connect(t, "https://evil.example"):
                return False
        except websockets.exceptions.InvalidStatus:
            return True
    assert asyncio.run(run())


def test_lobby_change_nudges_state():
    ta, _ = join("WSA")
    tb, _ = join("WSB")

    async def run():
        async with connect(ta) as ws:
            r = requests.post(f"{API}/me/pixel-name", json={"pixel_name": "uusi"}, headers=H(tb))
            assert r.status_code == 200
            return await next_nudge(ws)
    assert asyncio.run(run()) == {"t": "state"}


def test_booth_message_nudges_members():
    ta, a = join("WSM")
    tb, b = join("WSN")
    meet(ta, tb, b)
    assert requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta)).json()["status"] == "pending"
    assert requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb)).json()["status"] == "accepted"
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    bid = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb)).json()["booth_id"]

    async def run():
        async with connect(ta) as ws:
            r = requests.post(f"{API}/booth/{bid}/messages", json={"text": "hei"}, headers=H(tb))
            assert r.status_code == 200
            while True:
                msg = await next_nudge(ws)
                if msg.get("t") == "msg":
                    return msg
    assert asyncio.run(run()) == {"t": "msg", "booth": bid}


def test_concierge_answers_only_addressed_board_messages():
    t, _ = join("CQA")
    r = requests.post(f"{API}/questions", json={"text": "Tavallinen kysymys?"}, headers=H(t))
    assert r.status_code == 200 and r.json()["concierge"] is False
    r = requests.post(f"{API}/questions", json={"text": "◈ Mikä on paras ruutu?"}, headers=H(t))
    assert r.status_code == 200 and r.json()["concierge"] is True
    r = requests.post(f"{API}/questions", json={"text": "@Concierge moi"}, headers=H(t))
    assert r.json()["concierge"] is True


def test_market_indices_and_piles():
    assert requests.get(f"{API}/market").status_code == 401
    ta, a = join("MKA")
    tb, b = join("MKB")
    meet(ta, tb, b)
    requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    bid = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb)).json()["booth_id"]
    m = requests.get(f"{API}/market", headers=H(ta)).json()
    keys = [i["key"] for i in m["indices"]]
    assert keys == ["lobby", "contacts_h", "booths_h", "in_booths", "groups", "msgs_h", "walls_h"]
    for i in m["indices"]:
        assert isinstance(i["value"], int) and isinstance(i["spark"], list)
    assert all(set(p) == {"id", "count", "d1h"} for p in m["piles"])
    assert "name" not in str(m)
