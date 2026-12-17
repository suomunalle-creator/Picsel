# Blocks of flats: moving on top of someone's pixel gives up your own street-level pixel, and the
# bottom owner must accept. The building's storeys = 1 + everyone living above.
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"


def join(p):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{p}{uuid.uuid4().hex[:4]}"}).json()
    return {"X-Token": d["token"]}, d["me"]["id"]


def state(h):
    return requests.get(f"{API}/state", headers=h).json()


def test_move_up_needs_owner_and_gives_up_street_pixel():
    ho, o = join("OWN")
    hm, m = join("MOV")
    hn, n = join("NXT")
    r = requests.post(f"{API}/stack/ask", json={"to_id": o}, headers=hm)
    assert r.status_code == 200 and r.json()["status"] == "pending"
    # Nothing changes before the owner answers.
    assert state(hm)["me"]["stack_on"] is None
    reqs = state(ho)["stack_requests"]
    assert [q["from"]["id"] for q in reqs] == [m]
    # Only the owner can answer.
    assert requests.post(f"{API}/stack/{reqs[0]['id']}/respond", json={"accept": True}, headers=hn).status_code == 404
    r = requests.post(f"{API}/stack/{reqs[0]['id']}/respond", json={"accept": True}, headers=ho)
    assert r.status_code == 200 and r.json()["floor"] == 2
    sm = state(hm)["me"]
    assert sm["stack_on"] == o and sm["stack_owner"]["id"] == o and sm["storeys"] == 2 and sm["stack_floor"] == 2
    assert state(ho)["me"]["storeys"] == 2
    # Others see the mover as living upstairs and the owner's building as two storeys.
    lob = {p["id"]: p for p in state(hn)["lobby"]}
    assert lob[m]["stack_on"] == o and lob[o]["storeys"] == 2
    # Moving again is refused; asking someone living upstairs goes to the bottom owner.
    assert requests.post(f"{API}/stack/ask", json={"to_id": n}, headers=hm).status_code == 409
    r = requests.post(f"{API}/stack/ask", json={"to_id": m}, headers=hn)
    assert r.json()["owner"]["id"] == o
    # An owner with people upstairs can't move on top of anyone.
    assert requests.post(f"{API}/stack/ask", json={"to_id": n}, headers=ho).status_code == 409


def test_decline_keeps_street_pixel():
    ho, o = join("OWD")
    hm, m = join("MVD")
    requests.post(f"{API}/stack/ask", json={"to_id": o}, headers=hm)
    rid = state(ho)["stack_requests"][0]["id"]
    assert requests.post(f"{API}/stack/{rid}/respond", json={"accept": False}, headers=ho).json()["status"] == "declined"
    assert state(hm)["me"]["stack_on"] is None and state(ho)["me"]["storeys"] == 1
