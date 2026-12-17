import os

import pytest
from pymongo import MongoClient

# The suite joins more guests than the 30 joins/hour per-IP limit allows. When the test run
# can reach the backend's database (MONGO_URL + DB_NAME set), reset the join counters
# before each test so the whole suite can run in one go.
_DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]] if os.environ.get("MONGO_URL") and os.environ.get("DB_NAME") else None


@pytest.fixture(autouse=True)
def _reset_join_rate_limit():
    if _DB is not None:
        _DB.rate_limits.delete_many({"_id": {"$regex": "^(join|return|sms|sms_phone):"}})
    yield


def meet(t_from, t_to, to_id):
    """Getting to know someone happens side by side: put both stick figures on neighbouring
    tiles of the target's room before a contact request, both with a face."""
    import requests
    api = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") + "/api"
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    for t in (t_from, t_to):  # both need a face (camera shot) before getting to know anyone
        requests.post(f"{api}/me/face", json={"img": png}, headers={"X-Token": t})
    for t, x in ((t_to, 3), (t_from, 4)):
        r = requests.post(f"{api}/room/walk", json={"x": x, "z": 3, "owner": to_id}, headers={"X-Token": t})
        assert r.status_code == 200, r.text
