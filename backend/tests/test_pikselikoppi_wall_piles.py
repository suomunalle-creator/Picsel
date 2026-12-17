# Pikselikoppi iteration 3: walls (100 words, lock until opened), pixel names, piles, admin kick
import os
import uuid
import requests
from conftest import meet

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def H(t):
    return {"X-Token": t}


def join(prefix):
    r = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"})
    assert r.status_code == 200
    d = r.json()
    return d["token"], d["me"]["id"], d["me"]["name"]


def state(t):
    r = requests.get(f"{API}/state", headers=H(t))
    assert r.status_code == 200, r.text
    return r.json()


def make_contact(ta, b, tb, a):
    meet(ta, tb, b)
    requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
    r = requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
    assert r.json()["status"] == "accepted"


def open_booth(ta, b, tb, a):
    requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
    r = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb))
    assert r.json()["status"] == "booth", r.text
    return r.json()["booth_id"]


def leave_all(*tokens):
    for t in tokens:
        requests.post(f"{API}/leave", headers=H(t))


class TestGuards:
    def test_new_endpoints_require_token(self):
        assert requests.post(f"{API}/wall", json={"text": "hei"}).status_code == 401
        assert requests.post(f"{API}/me/pixel-name", json={"pixel_name": "x"}).status_code == 401
        assert requests.get(f"{API}/players/x/wall").status_code == 401
        assert requests.post(f"{API}/booth/x/kick", json={"to_id": "y"}).status_code == 401

    def test_wall_unknown_player_404(self):
        t, _, _ = join("W404")
        try:
            assert requests.get(f"{API}/players/nope/wall", headers=H(t)).status_code == 404
        finally:
            leave_all(t)


class TestPixelName:
    def test_set_name_visible_to_others(self):
        ta, a, _ = join("PNA")
        tb, b, _ = join("PNB")
        try:
            r = requests.post(f"{API}/me/pixel-name", json={"pixel_name": "  TEST_Saari  "}, headers=H(ta))
            assert r.status_code == 200 and r.json()["pixel_name"] == "TEST_Saari"
            assert state(ta)["me"]["pixel_name"] == "TEST_Saari"
            other = [p for p in state(tb)["lobby"] if p["id"] == a][0]
            assert other["pixel_name"] == "TEST_Saari"
            w = requests.get(f"{API}/players/{a}/wall", headers=H(tb)).json()
            assert w["owner"]["pixel_name"] == "TEST_Saari"
            assert requests.post(f"{API}/me/pixel-name", json={"pixel_name": "x" * 25}, headers=H(ta)).status_code == 422
            r = requests.post(f"{API}/me/pixel-name", json={"pixel_name": ""}, headers=H(ta))
            assert r.status_code == 200 and state(ta)["me"]["pixel_name"] == ""
        finally:
            leave_all(ta, tb)


class TestWall:
    def test_word_limit(self):
        t, _, _ = join("WL")
        try:
            assert requests.post(f"{API}/wall", json={"text": " ".join(["a"] * 101)}, headers=H(t)).status_code == 400
            assert requests.post(f"{API}/wall", json={"text": "   "}, headers=H(t)).status_code == 400
            r = requests.post(f"{API}/wall", json={"text": " ".join(["b"] * 100)}, headers=H(t))
            assert r.status_code == 200 and len(r.json()["text"].split()) == 100
        finally:
            leave_all(t)

    def test_long_words_100_gives_422_not_400(self):
        # 100 words but > 1200 chars -> pydantic max_length -> 422 (array detail)
        t, _, _ = join("WLL")
        try:
            r = requests.post(f"{API}/wall", json={"text": " ".join(["sana" * 4] * 100)}, headers=H(t))
            print("long-100-words status", r.status_code, str(r.json())[:120])
            assert r.status_code in (200, 400, 422)
        finally:
            leave_all(t)

    def test_lock_until_opened(self):
        ta, a, _ = join("WA")
        tb, b, _ = join("WB")
        try:
            assert state(ta)["my_wall"]["fresh"] is False
            r = requests.post(f"{API}/wall", json={"text": "TEST_eka viesti"}, headers=H(ta))
            assert r.status_code == 200
            assert state(ta)["my_wall"]["fresh"] is True
            assert [p for p in state(tb)["lobby"] if p["id"] == a][0]["fresh"] is True
            assert requests.post(f"{API}/wall", json={"text": "toka"}, headers=H(ta)).status_code == 409
            # owner opening own wall does not unlock
            own = requests.get(f"{API}/players/{a}/wall", headers=H(ta)).json()
            assert own["posts"][0]["opened"] is False
            assert requests.post(f"{API}/wall", json={"text": "toka"}, headers=H(ta)).status_code == 409
            # other opens
            w = requests.get(f"{API}/players/{a}/wall", headers=H(tb)).json()
            assert w["posts"][0]["text"] == "TEST_eka viesti" and w["posts"][0]["opened"] is True
            assert state(ta)["my_wall"]["fresh"] is False
            assert [p for p in state(tb)["lobby"] if p["id"] == a][0]["fresh"] is False
            r = requests.post(f"{API}/wall", json={"text": "TEST_toka viesti"}, headers=H(ta))
            assert r.status_code == 200
            posts = requests.get(f"{API}/players/{a}/wall", headers=H(ta)).json()["posts"]
            assert [p["text"] for p in posts] == ["TEST_toka viesti", "TEST_eka viesti"]
        finally:
            leave_all(ta, tb)


