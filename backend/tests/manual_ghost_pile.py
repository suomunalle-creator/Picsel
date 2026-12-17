# Manual check (not collected by pytest): does a booth whose members vanished (no leave) stay as a ghost pile?
import os
import time
import requests

API = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/") + "/api"


def j(n):
    d = requests.post(f"{API}/join", json={"name": n}).json()
    return d["token"], d["me"]["id"]


ta, a = j("TEST_GhostA")
tb, b = j("TEST_GhostB")
H = lambda t: {"X-Token": t}
requests.post(f"{API}/contacts/request", json={"to_id": b}, headers=H(ta))
requests.post(f"{API}/contacts/request", json={"to_id": a}, headers=H(tb))
requests.post(f"{API}/booth/invite", json={"to_id": b}, headers=H(ta))
bid = requests.post(f"{API}/booth/invite", json={"to_id": a}, headers=H(tb)).json()["booth_id"]
time.sleep(75)
to, o = j("TEST_GhostO")
piles = requests.get(f"{API}/state", headers=H(to)).json()["piles"]
print("ghost pile present after 75s:", any(p["id"] == bid for p in piles))
for t in (ta, tb, to):
    requests.post(f"{API}/leave", headers=H(t))
