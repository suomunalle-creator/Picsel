# The concierge's square opens for everyone as one big hall (24 x 24 tiles) with the concierge
# standing on the four middle tiles.
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def join():
    d = requests.post(f"{API}/join", json={"name": f"TEST_HALL{uuid.uuid4().hex[:4]}"}).json()
    return {"X-Token": d["token"]}, d["me"]["id"]


def test_hall_is_big_open_and_shared():
    ha, a = join()
    hb, b = join()
    r = requests.get(f"{API}/room", params={"owner": "concierge"}, headers=ha)
    assert r.status_code == 200
    d = r.json()
    assert d["tiles"] == 24 and d["items"] == [] and d["mine"] is False and d["owner"]["name"] == "Concierge"
    # Far tiles of the big hall are walkable; the concierge's own middle tiles are not.
    assert requests.post(f"{API}/room/walk", json={"x": 21, "z": 21, "owner": "concierge"}, headers=ha).status_code == 200
    assert requests.post(f"{API}/room/walk", json={"x": 12, "z": 11, "owner": "concierge"}, headers=hb).status_code == 409
    assert requests.post(f"{API}/room/walk", json={"x": 20, "z": 21, "owner": "concierge"}, headers=hb).status_code == 200
    people = requests.get(f"{API}/room", params={"owner": "concierge"}, headers=ha).json()["people"]
    assert {p["id"] for p in people} >= {a, b}


def test_own_room_stays_small():
    ha, a = join()
    assert requests.post(f"{API}/room/walk", json={"x": 9, "z": 1}, headers=ha).status_code == 422
