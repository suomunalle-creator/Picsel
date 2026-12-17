# Pikselikoppi API regression tests: join/state/contacts/booth/messages/auth
import os
import time
import uuid
import pytest
import requests
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")


def join(name):
    r = requests.post(f"{BASE_URL}/api/join", json={"name": name})
    assert r.status_code == 200, r.text
    d = r.json()
    assert isinstance(d["token"], str) and d["me"]["name"] == name
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def state(t):
    r = requests.get(f"{BASE_URL}/api/state", headers=H(t))
    assert r.status_code == 200, r.text
    return r.json()


def sfx():
    return uuid.uuid4().hex[:5]


# Auth / validation
class TestAuth:
    def test_state_no_token_401(self):
        assert requests.get(f"{BASE_URL}/api/state").status_code == 401

    def test_state_bad_token_401(self):
        assert requests.get(f"{BASE_URL}/api/state", headers=H("bogus")).status_code == 401

    def test_invite_no_token_401(self):
        assert requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": "x"}).status_code == 401

    def test_contact_no_token_401(self):
        assert requests.post(f"{BASE_URL}/api/contacts/request", json={"to_id": "x"}).status_code == 401

    def test_join_empty_name_422(self):
        assert requests.post(f"{BASE_URL}/api/join", json={"name": ""}).status_code == 422

    def test_join_whitespace_name(self):
        r = requests.post(f"{BASE_URL}/api/join", json={"name": "   "})
        assert r.status_code in (400, 422)

    def test_join_too_long_422(self):
        assert requests.post(f"{BASE_URL}/api/join", json={"name": "X" * 17}).status_code == 422


