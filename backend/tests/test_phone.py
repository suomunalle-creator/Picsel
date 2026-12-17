# One pixel per phone number, ever. Runs only against a server started with SMS_PROVIDER=test
# and SMS_TEST_CODE (no SMS is sent; the code is fixed). Set SMS_TEST_CODE here too.
import os
import random
import uuid

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
CODE = os.environ.get("SMS_TEST_CODE", "")
PNG = "data:image/png;base64," + "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

pytestmark = pytest.mark.skipif(
    not CODE or not requests.get(f"{API}/join-info").json().get("phone_required"),
    reason="server not in SMS test mode",
)


def number():
    return f"040 {random.randint(1000000, 9999999)}"


def join(phone, code=CODE, **extra):
    body = {"name": f"TEST_P{uuid.uuid4().hex[:6]}", "gift_img": PNG, "photo_key": uuid.uuid4().hex, "phone": phone, "code": code}
    return requests.post(f"{API}/join", json={**body, **extra})


def test_code_needed_and_checked():
    phone = number()
    assert requests.post(f"{API}/join", json={"name": "TEST_P", "photo_key": uuid.uuid4().hex}).status_code == 422
    assert requests.post(f"{API}/phone/code", json={"phone": phone, "purpose": "join"}).status_code == 200
    assert join(phone, code="000000" if CODE != "000000" else "111111").status_code == 403
    r = join(phone)
    assert r.status_code == 200, r.text
    assert "phone" not in r.json()["me"] and "phone_key" not in r.json()["me"]


def test_one_join_per_number_ever_in_any_format():
    digits = str(random.randint(1000000, 9999999))
    assert join(f"040{digits}").status_code == 200
    r = join(f"+358 40-{digits[:3]} {digits[3:]}")
    assert r.status_code == 409, r.text
    assert join(f"0035840{digits}").status_code == 409


def test_foreign_or_bad_numbers_refused():
    assert requests.post(f"{API}/phone/code", json={"phone": "+46701234567"}).status_code == 422
    assert requests.post(f"{API}/phone/code", json={"phone": "abc"}).status_code == 422


def test_return_by_phone_and_after_deletion():
    phone = number()
    me = join(phone).json()
    assert requests.post(f"{API}/phone/code", json={"phone": phone, "purpose": "return"}).status_code == 200
    r = requests.post(f"{API}/return/phone", json={"phone": phone, "code": CODE})
    assert r.status_code == 200, r.text
    assert r.json()["me"]["id"] == me["me"]["id"]
    assert requests.post(f"{API}/return/phone", json={"phone": number(), "code": CODE}).status_code == 404


def test_return_code_answer_same_for_unknown_number():
    assert requests.post(f"{API}/phone/code", json={"phone": number(), "purpose": "return"}).json() == {"ok": True}


def test_three_codes_per_number_an_hour():
    phone = number()
    for _ in range(3):
        assert requests.post(f"{API}/phone/code", json={"phone": phone}).status_code == 200
    assert requests.post(f"{API}/phone/code", json={"phone": phone}).status_code == 429


@pytest.mark.skipif(not (os.environ.get("MONGO_URL") and os.environ.get("DB_NAME")), reason="needs the database")
def test_deleted_pixel_cannot_rejoin():
    from pymongo import MongoClient

    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    phone = number()
    me = join(phone).json()
    db.players.delete_one({"id": me["me"]["id"]})  # as after 28 days on red
    assert requests.post(f"{API}/return/phone", json={"phone": phone, "code": CODE}).status_code == 410
    assert join(phone).status_code == 409
