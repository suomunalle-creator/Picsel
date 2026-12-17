# A new pixel waits until a player who is already in scans its QR code (face to face), at most
# 3 new players per player per game month. Every pixel has a QR login key. Runs only against a
# server with activation on (ACTIVATION not "off") and needs the database (MONGO_URL, DB_NAME).
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]] if os.environ.get("MONGO_URL") and os.environ.get("DB_NAME") else None


def _join():
    r = requests.post(f"{API}/join", json={"name": f"TEST_A{uuid.uuid4().hex[:6]}", "photo_key": uuid.uuid4().hex})
    assert r.status_code == 200, r.text
    return r.json()


def h(p):
    return {"X-Token": p["token"]}


def state(p):
    return requests.get(f"{API}/state", headers=h(p))


def _active():
    p = _join()
    DB.players.update_one({"id": p["me"]["id"]}, {"$unset": {"pending": ""}})
    return p


def _activation_on():
    if DB is None:
        return False
    _active()
    return state(_join()).json().get("pending") is True


pytestmark = pytest.mark.skipif(not _activation_on(), reason="server activation off or no database")


def test_new_pixel_waits_and_can_do_nothing_else():
    p = _join()
    s = state(p).json()
    assert s["pending"] and s["me"]["pending"] and len(s["me"]["activate"]["code"]) >= 20
    assert requests.post(f"{API}/wall", json={"text": "hei"}, headers=h(p)).status_code == 403
    assert requests.get(f"{API}/me/key", headers=h(p)).status_code == 200
    # pending pixels are not on the board
    a = _active()
    assert p["me"]["id"] not in [x["id"] for x in state(a).json()["lobby"]]


def test_player_scans_and_lets_in():
    a, p = _active(), _join()
    code = state(p).json()["me"]["activate"]["code"]
    pv = requests.post(f"{API}/activate/preview", json={"code": code}, headers=h(a))
    assert pv.status_code == 200 and pv.json()["name"] == p["me"]["name"] and pv.json()["left"] == 3
    r = requests.post(f"{API}/activate", json={"code": code}, headers=h(a))
    assert r.status_code == 200 and r.json()["left"] == 2
    s = state(p).json()
    assert "pending" not in s and "lobby" in s
    assert requests.post(f"{API}/activate", json={"code": code}, headers=h(a)).status_code == 404
    # a waiting pixel cannot let others in
    q, w = _join(), _join()
    assert requests.post(f"{API}/activate", json={"code": state(w).json()["me"]["activate"]["code"]}, headers=h(q)).status_code == 403


def test_three_per_game_month():
    a = _active()
    for _ in range(3):
        code = state(_join()).json()["me"]["activate"]["code"]
        assert requests.post(f"{API}/activate", json={"code": code}, headers=h(a)).status_code == 200
    code = state(_join()).json()["me"]["activate"]["code"]
    assert requests.post(f"{API}/activate", json={"code": code}, headers=h(a)).status_code == 429
    assert state(a).json()["me"]["activations_left"] == 0


def test_expired_code_refused():
    a, p = _active(), _join()
    code = state(p).json()["me"]["activate"]["code"]
    DB.players.update_one({"id": p["me"]["id"]}, {"$set": {"act_expires": "2000-01-01T00:00:00.000Z"}})
    assert requests.post(f"{API}/activate", json={"code": code}, headers=h(a)).status_code == 404
    assert state(p).json()["me"]["activate"]["code"] != code  # a fresh code is shown


def test_qr_key_brings_you_back():
    p = _join()
    key = requests.get(f"{API}/me/key", headers=h(p)).json()["key"]
    r = requests.post(f"{API}/return/qr", json={"key": key})
    assert r.status_code == 200 and r.json()["token"] == p["token"]
    assert requests.post(f"{API}/return/qr", json={"key": "x" * 32}).status_code == 403
    assert requests.post(f"{API}/return/qr", json={"key": "bad key!"}).status_code == 422


def test_unactivated_pixel_removed_after_seven_days():
    p = _join()
    old = (datetime.now(timezone.utc) - timedelta(days=8)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    DB.players.update_one({"id": p["me"]["id"]}, {"$set": {"created_at": old}})
    _join()  # joining sweeps
    assert state(p).status_code == 401
