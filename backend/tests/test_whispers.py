# Kuiskaukset: whispers written at the writer's pixel, read around any square, writer shown.
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
GRID = 240


def join(prefix):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"}).json()
    return d["token"], d["me"]["id"]


def H(t):
    return {"X-Token": t}


def fnv(s):
    h = 2166136261
    for ch in s:
        h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
    return h % (GRID * GRID)


def test_whisper_shows_writer_and_own_square():
    ta, a = join("WA")
    tb, _ = join("WB")
    text = f"kuuleeko kukaan {uuid.uuid4().hex[:6]}"
    w = requests.post(f"{API}/whispers", json={"text": text}, headers=H(ta)).json()
    assert w["mine"] and w["dist"] == 0
    feed = requests.get(f"{API}/whispers", params={"cell": fnv(a)}, headers=H(tb)).json()
    assert feed["center"] == fnv(a)
    hit = [x for x in feed["whispers"] if x["text"] == text]
    assert hit and not hit[0]["mine"] and hit[0]["far"] == "täällä"
    assert hit[0]["author"]["id"] == a and hit[0]["author"]["name"].startswith("TEST_WA")
    assert hit[0]["cell"] == fnv(a) and hit[0]["author"]["light"] == "green"
    mine = requests.get(f"{API}/whispers", headers=H(ta)).json()
    assert mine["home"] == fnv(a) and mine["center"] == fnv(a)


def test_too_long_whisper_rejected():
    t, _ = join("WL")
    r = requests.post(f"{API}/whispers", json={"text": "x" * 141}, headers=H(t))
    assert r.status_code == 422


def test_radius_grows_until_feed_has_life():
    t, _ = join("WR")
    feed = requests.get(f"{API}/whispers", params={"cell": 0}, headers=H(t)).json()
    assert feed["radius"] >= 24
    if len(feed["whispers"]) < 10:
        assert feed["radius"] == GRID  # grew all the way out


def test_thanks_and_hide_only_for_self():
    ta, a = join("WT")
    tb, _ = join("WU")
    tc, _ = join("WV")
    w = requests.post(f"{API}/whispers", json={"text": "kiitos testi"}, headers=H(ta)).json()
    assert requests.post(f"{API}/whispers/{w['id']}/thanks", headers=H(ta)).status_code == 400
    requests.post(f"{API}/whispers/{w['id']}/thanks", headers=H(tb))
    requests.post(f"{API}/whispers/{w['id']}/thanks", headers=H(tb))  # once per player
    th = requests.get(f"{API}/whispers/{w['id']}", headers=H(tb)).json()
    assert th["thanks"] == 1 and th["thanked"]
    requests.post(f"{API}/whispers/{w['id']}/hide", headers=H(tb))
    ids_b = [x["id"] for x in requests.get(f"{API}/whispers", params={"cell": fnv(a)}, headers=H(tb)).json()["whispers"]]
    ids_c = [x["id"] for x in requests.get(f"{API}/whispers", params={"cell": fnv(a)}, headers=H(tc)).json()["whispers"]]
    assert w["id"] not in ids_b and w["id"] in ids_c
    st = requests.get(f"{API}/state", headers=H(ta)).json()["me"]
    assert st["picsels"] == 0  # thanks give no picsels


def test_replies_show_writers():
    ta, _ = join("WX")
    tb, _ = join("WY")
    tc, _ = join("WZ")
    w = requests.post(f"{API}/whispers", json={"text": "ketju"}, headers=H(ta)).json()
    requests.post(f"{API}/whispers/{w['id']}/replies", json={"text": "eka"}, headers=H(tb))
    requests.post(f"{API}/whispers/{w['id']}/replies", json={"text": "toka"}, headers=H(tc))
    requests.post(f"{API}/whispers/{w['id']}/replies", json={"text": "vastaus"}, headers=H(ta))
    requests.post(f"{API}/whispers/{w['id']}/replies", json={"text": "taas"}, headers=H(tb))
    th = requests.get(f"{API}/whispers/{w['id']}", headers=H(tc)).json()
    assert [r["author"]["name"][:7] for r in th["replies"]] == ["TEST_WY", "TEST_WZ", "TEST_WX", "TEST_WY"]
    assert [r["op"] for r in th["replies"]] == [False, False, True, False]
    assert [r["mine"] for r in th["replies"]] == [False, True, False, False]


def test_own_hide_deletes():
    ta, _ = join("WD")
    w = requests.post(f"{API}/whispers", json={"text": "pois"}, headers=H(ta)).json()
    requests.post(f"{API}/whispers/{w['id']}/hide", headers=H(ta))
    assert requests.get(f"{API}/whispers/{w['id']}", headers=H(ta)).status_code == 404
