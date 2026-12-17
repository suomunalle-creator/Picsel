# The pixel's name is the theme of the pile that grows on it.
import os
import uuid

import requests
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def H(t):
    return {"X-Token": t}


def join(prefix, theme=""):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}", "pixel_name": theme}).json()
    return d["token"], d["me"]["id"], d["me"]


def state(t):
    return requests.get(f"{API}/state", headers=H(t)).json()


def contact_and_booth(ta, a, tb, b):
    meet(ta, tb, b)
    requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    r = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb)).json()
    return r["booth_id"]


def test_join_sets_pixel_theme():
    _, _, me = join("TJ", "  Salsa   ja shakki ")
    assert me["pixel_name"] == "Salsa ja shakki"


def test_pile_theme_is_founders_pixel_name_and_stays():
    ta, a, _ = join("TA", "Aamukahvit")
    tb, b, _ = join("TB", "Salsa")
    tc, c, _ = join("TC")
    td, _, _ = join("TD")
    try:
        bid = contact_and_booth(ta, a, tb, b)
        requests.post(f"{API}/booth/{bid}/theme", json={"theme": "Aamukahvit"}, headers=H(ta))  # starts the wait
        assert state(ta)["booth"]["theme"] == "Aamukahvit"
        piles = {p["id"]: p for p in state(td)["piles"]}
        assert piles[bid]["theme"] == "Aamukahvit"
        meet(ta, tc, c)
        requests.post(f"{API}/contacts/request", json={"to_id": c}, headers=H(ta))
        requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tc))
        requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
        jid = state(tb)["booth"]["pending_joins"][0]["id"]
        requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(tb))
        requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(tc))
        requests.post(f"{API}/booth/{bid}/leave", headers=H(ta))  # boss leaves, Salsa becomes boss
        sb = state(tb)["booth"]
        assert sb["is_admin"] and sb["theme"] == "Aamukahvit"  # the theme stays with the pile
        # The new boss may rename it right away.
        assert requests.post(f"{API}/booth/{bid}/theme", json={"theme": "Salsailta"}, headers=H(tb)).status_code == 200
    finally:
        for t in (ta, tb, tc, td):
            requests.post(f"{API}/leave", headers=H(t))


def test_boss_renames_theme_once_a_month():
    ta, a, _ = join("TR", "Vanha")
    tb, b, _ = join("TS")
    try:
        bid = contact_and_booth(ta, a, tb, b)
        assert requests.post(f"{API}/booth/{bid}/theme", json={"theme": "Uusi"}, headers=H(tb)).status_code == 403
        r = requests.post(f"{API}/booth/{bid}/theme", json={"theme": "Uusi"}, headers=H(ta))
        assert r.status_code == 200 and state(tb)["booth"]["theme"] == "Uusi"
        assert state(ta)["booth"]["theme_next"]
        assert requests.post(f"{API}/booth/{bid}/theme", json={"theme": "Kolmas"}, headers=H(ta)).status_code == 429
    finally:
        for t in (ta, tb):
            requests.post(f"{API}/leave", headers=H(t))
