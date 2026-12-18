# The price of joining a pile, in pic: the bottom card sets it, the joiner pays it through the Kirstu
# (7 % stays there), the rest goes to the bottom card. Needs MONGO_URL and DB_NAME (moves balances).
import os
import uuid

import pytest
import requests
from conftest import meet
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]] if os.environ.get("MONGO_URL") and os.environ.get("DB_NAME") else None

pytestmark = pytest.mark.skipif(DB is None, reason="needs MONGO_URL and DB_NAME")


def H(t):
    return {"X-Token": t}


def join(prefix):
    r = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"})
    assert r.status_code == 200, r.text
    d = r.json()
    DB.players.update_one({"id": d["me"]["id"]}, {"$unset": {"pending": ""}})
    return d["token"], d["me"]["id"]


def state(t):
    r = requests.get(f"{API}/state", headers=H(t))
    assert r.status_code == 200, r.text
    return r.json()


def pic_of(pid):
    return (DB.players.find_one({"id": pid}).get("pic") or 0) / 100


def give(pid, pic):
    DB.players.update_one({"id": pid}, {"$set": {"pic": int(pic * 100)}})


def kirstu_balance():
    return requests.get(f"{API}/kirstu").json()["balance"]


def contacts(ta, a, tb, b):
    meet(ta, tb, b)
    requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    r = requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    assert r.json()["status"] == "accepted", r.text


def pile():
    """Three players who are all contacts, two of them in a pile. Returns (boss, other, newcomer, booth id)."""
    ta, a = join("PA")
    tb, b = join("PB")
    tc, c = join("PC")
    contacts(ta, a, tb, b)
    contacts(ta, a, tc, c)
    contacts(tb, b, tc, c)
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    r = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb))
    assert r.json()["status"] == "booth", r.text
    bid = r.json()["booth_id"]
    boss, other = ((ta, a), (tb, b)) if state(ta)["booth"]["is_admin"] else ((tb, b), (ta, a))
    return boss, other, (tc, c), bid


def set_price(bid, token, price):
    return requests.post(f"{API}/booth/{bid}/price", json={"price": price}, headers=H(token))


def propose_and_approve(bid, boss, other, newcomer):
    r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": newcomer[1]}, headers=H(boss[0]))
    assert r.status_code == 200, r.text
    jid = [g["id"] for g in state(newcomer[0])["group_invites"]][0]
    return jid


def test_only_the_bottom_card_sets_the_price_and_it_is_bounded():
    boss, other, _, bid = pile()
    assert set_price(bid, other[0], 5).status_code == 403
    assert set_price(bid, boss[0], -1).status_code == 422
    assert set_price(bid, boss[0], 100001).status_code == 422
    assert requests.post(f"{API}/booth/{bid}/price", json={"price": 5}).status_code == 401
    assert set_price(bid, boss[0], 10).status_code == 200
    assert state(boss[0])["booth"]["join_price"] == 10


def test_joining_costs_the_price_and_the_kirstu_keeps_7_percent():
    boss, other, newcomer, bid = pile()
    assert set_price(bid, boss[0], 10).status_code == 200
    jid = propose_and_approve(bid, boss, other, newcomer)
    assert state(newcomer[0])["group_invites"][0]["price"] == 10
    # not enough pic: the answer is refused and nothing moves
    r = requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(newcomer[0]))
    assert r.status_code == 402, r.text
    give(newcomer[1], 15)
    k0, boss0 = kirstu_balance(), pic_of(boss[1])
    assert requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(newcomer[0])).status_code == 200
    r = requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(other[0]))
    assert r.json()["status"] == "joined", r.text
    assert len(state(boss[0])["booth"]["members"]) == 2  # the others: the second card and the newcomer
    assert pic_of(newcomer[1]) == 5
    assert pic_of(boss[1]) == pytest.approx(boss0 + 9.3)
    row = DB.pic_ledger.find_one({"kind": "join", "from": newcomer[1]})  # exact; the Kirstu total moves with other tests
    assert (row["gross"], row["fee"], row["net"], row["to"]) == (1000, 70, 930, boss[1])
    assert kirstu_balance() >= k0 + 0.7 - 1e-9
    log = requests.get(f"{API}/pic/log", headers=H(newcomer[0])).json()[0]
    assert log["kind"] == "join" and log["dir"] == "out" and log["amount"] == 10


def test_a_proposal_keeps_the_price_it_was_made_at():
    boss, other, newcomer, bid = pile()
    assert set_price(bid, boss[0], 10).status_code == 200
    jid = propose_and_approve(bid, boss, other, newcomer)
    assert set_price(bid, boss[0], 50).status_code == 200  # raised after the proposal
    give(newcomer[1], 10)
    requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(newcomer[0]))
    r = requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(other[0]))
    assert r.json()["status"] == "joined", r.text
    assert pic_of(newcomer[1]) == 0


def test_nobody_joins_without_paying_if_the_pic_are_gone_by_the_end():
    boss, other, newcomer, bid = pile()
    assert set_price(bid, boss[0], 10).status_code == 200
    jid = propose_and_approve(bid, boss, other, newcomer)
    give(newcomer[1], 10)
    assert requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(newcomer[0])).status_code == 200
    give(newcomer[1], 0)  # spent in between
    r = requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(other[0]))
    assert r.json()["status"] == "unpaid", r.text
    assert len(state(boss[0])["booth"]["members"]) == 1  # still only the second card
    assert DB.players.find_one({"id": newcomer[1]}).get("booth_id") is None
    assert DB.booth_joins.find_one({"id": jid})["status"] == "expired"


def test_a_free_pile_is_still_free():
    boss, other, newcomer, bid = pile()
    jid = propose_and_approve(bid, boss, other, newcomer)
    assert state(newcomer[0])["group_invites"][0]["price"] == 0
    requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(newcomer[0]))
    r = requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(other[0]))
    assert r.json()["status"] == "joined"
