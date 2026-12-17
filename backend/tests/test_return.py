# Coming back: name + the same photo (its 128-bit fingerprint) that was given as the entry gift.
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
PNG = "data:image/png;base64," + "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def key():
    return uuid.uuid4().hex  # 32 hex = 128 bits


def flip(k, bits):
    """The same key with `bits` low bits flipped, like a re-saved copy of the photo."""
    return format(int(k, 16) ^ ((1 << bits) - 1), "032x")


def join(name, k):
    return requests.post(f"{API}/join", json={"name": name, "gift_img": PNG, "photo_key": k}).json()


def test_same_photo_brings_you_back():
    name, k = f"TEST_R{uuid.uuid4().hex[:6]}", key()
    me = join(name, k)
    r = requests.post(f"{API}/return", json={"name": f"  {name.upper()} ", "photo_key": flip(k, 6)})
    assert r.status_code == 200, r.text
    assert r.json()["me"]["id"] == me["me"]["id"] and r.json()["token"] == me["token"]


def test_other_photo_or_name_is_refused_and_locks_after_five():
    name, k = f"TEST_L{uuid.uuid4().hex[:6]}", key()
    join(name, k)
    assert requests.post(f"{API}/return", json={"name": name, "photo_key": flip(k, 20)}).status_code == 403
    assert requests.post(f"{API}/return", json={"name": f"TEST_X{uuid.uuid4().hex[:6]}", "photo_key": k}).status_code == 403
    for _ in range(4):
        assert requests.post(f"{API}/return", json={"name": name, "photo_key": key()}).status_code == 403
    assert requests.post(f"{API}/return", json={"name": name, "photo_key": k}).status_code == 429


def test_bad_key_is_rejected():
    assert requests.post(f"{API}/join", json={"name": f"TEST_B{uuid.uuid4().hex[:6]}", "photo_key": "x" * 32}).status_code == 422
    assert requests.post(f"{API}/return", json={"name": "TEST_B", "photo_key": "zz"}).status_code == 422


def test_stash_hides_givers_and_keys():
    s = requests.get(f"{API}/stash").json()
    assert all(set(x) == {"img"} for x in s["recent"])
