import base64
# Pixel room: photographed things as pixel art on the floor of your own pixel.
import os
import uuid

import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
PNG = "data:image/png;base64," + "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def join(prefix):
    d = requests.post(f"{API}/join", json={"name": f"TEST_{prefix}{uuid.uuid4().hex[:4]}"}).json()
    return d["token"]


def H(t):
    return {"X-Token": t}


def new_day(token):
    """One new thing a game day: tests that add several things start a new day in between."""
    import pytest
    from conftest import _DB
    if _DB is None:
        pytest.skip("needs MONGO_URL + DB_NAME to start a new game day")
    _DB.players.update_one({"token": token}, {"$unset": {"room_added_day": ""}})


def post_item(json, headers):
    new_day(headers["X-Token"])
    return requests.post(f"{API}/room/items", json=json, headers=headers)


def test_room_add_move_delete_and_private():
    ta, tb = join("RA"), join("RB")
    empty = requests.get(f"{API}/room", headers=H(ta)).json()
    assert empty["items"] == [] and empty["tiles"] == 8
    it = post_item(json={"img": PNG, "x": 2, "z": 3}, headers=H(ta)).json()
    assert it["x"] == 2 and it["z"] == 3 and it["img"] == f"/api/img/item/{it['id']}"
    # The picture is its own cacheable file, byte for byte the PNG that was sent.
    pic = requests.get(f"{BASE_URL}{it['img']}", headers=H(ta))
    assert pic.status_code == 200 and pic.headers["content-type"].startswith("image/png")
    assert "immutable" in pic.headers["cache-control"]
    # Nobody else sees it while A is not at home.
    assert requests.get(f"{BASE_URL}{it['img']}", headers=H(tb)).status_code == 404
    assert pic.content == base64.b64decode(PNG.split(",", 1)[1])
    assert "img" not in requests.get(f"{API}/room", headers=H(ta)).json()["items"][0] or \
        requests.get(f"{API}/room", headers=H(ta)).json()["items"][0]["img"].startswith("/api/img/item/")
    # One thing per tile.
    r = post_item(json={"img": PNG, "x": 2, "z": 3}, headers=H(ta))
    assert r.status_code == 409
    other = post_item(json={"img": PNG, "x": 0, "z": 0, "size": "maxi"}, headers=H(ta)).json()
    assert it["size"] == "midi" and other["size"] == "maxi"
    assert requests.post(f"{API}/room/items/{it['id']}/move", json={"x": 0, "z": 0}, headers=H(ta)).status_code == 409
    moved = requests.post(f"{API}/room/items/{it['id']}/move", json={"x": 7, "z": 7}, headers=H(ta)).json()
    assert moved["x"] == 7 and moved["z"] == 7
    # Someone else's room is their own: B sees nothing and can't touch A's things.
    assert requests.get(f"{API}/room", headers=H(tb)).json()["items"] == []
    assert requests.delete(f"{API}/room/items/{it['id']}", headers=H(tb)).status_code == 404
    assert requests.delete(f"{API}/room/items/{other['id']}", headers=H(ta)).json() == {"ok": True}
    mine = requests.get(f"{API}/room", headers=H(ta)).json()["items"]
    assert [(i["id"], i["x"], i["z"]) for i in mine] == [(it["id"], 7, 7)]


def test_room_rejects_bad_images_and_tiles():
    t = join("RC")
    assert post_item(json={"img": "data:text/html;base64,PHNjcmlwdD4=xxxxxxxxxxxxxxxx", "x": 1, "z": 1},
                         headers=H(t)).status_code == 422
    assert post_item(json={"img": PNG, "x": 8, "z": 0}, headers=H(t)).status_code == 422
    assert post_item(json={"img": PNG, "x": 1, "z": 1, "size": "jumbo"},
                         headers=H(t)).status_code == 422
    assert post_item(json={"img": PNG + "A" * 40000, "x": 1, "z": 1}, headers=H(t)).status_code in (413, 422)
    assert requests.get(f"{API}/room").status_code == 401


