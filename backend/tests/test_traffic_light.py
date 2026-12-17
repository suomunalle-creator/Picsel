# Liikennevalo: green = open to everything, yellow = interested, red = nothing new (only red blocks).
import os
import uuid

import requests
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def join(prefix, light=None):
    body = {"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"}
    if light:
        body["light"] = light
    r = requests.post(f"{API}/join", json=body)
    assert r.status_code == 200
    d = r.json()
    return d["token"], d["me"]["id"], d["me"]


def H(t):
    return {"X-Token": t}


def state(t):
    return requests.get(f"{API}/state", headers=H(t)).json()


def leave(*tokens):
    for t in tokens:
        requests.post(f"{API}/leave", headers=H(t))


def test_join_light_default_green_and_choice_shown_to_others():
    ta, a, me_a = join("TLA")
    tb, b, me_b = join("TLB", "yellow")
    assert me_a["light"] == "green" and me_b["light"] == "yellow"
    other = next(p for p in state(ta)["lobby"] if p["id"] == b)
    assert other["light"] == "yellow"
    assert state(tb)["me"]["light"] == "yellow"
    leave(ta, tb)


def test_bad_light_rejected():
    assert requests.post(f"{API}/join", json={"name": "TEST_x", "light": "blue"}).status_code == 422
    ta, _, _ = join("TLX")
    assert requests.post(f"{API}/me/light", json={"light": "blue"}, headers=H(ta)).status_code == 422
    leave(ta)


def test_red_blocks_new_contact_requests_both_ways():
    ta, a, _ = join("TLR1", "red")
    tb, b, _ = join("TLR2")
    r = requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    assert r.status_code == 403
    r = requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    assert r.status_code == 403
    # Switching to yellow opens contacts again.
    assert requests.post(f"{API}/me/light", json={"light": "yellow"}, headers=H(ta)).json()["light"] == "yellow"
    meet(tb, ta, a)
    assert requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb)).json()["status"] == "pending"
    leave(ta, tb)


def test_red_cannot_blind_date_and_turning_red_leaves_queue():
    tr, _, _ = join("TLR", "red")
    assert requests.post(f"{API}/blind/join", headers=H(tr)).status_code == 403
    ty, _, _ = join("TLY", "yellow")
    assert requests.post(f"{API}/blind/join", headers=H(ty)).status_code == 200
    requests.post(f"{API}/blind/leave", headers=H(ty))
    tg, _, _ = join("TLG")
    assert requests.post(f"{API}/blind/join", headers=H(tg)).status_code == 200
    requests.post(f"{API}/me/light", json={"light": "red"}, headers=H(tg))
    assert state(tg)["blind_waiting"] is False
    leave(tr, ty, tg)


def _db():
    from pymongo import MongoClient

    if not os.environ.get("MONGO_URL"):
        import pytest
        pytest.skip("needs MONGO_URL")
    return MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def _days_left(until):
    from datetime import datetime, timezone

    return (datetime.fromisoformat(until) - datetime.now(timezone.utc)).total_seconds() / 86400


def _shift(db, pid, days):
    """Pretend the current light has been on for `days` days."""
    from datetime import datetime, timedelta, timezone

    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    db.players.update_one({"id": pid}, {"$set": {"light_since": since}})


def test_red_time_clears_only_after_full_green_stretch():
    db = _db()
    t, pid, _ = join("TLB", "red")
    assert round(_days_left(state(t)["me"]["red_until"])) == 28
    _shift(db, pid, 10)  # 10 days on red
    requests.post(f"{API}/me/light", json={"light": "green"}, headers=H(t))
    assert state(t)["me"]["red_until"] is None and state(t)["me"]["red_bank_days"] == 10
    _shift(db, pid, 4)  # 4 of 10 green days: unfinished, changes nothing
    assert state(t)["me"]["green_left_days"] == 6
    requests.post(f"{API}/me/light", json={"light": "yellow"}, headers=H(t))
    _shift(db, pid, 30)  # yellow holds the balance
    requests.post(f"{API}/me/light", json={"light": "red"}, headers=H(t))
    assert round(_days_left(state(t)["me"]["red_until"])) == 18
    _shift(db, pid, 1)
    requests.post(f"{API}/me/light", json={"light": "green"}, headers=H(t))
    _shift(db, pid, 12)  # an unbroken green stretch at least as long as the red time (11 d): back to zero
    requests.post(f"{API}/me/light", json={"light": "red"}, headers=H(t))
    assert round(_days_left(state(t)["me"]["red_until"])) == 28
    leave(t)


def test_28_days_on_red_deletes_the_pixel():
    from datetime import datetime, timedelta, timezone

    db = _db()
    tr, r, _ = join("TLD", "red")
    tk, k, _ = join("TLK", "red")
    requests.post(f"{API}/wall", json={"text": "hei"}, headers=H(tr))
    past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    db.players.update_one({"id": r}, {"$set": {"red_deadline": past}})
    join("TLT")  # a join runs the sweep
    assert db.players.find_one({"id": r}) is None
    assert db.posts.find_one({"player_id": r}) is None
    assert requests.get(f"{API}/state", headers=H(tr)).status_code == 401
    assert db.players.find_one({"id": k}) is not None
    leave(tk)
