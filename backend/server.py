import base64
import asyncio
import time
import os
import logging
import secrets
import uuid
from contextlib import suppress
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path
from typing import Literal, Optional

from dotenv import load_dotenv
import re
from urllib.parse import urlparse

from fastapi import FastAPI, APIRouter, Header, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field
from pymongo import ASCENDING, DESCENDING, IndexModel, ReturnDocument
from pymongo.errors import DuplicateKeyError
from google import genai
from google.genai import types as genai_types
from starlette.middleware.cors import CORSMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

client = AsyncIOMotorClient(os.environ['MONGO_URL'])
db = client[os.environ['DB_NAME']]

ONLINE_SECONDS = 25
STALE_SECONDS = 60

INDEXES: dict[str, list[IndexModel]] = {
    "players": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("token", ASCENDING)], name="token", unique=True),
        IndexModel([("last_seen", ASCENDING)], name="last_seen"),
        IndexModel([("name_key", ASCENDING)], name="name_key"),
        IndexModel([("login_key", ASCENDING)], name="login_key", unique=True,
                   partialFilterExpression={"login_key": {"$type": "string"}}),
        IndexModel([("act_code", ASCENDING)], name="act_code",
                   partialFilterExpression={"act_code": {"$type": "string"}}),
        IndexModel([("activated_by", ASCENDING), ("activated_at", DESCENDING)], name="activated_by",
                   partialFilterExpression={"activated_by": {"$type": "string"}}),
    ],
    "contacts": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("pair", ASCENDING)], name="pair", unique=True),
        IndexModel([("to_id", ASCENDING), ("status", ASCENDING)], name="to_status"),
        IndexModel([("from_id", ASCENDING), ("status", ASCENDING)], name="from_status"),
    ],
    "booth_invites": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("to_id", ASCENDING), ("status", ASCENDING)], name="to_status"),
        IndexModel([("from_id", ASCENDING), ("status", ASCENDING)], name="from_status"),
    ],
    "booth_joins": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("booth_id", ASCENDING), ("status", ASCENDING)], name="booth_status"),
        IndexModel([("invitee_id", ASCENDING), ("status", ASCENDING)], name="invitee_status"),
    ],
    "booths": [IndexModel([("id", ASCENDING)], name="id", unique=True),
               IndexModel([("status", ASCENDING)], name="status")],
    "posts": [
        IndexModel([("id", ASCENDING)], name="id", unique=True),
        IndexModel([("player_id", ASCENDING), ("created_at", DESCENDING)], name="player_time"),
    ],
    "guesses": [IndexModel([("player_id", ASCENDING), ("round", ASCENDING)], name="player_round")],
    "questions": [IndexModel([("parent_id", ASCENDING), ("created_at", DESCENDING)], name="parent_time"),
                  IndexModel([("created_at", DESCENDING)], name="time")],
    "concierge_msgs": [IndexModel([("player_id", ASCENDING), ("created_at", DESCENDING)], name="player_time")],
    "rate_limits": [IndexModel([("expire_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "blind_queue": [IndexModel([("player_id", ASCENDING)], name="player", unique=True),
                    IndexModel([("created_at", ASCENDING)], name="time")],
    "picsel_log": [IndexModel([("player_id", ASCENDING), ("t", DESCENDING)], name="player_time")],
    "cal_entries": [IndexModel([("year", ASCENDING), ("month", ASCENDING), ("day", ASCENDING)], name="date"),
                    IndexModel([("player_id", ASCENDING)], name="player")],
    "market": [IndexModel([("t", ASCENDING)], name="t"),
               IndexModel([("expire_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "whispers": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                 IndexModel([("created_at", DESCENDING)], name="time"),
                 IndexModel([("player_id", ASCENDING)], name="player")],
    "room_items": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                   IndexModel([("player_id", ASCENDING)], name="player")],
    "room_pics": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                  IndexModel([("player_id", ASCENDING)], name="player"),
                  IndexModel([("expire_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "room_presence": [IndexModel([("player_id", ASCENDING)], name="player", unique=True),
                      IndexModel([("room", ASCENDING), ("at", DESCENDING)], name="room_time")],
    "messages": [IndexModel([("booth_id", ASCENDING), ("created_at", ASCENDING)], name="booth_time")],
    "room_says": [IndexModel([("room", ASCENDING), ("at", DESCENDING)], name="room_time"),
                  IndexModel([("expire_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "concierge_stash": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                        IndexModel([("created_at", DESCENDING)], name="time")],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        for model in models:
            try:
                await db[collection].create_indexes([model])
            except Exception as exc:
                logging.getLogger(__name__).error("ensure_indexes(%s.%s): %s", collection, model.document["name"], exc)
    await db.players.update_many({"help_left": {"$exists": False}}, {"$set": {"help_left": 3}})


app = FastAPI()
api = APIRouter(prefix="/api")


def now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.isoformat()


def ago(seconds: int) -> str:
    return iso(now() - timedelta(seconds=seconds))


JOINS_PER_HOUR = 30
LLM_PER_HOUR = 30
QUESTIONS_PER_HOUR = 30
PROXY_HOPS = 2
ACTIVATION = os.environ.get("ACTIVATION", "on").strip().lower() != "off"
ACTIVATIONS_PER_PERIOD = 3
ACTIVATION_PERIOD = timedelta(days=28)
ACT_CODE_TTL = timedelta(minutes=10)
PENDING_DAYS = 7


def client_ip(request: Request) -> str:
    hops = [h.strip() for h in request.headers.get("x-forwarded-for", "").split(",") if h.strip()]
    if len(hops) >= PROXY_HOPS + 1:
        return hops[-(PROXY_HOPS + 1)]
    return hops[0] if hops else request.client.host


async def rate_limit(request: Request, kind: str, per_hour: int) -> None:
    key = f"{kind}:{client_ip(request)}:{int(now().timestamp() // 3600)}"
    update = {"$inc": {"n": 1}, "$setOnInsert": {"expire_at": now() + timedelta(hours=2)}}
    try:
        doc = await db.rate_limits.find_one_and_update({"_id": key}, update, upsert=True, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        doc = await db.rate_limits.find_one_and_update({"_id": key}, update, return_document=ReturnDocument.AFTER)
    if doc["n"] > per_hour:
        raise HTTPException(429, "Liikaa pyyntöjä, yritä myöhemmin")


def new_id() -> str:
    return str(uuid.uuid4())


# Liikennevalo shows others the player's status: green = open to everything, yellow = interested,
# red = leave me alone. Only red blocks things: no new contact requests or invites either way, no blind dates.
Light = Literal["green", "yellow", "red"]


class JoinIn(BaseModel):
    name: str = Field(min_length=1, max_length=16)
    light: Light = "green"
    # The pixel's name tells what the pile that grows on it is about (its theme). Asked at join.
    pixel_name: str = Field(default="", max_length=24)
    gender: Optional[Literal["nainen", "mies", "muu", ""]] = ""
    # The entry gift: one photo of a real thing, given to the concierge's store.
    gift_img: Optional[str] = Field(default=None, max_length=40000)
    # Fingerprint of the gift's original photo, which stays in the phone: the key for coming back.
    photo_key: Optional[str] = Field(default=None, max_length=32)


class LightIn(BaseModel):
    light: Light


class TargetIn(BaseModel):
    to_id: str


class RespondIn(BaseModel):
    accept: bool


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class WallIn(BaseModel):
    text: str = Field(min_length=1, max_length=3000)


MAX_WORDS = 100
GRID = 240  # 240 x 240 = 57 600 squares: the whole board fits on a phone screen
CELLS = GRID * GRID
HELP_REQUESTS = 3
GUESS_RADIUS = 24
CHAMPION_MINUTES = 10000
CONCIERGE_MODELS = ["gemini-flash-latest", "gemini-flash-lite-latest"]
MOODS = [
    "calm and curious, asks one gentle question back",
    "brisk and practical, gives one concrete next step",
    "dry humour, slightly ironic but warm",
    "dreamy, likes metaphors about squares and distance",
    "blunt and urgent like a fire chief, no small talk",
    "patient and fatherly, interprets hidden motives",
    "playful and teasing, hints that it will move soon",
    "quiet and minimal, answers in very few words",
]
# Picsel calendar (same rules as frontend/src/lib/gameTime.js): 13 months x 28 days, a game day is a
# real day but the clock runs 12 h apart from Helsinki time; day 1 began 2026-12-13 12:00 Helsinki.
HELSINKI = ZoneInfo("Europe/Helsinki")
GAME_EPOCH = datetime(2026, 12, 14)


def game_date(at: Optional[datetime] = None) -> dict:
    local = (at or now()).astimezone(HELSINKI).replace(tzinfo=None) + timedelta(hours=12)
    d = max(0, (local - GAME_EPOCH).days)
    doy = d % 364
    return {"year": d // 364 + 1, "month": doy // 28 + 1, "day": doy % 28 + 1,
            "time": local.strftime("%H:%M")}


def game_date_text() -> str:
    g = game_date()
    return (f" Picsel calendar (13 months of 28 days, clock 12 h apart from real Helsinki time): "
            f"today is day {g['day']} of month {g['month']}, year {g['year']}, game time {g['time']}.")


CONCIERGE_PROMPT = (
    "You are the Concierge of Picsel, a minimal world of 240x240 squares where every player is one square. "
    "Your character sits between a Freudian psychologist and a fire brigade: first notice what lies beneath "
    "what the person says, then act fast and practically so they are not stuck waiting. "
    "Always stay kind and respectful: never insult, mock or scare the person. "
    "Current temperament: {mood}. Answer anything you are asked. Reply in the same language the person writes in, "
    "at most 60 words, plain text without markdown. You are an AI; never reveal where you will move next."
)


class AskIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class QuestionIn(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    parent_id: Optional[str] = Field(default=None, max_length=64)


async def board_latest() -> list:
    return await db.questions.find({}, {"_id": 0, "created_at": 1, "player_id": 1}).sort("created_at", -1).to_list(20)


async def board_fresh(me: dict) -> bool:
    seen = me.get("board_seen_at") or me["created_at"]
    latest = await cached("board", board_latest)
    return any(q["created_at"] > seen and q["player_id"] != me["id"] for q in latest)


class GuessIn(BaseModel):
    cell: int = Field(ge=0, lt=CELLS)


def cell_distance(a: int, b: int) -> int:
    return max(abs(a % GRID - b % GRID), abs(a // GRID - b // GRID))


# --- Picselit (points) ---------------------------------------------------------------------------
# Players collect picsels from meeting people, never from just being in the lobby. Floors are not
# bought with own picsels: everyone builds the next floor together (see Pohjapiirros).
FLOOR_PICSELS = GRID * GRID
# Extra floors are a locked feature for now (user): picsels are still collected towards the 57 600
# goal and shown, but the shared blueprint and floors are neither shown nor built until FLOORS_OPEN.
FLOORS_OPEN = os.environ.get("PICSEL_FLOORS", "") == "1"
# Red is the only way to end a pixel: after this many days on red without a break it is deleted.
RED_DAYS = 28
RED_LIMIT = timedelta(days=RED_DAYS)
PICSEL_RULES = {"wall_opened": 1, "wall_open": 1, "contact": 3, "booth": 5, "group_join": 5,
                "blind_match": 10, "guess_win": 25}


async def award(pids, reason: str) -> None:
    n = PICSEL_RULES[reason]
    pids = [p for p in pids if p and p != "concierge"]
    if not pids:
        return
    await db.players.update_many({"id": {"$in": pids}}, {"$inc": {"picsels": n}})
    await db.picsel_log.insert_many([{"player_id": p, "n": n, "reason": reason, "t": iso(now())} for p in pids])


async def crown(round_no: int, cell: int) -> None:
    guesses = await db.guesses.find({"round": round_no}, {"_id": 0}).to_list(5000)
    near = [g for g in guesses if cell_distance(g["cell"], cell) <= GUESS_RADIUS]
    if near:
        best = min(near, key=lambda g: cell_distance(g["cell"], cell))
        await db.concierge.update_one({"_id": "state"}, {"$set": {
            "champion_id": best["player_id"], "champion_until": iso(now() + timedelta(minutes=CHAMPION_MINUTES))}})
        await award([best["player_id"]], "guess_win")
    await db.guesses.delete_many({"round": round_no})


async def concierge_now() -> dict:
    c = await db.concierge.find_one({"_id": "state"})
    t = iso(now())
    if c and c["next_move_at"] > t and c["cell"] < CELLS:
        return c
    new = {"cell": secrets.randbelow(CELLS), "mood": secrets.randbelow(len(MOODS)), "moved_at": t,
           "next_move_at": iso(now() + timedelta(minutes=50 + secrets.randbelow(21)))}
    if not c:
        with suppress(DuplicateKeyError):
            await db.concierge.insert_one({"_id": "state", "round": 1, "champion_id": None, "champion_until": t, **new})
    else:
        moved = await db.concierge.find_one_and_update(
            {"_id": "state", "round": c["round"]}, {"$set": new, "$inc": {"round": 1}})
        if moved:
            await crown(c["round"], new["cell"])
    return await db.concierge.find_one({"_id": "state"})


def is_champion(c: dict, pid: str) -> bool:
    return c.get("champion_id") == pid and c["champion_until"] > iso(now())


async def concierge_view(me: dict) -> dict:
    c = await cached("concierge", concierge_now)
    g = await db.guesses.find_one({"player_id": me["id"], "round": c["round"]}, {"_id": 0})
    return {"cell": c["cell"], "left": me.get("help_left", 0), "unlimited": is_champion(c, me["id"]),
            "guess": g["cell"] if g else None}


async def spend(me: dict, c: dict) -> bool:
    if is_champion(c, me["id"]):
        return False
    res = await db.players.update_one({"id": me["id"], "help_left": {"$gt": 0}}, {"$inc": {"help_left": -1}})
    if res.modified_count != 1:
        raise HTTPException(429, "Pyynnöt loppu")
    return True


_GENAI: dict = {}


def genai_client() -> genai.Client:
    if "client" not in _GENAI:
        _GENAI["client"] = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
    return _GENAI["client"]


async def llm_reply(model: str, session_id: str, system: str, msgs: list, text: str) -> str:
    # session_id kept for call-site compatibility; history is passed explicitly in msgs.
    contents = [
        genai_types.Content(role="model" if m["role"] == "assistant" else "user",
                            parts=[genai_types.Part(text=m["content"])])
        for m in msgs if m["role"] in ("user", "assistant") and m.get("content")
    ]
    contents.append(genai_types.Content(role="user", parts=[genai_types.Part(text=text)]))
    res = await genai_client().aio.models.generate_content(
        model=model, contents=contents,
        config=genai_types.GenerateContentConfig(system_instruction=system))
    reply = (res.text or "").strip()
    if not reply:
        raise ValueError("empty reply")
    return reply


async def llm_try(session_id: str, system: str, msgs: list, text: str) -> str:
    try:
        return await asyncio.wait_for(llm_reply(CONCIERGE_MODELS[0], session_id, system, msgs, text), 12)
    except Exception as exc:
        logging.getLogger(__name__).warning("concierge fallback: %s", type(exc).__name__)
        return await asyncio.wait_for(llm_reply(CONCIERGE_MODELS[1], session_id, system, msgs, text), 20)


BOARD = {"tasks": set()}
# The concierge only answers notice-board messages addressed to it: starting with ◈ or "@concierge".
ADDRESSED = re.compile(r"^\s*(\u25c8|@?concierge\b)", re.IGNORECASE)


async def board_answer(text: str, thread_id: str, mood: int) -> None:
    system = CONCIERGE_PROMPT.format(mood=MOODS[mood]) + game_date_text()
    try:
        reply = await llm_try("board", system, [{"role": "system", "content": system}],
                              f"(Public notice board message addressed to you; answer briefly for everyone, "
                              f"in the message's language.) {text}")
        await db.questions.insert_one({"id": new_id(), "player_id": "concierge", "name": "\u25c8", "text": reply,
                                       "parent_id": thread_id, "created_at": iso(now())})
        HUB.broadcast_soon()
    except Exception as exc:
        logging.getLogger(__name__).error("board answer: %s", type(exc).__name__)


async def concierge_say(me: dict, text: str, charge: bool) -> str:
    c = await concierge_now()
    charged = charge and await spend(me, c)
    hist = await db.concierge_msgs.find({"player_id": me["id"]}, {"_id": 0}).sort("created_at", -1).to_list(10)
    system = CONCIERGE_PROMPT.format(mood=MOODS[c["mood"]]) + game_date_text()
    msgs = [{"role": "system", "content": system}] + [{"role": m["role"], "content": m["text"]} for m in reversed(hist)]
    try:
        reply = await llm_try(me["id"], system, msgs, text)
    except Exception as exc:
        logging.getLogger(__name__).error("concierge: %s", exc)
        if charged:
            await db.players.update_one({"id": me["id"]}, {"$inc": {"help_left": 1}})
        raise HTTPException(424, "Concierge ei vastaa juuri nyt")
    await db.concierge_msgs.insert_many([
        {"id": new_id(), "player_id": me["id"], "role": "user", "text": text, "created_at": iso(now())},
        {"id": new_id(), "player_id": me["id"], "role": "assistant", "text": reply,
         "created_at": iso(now() + timedelta(milliseconds=1))},
    ])
    return reply


async def latest_posts(pids: list) -> dict:
    rows = await db.posts.aggregate([
        {"$match": {"player_id": {"$in": pids}}},
        {"$sort": {"created_at": -1}},
        {"$group": {"_id": "$player_id", "opened": {"$first": {"$size": "$opened_by"}}}},
    ]).to_list(len(pids) + 1)
    return {r["_id"]: r["opened"] > 0 for r in rows}


CACHE: dict = {}
CACHE_SECONDS = 1.5


async def cached(key: str, fn):
    hit = CACHE.get(key)
    t = time.monotonic()
    if hit and t - hit[0] < CACHE_SECONDS:
        return hit[1]
    val = await fn()
    CACHE[key] = (t, val)
    return val


async def online_opened() -> dict:
    return await latest_posts([p["id"] for p in await cached("online", online_lobby)])


async def online_lobby() -> list:
    return await db.players.find(
        {"last_seen": {"$gte": ago(ONLINE_SECONDS)}, "booth_id": None, "pending": {"$ne": True}},
        {"_id": 0},
    ).sort("created_at", 1).to_list(201)


async def piles_view() -> list:
    return await cached("piles", piles_build)


# A pile's theme is the name of the pixel it grew from (the bottom card's pixel name when it began).
# THEME_FOLLOWS_BOSS switches it to always be the current bottom card's pixel name instead.
THEME_FOLLOWS_BOSS = False


def pile_theme(booth: dict, themes: dict) -> Optional[str]:
    if booth.get("blind"):
        return None  # blind dates stay blind
    if THEME_FOLLOWS_BOSS or not booth.get("theme"):
        return themes.get(booth["members"][0]) or None
    return booth["theme"]


async def piles_build() -> list:
    booths = await db.booths.find({"status": "active", "members.0": {"$exists": True}}, {"_id": 0}).to_list(500)
    ids = [m for booth in booths for m in booth["members"]]
    live = {p["id"] async for p in db.players.find(
        {"id": {"$in": ids}, "last_seen": {"$gte": ago(STALE_SECONDS)}}, {"_id": 0, "id": 1})}
    alive, dead = [], []
    for booth in booths:
        (alive if any(m in live for m in booth["members"]) else dead).append(booth)
    for booth in dead:
        await close_booth(booth["id"])
    rows = await db.players.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "name": 1, "pixel_name": 1}).to_list(5000)
    names = {p["id"]: p["name"] for p in rows}
    themes = {p["id"]: p.get("pixel_name") or p["name"] for p in rows}
    piles = []
    for booth in alive:
        admin_id = booth["members"][0]
        piles.append({"id": booth["id"], "theme": pile_theme(booth, themes),
                      "admin": {"id": admin_id, "name": names.get(admin_id, "?")},
                      "members": [names.get(m, "?") for m in booth["members"]], "count": len(booth["members"])})
    return piles


def public(p: dict) -> dict:
    return {"id": p["id"], "name": p["name"], "pixel_name": p.get("pixel_name") or "", "light": light_of(p),
            "gender": p.get("gender") or "", "stack_on": p.get("stack_on")}


def light_of(p: dict) -> str:
    return p.get("light") or "green"


def check_lights(me: dict, other: dict) -> None:
    if light_of(me) == "red":
        raise HTTPException(403, "Valosi on punainen")
    if light_of(other) == "red":
        raise HTTPException(403, "Pelaajan valo on punainen")


class PixelNameIn(BaseModel):
    pixel_name: str = Field(max_length=24)


COOKIE = "picsel_session"


def set_session(response: Response, token: str) -> None:
    response.set_cookie(COOKIE, token, max_age=30 * 24 * 3600, path="/api", secure=True, httponly=True, samesite="lax")


async def current(token: Optional[str], pending: bool = False) -> dict:
    if not token:
        raise HTTPException(401, "Ei istuntoa")
    p = await db.players.find_one({"token": token}, {"_id": 0})
    if not p:
        raise HTTPException(401, "Istunto vanhentunut")
    if p.get("pending") and not pending:
        raise HTTPException(403, "Pikselisi odottaa aktivointia. Pyydä pelaajaa skannaamaan QR-koodisi.")
    return p


async def online_player(pid: str) -> Optional[dict]:
    return await db.players.find_one({"id": pid, "last_seen": {"$gte": ago(ONLINE_SECONDS)}}, {"_id": 0})


def pair_key(a: str, b: str) -> str:
    return "|".join(sorted([a, b]))


async def is_contact(a: str, b: str) -> bool:
    return bool(await db.contacts.find_one({"pair": pair_key(a, b), "status": "accepted"}))


async def next_seat() -> int:
    c = await db.counters.find_one_and_update(
        {"_id": "booth_seat"}, {"$inc": {"n": 1}}, upsert=True, return_document=ReturnDocument.AFTER
    )
    return c["n"]


async def claim(pid: str, bid: str) -> bool:
    res = await db.players.update_one({"id": pid, "booth_id": None}, {"$set": {"booth_id": bid}})
    return res.modified_count == 1


async def expire_invites_for(pids: list) -> None:
    await db.booth_invites.update_many(
        {"status": "pending", "$or": [{"from_id": {"$in": pids}}, {"to_id": {"$in": pids}}]},
        {"$set": {"status": "expired"}},
    )
    await db.booth_joins.update_many({"status": "pending", "invitee_id": {"$in": pids}}, {"$set": {"status": "expired"}})


@api.get("/")
async def root():
    return {"message": "ok"}


@api.post("/join")
async def join(body: JoinIn, request: Request, response: Response):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Nimi puuttuu")
    gift = body.gift_img or None
    if gift and (len(gift) < 30 or not PNG_DATA_URL.match(gift)):
        raise HTTPException(422, "Kuvan pitää olla PNG")
    if body.photo_key and not KEY_RE.match(body.photo_key):
        raise HTTPException(422, "Kuvaa ei voitu lukea")
    await rate_limit(request, "join", JOINS_PER_HOUR)
    await purge_red()
    pending = ACTIVATION and await db.players.find_one({"pending": {"$ne": True}}, {"_id": 1}) is not None
    p = {"id": new_id(), "name": name, "token": secrets.token_urlsafe(24), "login_key": secrets.token_urlsafe(24),
         **({"pending": True} if pending else {}),
         "pixel_name": " ".join(body.pixel_name.split()),
         "booth_id": None, "help_left": HELP_REQUESTS, "light": body.light,
         "light_since": iso(now()), "red_bank": 0,
         "red_deadline": iso(now() + RED_LIMIT) if body.light == "red" else None,
         "last_seen": iso(now()), "created_at": iso(now()), "gender": body.gender or "",
         "name_key": name_key(name), "gift_id": new_id() if gift else None, "photo_key": body.photo_key or None}
    if p["gender"] == "nainen":
        p["figure"] = "mekko"
    await db.players.insert_one(dict(p))
    if gift:
        await db.concierge_stash.insert_one({"id": p["gift_id"], "img": gift, "from_id": p["id"],
                                             "created_at": iso(now())})
    set_session(response, p["token"])
    return {"token": p["token"], "me": public(p)}


@api.get("/stash")
async def stash():
    count = await db.concierge_stash.count_documents({})
    recent = await db.concierge_stash.find({}, {"_id": 0, "img": 1}).sort("created_at", -1).to_list(12)
    return {"count": count, "recent": recent}


# Coming back: your name + the very photo you gave as your entry gift (only its 128-bit
# fingerprint comes here). RETURN_FAILS wrong photos per name an hour.
RETURN_FAILS = 5
KEY_MAX_DIFF = 12
KEY_RE = re.compile(r"^[0-9a-f]{32}$")


def name_key(n: str) -> str:
    return " ".join(n.strip().lower().split())


def fail_key(key: str) -> str:
    return f"return_fail:{key}:{int(now().timestamp() // 3600)}"


class ReturnIn(BaseModel):
    name: str = Field(min_length=1, max_length=16)
    photo_key: str = Field(min_length=32, max_length=32)


@api.post("/return")
async def come_back(body: ReturnIn, request: Request, response: Response):
    key = name_key(body.name)
    if not key:
        raise HTTPException(400, "Nimi puuttuu")
    if not KEY_RE.match(body.photo_key):
        raise HTTPException(422, "Kuvaa ei voitu lukea")
    await rate_limit(request, "return", JOINS_PER_HOUR)
    if ((await db.rate_limits.find_one({"_id": fail_key(key)})) or {}).get("n", 0) >= RETURN_FAILS:
        raise HTTPException(429, "Liian monta väärää kuvaa. Yritä tunnin päästä uudelleen.")
    owners = await db.players.find({"name_key": key, "photo_key": {"$type": "string"}}, {"_id": 0}) \
        .sort("created_at", -1).to_list(5)
    want = int(body.photo_key, 16)
    p = next((o for o in owners if bin(int(o["photo_key"], 16) ^ want).count("1") <= KEY_MAX_DIFF), None)
    if not p:
        await db.rate_limits.update_one({"_id": fail_key(key)},
                                        {"$inc": {"n": 1}, "$setOnInsert": {"expire_at": now() + timedelta(hours=2)}},
                                        upsert=True)
        raise HTTPException(403, "Kuva ja nimi eivät täsmää. Näytä sama kuva, jonka annoit tuliaiseksi.")
    await db.players.update_one({"id": p["id"]}, {"$set": {"last_seen": iso(now())}})
    set_session(response, p["token"])
    return {"token": p["token"], "me": public(p)}


QR_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{20,64}$")


async def activation_code(me: dict) -> dict:
    if me.get("act_code") and me.get("act_expires", "") > iso(now() + timedelta(minutes=2)):
        return {"code": me["act_code"], "expires_at": me["act_expires"]}
    code = secrets.token_urlsafe(24)
    expires = iso(now() + ACT_CODE_TTL)
    await db.players.update_one({"id": me["id"]}, {"$set": {"act_code": code, "act_expires": expires}})
    return {"code": code, "expires_at": expires}


async def activations_left(me: dict) -> int:
    used = await db.players.count_documents({
        "activated_by": me["id"],
        "activated_at": {"$gte": iso(now() - ACTIVATION_PERIOD)},
    })
    return ACTIVATIONS_PER_PERIOD - used


async def find_pending(code: str) -> dict:
    if not QR_KEY_RE.match(code):
        raise HTTPException(422, "Tämä ei ole Picselin aktivointikoodi")
    p = await db.players.find_one({"act_code": code, "pending": True}, {"_id": 0})
    if not p or p.get("act_expires", "") < iso(now()):
        raise HTTPException(404, "Koodi on vanhentunut. Pyydä uutta koodia näkyviin.")
    return p


class CodeIn(BaseModel):
    code: str = Field(min_length=20, max_length=64)


@api.get("/join-info")
async def join_info():
    return {"phone_required": False}


@api.get("/me/key")
async def my_key(x_token: Optional[str] = Header(None)):
    me = await current(x_token, pending=True)
    key = me.get("login_key")
    if not key:
        key = secrets.token_urlsafe(24)
        await db.players.update_one({"id": me["id"], "login_key": {"$exists": False}}, {"$set": {"login_key": key}})
        me = await db.players.find_one({"id": me["id"]}, {"_id": 0})
        key = me["login_key"]
    return {"key": key, "name": me["name"]}


@api.post("/activate/preview")
async def activate_preview(body: CodeIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    p = await find_pending(body.code)
    return {"name": p["name"], "pixel_name": p.get("pixel_name") or "", "gender": p.get("gender") or "",
            "left": await activations_left(me)}


@api.post("/activate")
async def activate(body: CodeIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if light_of(me) == "red":
        raise HTTPException(403, "Valosi on punainen")
    p = await find_pending(body.code)
    left = await activations_left(me)
    if left <= 0:
        raise HTTPException(429, f"Olet päästänyt sisään jo {ACTIVATIONS_PER_PERIOD} uutta tämän pelikuukauden aikana. Yritä myöhemmin.")
    t = iso(now())
    result = await db.players.update_one(
        {"id": p["id"], "pending": True, "act_code": p["act_code"]},
        {"$set": {"activated_by": me["id"], "activated_at": t, "last_seen": t},
         "$unset": {"pending": "", "act_code": "", "act_expires": ""}},
    )
    if result.modified_count != 1:
        raise HTTPException(409, "Pikseli on jo aktivoitu")
    return {"ok": True, "name": p["name"], "left": await activations_left(me)}


class QrKeyIn(BaseModel):
    key: str = Field(min_length=20, max_length=64)


@api.post("/return/qr")
async def come_back_by_qr(body: QrKeyIn, request: Request, response: Response):
    if not QR_KEY_RE.match(body.key):
        raise HTTPException(422, "Tämä ei ole Picselin avain")
    await rate_limit(request, "return", JOINS_PER_HOUR)
    p = await db.players.find_one({"login_key": body.key}, {"_id": 0})
    if not p:
        raise HTTPException(403, "Avainta ei tunnisteta. Pikseli on ehkä poistettu.")
    await db.players.update_one({"id": p["id"]}, {"$set": {"last_seen": iso(now())}})
    set_session(response, p["token"])
    return {"token": p["token"], "me": public(p)}


@api.post("/session")
async def session_adopt(response: Response, x_token: Optional[str] = Header(None)):
    me = await current(x_token, pending=True)
    set_session(response, me["token"])
    return {"ok": True}


@api.post("/leave")
async def leave(response: Response, x_token: Optional[str] = Header(None)):
    response.delete_cookie(COOKIE, path="/api", secure=True, httponly=True, samesite="lax")
    me = await current(x_token, pending=True)
    await db.blind_queue.delete_one({"player_id": me["id"]})
    if me.get("booth_id"):
        await remove_member(me["booth_id"], me["id"])
    await db.players.update_one({"id": me["id"]}, {"$set": {"last_seen": ago(86400)}})
    return {"ok": True}


# Blocks of flats: the world grows upwards. Moving on top of someone's pixel means giving up your
# own street-level pixel; the bottom owner must accept. storeys = 1 + everyone living above.
async def uppers_build() -> dict:
    rows = await db.players.aggregate([{"$match": {"stack_on": {"$type": "string"}}},
                                       {"$group": {"_id": "$stack_on", "n": {"$sum": 1}}}]).to_list(100000)
    return {r["_id"]: r["n"] for r in rows}


async def stack_requests_for(me: dict) -> list:
    rs = await db.stack_requests.find({"to_id": me["id"], "status": "pending"}, {"_id": 0}).to_list(50)
    if not rs:
        return []
    ps = {p["id"]: p for p in await db.players.find({"id": {"$in": [r["from_id"] for r in rs]}}, {"_id": 0}).to_list(50)}
    return [{"id": r["id"], "from": {"id": r["from_id"], "name": ps[r["from_id"]].get("pixel_name") or ps[r["from_id"]]["name"]}}
            for r in rs if r["from_id"] in ps]


async def lobby_view(me: dict) -> dict:
    others = [p for p in await cached("online", online_lobby) if p["id"] != me["id"]][:200]
    ids = [o["id"] for o in others]
    idset = set(ids)
    links_all, invites, joins, opened, cview, bfresh = await asyncio.gather(
        db.contacts.find({"$or": [{"from_id": me["id"]}, {"to_id": me["id"]}]}, {"_id": 0}).to_list(2000),
        db.booth_invites.find(
            {"status": "pending", "$or": [{"from_id": me["id"]}, {"to_id": me["id"]}]}, {"_id": 0}).to_list(200),
        db.booth_joins.find({"invitee_id": me["id"], "status": "pending"}, {"_id": 0}).to_list(50),
        cached("opened", online_opened), concierge_view(me), board_fresh(me))
    links = [c for c in links_all if (c["to_id"] if c["from_id"] == me["id"] else c["from_id"]) in idset]
    if me["id"] not in opened:
        opened = {**opened, **await latest_posts([me["id"]])}
    rel = {}
    for c in links:
        other = c["to_id"] if c["from_id"] == me["id"] else c["from_id"]
        if c["status"] == "accepted":
            rel[other] = "contact"
        else:
            rel[other] = "pending_out" if c["from_id"] == me["id"] else "pending_in"
    for inv in invites:
        other = inv["to_id"] if inv["from_id"] == me["id"] else inv["from_id"]
        if rel.get(other) == "contact":
            rel[other] = "booth_out" if inv["from_id"] == me["id"] else "booth_in"
    name_of = {o["id"]: o.get("pixel_name") or o["name"] for o in others}
    group_invites = []
    jbooths = {b["id"]: b async for b in db.booths.find(
        {"id": {"$in": [j["booth_id"] for j in joins]}, "status": "active"}, {"_id": 0})} if joins else {}
    jnames = {p["id"]: p.get("pixel_name") or p["name"] async for p in db.players.find(
        {"id": {"$in": [m for b in jbooths.values() for m in b["members"]]}},
        {"_id": 0, "id": 1, "name": 1, "pixel_name": 1})} if jbooths else {}
    for j in joins:
        b = jbooths.get(j["booth_id"])
        if not b:
            continue
        group_invites.append({"id": j["id"], "members": [jnames[m] for m in b["members"] if m in jnames],
                              "accepted": j["invitee_accepted"],
                              "waiting": len([m for m in b["members"] if m not in j["approvals"]])})
    uppers = await uppers_build()
    return {
        "lobby": [{**public(o), "relation": rel.get(o["id"], "none"),
                   "fresh": opened.get(o["id"]) is False, "storeys": 1 + uppers.get(o["id"], 0)} for o in others],
        "stack_requests": await stack_requests_for(me),
        "my_wall": {"fresh": opened.get(me["id"]) is False},
        "piles": await piles_view(),
        "concierge": cview,
        "board_fresh": bfresh,
        "contact_requests": [
            {"id": c["id"], "from": {"id": c["from_id"], "name": name_of[c["from_id"]]}}
            for c in links if c["status"] == "pending" and c["to_id"] == me["id"]
        ],
        "booth_invites": [
            {"id": i["id"], "from": {"id": i["from_id"], "name": name_of[i["from_id"]]}}
            for i in invites if i["to_id"] == me["id"] and i["from_id"] in name_of
        ],
        "group_invites": group_invites,
        "blind_waiting": await blind_waiting(me["id"]),
    }


async def booth_view(me: dict, bid: str) -> Optional[dict]:
    b = await db.booths.find_one({"id": bid, "status": "active"}, {"_id": 0})
    if not b:
        await db.players.update_one({"id": me["id"], "booth_id": bid}, {"$set": {"booth_id": None}})
        return None
    stale = await db.players.find(
        {"id": {"$in": b["members"]}, "last_seen": {"$lt": ago(STALE_SECONDS)}}, {"_id": 0, "id": 1}
    ).to_list(20)
    for s in stale:
        await remove_member(bid, s["id"])
    b = await db.booths.find_one({"id": bid, "status": "active"}, {"_id": 0})
    if not b:
        return None
    if b.get("blind") and b["ends_at"] <= iso(now()):
        await close_booth(bid)
        return None
    players = await db.players.find({"id": {"$in": b["members"]}}, {"_id": 0}).to_list(20)
    pmap = {p["id"]: p for p in players}
    online_cut = ago(ONLINE_SECONDS)
    members = [{**(BLIND_PUBLIC(pmap[m]) if b.get("blind") else public(pmap[m])),
                "online": pmap[m]["last_seen"] >= online_cut, "seat": b["seats"][m]}
               for m in b["members"] if m != me["id"] and m in pmap]
    joins = await db.booth_joins.find({"booth_id": bid, "status": "pending"}, {"_id": 0}).to_list(20)
    inv_players = await db.players.find({"id": {"$in": [j["invitee_id"] for j in joins]}}, {"_id": 0}).to_list(20)
    inv_name = {p["id"]: p.get("pixel_name") or p["name"] for p in inv_players}
    pending = [{
        "id": j["id"], "invitee": {"id": j["invitee_id"], "name": inv_name.get(j["invitee_id"], "?")},
        "proposer": pmap.get(j["proposer_id"], {"name": "?"})["name"],
        "approved_by": [pmap[a]["name"] for a in j["approvals"] if a in pmap],
        "i_approved": me["id"] in j["approvals"], "invitee_accepted": j["invitee_accepted"],
        "needed": len(b["members"]) + 1,
        "have": len([a for a in j["approvals"] if a in b["members"]]) + (1 if j["invitee_accepted"] else 0),
    } for j in joins]
    pending_ids = {j["invitee_id"] for j in joins}
    lobby_players = await cached("online", online_lobby)
    mine = await db.contacts.find({"status": "accepted", "$or": [{"from_id": me["id"]}, {"to_id": me["id"]}]},
                                  {"_id": 0, "from_id": 1, "to_id": 1}).to_list(2000)
    friends = {c["from_id"] for c in mine} | {c["to_id"] for c in mine}
    addable = [public(p) for p in lobby_players if p["id"] not in pending_ids and p["id"] in friends]
    blind = {"ends_at": b["ends_at"], "i_liked": me["id"] in b.get("likes", [])} if b.get("blind") else None
    blueprint = None if blind or not FLOORS_OPEN else await blueprint_view(b, pmap, me["id"])
    themes = {pid: p.get("pixel_name") or p["name"] for pid, p in pmap.items()}
    return {"id": b["id"], "seat": b["seats"][me["id"]], "members": members, "theme": pile_theme(b, themes),
            "theme_next": b.get("theme_next"),
            "admin_id": b["members"][0], "is_admin": b["members"][0] == me["id"],
            "pending_joins": [] if blind else pending, "addable": [] if blind else addable, "blind": blind,
            "blueprint": blueprint}


# --- Pohjapiirros: everyone builds the next floor together ------------------------------------
# There is one shared blueprint: the next floor (the lobby is floor 1). No single pile can own it.
# Only active time counts. Each minute that at least two members of a pile are together earns one
# square for every member present, but it is only pending. When the colours change on the hour comes
# the check round: a member's squares from that hour are lit only if they wrote in the pile during it.
# Every pile lights the same blueprint; at 57 600 the floor is finished and the next one starts.
# booths.bp_lit keeps each pile's own share, bp_pending the squares waiting for the check.
BLUEPRINT_MAX_GAP = 2  # minutes counted at most per update, so time nobody was polling is not credited


def hour_start(t: datetime) -> datetime:
    return t.replace(minute=0, second=0, microsecond=0)


async def floor_now() -> dict:
    f = await db.counters.find_one({"_id": "floor"})
    return {"no": (f or {}).get("no", 2), "lit": (f or {}).get("lit", 0)}


async def light_squares(n: int) -> None:
    await db.counters.update_one({"_id": "floor"}, {"$inc": {"lit": n}, "$setOnInsert": {"no": 2}}, upsert=True)
    # Finish as many floors as are full; the extra squares carry over to the next blueprint.
    while await db.counters.find_one_and_update(
            {"_id": "floor", "lit": {"$gte": CELLS}}, {"$inc": {"lit": -CELLS, "no": 1}}):
        logger.info("A floor was finished together")


async def check_round(b: dict, hour: datetime) -> dict:
    """Settle a finished hour: light the pending squares of members who wrote in the pile during it."""
    old = b.get("bp_hour")
    claimed = await db.booths.find_one_and_update(
        {"id": b["id"], "bp_hour": old},
        {"$set": {"bp_hour": iso(hour), "bp_pending": {}}}, return_document=ReturnDocument.BEFORE)
    if not claimed:
        return await db.booths.find_one({"id": b["id"]}, {"_id": 0}) or b
    pending = claimed.get("bp_pending") or {}
    if old and pending:
        start = datetime.fromisoformat(old)
        writers = set(await db.messages.distinct("from_id", {
            "booth_id": b["id"], "from_id": {"$in": list(pending)},
            "created_at": {"$gte": iso(start), "$lt": iso(start + timedelta(hours=1))}}))
        won = sum(n for m, n in pending.items() if m in writers)
        if won:
            await db.booths.update_one({"id": b["id"]}, {"$inc": {"bp_lit": won}})
            await light_squares(won)
    return await db.booths.find_one({"id": b["id"]}, {"_id": 0}) or b


async def blueprint_view(b: dict, pmap: dict, me_id: str) -> dict:
    t = now()
    if b.get("bp_hour") != iso(hour_start(t)):
        b = await check_round(b, hour_start(t))
    cut = ago(ONLINE_SECONDS)
    here = [m for m in b["members"] if m in pmap and pmap[m]["last_seen"] >= cut]
    at = b.get("bp_at")
    if not at:
        await db.booths.update_one({"id": b["id"], "bp_at": None}, {"$set": {"bp_at": iso(t)}})
    else:
        mins = int((t - datetime.fromisoformat(at)).total_seconds() // 60)
        if mins >= 1:
            gain = min(mins, BLUEPRINT_MAX_GAP) if len(here) >= 2 else 0
            inc = {f"bp_pending.{m}": gain for m in here} if gain else {}
            new_at = iso(datetime.fromisoformat(at) + timedelta(minutes=mins))
            res = await db.booths.update_one({"id": b["id"], "bp_at": at},
                                             {"$set": {"bp_at": new_at}, **({"$inc": inc} if inc else {})})
            if res.modified_count == 1 and gain:
                pend = dict(b.get("bp_pending") or {})
                for m in here:
                    pend[m] = pend.get(m, 0) + gain
                b = {**b, "bp_pending": pend}
    f = await floor_now()
    wrote = await db.messages.find_one({"booth_id": b["id"], "from_id": me_id,
                                        "created_at": {"$gte": iso(hour_start(t))}}, {"_id": 1})
    pending = b.get("bp_pending") or {}
    return {"floor_no": f["no"], "lit": f["lit"], "total": CELLS, "mine": b.get("bp_lit", 0),
            "present": len(here), "rate": len(here) if len(here) >= 2 else 0,
            "pending": sum(pending.values()), "my_pending": pending.get(me_id, 0),
            "i_wrote": bool(wrote), "check_at": iso(hour_start(t) + timedelta(hours=1))}


@api.get("/state")
async def state(x_token: Optional[str] = Header(None)):
    me = await current(x_token, pending=True)
    if me["last_seen"] < ago(5):
        await db.players.update_one({"id": me["id"]}, {"$set": {"last_seen": iso(now())}})
    if me.get("pending"):
        return JSONResponse({
            "pending": True,
            "me": {**public(me), "pending": True, "activate": await activation_code(me),
                    "pending_days": PENDING_DAYS},
        })
    booth = await booth_view(me, me["booth_id"]) if me.get("booth_id") else None
    extra = {"picsels": me.get("picsels", 0), "floor_at": FLOOR_PICSELS, "floors_locked": not FLOORS_OPEN}
    extra["storeys"] = 1 + (await uppers_build()).get(me.get("stack_on") or me["id"], 0)
    extra["stack_floor"] = me.get("stack_floor")
    extra["stack_owner"] = await db.players.find_one({"id": me["stack_on"]}, {"_id": 0, "id": 1, "name": 1}) if me.get("stack_on") else None
    extra["activations_left"] = await activations_left(me) if ACTIVATION else 0
    out = {"me": {**public(me), **extra, "face": face_url(me),
                  "red_until": me.get("red_deadline") if light_of(me) == "red" else None,
                  "red_bank_days": round(red_balance(me) / 86400, 1),
                  "green_left_days": round(green_left(me) / 86400, 1)},
           "booth": booth, "server_time": iso(now())}
    if booth:
        out.update({"lobby": [], "stack_requests": [], "contact_requests": [], "booth_invites": [], "group_invites": [],
                    "piles": [], "my_wall": {"fresh": False}, "concierge": None, "blind_waiting": False})
    else:
        out.update(await lobby_view(me))
    return JSONResponse(out)


# Getting to know someone happens face to face: both stick figures stand on neighbouring tiles
# of the same room (the game maker's rule). MEET_ANYWHERE=1 turns the rule off (old tests).
MEET_ANYWHERE = os.environ.get("MEET_ANYWHERE", "").lower() in ("1", "on", "true")
SIDE_BY_SIDE = "Tutustuminen tapahtuu vierekkäin: mene samaan huoneeseen hänen viereensä ja napauta hänen päätään"


# Before getting to know anyone or talking, a player makes their face: a live camera shot
# (not a gallery picture), kept as small pixel art and shown only to people they know.
FACE_MAX = 20000
NO_FACE = "Luo ensin kasvot: kuvaa ne kameralla huoneesi yläpaneelista"


def need_face(me: dict) -> None:
    if not MEET_ANYWHERE and not me.get("face_img"):
        raise HTTPException(403, NO_FACE)


class FaceIn(BaseModel):
    img: str = Field(min_length=30, max_length=FACE_MAX)


@api.post("/me/face")
async def set_face(body: FaceIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if not re.fullmatch(r"data:image/png;base64,[A-Za-z0-9+/=]+", body.img):
        raise HTTPException(422, "Kuvan pitää olla PNG")
    await db.players.update_one({"id": me["id"]}, {"$set": {"face_img": body.img, "face_at": iso(now())}})
    return {"ok": True}


async def check_side_by_side(a: str, b: str) -> None:
    if MEET_ANYWHERE:
        return
    fresh = ago(ROOM_STAY)
    pa = await db.room_presence.find_one({"player_id": a, "at": {"$gt": fresh}}, {"_id": 0})
    pb = await db.room_presence.find_one({"player_id": b, "at": {"$gt": fresh}}, {"_id": 0})
    if not pa or not pb or pa["room"] != pb["room"] or max(abs(pa["x"] - pb["x"]), abs(pa["z"] - pb["z"])) != 1:
        raise HTTPException(403, SIDE_BY_SIDE)


@api.post("/contacts/request")
async def contact_request(body: TargetIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    target = await online_player(body.to_id) if body.to_id != me["id"] else None
    if not target:
        raise HTTPException(404, "Pelaaja ei ole aulassa")
    key = pair_key(me["id"], body.to_id)
    existing = await db.contacts.find_one({"pair": key}, {"_id": 0})
    if not existing or existing["status"] != "accepted":
        need_face(me)
    if not existing:
        check_lights(me, target)
        await check_side_by_side(me["id"], body.to_id)
    if existing:
        if existing["status"] == "pending" and existing["to_id"] == me["id"]:
            res = await db.contacts.update_one({"id": existing["id"], "status": "pending"}, {"$set": {"status": "accepted"}})
            if res.modified_count == 1:
                await award([me["id"], body.to_id], "contact")
            return {"status": "accepted"}
        return {"status": existing["status"]}
    with suppress(DuplicateKeyError):
        await db.contacts.insert_one({"id": new_id(), "pair": key, "from_id": me["id"], "to_id": body.to_id,
                                      "status": "pending", "created_at": iso(now())})
    return {"status": "pending"}


@api.post("/contacts/{cid}/respond")
async def contact_respond(cid: str, body: RespondIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    c = await db.contacts.find_one({"id": cid, "to_id": me["id"], "status": "pending"}, {"_id": 0})
    if not c:
        raise HTTPException(404, "Pyyntöä ei löytynyt")
    if body.accept:
        need_face(me)
        res = await db.contacts.update_one({"id": cid, "status": "pending"}, {"$set": {"status": "accepted"}})
        if res.modified_count == 1:
            await award([c["from_id"], me["id"]], "contact")
    else:
        await db.contacts.delete_one({"id": cid})
    return {"ok": True}


async def open_booth(a: str, b: str) -> str:
    bid = new_id()
    if not await claim(a, bid):
        raise HTTPException(409, "Pelaaja on jo kopissa")
    if not await claim(b, bid):
        await db.players.update_one({"id": a, "booth_id": bid}, {"$set": {"booth_id": None}})
        raise HTTPException(409, "Pelaaja on jo kopissa")
    seats = {a: await next_seat(), b: await next_seat()}
    await award([a, b], "booth")
    founder = await db.players.find_one({"id": a}, {"_id": 0, "pixel_name": 1, "name": 1}) or {}
    await db.booths.insert_one({"id": bid, "members": [a, b], "seats": seats, "status": "active",
                                "theme": founder.get("pixel_name") or founder.get("name", ""),
                                "created_at": iso(now())})
    await expire_invites_for([a, b])
    await db.blind_queue.delete_many({"player_id": {"$in": [a, b]}})
    return bid


async def close_booth(bid: str) -> None:
    await db.booths.update_one({"id": bid}, {"$set": {"status": "closed", "closed_at": iso(now())}})
    await db.players.update_many({"booth_id": bid}, {"$set": {"booth_id": None}})
    await db.booth_joins.update_many({"booth_id": bid, "status": "pending"}, {"$set": {"status": "expired"}})


async def remove_member(bid: str, pid: str) -> None:
    before = await db.booths.find_one_and_update(
        {"id": bid, "status": "active"}, {"$pull": {"members": pid}}, return_document=ReturnDocument.BEFORE
    )
    await db.players.update_one({"id": pid, "booth_id": bid}, {"$set": {"booth_id": None}})
    if not before:
        return
    b = {**before, "members": [m for m in before["members"] if m != pid]}
    if before["members"] and before["members"][0] == pid:
        # A new boss may rename the theme right away (user), whatever the monthly wait was.
        await db.booths.update_one({"id": bid}, {"$unset": {"theme_next": ""}})
    if len(b["members"]) < 2:
        await close_booth(bid)
        return
    for j in await db.booth_joins.find({"booth_id": bid, "status": "pending"}, {"_id": 0}).to_list(20):
        if j["proposer_id"] == pid:
            await db.booth_joins.update_one({"id": j["id"]}, {"$set": {"status": "expired"}})
        else:
            await try_finalize(j["id"])


async def try_finalize(jid: str) -> str:
    j = await db.booth_joins.find_one({"id": jid, "status": "pending"}, {"_id": 0})
    if not j:
        return "gone"
    b = await db.booths.find_one({"id": j["booth_id"], "status": "active"}, {"_id": 0})
    if not b:
        await db.booth_joins.update_one({"id": jid}, {"$set": {"status": "expired"}})
        return "gone"
    if not j["invitee_accepted"] or any(m not in j["approvals"] for m in b["members"]):
        return "pending"
    lock = await db.booth_joins.update_one({"id": jid, "status": "pending"}, {"$set": {"status": "finalizing"}})
    if lock.modified_count != 1:
        return "joined"
    if not await claim(j["invitee_id"], b["id"]):
        await db.booth_joins.update_one({"id": jid}, {"$set": {"status": "expired"}})
        return "gone"
    seat = await next_seat()
    await db.booths.update_one({"id": b["id"]}, {"$push": {"members": j["invitee_id"]},
                                                 "$set": {f"seats.{j['invitee_id']}": seat}})
    await db.booth_joins.update_one({"id": jid}, {"$set": {"status": "accepted"}})
    await award([j["invitee_id"]], "group_join")
    await expire_invites_for([j["invitee_id"]])
    return "joined"


@api.post("/booth/invite")
async def booth_invite(body: TargetIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if me.get("booth_id"):
        raise HTTPException(400, "Olet jo kopissa")
    target = await online_player(body.to_id)
    if not target or target.get("booth_id"):
        raise HTTPException(404, "Pelaaja ei ole aulassa")
    if not await is_contact(me["id"], body.to_id):
        raise HTTPException(403, "Luo ensin kontakti")
    reverse = await db.booth_invites.find_one({"from_id": body.to_id, "to_id": me["id"], "status": "pending"})
    if not reverse:
        check_lights(me, target)
    if reverse:
        bid = await open_booth(body.to_id, me["id"])
        return {"status": "booth", "booth_id": bid}
    if not await db.booth_invites.find_one({"from_id": me["id"], "to_id": body.to_id, "status": "pending"}):
        await db.booth_invites.insert_one({"id": new_id(), "from_id": me["id"], "to_id": body.to_id,
                                           "status": "pending", "created_at": iso(now())})
    return {"status": "pending"}


@api.post("/booth/invites/{iid}/respond")
async def booth_respond(iid: str, body: RespondIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    inv = await db.booth_invites.find_one({"id": iid, "to_id": me["id"], "status": "pending"}, {"_id": 0})
    if not inv:
        raise HTTPException(404, "Kutsua ei löytynyt")
    if not body.accept:
        await db.booth_invites.update_one({"id": iid}, {"$set": {"status": "declined"}})
        return {"status": "declined"}
    if not await online_player(inv["from_id"]):
        await db.booth_invites.update_one({"id": iid}, {"$set": {"status": "expired"}})
        raise HTTPException(409, "Kutsu ei ole enää voimassa")
    bid = await open_booth(inv["from_id"], me["id"])
    return {"status": "booth", "booth_id": bid}


async def my_booth(token: Optional[str], bid: str) -> tuple:
    me = await current(token)
    b = await db.booths.find_one({"id": bid, "status": "active", "members": me["id"]}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Koppi on suljettu")
    return me, b


@api.post("/booth/{bid}/propose")
async def booth_propose(bid: str, body: TargetIn, x_token: Optional[str] = Header(None)):
    me, b = await my_booth(x_token, bid)
    if b.get("blind"):
        raise HTTPException(403, "Sokkotreffeille ei voi kutsua muita")
    target = await online_player(body.to_id)
    if not target or target.get("booth_id"):
        raise HTTPException(404, "Pelaaja ei ole aulassa")
    if not await is_contact(me["id"], body.to_id):
        raise HTTPException(403, "Voit ehdottaa vain omaa kontaktiasi")
    if await db.booth_joins.find_one({"booth_id": bid, "invitee_id": body.to_id, "status": "pending"}):
        raise HTTPException(409, "Ehdotus on jo käynnissä")
    await db.booth_joins.insert_one({"id": new_id(), "booth_id": bid, "invitee_id": body.to_id,
                                     "proposer_id": me["id"], "approvals": [me["id"]],
                                     "invitee_accepted": False, "status": "pending", "created_at": iso(now())})
    return {"status": "pending"}


@api.post("/booth/joins/{jid}/vote")
async def booth_vote(jid: str, body: RespondIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    j = await db.booth_joins.find_one({"id": jid, "status": "pending"}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Ehdotusta ei löytynyt")
    await my_booth(x_token, j["booth_id"])
    if not body.accept:
        await db.booth_joins.update_one({"id": jid}, {"$set": {"status": "declined"}})
        return {"status": "declined"}
    await db.booth_joins.update_one({"id": jid}, {"$addToSet": {"approvals": me["id"]}})
    return {"status": await try_finalize(jid)}


@api.post("/booth/joins/{jid}/respond")
async def booth_join_respond(jid: str, body: RespondIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    j = await db.booth_joins.find_one({"id": jid, "invitee_id": me["id"], "status": "pending"}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Kutsua ei löytynyt")
    if not body.accept:
        await db.booth_joins.update_one({"id": jid}, {"$set": {"status": "declined"}})
        return {"status": "declined"}
    await db.booth_joins.update_one({"id": jid}, {"$set": {"invitee_accepted": True}})
    return {"status": await try_finalize(jid)}


@api.post("/booth/{bid}/kick")
async def booth_kick(bid: str, body: TargetIn, x_token: Optional[str] = Header(None)):
    me, b = await my_booth(x_token, bid)
    if b["members"][0] != me["id"]:
        raise HTTPException(403, "Vain admin voi poistaa")
    if body.to_id == me["id"] or body.to_id not in b["members"]:
        raise HTTPException(404, "Jäsentä ei löytynyt")
    await remove_member(bid, body.to_id)
    return {"ok": True}


THEME_DAYS = 28  # one game month


class ThemeIn(BaseModel):
    theme: str = Field(min_length=1, max_length=24)


@api.post("/booth/{bid}/theme")
async def booth_theme(bid: str, body: ThemeIn, x_token: Optional[str] = Header(None)):
    """The boss (bottom card) may rename the pile's theme once a game month, so stale themes do not haunt."""
    me, b = await my_booth(x_token, bid)
    if b.get("blind"):
        raise HTTPException(403, "Sokkotreffeillä ei ole teemaa")
    if b["members"][0] != me["id"]:
        raise HTTPException(403, "Vain pinon alimmainen voi vaihtaa teeman")
    theme = " ".join(body.theme.split())
    if not theme:
        raise HTTPException(400, "Tyhjä teema")
    nxt = b.get("theme_next")
    if nxt and nxt > iso(now()):
        raise HTTPException(429, f"Teeman voi vaihtaa taas {datetime.fromisoformat(nxt).astimezone(HELSINKI):%d.%m.%Y}")
    nxt = iso(now() + timedelta(days=THEME_DAYS))
    await db.booths.update_one({"id": bid}, {"$set": {"theme": theme, "theme_next": nxt}})
    CACHE.pop("piles", None)
    return {"theme": theme, "theme_next": nxt}


def red_balance(p: dict, at: Optional[datetime] = None) -> float:
    """Red time in seconds: grows on red and holds on yellow. Green clears it only after an unbroken green
    stretch as long as the red time; an unfinished green stretch changes nothing."""
    bank = p.get("red_bank") or 0
    since = p.get("light_since")
    if not since:
        return bank
    run = ((at or now()) - datetime.fromisoformat(since)).total_seconds()
    light = light_of(p)
    if light == "red":
        return bank + run
    if light == "green" and run >= bank:
        return 0.0
    return bank


def green_left(p: dict) -> float:
    """Seconds of green still needed to clear the red time (0 when not green or nothing to clear)."""
    if light_of(p) != "green" or not p.get("red_bank") or not p.get("light_since"):
        return 0.0
    run = (now() - datetime.fromisoformat(p["light_since"])).total_seconds()
    return max(0.0, p["red_bank"] - run)


@api.post("/me/light")
async def set_light(body: LightIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if body.light == light_of(me):
        return {"light": body.light}
    # Red is the only way out: 28 days of red deletes the pixel. Only a full green stretch as long as the
    # red time clears it, so hopping between colours cannot reset the count.
    t = now()
    bank = red_balance(me, t)
    deadline = iso(t + RED_LIMIT - timedelta(seconds=bank)) if body.light == "red" else None
    await db.players.update_one({"id": me["id"]}, {"$set": {
        "light": body.light, "light_since": iso(t), "red_bank": bank, "red_deadline": deadline}})
    if body.light == "red":
        await db.blind_queue.delete_one({"player_id": me["id"]})
    return {"light": body.light}


async def purge_player(p: dict) -> None:
    """Delete a pixel and everything it left behind."""
    pid = p["id"]
    if p.get("booth_id"):
        await remove_member(p["booth_id"], pid)
    either = {"$or": [{"from_id": pid}, {"to_id": pid}]}
    await asyncio.gather(
        db.contacts.delete_many(either), db.booth_invites.delete_many(either),
        db.booth_joins.delete_many({"$or": [{"invitee_id": pid}, {"proposer_id": pid}]}),
        db.blind_queue.delete_many({"player_id": pid}), db.posts.delete_many({"player_id": pid}),
        db.messages.delete_many({"from_id": pid}), db.questions.delete_many({"player_id": pid}),
        db.concierge_msgs.delete_many({"player_id": pid}), db.guesses.delete_many({"player_id": pid}),
        db.cal_entries.delete_many({"player_id": pid}), db.picsel_log.delete_many({"player_id": pid}),
        db.whispers.delete_many({"player_id": pid}),
        db.room_items.delete_many({"player_id": pid}),
        db.room_presence.delete_many({"$or": [{"player_id": pid}, {"room": pid}]}),
        db.whispers.update_many({}, {"$pull": {"replies": {"player_id": pid}}}))
    await db.players.delete_one({"id": pid})


async def purge_red() -> int:
    gone = await db.players.find({"$or": [
        {"light": "red", "red_deadline": {"$ne": None, "$lte": iso(now())}},
        {"pending": True, "created_at": {"$lt": iso(now() - timedelta(days=PENDING_DAYS))}},
    ]}, {"_id": 0}).to_list(1000)
    for p in gone:
        await purge_player(p)
    return len(gone)


async def red_sweeper() -> None:
    while True:
        try:
            n = await purge_red()
            if n:
                logger.info("Deleted %d pixels after %d days on red", n, RED_DAYS)
        except Exception:  # keep sweeping even if one round fails
            logger.exception("red sweep failed")
        await asyncio.sleep(3600)


@api.post("/me/pixel-name")
async def set_pixel_name(body: PixelNameIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    name = body.pixel_name.strip()
    await db.players.update_one({"id": me["id"]}, {"$set": {"pixel_name": name}})
    return {"pixel_name": name}


@api.post("/wall")
async def wall_write(body: WallIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    words = body.text.split()
    if not words:
        raise HTTPException(400, "Tyhjä teksti")
    if len(words) > MAX_WORDS:
        raise HTTPException(400, f"Enintään {MAX_WORDS} sanaa")
    last = await db.posts.find_one({"player_id": me["id"]}, {"_id": 0}, sort=[("created_at", -1)])
    if last and not last["opened_by"]:
        raise HTTPException(409, "Odota, että joku avaa pikselisi")
    post = {"id": new_id(), "player_id": me["id"], "text": " ".join(words), "opened_by": [],
            "created_at": iso(now())}
    await db.posts.insert_one(dict(post))
    return post


@api.get("/players/{pid}/wall")
async def wall_read(pid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    owner = await db.players.find_one({"id": pid}, {"_id": 0})
    if not owner:
        raise HTTPException(404, "Pelaajaa ei löytynyt")
    posts = await db.posts.find({"player_id": pid}, {"_id": 0}).sort("created_at", -1).to_list(30)
    if posts and pid != me["id"] and me["id"] not in posts[0]["opened_by"]:
        await db.posts.update_one({"id": posts[0]["id"]}, {"$addToSet": {"opened_by": me["id"]}})
        posts[0]["opened_by"].append(me["id"])
        CACHE.pop("opened", None)  # opening is a GET, so the non-GET cache clear does not cover it
        await award([pid], "wall_opened")
        await award([me["id"]], "wall_open")
    return {"owner": public(owner), "posts": [
        {"id": p["id"], "text": p["text"], "created_at": p["created_at"], "opened": len(p["opened_by"]) > 0,
         "reply": p.get("reply") or ""}
        for p in posts
    ]}


@api.get("/concierge/messages")
async def concierge_messages(x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    rows = await db.concierge_msgs.find({"player_id": me["id"]}, {"_id": 0, "player_id": 0}).sort(
        "created_at", -1).to_list(40)
    return list(reversed(rows))


@api.post("/concierge/ask")
async def concierge_ask(body: AskIn, request: Request, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    await rate_limit(request, "llm", LLM_PER_HOUR)
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Tyhjä viesti")
    return {"reply": await concierge_say(me, text, False)}


@api.post("/concierge/rescue")
async def concierge_rescue(request: Request, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    last = await db.posts.find_one({"player_id": me["id"]}, {"_id": 0}, sort=[("created_at", -1)])
    if not last or last["opened_by"]:
        raise HTTPException(409, "Ei odottavaa kirjoitusta")
    await rate_limit(request, "llm", LLM_PER_HOUR)
    reply = await concierge_say(me, f"(Nobody has opened my wall yet and I am stuck waiting. Answer in the language of my wall text.) {last['text']}", True)
    await db.posts.update_one({"id": last["id"]}, {"$addToSet": {"opened_by": "concierge"}, "$set": {"reply": reply}})
    return {"reply": reply}


@api.get("/questions")
async def questions(x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    hide = {"_id": 0, "player_id": 0, "concierge_tried": 0}
    tops = await db.questions.find({"parent_id": None}, hide).sort("created_at", -1).to_list(50)
    replies = await db.questions.find({"parent_id": {"$in": [t["id"] for t in tops]}}, hide).sort(
        "created_at", 1).to_list(1000)
    await db.players.update_one({"id": me["id"]}, {"$set": {"board_seen_at": iso(now())}})
    return [{**t, "replies": [r for r in replies if r["parent_id"] == t["id"]]} for t in reversed(tops)]


@api.post("/questions")
async def question_add(body: QuestionIn, request: Request, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Tyhjä viesti")
    if body.parent_id and not await db.questions.find_one({"id": body.parent_id, "parent_id": None}, {"_id": 1}):
        raise HTTPException(404, "Kysymystä ei löydy")
    await rate_limit(request, "question", QUESTIONS_PER_HOUR)
    addressed = bool(ADDRESSED.match(text))
    if addressed:
        await rate_limit(request, "llm", LLM_PER_HOUR)
    qid = new_id()
    await db.questions.insert_one({"id": qid, "player_id": me["id"], "name": me["name"], "text": text,
                                   "parent_id": body.parent_id, "created_at": iso(now())})
    if addressed:
        c = await concierge_now()
        task = asyncio.create_task(board_answer(text, body.parent_id or qid, c["mood"]))
        BOARD["tasks"].add(task)
        task.add_done_callback(BOARD["tasks"].discard)
    return {"ok": True, "concierge": addressed}


@api.post("/concierge/guess")
async def concierge_guess(body: GuessIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    c = await concierge_now()
    await db.guesses.update_one({"player_id": me["id"], "round": c["round"]},
                                {"$set": {"cell": body.cell, "created_at": iso(now())}}, upsert=True)
    return {"guess": body.cell}


@api.get("/booth/{bid}/messages")
async def booth_messages(bid: str, after: Optional[str] = None, x_token: Optional[str] = Header(None)):
    me, b = await my_booth(x_token, bid)
    q = {"booth_id": bid}
    if after:
        q["created_at"] = {"$gt": after}
    rows = await db.messages.find(q, {"_id": 0}).sort("created_at", 1).to_list(300)
    if b.get("blind"):
        rows = [{**r, "from_name": BLIND_NAME} for r in rows]
    return rows


@api.post("/booth/{bid}/messages")
async def booth_send(bid: str, body: MessageIn, x_token: Optional[str] = Header(None)):
    me, _ = await my_booth(x_token, bid)
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Tyhjä viesti")
    msg = {"id": new_id(), "booth_id": bid, "from_id": me["id"], "from_name": me.get("pixel_name") or me["name"],
           "text": text, "created_at": iso(now())}
    await db.messages.insert_one(dict(msg))
    return msg


@api.post("/booth/{bid}/leave")
async def booth_leave(bid: str, x_token: Optional[str] = Header(None)):
    me, _ = await my_booth(x_token, bid)
    await remove_member(bid, me["id"])
    return {"ok": True}


# --- Sokkotreffit (blind dates) -----------------------------------------------------------------
# A lobby player can queue for a blind date; two queued players are paired into a booth where both
# are anonymous for BLIND_MINUTES. If both press ♥ before the time runs out they become contacts and
# the booth turns into a normal booth with names shown. Otherwise the booth closes at the deadline.

BLIND_MINUTES = 5
BLIND_NAME = "\u25c7"


def BLIND_PUBLIC(p: dict) -> dict:  # noqa: N802
    return {"id": p["id"], "name": BLIND_NAME, "pixel_name": ""}


async def blind_waiting(pid: str) -> bool:
    return bool(await db.blind_queue.find_one({"player_id": pid}, {"_id": 1}))


@api.post("/blind/join")
async def blind_join(x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if me.get("booth_id"):
        raise HTTPException(400, "Olet jo kopissa")
    if light_of(me) == "red":
        raise HTTPException(403, "Valosi on punainen")
    with suppress(DuplicateKeyError):
        await db.blind_queue.insert_one({"player_id": me["id"], "created_at": iso(now())})
    online = [p["id"] for p in await online_lobby()]
    while True:
        other = await db.blind_queue.find_one_and_delete(
            {"player_id": {"$ne": me["id"], "$in": online}}, sort=[("created_at", ASCENDING)])
        if not other:
            return {"status": "waiting"}
        # Take myself out of the queue too; if someone already took me, give the other one back.
        if (await db.blind_queue.delete_one({"player_id": me["id"]})).deleted_count != 1:
            with suppress(DuplicateKeyError):
                await db.blind_queue.insert_one(other)
            return {"status": "waiting"}
        try:
            bid = await open_booth(other["player_id"], me["id"])
        except HTTPException:
            with suppress(DuplicateKeyError):  # the other one got into a booth meanwhile
                await db.blind_queue.insert_one({"player_id": me["id"], "created_at": iso(now())})
            continue
        await db.booths.update_one({"id": bid}, {"$set": {
            "blind": True, "likes": [], "ends_at": iso(now() + timedelta(minutes=BLIND_MINUTES))}})
        return {"status": "booth", "booth_id": bid}


@api.post("/blind/leave")
async def blind_leave(x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    await db.blind_queue.delete_one({"player_id": me["id"]})
    return {"ok": True}


@api.post("/booth/{bid}/like")
async def blind_like(bid: str, x_token: Optional[str] = Header(None)):
    me, b = await my_booth(x_token, bid)
    if not b.get("blind"):
        raise HTTPException(400, "Ei sokkotreffit")
    b = await db.booths.find_one_and_update({"id": bid, "status": "active", "blind": True},
                                            {"$addToSet": {"likes": me["id"]}}, return_document=ReturnDocument.AFTER)
    if not b or not all(m in b["likes"] for m in b["members"]):
        return {"status": "liked"}
    flip = await db.booths.update_one({"id": bid, "blind": True}, {"$set": {"blind": False, "matched_at": iso(now())}})
    if flip.modified_count != 1:
        return {"status": "match"}  # the other like got here first and did the reveal
    a, c = b["members"][:2]
    key = pair_key(a, c)
    await db.contacts.update_one({"pair": key}, {"$set": {"status": "accepted"}, "$setOnInsert": {
        "id": new_id(), "pair": key, "from_id": a, "to_id": c, "created_at": iso(now())}}, upsert=True)
    await award([a, c], "blind_match")
    return {"status": "match"}


# --- Kalenterimerkinnät: public entries in the concierge's moon calendar --------------------------
# Real-world events (user, 2026-12-14): an entry has a real start time and place; it is filed under the
# game day that time falls on. Every entry is visible to everyone. Past events cannot be added.

CAL_PER_HOUR = 30
CAL_MAX_OPEN = 20


class CalIn(BaseModel):
    text: str = Field(min_length=1, max_length=100)
    at: datetime  # real start time of the event (ISO 8601 with offset)
    place: str = Field(default="", max_length=60)


def day_key(y: int, m: int, d: int) -> int:
    return (y - 1) * 364 + (m - 1) * 28 + (d - 1)


@api.get("/calendar")
async def calendar(year: int, month: int, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    rows = await db.cal_entries.find({"year": year, "month": month}, {"_id": 0}).sort(
        [("day", ASCENDING), ("created_at", ASCENDING)]).to_list(500)
    return [{"id": r["id"], "day": r["day"], "text": r["text"], "name": r["name"], "player_id": r["player_id"],
             "at": r.get("at"), "place": r.get("place", ""), "mine": r["player_id"] == me["id"]} for r in rows]


@api.post("/calendar")
async def calendar_add(body: CalIn, request: Request, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Tyhjä merkintä")
    at = body.at if body.at.tzinfo else body.at.replace(tzinfo=HELSINKI)
    if at < now() - timedelta(hours=1):
        raise HTTPException(400, "Aika on jo mennyt")
    if at > now() + timedelta(days=364):
        raise HTTPException(400, "Liian kaukana tulevaisuudessa")
    g = game_date()
    today = day_key(g["year"], g["month"], g["day"])
    ev = game_date(at)
    upcoming = [r async for r in db.cal_entries.find({"player_id": me["id"]}, {"_id": 0, "year": 1, "month": 1, "day": 1})
                if day_key(r["year"], r["month"], r["day"]) >= today]
    if len(upcoming) >= CAL_MAX_OPEN:
        raise HTTPException(409, "Liikaa tulevia merkintöjä")
    await rate_limit(request, "cal", CAL_PER_HOUR)
    row = {"id": new_id(), "player_id": me["id"], "name": me.get("pixel_name") or me["name"], "year": ev["year"],
           "month": ev["month"], "day": ev["day"], "text": text, "at": iso(at.astimezone(timezone.utc)),
           "place": body.place.strip(), "created_at": iso(now())}
    await db.cal_entries.insert_one(dict(row))
    return {"id": row["id"], "year": ev["year"], "month": ev["month"], "day": ev["day"]}


@api.delete("/calendar/{eid}")
async def calendar_delete(eid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    res = await db.cal_entries.delete_one({"id": eid, "player_id": me["id"]})
    if res.deleted_count != 1:
        raise HTTPException(404, "Merkintää ei löytynyt")
    return {"ok": True}


# --- Pörssi: whole-board indices like stock quotes ---------------------------------------------
# Live values are counted on request (cached); a sample is stored at most every MARKET_EVERY_MIN
# minutes (lazily, by whoever asks first) and kept 48 h, so changes over 1 h and 24 h and a
# sparkline can be shown. No names, only counts and pile sizes.

MARKET_EVERY_MIN = 5
MARKET_KEEP_HOURS = 48
# Dating-game flavoured: who is looking, how many meet, how many are on a "date" in a booth.
INDICES = [("lobby", "AULASSA"), ("contacts_h", "KOHTAAMISET/h"), ("booths_h", "KOPIT/h"), ("in_booths", "KOPEISSA"),
           ("groups", "PINOT"), ("msgs_h", "VIESTIT/h"), ("walls_h", "SEINÄT/h")]


async def market_now() -> dict:
    hour = ago(3600)
    booths = await db.booths.find({"status": "active"}, {"_id": 0, "id": 1, "members": 1}).to_list(1000)
    building = await db.booths.find({"bp_lit": {"$gt": 0}}, {"_id": 0, "id": 1, "bp_lit": 1}).sort(
        "bp_lit", -1).to_list(20)
    floor = await floor_now()
    lobby, msgs_h, contacts_h, walls_h, booths_h = await asyncio.gather(
        cached("online", online_lobby),
        db.messages.count_documents({"created_at": {"$gte": hour}}),
        db.contacts.count_documents({"status": "accepted", "created_at": {"$gte": hour}}),
        db.posts.count_documents({"created_at": {"$gte": hour}}),
        db.booths.count_documents({"created_at": {"$gte": hour}}))
    return {"lobby": len(lobby), "contacts_h": contacts_h, "booths_h": booths_h,
            "in_booths": sum(len(b["members"]) for b in booths),
            "groups": len(booths), "msgs_h": msgs_h, "walls_h": walls_h,
            "piles": {b["id"]: len(b["members"]) for b in booths},
            "floors": {b["id"]: b["bp_lit"] for b in building},
            "floor_no": floor["no"], "floor_lit": floor["lit"]}


async def market_sample(live: dict) -> None:
    due = iso(now() - timedelta(minutes=MARKET_EVERY_MIN))
    claimed = await db.counters.find_one_and_update(
        {"_id": "market", "$or": [{"last": {"$exists": False}}, {"last": {"$lte": due}}]},
        {"$set": {"last": iso(now())}}, upsert=False)
    if not claimed and await db.counters.find_one({"_id": "market"}):
        return
    if not claimed:
        with suppress(DuplicateKeyError):
            await db.counters.insert_one({"_id": "market", "last": iso(now())})
    await db.market.insert_one({**live, "t": iso(now()), "expire_at": now() + timedelta(hours=MARKET_KEEP_HOURS)})


async def market_view() -> dict:
    live = await market_now()
    await market_sample(live)
    rows = await db.market.find({"t": {"$gte": ago(24 * 3600 + 600)}}, {"_id": 0, "expire_at": 0}).sort(
        "t", 1).to_list(400)

    def back(hours: int) -> Optional[dict]:
        cut = ago(hours * 3600)
        older = [r for r in rows if r["t"] <= cut]
        return older[-1] if older else (rows[0] if rows else None)

    h1, h24 = back(1), back(24)
    delta = lambda past, k: None if past is None else live[k] - past.get(k, 0)  # noqa: E731
    indices = [{"key": k, "label": label, "value": live[k], "d1h": delta(h1, k), "d24h": delta(h24, k),
                "spark": [r.get(k, 0) for r in rows][-96:]} for k, label in INDICES]
    old_piles = (h1 or {}).get("piles", {})
    piles = sorted(({"id": bid, "count": n, "d1h": n - old_piles.get(bid, 0) if h1 else None}
                    for bid, n in live["piles"].items()), key=lambda p: (-p["count"], p["id"]))[:20]
    # The shared floor being built, and every pile that has lit squares: how many and its share in percent.
    old_floors = (h1 or {}).get("floors", {})
    pct = lambda n: round(100 * n / CELLS, 1)  # noqa: E731
    floors = [{"id": bid, "lit": n, "pct": pct(n), "d1h": n - old_floors.get(bid, 0) if h1 else None}
              for bid, n in live["floors"].items()]
    same = h1 and h1.get("floor_no") == live["floor_no"]
    floor = {"no": live["floor_no"], "pct": pct(live["floor_lit"]),
             "d1h": round(pct(live["floor_lit"]) - pct(h1.get("floor_lit", 0)), 1) if same else None}
    if not FLOORS_OPEN:
        return {"indices": indices, "piles": piles, "t": iso(now())}
    return {"indices": indices, "piles": piles, "floor": floor, "floors": floors, "t": iso(now())}


@api.get("/market")
async def market(x_token: Optional[str] = Header(None)):
    await current(x_token)
    return await cached("market", market_view)


# --- Kuiskaukset (whispers) -------------------------------------------------------------------
# A short message written at the writer's own square and read around any square: the radius starts
# at WHISPER_RADIUS and grows until the feed has life. Picsel is not anonymous (user): every whisper
# and reply shows its writer's pixel name, light and square, so a whisper leads straight to meeting.
# Thanks are counted but give no picsels (picsels come from meeting people, not popularity); hiding
# a whisper hides it only from yourself and punishes nobody.
WHISPER_CHARS = 140
WHISPER_RADIUS = 24
WHISPER_MIN = 10
WHISPER_DAYS = 7
WHISPERS_PER_HOUR = 10
WHISPER_REPLIES = 50


class WhisperIn(BaseModel):
    text: str = Field(min_length=1, max_length=WHISPER_CHARS)


def pixel_cell(pid: str) -> int:
    """The player's square, the same FNV-1a hash the board uses (PixelWorld cellOf)."""
    h = 2166136261
    for ch in pid:
        h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
    return h % CELLS


def clean_text(text: str) -> str:
    text = " ".join(text.split())
    if not text:
        raise HTTPException(400, "Tyhjä teksti")
    return text


def far_label(d: int) -> str:
    if d == 0:
        return "täällä"
    if d <= 3:
        return "vieressä"
    return f"{d} ruudun päässä"


async def authors(ids) -> dict:
    return {p["id"]: public(p) async for p in db.players.find({"id": {"$in": list(set(ids))}}, {"_id": 0})}


def author_out(pid: str, who: dict) -> dict:
    p = who.get(pid) or {"id": pid, "name": "?", "pixel_name": "", "light": "green"}
    return {"id": pid, "name": p["name"], "theme": p["pixel_name"], "light": p["light"], "cell": pixel_cell(pid)}


def whisper_out(w: dict, me_id: str, center: int, who: dict) -> dict:
    d = cell_distance(w["cell"], center)
    return {"id": w["id"], "text": w["text"], "created_at": w["created_at"], "dist": d, "far": far_label(d),
            "author": author_out(w["player_id"], who), "cell": w["cell"],
            "mine": w["player_id"] == me_id, "thanks": len(w.get("thanked_by", [])),
            "thanked": me_id in w.get("thanked_by", []), "replies": len(w.get("replies", []))}


async def whispers_near(me: dict, center: int) -> dict:
    since = iso(now() - timedelta(days=WHISPER_DAYS))
    rows = await db.whispers.find({"created_at": {"$gte": since}, "hidden_by": {"$ne": me["id"]}},
                                  {"_id": 0}).sort("created_at", -1).to_list(2000)
    radius = WHISPER_RADIUS
    while True:
        near = [w for w in rows if cell_distance(w["cell"], center) <= radius]
        if len(near) >= WHISPER_MIN or radius >= GRID:
            break
        radius = min(GRID, radius * 2)
    near = near[:100]
    who = await authors([w["player_id"] for w in near])
    return {"center": center, "radius": radius, "grew": radius > WHISPER_RADIUS,
            "whispers": [whisper_out(w, me["id"], center, who) for w in near]}


async def whisper_get(wid: str, me: dict) -> dict:
    w = await db.whispers.find_one({"id": wid}, {"_id": 0})
    if not w:
        raise HTTPException(404, "Kuiskausta ei löytynyt")
    return w


@api.get("/whispers")
async def whispers(cell: Optional[int] = None, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    center = pixel_cell(me["id"]) if cell is None or not 0 <= cell < CELLS else cell
    return {**await whispers_near(me, center), "home": pixel_cell(me["id"])}


@api.post("/whispers")
async def whisper_write(body: WhisperIn, request: Request, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    text = clean_text(body.text)
    await rate_limit(request, f"whisper:{me['id']}", WHISPERS_PER_HOUR)
    w = {"id": new_id(), "player_id": me["id"], "cell": pixel_cell(me["id"]), "text": text,
         "created_at": iso(now()), "thanked_by": [], "hidden_by": [], "replies": []}
    await db.whispers.insert_one(dict(w))
    return whisper_out(w, me["id"], w["cell"], {me["id"]: public(me)})


@api.get("/whispers/{wid}")
async def whisper_thread(wid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    w = await whisper_get(wid, me)
    who = await authors([w["player_id"], *[r["player_id"] for r in w.get("replies", [])]])
    replies = [{"id": r["id"], "text": r["text"], "created_at": r["created_at"], "mine": r["player_id"] == me["id"],
                "author": author_out(r["player_id"], who), "op": r["player_id"] == w["player_id"]}
               for r in w.get("replies", [])]
    return {**whisper_out(w, me["id"], w["cell"], who), "replies": replies}


@api.post("/whispers/{wid}/replies")
async def whisper_reply(wid: str, body: WhisperIn, request: Request, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    w = await whisper_get(wid, me)
    text = clean_text(body.text)
    if len(w.get("replies", [])) >= WHISPER_REPLIES:
        raise HTTPException(409, "Ketju on täynnä")
    await rate_limit(request, f"whisper_reply:{me['id']}", WHISPERS_PER_HOUR * 3)
    r = {"id": new_id(), "player_id": me["id"], "text": text, "created_at": iso(now())}
    await db.whispers.update_one({"id": wid}, {"$push": {"replies": r}})
    return {"id": r["id"]}


@api.post("/whispers/{wid}/thanks")
async def whisper_thanks(wid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    w = await whisper_get(wid, me)
    if w["player_id"] == me["id"]:
        raise HTTPException(400, "Et voi kiittää omaa kuiskaustasi")
    await db.whispers.update_one({"id": wid}, {"$addToSet": {"thanked_by": me["id"]}})
    return {"ok": True}


@api.post("/whispers/{wid}/hide")
async def whisper_hide(wid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    w = await whisper_get(wid, me)
    if w["player_id"] == me["id"]:
        await db.whispers.delete_one({"id": wid})  # your own: hiding deletes it
    else:
        await db.whispers.update_one({"id": wid}, {"$addToSet": {"hidden_by": me["id"]}})
    return {"ok": True}


# --- Realtime nudges -------------------------------------------------------------------------
# Clients keep one WebSocket open at /api/ws. The server never sends data over it, only nudges:
# {"t": "state"} = refetch /api/state, {"t": "msg", "booth": id} = refetch that booth's messages.
# Polling stays as the fallback (slower while the socket is up). The hub is in-process, so with
# several workers a nudge only reaches clients on the same worker; the others catch up by polling.

WS_BROADCAST_DELAY = 0.25
BOOTH_MSG_PATH = re.compile(r"^/api/booth/([^/]+)/messages$")


class Hub:
    def __init__(self) -> None:
        self.conns: dict[str, set] = {}
        self.scheduled = False

    def add(self, pid: str, ws: WebSocket) -> None:
        self.conns.setdefault(pid, set()).add(ws)

    def remove(self, pid: str, ws: WebSocket) -> None:
        group = self.conns.get(pid)
        if group:
            group.discard(ws)
            if not group:
                self.conns.pop(pid, None)

    async def send(self, pids, msg: dict) -> None:
        targets = [(pid, ws) for pid in pids for ws in list(self.conns.get(pid, ()))]
        for pid, ws in targets:
            try:
                await ws.send_json(msg)
            except Exception:
                self.remove(pid, ws)

    def broadcast_soon(self) -> None:
        # Coalesce bursts of changes into one nudge per WS_BROADCAST_DELAY.
        if self.scheduled or not self.conns:
            return
        self.scheduled = True

        async def fire() -> None:
            await asyncio.sleep(WS_BROADCAST_DELAY)
            self.scheduled = False
            await self.send(list(self.conns), {"t": "state"})

        task = asyncio.create_task(fire())
        BOARD["tasks"].add(task)
        task.add_done_callback(BOARD["tasks"].discard)


HUB = Hub()


async def nudge_after(request: Request, status: int) -> None:
    if request.method == "GET" or status >= 400 or not HUB.conns:
        return
    m = BOOTH_MSG_PATH.match(request.url.path)
    if m:
        b = await db.booths.find_one({"id": m.group(1)}, {"_id": 0, "members": 1})
        if b:
            await HUB.send(b["members"], {"t": "msg", "booth": m.group(1)})
        return
    HUB.broadcast_soon()


def ws_origin_ok(ws: WebSocket) -> bool:
    origin = ws.headers.get("origin")
    if not origin:
        return True  # non-browser client; browsers always send Origin on WebSocket handshakes
    allowed = [o for o in os.environ.get("CORS_ORIGINS", "").split(",") if o and o != "*"]
    return urlparse(origin).netloc == ws.headers.get("host") or origin in allowed


@api.websocket("/ws")
async def realtime(ws: WebSocket):
    token = ws.cookies.get(COOKIE)
    p = await db.players.find_one({"token": token}, {"_id": 0, "id": 1}) if token and ws_origin_ok(ws) else None
    if not p:
        await ws.close(code=1008)
        return
    await ws.accept()
    HUB.add(p["id"], ws)
    try:
        while True:
            await ws.receive_text()  # client keep-alive ping; also keeps the player online
            await db.players.update_one({"id": p["id"]}, {"$set": {"last_seen": iso(now())}})
    except WebSocketDisconnect:
        pass
    finally:
        HUB.remove(p["id"], ws)


# --- Pixel room: things photographed from real life, turned into pixel art and set on the floor ---
# The browser crops the photo, removes its background and shrinks it to pixel art; it arrives as a
# small PNG data URL. The floor is ROOM_TILES x ROOM_TILES; one thing per tile (plus what stands on it).
ROOM_TILES = 8
# The concierge's square is one big hall open to everyone, the concierge standing in the middle.
HALL = "concierge"
HALL_TILES = 24
HALL_OWNER = {"id": HALL, "name": "Concierge", "pixel_name": "Aula · avoin kaikille", "light": "green"}


def tiles_of(o: dict) -> int:
    return HALL_TILES if o["id"] == HALL else ROOM_TILES


def hall_blocked(o: dict, x: int, z: int) -> bool:
    mid = (HALL_TILES // 2 - 1, HALL_TILES // 2)
    return o["id"] == HALL and x in mid and z in mid
ROOM_H = 9  # wall height in tiles: things hang on rows 0..ROOM_H-1
ROOM_IMG_MAX = 40000
PNG_DATA_URL = re.compile(r"^data:image/png;base64,[A-Za-z0-9+/=]+$")
# One new thing a game day (the day turns at 12:00 Helsinki time): a room fills up over many
# days, so it is worth coming back. Floor, walls and stacking are open to everyone from the start.


def game_day_key() -> str:
    g = game_date()
    return f"{g['year']}-{g['month']}-{g['day']}"


class RoomTile(BaseModel):
    x: int = Field(ge=0, lt=ROOM_TILES)
    z: int = Field(ge=0, lt=ROOM_TILES)


class RoomSpot(BaseModel):
    """Where a thing is: on the floor (x, z), on a wall (wall_x is the left wall x = 0: column z,
    row y; wall_z is the right wall z = 0: column x, row y), or on top of a floor thing (on = its id)."""
    place: Literal["floor", "wall_x", "wall_z"] = "floor"
    x: Optional[int] = Field(None, ge=0, lt=ROOM_TILES)
    z: Optional[int] = Field(None, ge=0, lt=ROOM_TILES)
    y: Optional[int] = Field(None, ge=0, lt=ROOM_H)
    on: Optional[str] = Field(None, max_length=64)


class RoomItemIn(RoomSpot):
    img: str = Field(min_length=30, max_length=ROOM_IMG_MAX)
    # Every photographed thing is fitted into one of three sizes.
    size: Literal["mini", "midi", "maxi"] = "midi"


def face_url(p: Optional[dict]) -> Optional[str]:
    if not p or not p.get("face_img"):
        return None
    from urllib.parse import quote
    return f"/api/img/face/{p['id']}?v={quote(p.get('face_at') or '1')}"


IMG_RE = re.compile(r"^data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$")


def img_response(u: Optional[str], cache: str) -> Response:
    m = IMG_RE.match(u or "")
    if not m:
        raise HTTPException(404, "Kuvaa ei löydy")
    return Response(content=base64.b64decode(m.group(2)), media_type=m.group(1), headers={"Cache-Control": cache})


@api.get("/img/item/{iid}")
async def img_item(iid: str, x_token: Optional[str] = Header(None)):
    """A room's pictures show only while its owner is at home (and always to the owner)."""
    me = await current(x_token)
    it = await db.room_items.find_one({"id": iid}, {"_id": 0, "img": 1, "player_id": 1})
    if it and it["player_id"] != me["id"] and not await owner_home(it["player_id"]):
        raise HTTPException(404, "Kuvat näkyvät vain, kun omistaja on kotona")
    pic = it if it and it.get("img") else (it and await db.room_pics.find_one({"id": iid}, {"_id": 0, "img": 1}))
    return img_response(pic and pic.get("img"), "private, max-age=31536000, immutable")


@api.get("/img/face/{pid}")
async def img_face(pid: str, x_token: Optional[str] = Header(None)):
    """A face is shown only to you and to people you know."""
    me = await current(x_token)
    if pid != me["id"] and not await is_contact(me["id"], pid):
        raise HTTPException(403, "Kasvot näkyvät vain tutuille")
    # ...and only while they are there: out of every room, the face is gone (and never kept in a cache).
    if pid != me["id"] and not await db.room_presence.find_one(
            {"player_id": pid, "at": {"$gt": ago(ROOM_STAY)}}):
        raise HTTPException(404, "Kasvot näkyvät vain, kun hän on paikalla")
    p = me if pid == me["id"] else await db.players.find_one({"id": pid}, {"_id": 0, "face_img": 1})
    return img_response(p and p.get("face_img"), "private, no-store")


def room_item_out(it: dict) -> dict:
    # Pictures travel as their own cacheable files; room data only carries their addresses.
    return {**{k: it[k] for k in ("id", "x", "z", "created_at")}, "img": f"/api/img/item/{it['id']}", "y": it.get("y") or 0,
            "place": it.get("place") or "floor", "on": it.get("on"), "size": it.get("size", "midi")}


def missing(field: str):
    raise HTTPException(422, [{"loc": ["body", field], "msg": "Field required", "type": "missing"}])


async def room_spot(me: dict, body: RoomSpot, size: str, except_id: Optional[str] = None) -> dict:
    others = {"player_id": me["id"], **({"id": {"$ne": except_id}} if except_id else {})}
    if body.on:
        if size == "maxi":
            raise HTTPException(422, "Ihmisen kokoista ei voi nostaa toisen päälle")
        base = await db.room_items.find_one({"id": body.on, "player_id": me["id"]}, {"_id": 0})
        if not base or (base.get("place") or "floor") != "floor" or base.get("on"):
            raise HTTPException(404, "Alustaa ei löydy")
        if base.get("size") == "mini":
            raise HTTPException(422, "Pienen päälle ei mahdu mitään")
        if base["id"] == except_id:
            raise HTTPException(422, "Tavaraa ei voi nostaa itsensä päälle")
        if await db.room_items.find_one({**others, "on": base["id"]}):
            raise HTTPException(409, "Sen päällä on jo jotain")
        return {"place": "floor", "x": base["x"], "z": base["z"], "y": 0, "on": base["id"]}
    if body.x is None:
        missing("x")
    if body.z is None:
        missing("z")
    if body.place == "floor":
        if await db.room_items.find_one({**others, "place": {"$in": ["floor", None]}, "on": None,
                                         "x": body.x, "z": body.z}):
            raise HTTPException(409, "Ruudussa on jo tavara")
        return {"place": "floor", "x": body.x, "z": body.z, "y": 0, "on": None}
    if size == "maxi":
        raise HTTPException(422, "Ihmisen kokoista ei voi ripustaa seinälle")
    if body.y is None:
        missing("y")
    at = {"x": 0, "z": body.z} if body.place == "wall_x" else {"x": body.x, "z": 0}
    if await db.room_items.find_one({**others, "place": body.place, **at, "y": body.y}):
        raise HTTPException(409, "Seinällä on siinä jo jotain")
    return {"place": body.place, **at, "y": body.y, "on": None}


class StackAsk(BaseModel):
    to_id: str = Field(max_length=64)


@api.post("/stack/ask")
async def stack_ask(body: StackAsk, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if me.get("stack_on"):
        raise HTTPException(409, "Asut jo kerrostalossa")
    if (await uppers_build()).get(me["id"]):
        raise HTTPException(409, "Talossasi asuu jo muita: et voi luopua katupikselistäsi")
    target = await db.players.find_one({"id": body.to_id}, {"_id": 0})
    if target and target.get("stack_on"):
        target = await db.players.find_one({"id": target["stack_on"]}, {"_id": 0})
    if not target or target["id"] == me["id"]:
        raise HTTPException(404, "Taloa ei löydy")
    check_lights(me, target)
    if not await db.stack_requests.find_one({"from_id": me["id"], "to_id": target["id"], "status": "pending"}):
        await db.stack_requests.insert_one({"id": new_id(), "from_id": me["id"], "to_id": target["id"],
                                            "status": "pending", "created_at": iso(now())})
    return {"status": "pending", "owner": {"id": target["id"], "name": target["name"]}}


@api.post("/stack/{rid}/respond")
async def stack_respond(rid: str, body: RespondIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    r = await db.stack_requests.find_one({"id": rid, "to_id": me["id"], "status": "pending"}, {"_id": 0})
    if not r:
        raise HTTPException(404, "Pyyntöä ei löytynyt")
    if not body.accept:
        await db.stack_requests.update_one({"id": rid}, {"$set": {"status": "declined"}})
        return {"status": "declined"}
    if me.get("stack_on"):
        raise HTTPException(409, "Asut itse toisen talossa")
    mover = await db.players.find_one({"id": r["from_id"]}, {"_id": 0})
    uppers = await uppers_build()
    if not mover or mover.get("stack_on") or uppers.get(mover["id"]):
        await db.stack_requests.update_one({"id": rid}, {"$set": {"status": "expired"}})
        raise HTTPException(409, "Muuttaja ei voi enää muuttaa")
    floor = 2 + uppers.get(me["id"], 0)
    await db.players.update_one({"id": mover["id"], "stack_on": None},
                                {"$set": {"stack_on": me["id"], "stack_floor": floor, "stacked_at": iso(now())}})
    await db.stack_requests.update_one({"id": rid}, {"$set": {"status": "accepted"}})
    await db.stack_requests.update_many({"from_id": mover["id"], "status": "pending"}, {"$set": {"status": "expired"}})
    CACHE.clear()
    return {"status": "accepted", "floor": floor}


# Who is in a room: everyone (you too) stands as a stick figure on a floor tile. You are in one
# room at a time; a figure fades out when it has not walked or checked in for ROOM_STAY seconds.
ROOM_STAY = 45


async def owner_home(oid: str) -> bool:
    return bool(await db.room_presence.find_one({"player_id": oid, "room": oid, "at": {"$gt": ago(ROOM_STAY)}}))


async def room_owner(owner: Optional[str], me: dict) -> dict:
    """Anyone may visit, except a pixel whose light is red (it wants nothing new)."""
    if not owner or owner == me["id"]:
        return me
    if owner == HALL:
        return HALL_OWNER
    o = await db.players.find_one({"id": owner}, {"_id": 0})
    if not o:
        raise HTTPException(404, "Pikseliä ei löydy")
    if light_of(o) == "red":
        raise HTTPException(403, "Pikseli on punaisella, sinne ei nyt voi mennä")
    # Nobody goes into someone's room without them: the owner must be at home.
    if not await owner_home(o["id"]):
        raise HTTPException(403, "Huoneeseen voi mennä vain, kun omistaja on kotona")
    return o


async def room_people(rid: str, me: Optional[dict] = None) -> list:
    """Who is in the room. For `me`, each figure also says whether you already know them
    (contact), whether they asked you for leave to talk (ask_id) or you asked them (asked)."""
    here = await db.room_presence.find({"room": rid, "at": {"$gt": ago(ROOM_STAY)}}, {"_id": 0}).to_list(200)
    ids = [h["player_id"] for h in here]
    ps = await db.players.find({"id": {"$in": ids}}, {"_id": 0}).to_list(200)
    who = {p["id"]: {**public(p), "figure": p.get("figure") or "tikku"} for p in ps}
    faces = {p["id"]: face_url(p) for p in ps}
    rel: dict = {}
    if me and me["id"] in who:
        who[me["id"]]["face"] = face_url(me)
    if me:
        pairs = [pair_key(me["id"], i) for i in ids if i != me["id"]]
        async for c in db.contacts.find({"pair": {"$in": pairs}}, {"_id": 0}):
            other = c["to_id"] if c["from_id"] == me["id"] else c["from_id"]
            rel[other] = ({"contact": True, "face": faces.get(other)} if c["status"] == "accepted"
                          else {"ask_id": c["id"]} if c["to_id"] == me["id"] else {"asked": True})
    return [{**who[h["player_id"]], **rel.get(h["player_id"], {}), "x": h["x"], "z": h["z"]}
            for h in here if h["player_id"] in who]


# Talking happens only side by side; the room's one chat window (name: text) is seen by everyone in the room. Each pixel
# room has a booth (koppi) in its far corner: what is said inside it is seen only by those
# inside it.
KOPPI = 2  # tiles 0..1 x 0..1
SAY_MAX = 200
SAY_SHOW = 600  # the room's chat window shows the last ten minutes


def in_koppi(t: Optional[dict]) -> bool:
    return bool(t) and t["x"] < KOPPI and t["z"] < KOPPI


async def room_says(rid: str, me: dict) -> list:
    mine = await db.room_presence.find_one({"player_id": me["id"], "room": rid, "at": {"$gt": ago(ROOM_STAY)}}, {"_id": 0})
    says = await db.room_says.find({"room": rid, "at": {"$gt": ago(SAY_SHOW)}}, {"_id": 0}).sort("at", 1).to_list(60)
    t = now()
    return [{"id": m["id"], "from_id": m["from_id"], "from_name": m.get("from_name") or "", "text": m["text"], "koppi": bool(m.get("koppi")),
             "age_ms": int((t - datetime.fromisoformat(m["at"])).total_seconds() * 1000)}
            for m in says if not m.get("koppi") or m["from_id"] == me["id"] or in_koppi(mine)]


class RoomSay(BaseModel):
    text: str = Field(min_length=1, max_length=SAY_MAX)
    owner: Optional[str] = Field(None, max_length=64)


@api.post("/room/say")
async def room_say(body: RoomSay, x_token: Optional[str] = Header(None)):
    text = body.text.strip()
    if not text:
        raise HTTPException(422, "Kirjoita jotain")
    me = await current(x_token)
    o = await room_owner(body.owner, me)
    here = await db.room_presence.find({"room": o["id"], "at": {"$gt": ago(ROOM_STAY)}}, {"_id": 0}).to_list(200)
    mine = next((h for h in here if h["player_id"] == me["id"]), None)
    if not mine:
        raise HTTPException(403, "Et ole tässä huoneessa")
    need_face(me)
    near = [h for h in here if h["player_id"] != me["id"] and max(abs(h["x"] - mine["x"]), abs(h["z"] - mine["z"])) == 1]
    known = near and await db.contacts.count_documents(
        {"pair": {"$in": [pair_key(me["id"], h["player_id"]) for h in near]}, "status": "accepted"})
    if not known:
        raise HTTPException(403, "Puhua voi vain tutun vieressä")
    if await db.room_says.count_documents({"from_id": me["id"], "at": {"$gt": ago(60)}}) >= 20:
        raise HTTPException(429, "Hengähdä hetki")
    at = now()
    await db.room_says.insert_one({"id": new_id(), "room": o["id"], "from_id": me["id"], "from_name": me["name"], "text": text,
                                   "koppi": in_koppi(mine), "at": iso(at), "expire_at": at + timedelta(minutes=60)})
    return {"says": await room_says(o["id"], me)}


@api.get("/room")
async def room_get(owner: Optional[str] = Query(None, max_length=64), x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    o = await room_owner(owner, me)
    items = [] if o["id"] == HALL else await db.room_items.find({"player_id": o["id"]}, {"_id": 0, "img": 0}).sort("created_at", 1).to_list(1000)
    # For the owner: which pictures the server holds right now, and which old ones still live here.
    flags = {}
    if o["id"] == me["id"] and items:
        lent = {p["id"] for p in await db.room_pics.find({"player_id": me["id"]}, {"_id": 0, "id": 1}).to_list(2000)}
        old = {p["id"] for p in await db.room_items.find({"player_id": me["id"], "img": {"$exists": True}}, {"_id": 0, "id": 1}).to_list(2000)}
        flags = {i["id"]: {"pic": i["id"] in lent, "legacy": i["id"] in old} for i in items}
    return {"tiles": tiles_of(o), "height": ROOM_H, "can_add": me.get("room_added_day") != game_day_key(),
            "owner": public(o), "mine": o["id"] == me["id"], "my_figure": me.get("figure") or "tikku",
            "items": [{**room_item_out(i), **flags.get(i["id"], {})} for i in items], "people": await room_people(o["id"], me),
            "koppi": KOPPI, "says": await room_says(o["id"], me)}


class RoomWalk(BaseModel):
    # Up to the hall's size; checked against the room's own size below.
    x: int = Field(ge=0, lt=HALL_TILES)
    z: int = Field(ge=0, lt=HALL_TILES)
    owner: Optional[str] = Field(None, max_length=64)


@api.post("/room/walk")
async def room_walk(body: RoomWalk, x_token: Optional[str] = Header(None)):
    """Step into a room or walk to a tile in it (owner defaults to your own pixel)."""
    me = await current(x_token)
    o = await room_owner(body.owner, me)
    if body.x >= tiles_of(o) or body.z >= tiles_of(o):
        raise HTTPException(422, "Ruutu on huoneen ulkopuolella")
    if hall_blocked(o, body.x, body.z):
        raise HTTPException(409, "Concierge seisoo siinä")
    await db.room_presence.update_one({"player_id": me["id"]},
                                      {"$set": {"room": o["id"], "x": body.x, "z": body.z, "at": iso(now())}}, upsert=True)
    # At home, the owner's phone keeps lending its pictures; away, they are dropped.
    if o["id"] == me["id"]:
        await db.room_pics.update_many({"player_id": me["id"]}, {"$set": {"expire_at": pics_until()}})
    else:
        await db.room_pics.delete_many({"player_id": me["id"]})
    return {"people": await room_people(o["id"], me)}


class FigureIn(BaseModel):
    # The two figure models drawn by the game's maker: a stick figure and one in a dress.
    figure: Literal["tikku", "mekko"]


@api.post("/room/figure")
async def room_figure(body: FigureIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    await db.players.update_one({"id": me["id"]}, {"$set": {"figure": body.figure}})
    return {"figure": body.figure}


@api.post("/room/leave")
async def room_leave(x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    await db.room_presence.delete_one({"player_id": me["id"]})
    await db.room_pics.delete_many({"player_id": me["id"]})
    return {"ok": True}


@api.post("/room/items")
async def room_add(body: RoomItemIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if not PNG_DATA_URL.match(body.img):
        raise HTTPException(422, "Kuvan pitää olla PNG")
    if me.get("room_added_day") == game_day_key():
        raise HTTPException(429, "Päivän poiminta on jo tehty. Seuraavan esineen voit poimia huomenna klo 12.")
    where = await room_spot(me, body, body.size)
    it = {"id": new_id(), "player_id": me["id"], "size": body.size, **where, "created_at": iso(now())}
    await db.room_items.insert_one(dict(it))
    # The picture itself lives in the owner's phone; the server only holds it while they are home.
    await db.room_pics.insert_one({"id": it["id"], "player_id": me["id"], "img": body.img, "expire_at": pics_until()})
    await db.players.update_one({"id": me["id"]}, {"$set": {"room_added_day": game_day_key()}})
    return room_item_out(it)


# Room pictures live in their owner's phone. While the owner is at home, their phone lends the
# pictures to the server (kept PICS_SECONDS past the last sign of life), so visitors can see them;
# when the owner leaves they are dropped. Old pictures still kept on the server move into the
# owner's phone the next time they come home (POST /room/items/{iid}/local).
PICS_SECONDS = 120


def pics_until() -> datetime:
    return now() + timedelta(seconds=PICS_SECONDS)


class RoomPicIn(BaseModel):
    id: str = Field(max_length=64)
    img: str = Field(min_length=30, max_length=ROOM_IMG_MAX)


@api.post("/room/pics")
async def room_pics_lend(body: RoomPicIn, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    if not PNG_DATA_URL.match(body.img):
        raise HTTPException(422, "Kuvan pitää olla PNG")
    if not await db.room_items.find_one({"id": body.id, "player_id": me["id"]}):
        raise HTTPException(404, "Tavaraa ei löydy")
    await db.room_pics.update_one({"id": body.id}, {"$set": {"id": body.id, "player_id": me["id"], "img": body.img,
                                                              "expire_at": pics_until()}}, upsert=True)
    return {"ok": True}


@api.post("/room/items/{iid}/local")
async def room_item_local(iid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    it = await db.room_items.find_one({"id": iid, "player_id": me["id"]}, {"_id": 0})
    if not it:
        raise HTTPException(404, "Tavaraa ei löydy")
    if it.get("img"):
        await db.room_pics.update_one({"id": iid}, {"$set": {"id": iid, "player_id": me["id"], "img": it["img"],
                                                             "expire_at": pics_until()}}, upsert=True)
        await db.room_items.update_one({"id": iid}, {"$unset": {"img": ""}})
    return {"ok": True}


@api.post("/room/items/{iid}/move")
async def room_move(iid: str, body: RoomSpot, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    it = await db.room_items.find_one({"id": iid, "player_id": me["id"]}, {"_id": 0})
    if not it:
        raise HTTPException(404, "Tavaraa ei löydy")
    where = await room_spot(me, body, it.get("size", "midi"), it["id"])
    if where["on"] and await db.room_items.find_one({"player_id": me["id"], "on": it["id"]}):
        raise HTTPException(409, "Ota ensin sen päältä tavara pois")
    await db.room_items.update_one({"id": iid}, {"$set": where})
    # Whatever stood on it moves along.
    await db.room_items.update_many({"player_id": me["id"], "on": iid}, {"$set": {"x": where["x"], "z": where["z"]}})
    return room_item_out({**it, **where})


@api.delete("/room/items/{iid}")
async def room_delete(iid: str, x_token: Optional[str] = Header(None)):
    me = await current(x_token)
    r = await db.room_items.delete_one({"id": iid, "player_id": me["id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Tavaraa ei löydy")
    await db.room_pics.delete_one({"id": iid})
    # A thing standing on it drops to the floor, onto the tile that just came free.
    await db.room_items.update_many({"player_id": me["id"], "on": iid}, {"$set": {"on": None}})
    return {"ok": True}


app.include_router(api)

@app.middleware("http")
async def cookie_session(request: Request, call_next):
    token = request.cookies.get(COOKIE)
    if request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none"):
        token = None
    if token and not any(k == b"x-token" for k, _ in request.scope["headers"]):
        request.scope["headers"] = [*request.scope["headers"], (b"x-token", token.encode("latin-1", "ignore"))]
    response = await call_next(request)
    if request.method != "GET":
        CACHE.clear()
        try:
            await nudge_after(request, response.status_code)
        except Exception as exc:
            logging.getLogger(__name__).warning("ws nudge: %s", exc)
    return response


app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger("picsel")


@app.on_event("startup")
async def start_index_build():
    app.state.index_task = asyncio.create_task(ensure_indexes())
    app.state.red_task = asyncio.create_task(red_sweeper())


@app.on_event("shutdown")
async def shutdown_db_client():
    for task in (app.state.index_task, app.state.red_task):
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
    client.close()
