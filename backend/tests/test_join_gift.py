# Joining: gender choice and the entry gift (one photo for the concierge's store).
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
PNG = "data:image/png;base64," + "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def name():
    return f"TEST_G{uuid.uuid4().hex[:6]}"


def test_join_with_gender_and_gift_fills_the_store():
    before = requests.get(f"{API}/stash").json()["count"]
    n = name()
    r = requests.post(f"{API}/join", json={"name": n, "gender": "nainen", "gift_img": PNG})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["me"]["gender"] == "nainen"
    room = requests.get(f"{API}/room", headers={"X-Token": d["token"]}).json()
    assert room["my_figure"] == "mekko"
    s = requests.get(f"{API}/stash").json()
    assert s["count"] >= before + 1  # other tests may add gifts at the same time
    assert s["recent"][0] == {"img": PNG}


def test_join_rejects_bad_gender_and_bad_gift():
    assert requests.post(f"{API}/join", json={"name": name(), "gender": "robotti"}).status_code == 422
    assert requests.post(f"{API}/join", json={"name": name(), "gift_img": "data:text/html;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}).status_code == 422


def test_join_without_extras_still_works():
    r = requests.post(f"{API}/join", json={"name": name()})
    assert r.status_code == 200 and r.json()["me"]["gender"] == ""
