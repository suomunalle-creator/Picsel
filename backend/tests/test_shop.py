# The shop (server-node/shop.js): the only thing for sale is a floor in a block of flats.
# A pixel itself is never sold or created (one pixel per phone number). Needs the database
# (MONGO_URL, DB_NAME) to hand out pic. Start the server with ACTIVATION=off.
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]] if os.environ.get("MONGO_URL") and os.environ.get("DB_NAME") else None

pytestmark = pytest.mark.skipif(DB is None, reason="needs MONGO_URL and DB_NAME")


def join():
    r = requests.post(f"{API}/join", json={"name": f"TEST_S{uuid.uuid4().hex[:6]}", "photo_key": uuid.uuid4().hex})
    assert r.status_code == 200, r.text
    p = r.json()
    DB.players.update_one({"id": p["me"]["id"]}, {"$unset": {"pending": ""}})
    return {"h": {"X-Token": p["token"]}, "id": p["me"]["id"]}


def give(p, pic):
    DB.players.update_one({"id": p["id"]}, {"$set": {"pic": int(pic * 100)}})


def pic_of(p):
    return requests.get(f"{API}/box", headers=p["h"]).json()["pic"]


def me(p):
    return requests.get(f"{API}/state", headers=p["h"]).json()["me"]


def price(p, n):
    return requests.post(f"{API}/shop/price", json={"price": n}, headers=p["h"])


def buy(p, owner, n):
    return requests.post(f"{API}/shop/buy", json={"to_id": owner["id"], "price": n}, headers=p["h"])


def test_buying_a_floor_pays_the_owner_93_percent_and_the_kirstu_7():
    owner, buyer = join(), join()
    assert price(owner, 50).status_code == 200
    give(buyer, 100)
    before = requests.get(f"{API}/kirstu").json()
    r = buy(buyer, owner, 50)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["status"] == "bought" and j["floor"] == 2 and j["paid"] == 50 and j["fee"] == 3.5 and j["received"] == 46.5
    assert pic_of(buyer) == 50 and pic_of(owner) == 46.5
    assert requests.get(f"{API}/kirstu").json()["balance"] == pytest.approx(before["balance"] + 3.5)
    s = me(buyer)
    assert s["stack_on"] == owner["id"] and s["stack_owner"]["id"] == owner["id"] and s["stack_floor"] == 2
    assert me(owner)["storeys"] == 2
    # The buyer's own pixel is still theirs: same id, can still log in and pay.
    assert s["id"] == buyer["id"]


def test_the_next_floor_is_one_higher_and_the_shop_lists_the_building_while_for_sale():
    owner, b1, b2 = join(), join(), join()
    price(owner, 10)
    listed = {x["id"]: x for x in requests.get(f"{API}/shop", headers=b1["h"]).json()["places"]}
    assert listed[owner["id"]]["price"] == 10 and listed[owner["id"]]["next_floor"] == 2
    give(b1, 20), give(b2, 20)
    assert buy(b1, owner, 10).status_code == 200
    r = buy(b2, owner, 10)
    assert r.status_code == 200 and r.json()["floor"] == 3


def test_the_shop_never_shows_phone_data():
    owner = join()
    price(owner, 5)
    body = requests.get(f"{API}/shop", headers=owner["h"]).text
    assert "phone" not in body and "token" not in body and "login_key" not in body


def test_not_for_sale_wrong_price_and_too_poor_change_nothing():
    owner, buyer = join(), join()
    give(buyer, 100)
    assert buy(buyer, owner, 50).status_code == 409  # not for sale
    price(owner, 50)
    assert buy(buyer, owner, 40).status_code == 409  # price changed / wrong
    give(buyer, 10)
    assert buy(buyer, owner, 50).status_code == 402  # box too small
    assert pic_of(buyer) == 10 and pic_of(owner) == 0 and me(buyer)["stack_on"] is None


def test_price_zero_takes_it_off_sale_and_only_street_owners_can_set_one():
    owner, buyer = join(), join()
    price(owner, 5)
    assert price(owner, 0).status_code == 200
    give(buyer, 10)
    assert buy(buyer, owner, 5).status_code == 409
    assert price(owner, -1).status_code in (400, 422) and price(owner, 2_000_000).status_code in (400, 422)
    price(owner, 5)
    assert buy(buyer, owner, 5).status_code == 200
    assert price(buyer, 5).status_code == 409  # living upstairs: nothing of their own to sell


def test_owner_with_tenants_cannot_move_and_you_cannot_buy_your_own_or_twice():
    owner, buyer, other = join(), join(), join()
    price(owner, 1)
    give(buyer, 10), give(owner, 10)
    assert buy(owner, owner, 1).status_code in (404, 409)
    assert buy(buyer, owner, 1).status_code == 200
    assert buy(buyer, owner, 1).status_code == 409  # already upstairs
    price(other, 1)
    assert buy(owner, other, 1).status_code == 409  # has a tenant: cannot give up the street pixel


def test_red_light_blocks_the_sale():
    owner, buyer = join(), join()
    price(owner, 1)
    give(buyer, 10)
    DB.players.update_one({"id": owner["id"]}, {"$set": {"light": "red"}})
    assert buy(buyer, owner, 1).status_code == 403
    assert owner["id"] not in {x["id"] for x in requests.get(f"{API}/shop", headers=buyer["h"]).json()["places"]}


def test_the_shop_never_makes_or_moves_pixels():
    owner, buyer = join(), join()
    price(owner, 3)
    give(buyer, 10)
    n = DB.players.count_documents({})
    keys = DB.phone_registry.count_documents({})
    buy(buyer, owner, 3)
    assert DB.players.count_documents({}) == n and DB.phone_registry.count_documents({}) == keys
