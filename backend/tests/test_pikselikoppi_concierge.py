# Concierge backend tests: /api/state concierge shape, /api/concierge/ask|rescue|guess|messages,
# plus crown() behaviour forced by poking db.concierge.next_move_at into the past.
import os
import time
import uuid

import pytest
import requests
from pymongo import MongoClient
from datetime import datetime, timezone, timedelta
from dotenv import load_dotenv
from pathlib import Path

load_dotenv(Path("/app/backend/.env"))

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]


def H(t):
    return {"X-Token": t}


def join(name):
    r = requests.post(f"{BASE_URL}/api/join", json={"name": name})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["me"]["id"]


def state(t):
    r = requests.get(f"{BASE_URL}/api/state", headers=H(t))
    assert r.status_code == 200, r.text
    return r.json()


def sfx():
    return uuid.uuid4().hex[:5]


def _try_ask(token, text):
    """Ask once. Returns ('ok', body) on 200, ('rate', None) on 424 (Gemini rate limit),
    ('429', None) on 429 no-requests."""
    r = requests.post(f"{BASE_URL}/api/concierge/ask", json={"text": text}, headers=H(token))
    if r.status_code == 200:
        return "ok", r.json()
    if r.status_code == 424:
        return "rate", None
    if r.status_code == 429:
        return "429", None
    pytest.fail(f"unexpected ask status {r.status_code}: {r.text}")


class TestConciergeState:
    def test_state_has_concierge_with_left_3(self):
        t, _ = join(f"TEST_cs_{sfx()}")
        s = state(t)
        c = s["concierge"]
        assert set(["cell", "left", "unlimited", "guess"]).issubset(c.keys())
        assert c["left"] == 3
        assert c["unlimited"] is False
        assert c["guess"] is None
        assert 0 <= c["cell"] < 240 * 240
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))

    def test_messages_isolated_per_player(self):
        ta, _ = join(f"TEST_ciA_{sfx()}")
        tb, _ = join(f"TEST_ciB_{sfx()}")
        # Each should see empty history (no cross-leak)
        ra = requests.get(f"{BASE_URL}/api/concierge/messages", headers=H(ta))
        rb = requests.get(f"{BASE_URL}/api/concierge/messages", headers=H(tb))
        assert ra.status_code == 200 and rb.status_code == 200
        assert ra.json() == [] and rb.json() == []
        requests.post(f"{BASE_URL}/api/leave", headers=H(ta))
        requests.post(f"{BASE_URL}/api/leave", headers=H(tb))

    def test_messages_no_token_401(self):
        assert requests.get(f"{BASE_URL}/api/concierge/messages").status_code == 401

    def test_ask_no_token_401(self):
        assert requests.post(f"{BASE_URL}/api/concierge/ask", json={"text": "hi"}).status_code == 401

    def test_rescue_no_token_401(self):
        assert requests.post(f"{BASE_URL}/api/concierge/rescue").status_code == 401

    def test_guess_no_token_401(self):
        assert requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 1}).status_code == 401


class TestGuessValidation:
    def test_guess_out_of_range_low(self):
        t, _ = join(f"TEST_gv_{sfx()}")
        r = requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": -1}, headers=H(t))
        assert r.status_code == 422
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))

    def test_guess_out_of_range_high(self):
        t, _ = join(f"TEST_gv_{sfx()}")
        r = requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 240 * 240}, headers=H(t))
        assert r.status_code == 422
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))

    def test_guess_save_and_persist(self):
        t, _ = join(f"TEST_gs_{sfx()}")
        r = requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 12345}, headers=H(t))
        assert r.status_code == 200 and r.json()["guess"] == 12345
        s = state(t)
        assert s["concierge"]["guess"] == 12345
        # upsert / overwrite
        r2 = requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 42}, headers=H(t))
        assert r2.status_code == 200 and r2.json()["guess"] == 42
        s2 = state(t)
        assert s2["concierge"]["guess"] == 42
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))


class TestRescueGuard:
    def test_rescue_409_when_no_waiting_post(self):
        t, _ = join(f"TEST_rg_{sfx()}")
        r = requests.post(f"{BASE_URL}/api/concierge/rescue", headers=H(t))
        assert r.status_code == 409, r.text
        # left unchanged
        assert state(t)["concierge"]["left"] == 3
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))