# Full flow
class TestFlow:
    def test_full_flow(self):
        ta, a = join(f"TEST_A{sfx()}")
        tb, b = join(f"TEST_B{sfx()}")
        tc, c = join(f"TEST_C{sfx()}")
        sa = state(ta)
        assert b in [p["id"] for p in sa["lobby"]]
        assert a not in [p["id"] for p in sa["lobby"]]

        # invite without contact -> 403
        r = requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": b}, headers=H(ta))
        assert r.status_code == 403

        # contact request
        meet(ta, tb, b)
        r = requests.post(f"{BASE_URL}/api/contacts/request", json={"to_id": b}, headers=H(ta))
        assert r.json()["status"] == "pending"
        rel = {p["id"]: p["relation"] for p in state(ta)["lobby"]}
        assert rel[b] == "pending_out"
        sb = state(tb)
        req = [x for x in sb["contact_requests"] if x["from"]["id"] == a]
        assert len(req) == 1
        assert {p["id"]: p["relation"] for p in sb["lobby"]}[a] == "pending_in"
        # accept
        r = requests.post(f"{BASE_URL}/api/contacts/{req[0]['id']}/respond", json={"accept": True}, headers=H(tb))
        assert r.status_code == 200
        assert {p["id"]: p["relation"] for p in state(ta)["lobby"]}[b] == "contact"
        assert {p["id"]: p["relation"] for p in state(tb)["lobby"]}[a] == "contact"
        # C cannot respond to someone else's request (already accepted anyway)
        r = requests.post(f"{BASE_URL}/api/contacts/{req[0]['id']}/respond", json={"accept": True}, headers=H(tc))
        assert r.status_code == 404

        # booth invite
        r = requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": b}, headers=H(ta))
        assert r.json()["status"] == "pending"
        assert {p["id"]: p["relation"] for p in state(ta)["lobby"]}[b] == "booth_out"
        sb = state(tb)
        inv = [x for x in sb["booth_invites"] if x["from"]["id"] == a]
        assert len(inv) == 1
        r = requests.post(f"{BASE_URL}/api/booth/invites/{inv[0]['id']}/respond", json={"accept": True}, headers=H(tb))
        assert r.status_code == 200 and r.json()["status"] == "booth"
        bid = r.json()["booth_id"]
        sa, sb = state(ta), state(tb)
        assert sa["booth"]["id"] == bid == sb["booth"]["id"]
        assert sa["booth"]["seat"] != sb["booth"]["seat"]
        assert [m["id"] for m in sa["booth"]["members"]] == [b]
        assert [m["id"] for m in sb["booth"]["members"]] == [a]
        # players in booth hidden from lobby
        lc = [p["id"] for p in state(tc)["lobby"]]
        assert a not in lc and b not in lc

        # messages
        r = requests.post(f"{BASE_URL}/api/booth/{bid}/messages", json={"text": "TEST_hei"}, headers=H(ta))
        assert r.status_code == 200
        m = r.json()
        assert m["text"] == "TEST_hei" and "_id" not in m
        r = requests.get(f"{BASE_URL}/api/booth/{bid}/messages", headers=H(tb))
        assert r.status_code == 200 and [x["text"] for x in r.json()] == ["TEST_hei"]
        # after filter
        r = requests.get(f"{BASE_URL}/api/booth/{bid}/messages", params={"after": m["created_at"]}, headers=H(tb))
        assert r.json() == []
        # C cannot read/send
        assert requests.get(f"{BASE_URL}/api/booth/{bid}/messages", headers=H(tc)).status_code == 404
        assert requests.post(f"{BASE_URL}/api/booth/{bid}/messages", json={"text": "x"}, headers=H(tc)).status_code == 404
        # empty message
        assert requests.post(f"{BASE_URL}/api/booth/{bid}/messages", json={"text": ""}, headers=H(ta)).status_code == 422
        assert requests.post(f"{BASE_URL}/api/booth/{bid}/messages", json={"text": "   "}, headers=H(ta)).status_code == 400
        # C cannot hang up their booth
        assert requests.post(f"{BASE_URL}/api/booth/{bid}/leave", headers=H(tc)).status_code == 404
        # in-booth player cannot invite
        r = requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": c}, headers=H(ta))
        assert r.status_code == 400

        # hang up
        assert requests.post(f"{BASE_URL}/api/booth/{bid}/leave", headers=H(tb)).status_code == 200
        assert state(ta)["booth"] is None and state(tb)["booth"] is None
        assert requests.get(f"{BASE_URL}/api/booth/{bid}/messages", headers=H(ta)).status_code == 404
        assert a in [p["id"] for p in state(tc)["lobby"]]

        # mutual invite shortcut: both invite -> booth
        r1 = requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": b}, headers=H(ta))
        r2 = requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": a}, headers=H(tb))
        assert r1.json()["status"] == "pending" and r2.json()["status"] == "booth"
        requests.post(f"{BASE_URL}/api/booth/{r2.json()['booth_id']}/leave", headers=H(ta))

        # leave -> offline
        assert requests.post(f"{BASE_URL}/api/leave", headers=H(tc)).status_code == 200
        assert c not in [p["id"] for p in state(ta)["lobby"]]
        for t in (ta, tb):
            requests.post(f"{BASE_URL}/api/leave", headers=H(t))

    def test_contact_decline_and_mutual(self):
        ta, a = join(f"TEST_D{sfx()}")
        tb, b = join(f"TEST_E{sfx()}")
        meet(ta, tb, b)
        requests.post(f"{BASE_URL}/api/contacts/request", json={"to_id": b}, headers=H(ta))
        req = state(tb)["contact_requests"][0] if state(tb)["contact_requests"] else None
        req = [x for x in state(tb)["contact_requests"] if x["from"]["id"] == a][0]
        r = requests.post(f"{BASE_URL}/api/contacts/{req['id']}/respond", json={"accept": False}, headers=H(tb))
        assert r.status_code == 200
        assert not [x for x in state(tb)["contact_requests"] if x["from"]["id"] == a]
        assert {p["id"]: p["relation"] for p in state(ta)["lobby"]}[b] == "none"
        # mutual request -> accepted
        requests.post(f"{BASE_URL}/api/contacts/request", json={"to_id": b}, headers=H(ta))
        r = requests.post(f"{BASE_URL}/api/contacts/request", json={"to_id": a}, headers=H(tb))
        assert r.json()["status"] == "accepted"
        # self contact -> 404
        assert requests.post(f"{BASE_URL}/api/contacts/request", json={"to_id": a}, headers=H(ta)).status_code == 404
        # booth invite decline
        requests.post(f"{BASE_URL}/api/booth/invite", json={"to_id": b}, headers=H(ta))
        inv = [x for x in state(tb)["booth_invites"] if x["from"]["id"] == a][0]
        r = requests.post(f"{BASE_URL}/api/booth/invites/{inv['id']}/respond", json={"accept": False}, headers=H(tb))
        assert r.json()["status"] == "declined"
        assert {p["id"]: p["relation"] for p in state(ta)["lobby"]}[b] == "contact"
        for t in (ta, tb):
            requests.post(f"{BASE_URL}/api/leave", headers=H(t))

    def test_pwa_files(self):
        for p in ("/manifest.json", "/sw.js", "/icons/icon-192.png"):
            r = requests.get(f"{BASE_URL}{p}")
            assert r.status_code == 200, p
        assert "name" in requests.get(f"{BASE_URL}/manifest.json").json()