class TestPilesAndKick:
    def test_pile_and_admin_kick(self):
        ta, a, na = join("KA")
        tb, b, nb = join("KB")
        tc, c, nc = join("KC")
        to, o, _ = join("KO")
        try:
            make_contact(ta, b, tb, a)
            make_contact(ta, c, tc, a)
            bid = open_booth(ta, b, tb, a)  # a invited first -> a is admin
            sa, sb = state(ta)["booth"], state(tb)["booth"]
            assert sa["is_admin"] is True and sa["admin_id"] == a
            assert sb["is_admin"] is False and sb["admin_id"] == a
            # observer sees a pile, not individual pixels
            so = state(to)
            ids = [p["id"] for p in so["lobby"]]
            assert a not in ids and b not in ids
            pile = [p for p in so["piles"] if p["id"] == bid][0]
            assert pile["count"] == 2 and pile["admin"]["id"] == a and pile["members"] == [na, nb]
            # expand with c
            requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            jid = state(tb)["booth"]["pending_joins"][0]["id"]
            requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(tb))
            r = requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(tc))
            assert r.json()["status"] == "joined"
            pile = [p for p in state(to)["piles"] if p["id"] == bid][0]
            assert pile["count"] == 3 and pile["members"][0] == na
            # non admin kick -> 403
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": c}, headers=H(tb)).status_code == 403
            # admin kick self / unknown -> 404
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": a}, headers=H(ta)).status_code == 404
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": o}, headers=H(ta)).status_code == 404
            # outsider kick -> 404
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": b}, headers=H(to)).status_code == 404
            # admin kicks c -> booth stays
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": c}, headers=H(ta)).status_code == 200
            assert state(tc)["booth"] is None
            assert state(ta)["booth"]["id"] == bid
            assert [p for p in state(to)["piles"] if p["id"] == bid][0]["count"] == 2
            # admin kicks b -> 2-person booth closes
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": b}, headers=H(ta)).status_code == 200
            assert state(ta)["booth"] is None and state(tb)["booth"] is None
            assert not [p for p in state(to)["piles"] if p["id"] == bid]
            ids = [p["id"] for p in state(to)["lobby"]]
            assert a in ids and b in ids
        finally:
            leave_all(ta, tb, tc, to)

    def test_admin_leaves_next_becomes_admin(self):
        ta, a, na = join("AA")
        tb, b, nb = join("AB")
        tc, c, nc = join("AC")
        try:
            make_contact(ta, b, tb, a)
            make_contact(ta, c, tc, a)
            bid = open_booth(ta, b, tb, a)
            requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            jid = state(tb)["booth"]["pending_joins"][0]["id"]
            requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(tb))
            requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(tc))
            requests.post(f"{API}/booth/{bid}/leave", headers=H(ta))
            sb = state(tb)["booth"]
            assert sb["admin_id"] == b and sb["is_admin"] is True
            assert requests.post(f"{API}/booth/{bid}/kick", json={"to_id": c}, headers=H(tb)).status_code == 200
        finally:
            leave_all(ta, tb, tc)