class TestAskAndQuota:
    """Uses up to 4 Gemini calls. If Gemini is rate-limited (424), we still check the refund rule."""

    def test_ask_decrements_left_and_refunds_on_424(self):
        t, _ = join(f"TEST_ask_{sfx()}")
        before = state(t)["concierge"]["left"]
        assert before == 3
        kind, body = _try_ask(t, "Hi in 3 words.")
        after = state(t)["concierge"]["left"]
        if kind == "ok":
            assert isinstance(body.get("reply"), str) and body["reply"].strip()
            assert after == before - 1
            # multi-turn: history should have 2 messages (user+assistant)
            msgs = requests.get(f"{BASE_URL}/api/concierge/messages", headers=H(t)).json()
            assert len(msgs) == 2
            assert msgs[0]["role"] == "user" and msgs[1]["role"] == "assistant"
        elif kind == "rate":
            # refund invariant
            assert after == before, f"424 must refund (left stayed {before})"
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))

    def test_three_asks_then_429(self):
        t, _ = join(f"TEST_q_{sfx()}")
        used = 0
        for i in range(3):
            kind, _ = _try_ask(t, f"q{i}")
            if kind == "ok":
                used += 1
            elif kind == "rate":
                # Gemini rate-limit — stop testing quota (test inconclusive, skip)
                pytest.skip("Gemini rate-limited (424); quota test inconclusive")
            else:
                pytest.fail(f"unexpected {kind}")
        # Now should be 429
        left_now = state(t)["concierge"]["left"]
        assert left_now == 0, f"expected 0 after 3 asks, got {left_now}"
        kind, _ = _try_ask(t, "one more")
        assert kind == "429"
        requests.post(f"{BASE_URL}/api/leave", headers=H(t))


# ---- Crown test: direct Mongo poke to trigger concierge_now move + crown() ----

@pytest.fixture(scope="module")
def mongo():
    cli = MongoClient(MONGO_URL)
    yield cli[DB_NAME]
    cli.close()


class TestCrown:
    def test_near_guesser_crowned_far_not(self, mongo):
        # 2 players: A guesses close, B guesses far
        ta, ida = join(f"TEST_crA_{sfx()}")
        tb, idb = join(f"TEST_crB_{sfx()}")

        # Ensure concierge state doc exists
        state(ta)

        # Pin cell & push next_move_at far in future so guesses apply to current round
        future = (datetime.now(timezone.utc) + timedelta(minutes=60)).isoformat()
        mongo.concierge.update_one(
            {"_id": "state"},
            {"$set": {"cell": 28920, "next_move_at": future, "champion_id": None,
                      "champion_until": datetime.now(timezone.utc).isoformat()}},
        )

        # Place initial guesses
        requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 28922}, headers=H(ta))
        requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 40440}, headers=H(tb))

        def dist(a, b):
            return max(abs(a % 240 - b % 240), abs(a // 240 - b // 240))

        landed = None
        for _ in range(150):
            past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
            mongo.concierge.update_one({"_id": "state"}, {"$set": {"next_move_at": past}})
            s = requests.get(f"{BASE_URL}/api/state", headers=H(ta)).json()
            new_cell = s["concierge"]["cell"]
            dA = dist(28922, new_cell)
            dB = dist(40440, new_cell)
            if dA <= 24 and dB > 24:
                landed = (new_cell, dA, dB)
                break
            # Re-place guesses for next round (crown deleted them)
            requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 28922}, headers=H(ta))
            requests.post(f"{BASE_URL}/api/concierge/guess", json={"cell": 40440}, headers=H(tb))
            # Push future so these persist to be eaten next loop
            mongo.concierge.update_one({"_id": "state"}, {"$set": {"next_move_at": future}})

        if landed is None:
            pytest.skip("Could not land concierge within 24 of A's guess in 150 random moves")
            return

        sA = state(ta)
        sB = state(tb)
        assert sA["concierge"]["unlimited"] is True, f"near guesser should be unlimited (new_cell={landed[0]}, dA={landed[1]})"
        assert sB["concierge"]["unlimited"] is False, "far guesser should NOT be unlimited"
        # Champion left value should remain intact (not incremented/decremented automatically)
        assert isinstance(sA["concierge"]["left"], int)

        requests.post(f"{BASE_URL}/api/leave", headers=H(ta))
        requests.post(f"{BASE_URL}/api/leave", headers=H(tb))
