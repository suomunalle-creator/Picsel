# Sokkotreffit: queue, pairing, anonymity, mutual ♥ -> contacts + names revealed, timeout closes.
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]] if os.environ.get("MONGO_URL") else None


def join(prefix):
    r = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"})
    assert r.status_code == 200
    d = r.json()
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def state(t):
    return requests.get(f"{API}/state", headers=H(t)).json()


def pair():
    if DB is not None:
        DB.blind_queue.delete_many({})
    ta, a = join("BDA")
    tb, b = join("BDB")
    assert requests.post(f"{API}/blind/join", headers=H(ta)).json()["status"] == "waiting"
    assert state(ta)["blind_waiting"] is True
    r = requests.post(f"{API}/blind/join", headers=H(tb)).json()
    assert r["status"] == "booth"
    return ta, a, tb, b, r["booth_id"]


def test_pair_is_anonymous_and_cannot_invite_others():
    ta, a, tb, b, bid = pair()
    sa = state(ta)["booth"]
    assert sa["id"] == bid and sa["blind"]["i_liked"] is False
    assert sa["members"][0]["name"] == "◇" and sa["members"][0]["pixel_name"] == ""
    requests.post(f"{API}/booth/{bid}/messages", json={"text": "hei"}, headers=H(tb))
    msgs = requests.get(f"{API}/booth/{bid}/messages", headers=H(ta)).json()
    assert msgs[-1]["from_name"] == "◇"
    tc, c = join("BDC")
    assert requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta)).status_code == 403


def test_mutual_like_reveals_and_makes_contacts():
    ta, a, tb, b, bid = pair()
    assert requests.post(f"{API}/booth/{bid}/like", headers=H(ta)).json()["status"] == "liked"
    assert state(tb)["booth"]["members"][0]["name"] == "◇"
    assert requests.post(f"{API}/booth/{bid}/like", headers=H(tb)).json()["status"] == "match"
    sb = state(tb)["booth"]
    assert sb["blind"] is None and sb["members"][0]["name"].startswith("TEST_BDA")
    requests.post(f"{API}/booth/{bid}/leave", headers=H(ta))
    lobby = state(tb)["lobby"]
    assert next(p for p in lobby if p["id"] == a)["relation"] == "contact"


def test_leave_queue():
    if DB is not None:
        DB.blind_queue.delete_many({})
    t, _ = join("BDL")
    requests.post(f"{API}/blind/join", headers=H(t))
    requests.post(f"{API}/blind/leave", headers=H(t))
    assert state(t)["blind_waiting"] is False


@pytest.mark.skipif(DB is None, reason="needs MONGO_URL to move the deadline")
def test_deadline_closes_booth_without_match():
    ta, a, tb, b, bid = pair()
    past = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
    DB.booths.update_one({"id": bid}, {"$set": {"ends_at": past}})
    assert state(ta)["booth"] is None
    assert state(tb)["booth"] is None
