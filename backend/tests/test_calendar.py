# Public calendar entries for real-world events in the concierge's moon calendar.
import os
import uuid
from datetime import datetime, timedelta, timezone

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def join(prefix):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"}).json()
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def at(days=0, hours=0):
    return (datetime.now(timezone.utc) + timedelta(days=days, hours=hours)).isoformat()


def test_event_is_public_filed_on_game_day_and_only_owner_deletes():
    ta, a = join("CLA")
    tb, _ = join("CLB")
    r = requests.post(f"{API}/calendar", json={"text": "Keikka", "at": at(days=3), "place": "Tavastia"}, headers=H(ta))
    assert r.status_code == 200
    d = r.json()
    rows = requests.get(f"{API}/calendar", params={"year": d["year"], "month": d["month"]}, headers=H(tb)).json()
    row = next(x for x in rows if x["id"] == d["id"])
    assert row["text"] == "Keikka" and row["place"] == "Tavastia" and row["player_id"] == a and row["mine"] is False
    assert row["day"] == d["day"] and row["at"]
    assert requests.delete(f"{API}/calendar/{d['id']}", headers=H(tb)).status_code == 404
    assert requests.delete(f"{API}/calendar/{d['id']}", headers=H(ta)).status_code == 200


def test_past_and_invalid_rejected():
    t, _ = join("CLP")
    assert requests.post(f"{API}/calendar", json={"text": "x", "at": at(hours=-5)}, headers=H(t)).status_code == 400
    assert requests.post(f"{API}/calendar", json={"text": "x", "at": at(days=400)}, headers=H(t)).status_code == 400
    assert requests.post(f"{API}/calendar", json={"text": "x" * 101, "at": at(days=1)}, headers=H(t)).status_code == 422
    assert requests.post(f"{API}/calendar", json={"text": "x", "at": "ei aika"}, headers=H(t)).status_code == 422