def test_room_walk_and_visit():
    ta, tb = join("walkA"), join("walkB")
    me_a = requests.get(f"{API}/state", headers=H(ta)).json()["me"]
    me_b = requests.get(f"{API}/state", headers=H(tb)).json()["me"]
    # Walking in your own room shows you there as a stick figure.
    r = requests.post(f"{API}/room/walk", json={"x": 5, "z": 5}, headers=H(ta))
    assert r.status_code == 200
    assert [(p["id"], p["x"], p["z"]) for p in r.json()["people"]] == [(me_a["id"], 5, 5)]
    own = requests.get(f"{API}/room", headers=H(ta)).json()
    assert own["mine"] is True and own["owner"]["id"] == me_a["id"]
    # B visits A: sees A's room, both figures, and cannot change A's things.
    post_item(json={"img": PNG, "x": 1, "z": 1}, headers=H(ta))
    r = requests.post(f"{API}/room/walk", json={"owner": me_a["id"], "x": 6, "z": 7}, headers=H(tb))
    assert r.status_code == 200 and {p["id"] for p in r.json()["people"]} == {me_a["id"], me_b["id"]}
    seen = requests.get(f"{API}/room", params={"owner": me_a["id"]}, headers=H(tb)).json()
    assert seen["mine"] is False and seen["owner"]["name"] == me_a["name"] and len(seen["items"]) == 1
    assert requests.delete(f"{API}/room/items/{seen['items'][0]['id']}", headers=H(tb)).status_code == 404
    # You are in one room at a time: B going home leaves A's room.
    requests.post(f"{API}/room/walk", json={"x": 0, "z": 0}, headers=H(tb))
    assert [p["id"] for p in requests.get(f"{API}/room", headers=H(ta)).json()["people"]] == [me_a["id"]]
    # Leaving removes the figure.
    requests.post(f"{API}/room/leave", headers=H(ta))
    assert requests.get(f"{API}/room", headers=H(ta)).json()["people"] == []
    # A red pixel cannot be visited.
    requests.post(f"{API}/me/light", json={"light": "red"}, headers=H(ta))
    assert requests.get(f"{API}/room", params={"owner": me_a["id"]}, headers=H(tb)).status_code == 403
    assert requests.post(f"{API}/room/walk", json={"owner": me_a["id"], "x": 1, "z": 2}, headers=H(tb)).status_code == 403
    assert requests.get(f"{API}/room", params={"owner": "nope"}, headers=H(tb)).status_code == 404


def test_room_one_new_thing_a_day_walls_and_stacking():
    t = join("day")
    assert requests.get(f"{API}/room", headers=H(t)).json()["can_add"] is True
    base = post_item(json={"img": PNG, "x": 4, "z": 4, "size": "midi"}, headers=H(t)).json()
    # The day's thing is used: the next one comes tomorrow (moving is always free).
    assert requests.get(f"{API}/room", headers=H(t)).json()["can_add"] is False
    r = requests.post(f"{API}/room/items", json={"img": PNG, "x": 5, "z": 5}, headers=H(t))
    assert r.status_code == 429
    assert requests.post(f"{API}/room/items/{base['id']}/move", json={"x": 4, "z": 5}, headers=H(t)).status_code == 200
    requests.post(f"{API}/room/items/{base['id']}/move", json={"x": 4, "z": 4}, headers=H(t))
    # Walls and stacking are open to everyone.
    w = post_item(json={"img": PNG, "place": "wall_x", "x": 5, "z": 3, "y": 4, "size": "mini"}, headers=H(t))
    assert w.status_code == 200 and (w.json()["place"], w.json()["x"], w.json()["z"], w.json()["y"]) == ("wall_x", 0, 3, 4)
    assert post_item(json={"img": PNG, "place": "wall_x", "x": 0, "z": 3, "y": 4}, headers=H(t)).status_code == 409
    assert post_item(json={"img": PNG, "place": "wall_z", "x": 2, "z": 0, "y": 1, "size": "maxi"},
                     headers=H(t)).status_code == 422
    top = post_item(json={"img": PNG, "on": base["id"], "size": "mini"}, headers=H(t))
    assert top.status_code == 200 and (top.json()["on"], top.json()["x"], top.json()["z"]) == (base["id"], 4, 4)
    assert post_item(json={"img": PNG, "on": base["id"], "size": "mini"}, headers=H(t)).status_code == 409
    assert post_item(json={"img": PNG, "on": top.json()["id"], "size": "mini"}, headers=H(t)).status_code == 404
    # Moving the base carries what stands on it; deleting it drops the thing to the floor.
    assert requests.post(f"{API}/room/items/{base['id']}/move", json={"x": 7, "z": 6}, headers=H(t)).status_code == 200
    items = {i["id"]: i for i in requests.get(f"{API}/room", headers=H(t)).json()["items"]}
    assert (items[top.json()["id"]]["x"], items[top.json()["id"]]["z"]) == (7, 6)
    requests.delete(f"{API}/room/items/{base['id']}", headers=H(t))
    items = {i["id"]: i for i in requests.get(f"{API}/room", headers=H(t)).json()["items"]}
    assert items[top.json()["id"]]["on"] is None and items[top.json()["id"]]["place"] == "floor"


def test_room_figure_choice():
    t = join("fig")
    assert requests.get(f"{API}/room", headers=H(t)).json()["my_figure"] == "tikku"
    assert requests.post(f"{API}/room/figure", json={"figure": "robotti"}, headers=H(t)).status_code == 422
    assert requests.post(f"{API}/room/figure", json={"figure": "mekko"}, headers=H(t)).json()["figure"] == "mekko"
    people = requests.post(f"{API}/room/walk", json={"x": 2, "z": 2}, headers=H(t)).json()["people"]
    assert people[0]["figure"] == "mekko"
    assert requests.get(f"{API}/room", headers=H(t)).json()["my_figure"] == "mekko"
