import base64
# Getting to know someone happens side by side: both stick figures in the same room on
# neighbouring tiles. Runs only against a server with the rule on (MEET_RULE=side here,
# MEET_ANYWHERE unset on the server).
import os
import uuid

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
pytestmark = pytest.mark.skipif(os.environ.get("MEET_RULE") != "side", reason="needs a server without MEET_ANYWHERE")


PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def join(prefix, face=True):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"}).json()
    if face:
        assert requests.post(f"{API}/me/face", json={"img": PNG}, headers=H(d["token"])).status_code == 200
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def walk(t, owner, x, z):
    return requests.post(f"{API}/room/walk", json={"x": x, "z": z, "owner": owner}, headers=H(t))


def test_ask_needs_side_by_side_then_accept_shows_contact():
    ta, a = join("MA")
    tb, b = join("MB")
    # Not in any room: refused.
    r = requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    assert r.status_code == 403 and "vierekkäin" in r.json()["detail"]
    # Same room (B's), two tiles apart: refused.
    assert walk(tb, b, 3, 3).status_code == 200
    assert walk(ta, b, 5, 3).status_code == 200
    assert requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta)).status_code == 403
    # Side by side (diagonal neighbour counts): allowed, B sees the ask on A's figure.
    walk(ta, b, 4, 4)
    r = requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    assert r.status_code == 200 and r.json()["status"] == "pending"
    seen = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}
    assert seen[a].get("ask_id") and not seen[a].get("contact")
    mine = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(ta)).json()["people"]}
    assert mine[b].get("asked") is True
    # B accepts: now they know each other (faces show).
    assert requests.post(f"{API}/contacts/{seen[a]['ask_id']}/respond", json={"accept": True}, headers=H(tb)).status_code == 200
    seen = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}
    assert seen[a].get("contact") is True


def test_decline_removes_the_ask():
    ta, a = join("MC")
    tb, b = join("MD")
    walk(tb, b, 1, 1)
    walk(ta, b, 2, 1)
    assert requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta)).json()["status"] == "pending"
    ask = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}[a]["ask_id"]
    assert requests.post(f"{API}/contacts/{ask}/respond", json={"accept": False}, headers=H(tb)).status_code == 200
    after = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}[a]
    assert not after.get("ask_id") and not after.get("contact")


def befriend(ta, a, tb, b, at=(4, 4)):
    walk(tb, b, *at)
    walk(ta, b, at[0] + 1, at[1])
    ask = requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta)).json()
    assert ask["status"] == "pending"
    aid = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}[a]["ask_id"]
    requests.post(f"{API}/contacts/{aid}/respond", json={"accept": True}, headers=H(tb))


def say(t, owner, text):
    return requests.post(f"{API}/room/say", json={"owner": owner, "text": text}, headers=H(t))


def test_bubbles_only_next_to_someone_you_know_seen_by_whole_room():
    ta, a = join("SA")
    tb, b = join("SB")
    tc, c = join("SC")
    walk(tc, b, 7, 7)  # a stranger elsewhere in the room
    walk(tb, b, 4, 4)
    walk(ta, b, 5, 4)
    assert say(ta, b, "hei").status_code == 403  # not acquainted yet
    befriend(ta, a, tb, b)
    assert say(ta, b, "hei Bruno").status_code == 200
    assert say(tc, b, "kuka siellä").status_code == 403  # nobody known next to C
    seen = requests.get(f"{API}/room", params={"owner": b}, headers=H(tc)).json()["says"]
    assert [m["text"] for m in seen] == ["hei Bruno"] and not seen[0]["koppi"]


def test_koppi_corner_is_private():
    ta, a = join("KA")
    tb, b = join("KB")
    tc, c = join("KC")
    befriend(ta, a, tb, b)
    walk(tc, b, 6, 6)
    walk(tb, b, 0, 0)
    walk(ta, b, 1, 0)
    assert say(ta, b, "salaisuus").status_code == 200
    inside = requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["says"]
    outside = requests.get(f"{API}/room", params={"owner": b}, headers=H(tc)).json()["says"]
    assert any(m["text"] == "salaisuus" and m["koppi"] for m in inside)
    assert not any(m["text"] == "salaisuus" for m in outside)


def test_face_needed_first_and_shown_only_to_people_you_know():
    ta, a = join("FA", face=False)
    tb, b = join("FB")
    tc, c = join("FC")
    walk(tb, b, 3, 3)
    walk(ta, b, 4, 3)
    walk(tc, b, 6, 6)
    r = requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    assert r.status_code == 403 and "kasvot" in r.json()["detail"].lower()
    assert requests.post(f"{API}/me/face", json={"img": "data:image/jpeg;base64,AAAA" + "A" * 40}, headers=H(ta)).status_code == 422
    assert requests.post(f"{API}/me/face", json={"img": PNG}, headers=H(ta)).status_code == 200
    face = requests.get(f"{API}/state", headers=H(ta)).json()["me"]["face"]
    assert face.startswith(f"/api/img/face/{a}?v=")
    assert requests.get(f"{BASE_URL}{face}", headers=H(ta)).content == base64.b64decode(PNG.split(",", 1)[1])
    befriend_ask = requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta)).json()
    assert befriend_ask["status"] == "pending"
    ask = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}[a]["ask_id"]
    requests.post(f"{API}/contacts/{ask}/respond", json={"accept": True}, headers=H(tb))
    by_b = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tb)).json()["people"]}
    by_c = {p["id"]: p for p in requests.get(f"{API}/room", params={"owner": b}, headers=H(tc)).json()["people"]}
    assert by_b[a]["face"] == face  # B knows A: sees the face
    assert requests.get(f"{BASE_URL}{face}", headers=H(tb)).status_code == 200
    assert "face" not in by_c[a] or not by_c[a]["face"]  # C is a stranger: faceless
    assert requests.get(f"{BASE_URL}{face}", headers=H(tc)).status_code == 403
    # Out of the room, A's face is gone even for B.
    requests.post(f"{API}/room/leave", headers=H(ta))
    gone = requests.get(f"{BASE_URL}{face}", headers=H(tb))
    assert gone.status_code == 404
    assert requests.get(f"{BASE_URL}{face}", headers=H(ta)).status_code == 200  # your own face is always yours
