# Nobody goes into someone's room without them, and a room's pictures show only while its owner
# is at home.
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def join(p):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{p}{uuid.uuid4().hex[:4]}"}).json()
    return {"X-Token": d["token"]}, d["me"]["id"]


def test_visit_only_when_owner_home():
    ho, o = join("HOME")
    hv, v = join("VIS")
    it = requests.post(f"{API}/room/items", json={"img": PNG, "x": 1, "z": 5}, headers=ho).json()
    # Owner away: no entry, no pictures.
    r = requests.get(f"{API}/room", params={"owner": o}, headers=hv)
    assert r.status_code == 403 and "kotona" in r.json()["detail"]
    assert requests.post(f"{API}/room/walk", json={"x": 3, "z": 3, "owner": o}, headers=hv).status_code == 403
    assert requests.get(f"{BASE_URL}{it['img']}", headers=hv).status_code == 404
    # Owner comes home: the visitor may come in and see the room's pictures.
    assert requests.post(f"{API}/room/walk", json={"x": 4, "z": 4}, headers=ho).status_code == 200
    assert requests.get(f"{API}/room", params={"owner": o}, headers=hv).status_code == 200
    assert requests.post(f"{API}/room/walk", json={"x": 3, "z": 3, "owner": o}, headers=hv).status_code == 200
    assert requests.get(f"{BASE_URL}{it['img']}", headers=hv).status_code == 200
    # Owner leaves: the room closes to the visitor again.
    requests.post(f"{API}/room/leave", headers=ho)
    assert requests.get(f"{API}/room", params={"owner": o}, headers=hv).status_code == 403
