# Picselit: points from meeting people.
import os
import uuid

import requests
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def join(prefix):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"}).json()
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def me(t):
    return requests.get(f"{API}/state", headers=H(t)).json()["me"]


def test_new_player_has_zero_and_goal():
    t, _ = join("PX0")
    m = requests.get(f"{API}/state", headers=H(t)).json()["me"]
    assert me(t)["picsels"] == 0
    assert m["floor_at"] == 240 * 240


def test_contact_booth_and_wall_award_picsels():
    ta, a = join("PXA")
    tb, b = join("PXB")
    requests.post(f"{API}/wall", json={"text": "hei kaikki"}, headers=H(ta))
    requests.get(f"{API}/players/{a}/wall", headers=H(tb))
    requests.get(f"{API}/players/{a}/wall", headers=H(tb))  # second open gives nothing
    assert me(ta)["picsels"] == 1 and me(tb)["picsels"] == 1
    meet(ta, tb, b)
    requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))  # no double award
    assert me(ta)["picsels"] == 4 and me(tb)["picsels"] == 4
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb))
    assert me(ta)["picsels"] == 9 and me(tb)["picsels"] == 9
