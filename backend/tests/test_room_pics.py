# Room pictures live in the owner's phone: the server holds them only while the owner is at home
# (lent by the phone), drops them when the owner leaves, and hands old server-kept pictures over
# to the phone.
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def join(p):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{p}{uuid.uuid4().hex[:4]}"}).json()
    return {"X-Token": d["token"]}, d["me"]["id"]


def mine(h):
    return {i["id"]: i for i in requests.get(f"{API}/room", headers=h).json()["items"]}


def test_pictures_are_lent_only_while_home():
    ho, o = join("LEND")
    it = requests.post(f"{API}/room/items", json={"img": PNG, "x": 2, "z": 2}, headers=ho).json()
    assert mine(ho)[it["id"]]["pic"] is True
    # Leaving drops the picture from the server; only the phone has it now.
    requests.post(f"{API}/room/leave", headers=ho)
    assert mine(ho)[it["id"]]["pic"] is False
    assert requests.get(f"{BASE_URL}{it['img']}", headers=ho).status_code == 404
    # Home again, the phone lends it back.
    requests.post(f"{API}/room/walk", json={"x": 4, "z": 4}, headers=ho)
    assert requests.post(f"{API}/room/pics", json={"id": it["id"], "img": PNG}, headers=ho).status_code == 200
    assert mine(ho)[it["id"]]["pic"] is True
    assert requests.get(f"{BASE_URL}{it['img']}", headers=ho).status_code == 200
    # Nobody can lend pictures for someone else's things.
    hx, _ = join("LENDX")
    assert requests.post(f"{API}/room/pics", json={"id": it["id"], "img": PNG}, headers=hx).status_code == 404


@pytest.mark.skipif(not (os.environ.get("MONGO_URL") and os.environ.get("DB_NAME")), reason="needs the database")
def test_old_server_picture_moves_to_phone():
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    ho, o = join("OLD")
    it = requests.post(f"{API}/room/items", json={"img": PNG, "x": 1, "z": 1}, headers=ho).json()
    # An item from before: the picture kept in the item itself.
    db.room_items.update_one({"id": it["id"]}, {"$set": {"img": PNG}})
    db.room_pics.delete_one({"id": it["id"]})
    assert mine(ho)[it["id"]]["legacy"] is True
    assert requests.post(f"{API}/room/items/{it['id']}/local", headers=ho).status_code == 200
    flags = mine(ho)[it["id"]]
    assert flags["legacy"] is False and flags["pic"] is True
    assert "img" not in db.room_items.find_one({"id": it["id"]})
