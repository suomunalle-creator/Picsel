# Pikselikoppi group expansion tests: propose / vote / respond / hang-up in groups / auth guards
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
    return d["token"], d["me"]["id"]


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


class TestAuthGuards:
    def test_new_endpoints_require_token(self):
        assert requests.post(f"{API}/booth/x/propose", json={"to_id": "y"}).status_code == 401
        assert requests.post(f"{API}/booth/joins/x/vote", json={"accept": True}).status_code == 401
        assert requests.post(f"{API}/booth/joins/x/respond", json={"accept": True}).status_code == 401
        assert requests.get(f"{API}/booth/x/messages").status_code == 401
        assert requests.post(f"{API}/booth/x/leave").status_code == 401


class TestGroupExpansion:
    def test_full_group_flow(self):
        ta, a = join("GA")
        tb, b = join("GB")
        tc, c = join("GC")
        td, d = join("GD")  # outsider, not contact
        try:
            make_contact(ta, b, tb, a)
            make_contact(ta, c, tc, a)
            bid = open_booth(ta, b, tb, a)
            sa = state(ta)
            assert sa["booth"]["id"] == bid
            # addable: only A's contacts in lobby -> C, not D
            addable = [p["id"] for p in sa["booth"]["addable"]]
            assert c in addable and d not in addable
            # B has no contacts in lobby
            assert c not in [p["id"] for p in state(tb)["booth"]["addable"]]
            # non-contact propose -> 403
            r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": d}, headers=H(ta))
            assert r.status_code == 403
            # B proposing C (not B's contact) -> 403
            r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(tb))
            assert r.status_code == 403
            # outsider proposing to booth -> 404
            r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(td))
            assert r.status_code == 404
            # A proposes C
            r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            assert r.status_code == 200 and r.json()["status"] == "pending"
            # duplicate -> 409
            r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            assert r.status_code == 409
            pj = state(tb)["booth"]["pending_joins"]
            assert len(pj) == 1 and pj[0]["invitee"]["id"] == c and pj[0]["i_approved"] is False
            assert pj[0]["needed"] == 3 and pj[0]["have"] == 1
            jid = pj[0]["id"]
            # C sees group invite
            gi = state(tc)["group_invites"]
            assert [g["id"] for g in gi] == [jid]
            # outsider vote -> 404
            assert requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(td)).status_code == 404
            # C cannot vote as member (not in booth) -> 404
            assert requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(tc)).status_code == 404
            # D cannot respond as invitee
            assert requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(td)).status_code == 404
            # C accepts first -> still pending (B hasn't approved)
            r = requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": True}, headers=H(tc))
            assert r.json()["status"] == "pending"
            sc = state(tc)
            assert sc["booth"] is None and sc["group_invites"][0]["accepted"] is True
            # B approves -> joined
            r = requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(tb))
            assert r.json()["status"] == "joined"
            sa, sb, sc = state(ta), state(tb), state(tc)
            assert sa["booth"]["id"] == sb["booth"]["id"] == sc["booth"]["id"] == bid
            seats = {sa["booth"]["seat"], sb["booth"]["seat"], sc["booth"]["seat"]}
            assert len(seats) == 3
            assert sorted(m["id"] for m in sc["booth"]["members"]) == sorted([a, b])
            # C reads messages, D still cannot
            requests.post(f"{API}/booth/{bid}/messages", json={"text": "TEST_group"}, headers=H(ta))
            assert "TEST_group" in [m["text"] for m in requests.get(f"{API}/booth/{bid}/messages", headers=H(tc)).json()]
            assert requests.get(f"{API}/booth/{bid}/messages", headers=H(td)).status_code == 404
            # 3-person: C leaves -> A,B stay
            assert requests.post(f"{API}/booth/{bid}/leave", headers=H(tc)).status_code == 200
            assert state(tc)["booth"] is None
            sa = state(ta)
            assert sa["booth"]["id"] == bid and [m["id"] for m in sa["booth"]["members"]] == [b]
            # 2-person: B leaves -> booth closed for both
            assert requests.post(f"{API}/booth/{bid}/leave", headers=H(tb)).status_code == 200
            assert state(ta)["booth"] is None and state(tb)["booth"] is None
        finally:
            leave_all(ta, tb, tc, td)

    def test_reject_paths(self):
        ta, a = join("RA")
        tb, b = join("RB")
        tc, c = join("RC")
        try:
            make_contact(ta, b, tb, a)
            make_contact(ta, c, tc, a)
            bid = open_booth(ta, b, tb, a)
            # member rejects
            requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            jid = state(tb)["booth"]["pending_joins"][0]["id"]
            r = requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": False}, headers=H(tb))
            assert r.json()["status"] == "declined"
            assert state(ta)["booth"]["pending_joins"] == []
            assert state(tc)["group_invites"] == []
            # invitee rejects
            r = requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            assert r.status_code == 200
            jid = state(tc)["group_invites"][0]["id"]
            requests.post(f"{API}/booth/joins/{jid}/vote", json={"accept": True}, headers=H(tb))
            r = requests.post(f"{API}/booth/joins/{jid}/respond", json={"accept": False}, headers=H(tc))
            assert r.json()["status"] == "declined"
            assert state(tc)["booth"] is None
            assert len(state(ta)["booth"]["members"]) == 1
            # proposer hangs up -> pending join expires
            requests.post(f"{API}/booth/{bid}/propose", json={"to_id": c}, headers=H(ta))
            requests.post(f"{API}/booth/{bid}/leave", headers=H(ta))
            assert state(tc)["group_invites"] == []
            assert state(tb)["booth"] is None
        finally:
            leave_all(ta, tb, tc)
