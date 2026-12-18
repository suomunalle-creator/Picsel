# The pic economy (mining, boxes, the Kirstu). Needs the database (MONGO_URL, DB_NAME) to move
# time and balances, and a server that has it (the Node backend, server-node/pic.js).
# Start the server with ACTIVATION=off so new guests are active at once.
import os
import threading
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]] if os.environ.get("MONGO_URL") and os.environ.get("DB_NAME") else None

pytestmark = pytest.mark.skipif(DB is None, reason="needs MONGO_URL and DB_NAME")


def _join():
    r = requests.post(f"{API}/join", json={"name": f"TEST_P{uuid.uuid4().hex[:6]}", "photo_key": uuid.uuid4().hex})
    assert r.status_code == 200, r.text
    p = r.json()
    DB.players.update_one({"id": p["me"]["id"]}, {"$unset": {"pending": ""}})
    return p


def h(p):
    return {"X-Token": p["token"]}


def box(p):
    r = requests.get(f"{API}/box", headers=h(p))
    assert r.status_code == 200, r.text
    return r.json()


def mine(p):
    r = requests.post(f"{API}/mine", headers=h(p))
    assert r.status_code == 200, r.text
    return r.json()


def pay(p, to, amount):
    return requests.post(f"{API}/pic/pay", json={"to_id": to["me"]["id"], "amount": amount}, headers=h(p))


def kirstu():
    r = requests.get(f"{API}/kirstu")
    assert r.status_code == 200, r.text
    return r.json()


def give(p, pic):
    DB.players.update_one({"id": p["me"]["id"]}, {"$set": {"pic": int(pic * 100)}})


def seconds_ago(p, s):
    DB.players.update_one({"id": p["me"]["id"]}, {"$set": {"mine_at": (datetime.now(timezone.utc) - timedelta(seconds=s)).isoformat()}})


def today_key():
    d = datetime.now(ZoneInfo("Europe/Helsinki"))
    return f"{d.year}-{d.month:02d}-{d.day:02d}"


def test_new_player_has_an_empty_box():
    p = _join()
    b = box(p)
    assert b["pic"] == 0 and b["today"] == 0
    assert b["daily_cap"] == 500 and b["rate"] <= 1 and b["fee_percent"] == 7
    me = requests.get(f"{API}/state", headers=h(p)).json()["me"]
    assert me["pic"] == 0


def test_first_call_starts_the_clock_and_calls_in_a_row_earn_nothing_more():
    p = _join()
    assert mine(p)["pic"] == 0
    assert mine(p)["pic"] == 0  # less than 5 s later: nothing changes


def test_a_minute_of_mining_pays_one_pic():
    p = _join()
    mine(p)
    seconds_ago(p, 60)
    b = mine(p)
    assert 0.9 <= b["pic"] <= 1.1, b
    assert b["today"] == b["pic"] and b["mined_total"] == b["pic"]


def test_a_long_break_is_paid_for_90_seconds_only():
    p = _join()
    mine(p)
    seconds_ago(p, 3600)
    assert mine(p)["pic"] == pytest.approx(1.5, abs=0.05)


def test_the_daily_cap_stops_mining():
    p = _join()
    mine(p)
    DB.players.update_one({"id": p["me"]["id"]}, {"$set": {"mine_day": {"d": today_key(), "n": 50000}}})
    seconds_ago(p, 60)
    b = mine(p)
    assert b["pic"] == 0 and b["today"] == 500


def test_two_calls_at_once_are_paid_once():
    p = _join()
    mine(p)
    seconds_ago(p, 60)
    out = []
    threads = [threading.Thread(target=lambda: out.append(mine(p))) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert box(p)["pic"] == pytest.approx(1.0, abs=0.1)


def test_paying_goes_through_the_kirstu_with_7_percent():
    a, b = _join(), _join()
    give(a, 100)
    k0 = kirstu()
    r = pay(a, b, 50)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["sent"] == 50 and body["fee"] == 3.5 and body["received"] == 46.5
    assert box(a)["pic"] == 50 and box(b)["pic"] == 46.5
    k1 = kirstu()
    row = DB.pic_ledger.find_one({"kind": "pay", "from": a["me"]["id"]})  # exact; the Kirstu total also moves with other tests
    assert (row["gross"], row["fee"], row["net"]) == (5000, 350, 4650)
    assert k1["balance"] >= k0["balance"] + 3.5 - 1e-9
    assert k1["trades"] >= k0["trades"] + 1
    # my own log shows both sides
    out = requests.get(f"{API}/pic/log", headers=h(a)).json()[0]
    inn = requests.get(f"{API}/pic/log", headers=h(b)).json()[0]
    assert out == {"t": out["t"], "kind": "pay", "dir": "out", "amount": 50, "fee": 3.5}
    assert inn["dir"] == "in" and inn["amount"] == 46.5


def test_pay_rejects_bad_requests():
    a, b = _join(), _join()
    give(a, 10)
    assert pay(a, b, 11).status_code == 402
    assert pay(a, a, 1).status_code == 400
    assert pay(a, b, 0).status_code == 422
    assert pay(a, b, -5).status_code == 422
    assert requests.post(f"{API}/pic/pay", json={"to_id": "nobody", "amount": 1}, headers=h(a)).status_code == 404
    assert requests.post(f"{API}/pic/pay", json={"to_id": b["me"]["id"], "amount": 1}).status_code == 401
    assert box(a)["pic"] == 10 and box(b)["pic"] == 0


def test_two_payments_at_once_cannot_overdraw_the_box():
    a, b = _join(), _join()
    give(a, 60)
    codes = []
    threads = [threading.Thread(target=lambda: codes.append(pay(a, b, 50).status_code)) for _ in range(2)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert sorted(codes) == [200, 402]
    assert box(a)["pic"] == 10


def test_kirstu_numbers_are_never_empty_even_when_only_mining_has_happened():
    saved = DB.pic_kirstu.find_one({"_id": "kirstu"})  # put it back afterwards: this is the real Kirstu
    DB.pic_kirstu.delete_many({"_id": "kirstu"})
    try:
        p = _join()
        mine(p)
        seconds_ago(p, 60)
        mine(p)
        k = kirstu()
        assert k["minted"] > 0 and k["balance"] == 0 and k["trades"] == 0 and k["rate"] > 0
    finally:
        DB.pic_kirstu.delete_many({"_id": "kirstu"})
        if saved:
            DB.pic_kirstu.insert_one(saved)


def test_the_kirstu_is_public_and_shows_no_names():
    a, b = _join(), _join()
    give(a, 10)
    assert pay(a, b, 10).status_code == 200
    k = kirstu()
    assert k["fee_percent"] == 7 and k["balance"] >= 0.7
    assert k["recent"] and set(k["recent"][0]) == {"t", "amount", "fee"}
    assert a["me"]["name"] not in str(k) and b["me"]["name"] not in str(k)
