# Pohjapiirros: a pile lights one square of its future floor per member present per minute together.
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
pytestmark = pytest.mark.skipif(not os.environ.get("MONGO_URL"), reason="needs MONGO_URL")
CELLS = 240 * 240


def join(prefix):
    r = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"})
    assert r.status_code == 200
    d = r.json()
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def booth(t):
    b = requests.get(f"{API}/state", headers=H(t)).json()["booth"]
    if b is not None and b.get("blueprint") is None:
        pytest.skip("floors are locked (set PICSEL_FLOORS=1 to test them)")
    return b


def open_pile():
    ta, a = join("BPA")
    tb, b = join("BPB")
    meet(ta, tb, b)
    requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    r = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb)).json()
    assert r["status"] == "booth"
    return ta, tb, r["booth_id"]


def back(db, bid, minutes):
    at = (datetime.now(timezone.utc) - timedelta(minutes=minutes, seconds=5)).isoformat()
    db.booths.update_one({"id": bid}, {"$set": {"bp_at": at}})


def prev_hour():
    t = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) - timedelta(hours=1)
    return t, t.isoformat()


def check_round(db, bid):
    """Pretend the hour (and its colour) changed: move the pile's hour and its messages one hour back."""
    t, h = prev_hour()
    db.booths.update_one({"id": bid}, {"$set": {"bp_hour": h}})
    db.messages.update_many({"booth_id": bid}, {"$set": {"created_at": (t + timedelta(minutes=30)).isoformat()}})


def say(t, bid, text):
    assert requests.post(f"{API}/booth/{bid}/messages", json={"text": text}, headers=H(t)).status_code == 200


def test_only_writers_get_their_squares_at_the_check_round():
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    db.counters.update_one({"_id": "floor"}, {"$set": {"no": 2, "lit": 0}}, upsert=True)
    ta, tb, bid = open_pile()
    bp = booth(ta)["blueprint"]
    assert bp["floor_no"] == 2 and bp["lit"] == 0 and bp["total"] == CELLS and bp["rate"] == 2
    booth(tb)
    back(db, bid, 1)
    bp = booth(ta)["blueprint"]
    assert bp["pending"] == 2 and bp["my_pending"] == 1 and bp["lit"] == 0  # waits for the check
    assert bp["i_wrote"] is False
    say(ta, bid, "moi")  # only A writes this hour
    assert booth(ta)["blueprint"]["i_wrote"] is True
    check_round(db, bid)
    bp = booth(tb)["blueprint"]
    assert bp["lit"] == 1 and bp["mine"] == 1 and bp["pending"] == 0  # B's square is dropped
    leave(ta, tb)


def test_all_piles_light_one_shared_floor_and_full_one_opens_the_next():
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    db.counters.update_one({"_id": "floor"}, {"$set": {"no": 2, "lit": CELLS - 1}}, upsert=True)
    ta, tb, bid = open_pile()
    tc, td, bid2 = open_pile()
    for t in (ta, tb, tc, td):
        booth(t)
    back(db, bid, 1)
    back(db, bid2, 30)  # a long gap counts at most 2 minutes
    booth(ta), booth(tc)
    for t, b in ((ta, bid), (tb, bid), (tc, bid2), (td, bid2)):
        say(t, b, "hei")
    check_round(db, bid)
    check_round(db, bid2)
    booth(ta)
    bp = booth(tc)["blueprint"]
    assert bp["floor_no"] == 3 and bp["lit"] == 2 + 4 - 1  # floor 2 finished, the rest carried over
    assert bp["mine"] == 4 and booth(ta)["blueprint"]["mine"] == 2
    requests.post(f"{API}/me/light", json={"light": "green"}, headers=H(ta))  # clears the market cache
    m = requests.get(f"{API}/market", headers=H(ta)).json()
    assert m["floor"]["no"] == 3
    assert next(f for f in m["floors"] if f["id"] == bid2)["lit"] == 4
    leave(ta, tb, tc, td)


def leave(*tokens):
    for t in tokens:
        requests.post(f"{API}/leave", headers=H(t))


def test_alone_lights_nothing():
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    ta, tb, bid = open_pile()
    booth(ta)
    old = (datetime.now(timezone.utc) - timedelta(seconds=40)).isoformat()  # away, not yet dropped
    db.players.update_one({"id": booth(ta)["members"][0]["id"]}, {"$set": {"last_seen": old}})
    back(db, bid, 1)
    bp = booth(ta)["blueprint"]
    assert bp["present"] == 1 and bp["rate"] == 0 and bp["pending"] == 0
    leave(ta, tb)
