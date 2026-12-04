import asyncio
import os
import re
import secrets
import time
from collections import defaultdict, deque
from pathlib import Path
from fastapi import FastAPI, Request, WebSocket, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field
from starlette.concurrency import run_in_threadpool
from .commands import command
from .domain import (
    Args,
    Fault,
    Key,
    Workflow,
    MODELS,
    approval_state,
    quote,
    terms,
    validate,
)
from .store import SQLite, Firestore
from .seed import seed

ROOT = Path(__file__).resolve().parents[1]
LOCAL = os.getenv("APP_ENV") == "local" and not os.getenv("K_SERVICE")
DEV = os.getenv("DEV_AUTH") == "1"
ORG = os.getenv("APP_ORG", "demo")
STORAGE = os.getenv("STORAGE", "sqlite" if LOCAL else "firestore")
PROJECT = os.getenv("GOOGLE_CLOUD_PROJECT")
VOICE = os.getenv("VOICE_ENABLED") == "1"
ORIGINS = os.getenv(
    "APP_ORIGINS", "http://127.0.0.1:8000,http://localhost:8000,http://127.0.0.1:5173"
).split(",")
if not re.fullmatch(r"[\w-]{1,80}", ORG) or "*" in ORIGINS:
    raise RuntimeError("Configure a valid organization and explicit allowed origins.")
if not LOCAL and (
    DEV
    or STORAGE != "firestore"
    or not PROJECT
    or not os.getenv("FIREBASE_WEB_KEY")
    or os.getenv("FIREBASE_AUTH_EMULATOR_HOST")
    or os.getenv("FIRESTORE_EMULATOR_HOST")
    or any(not url.startswith("https://") for url in ORIGINS)
):
    raise RuntimeError(
        "Cloud requires Firestore, Firebase, HTTPS origins and disabled development authentication."
    )
if STORAGE not in ("sqlite", "firestore") or (VOICE and not PROJECT):
    raise RuntimeError("Check storage and Google Cloud project configuration.")
store = (
    SQLite(os.getenv("SQLITE_PATH", ROOT / ".data" / "local.sqlite"))
    if STORAGE == "sqlite"
    else Firestore(PROJECT)
)
if LOCAL and STORAGE == "sqlite":
    store.run(ORG, seed)
flow = Workflow(store)
app = FastAPI(title="Vyapaar Saathi", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
tokens = {}
windows = defaultdict(deque)
active = set()


def limited(key, n, seconds):
    t = time.monotonic()
    q = windows[key]
    while q and q[0] < t - seconds:
        q.popleft()
    if len(q) >= n:
        return True
    q.append(t)
    if len(windows) > 2048:
        for k in list(windows):
            if windows[k][-1] < t - 3600:
                del windows[k]
    return False


@app.middleware("http")
async def gate(req, call_next):
    if req.url.path.startswith("/api"):
        if req.headers.get("origin") and req.headers["origin"] not in ORIGINS:
            return JSONResponse({"message": "Origin denied."}, 403)
        if limited(("http", req.client.host), 480, 60):
            return JSONResponse(
                {"message": "Too many requests. Try again shortly."}, 429
            )
        if req.method == "POST":
            size = req.headers.get("content-length", "")
            if (
                not size.isdigit()
                or int(size) > 16384
                or req.headers.get("transfer-encoding")
            ):
                return JSONResponse({"message": "Invalid request size."}, 413)
    return await call_next(req)


@app.exception_handler(Fault)
async def fault(req, exc):
    return JSONResponse(exc.result, 403 if exc.result["status"] == "denied" else 409)


def identity(token):
    if DEV:
        item = tokens.get(token)
        if item and item["exp"] > time.time():
            return item
    else:
        try:
            import firebase_admin
            from firebase_admin import auth

            try:
                app_instance = firebase_admin.get_app()
            except ValueError:
                app_instance = firebase_admin.initialize_app(
                    options={"projectId": PROJECT}
                )
            claims = auth.verify_id_token(token, app=app_instance, check_revoked=True)
            if claims.get("org") == ORG and claims.get("role") in ("manager", "clerk"):
                return dict(
                    org=ORG, uid=claims["uid"], role=claims["role"], exp=claims["exp"]
                )
        except Exception:
            pass
    raise HTTPException(401, "Sign in to continue.")


def who(req):
    return identity(req.headers.get("authorization", "").removeprefix("Bearer "))


@app.get("/health")
def health():
    return {"status": "up"}


@app.get("/ready")
def ready():
    ok = store.run(ORG, lambda t: bool(t.get("organizations", "profile")))
    return JSONResponse({"ready": ok}, 200 if ok else 503)


@app.get("/api/config")
def config():
    return dict(
        local=DEV, voice=VOICE, firebaseKey=os.getenv("FIREBASE_WEB_KEY", ""), org=ORG
    )


@app.post("/api/local/{role}")
def local_login(role: str, req: Request):
    if (
        not DEV
        or role not in ("clerk", "manager")
        or req.client.host not in ("127.0.0.1", "::1", "testclient")
        or req.url.hostname not in ("127.0.0.1", "localhost", "testserver")
        or req.headers.get("x-forwarded-for")
    ):
        raise HTTPException(403, "Local sign-in requires a loopback connection.")
    for key in list(tokens):
        if tokens[key]["exp"] <= time.time():
            tokens.pop(key, None)
    token = secrets.token_urlsafe(32)
    tokens[token] = dict(
        org=ORG, uid="local-" + role, role=role, exp=time.time() + 3600
    )
    return {"token": token}


@app.get("/api/workspace/{sid}")
def workspace(sid: Key, req: Request):
    actor = who(req)

    def read(tx):
        d = tx.get("order_drafts", sid)
        if d and actor["uid"] != d["owner"]:
            d = None
        data = {
            key: tx.all(key)
            for key in ("products", "inventory", "customers", "orders", "approvals")
        }
        for ap in data["approvals"]:
            target = tx.get("order_drafts", ap["draft"])
            if ap["status"] == "pending" or (target and not target.get("order")):
                try:
                    ap["effective"] = approval_state(ap, target, quote(tx, target))
                except Fault:
                    ap["effective"] = "stale"
            else:
                ap["effective"] = ap["status"]
        events = tx.all("audit_events")
        checks = None
        if d and not d.get("order"):
            try:
                state, q, ap = validate(tx, d)
                checks = dict(status=state, quote=q, approval_state=ap)
                if d.get("confirmation") and (
                    state != "ready_for_confirmation"
                    or d["confirmation"]["terms"] != terms(q)
                ):
                    d = {**d, "confirmation": None}
            except Fault:
                pass
        return dict(
            **data,
            draft=d,
            check=checks,
            user=actor["role"],
            organization=tx.get("organizations", "profile"),
            events=sorted(
                [x for x in events if x["draft"] == sid], key=lambda x: x["at"]
            ),
            metrics=dict(
                success=len(data["orders"]),
                failed=sum(e["event"] == "Action declined" for e in events),
                failed_commits=sum(
                    e["event"] == "Action declined"
                    and e.get("action") == "commit_order"
                    for e in events
                ),
                duplicates=sum(e["event"] == "Duplicate prevented" for e in events),
            ),
        )

    return store.run(ORG, read)


@app.post("/api/tool/{sid}/{name}")
def tool(sid: Key, name: str, payload: dict, req: Request):
    return flow.call(who(req), sid, name, payload)


class Command(Args):
    revision: int = Field(ge=0)
    text: str = Field(min_length=1, max_length=450)


@app.post("/api/command/{sid}")
def text_command(sid: Key, payload: Command, req: Request):
    return command(flow, who(req), sid, payload.revision, payload.text)


@app.get("/api/schemas")
def schemas(req: Request):
    who(req)
    return {name: model.model_json_schema() for name, model in MODELS.items()}


@app.websocket("/api/live/{sid}")
async def live(ws: WebSocket, sid: Key):
    if (
        ws.headers.get("origin") not in ORIGINS
        or not VOICE
        or limited(("ws", ws.client.host), 20, 60)
    ):
        return await ws.close(code=1008)
    await ws.accept()
    key = None
    try:
        raw = await asyncio.wait_for(ws.receive_text(), 5)
        if len(raw) > 8192:
            return await ws.close(code=1008)
        actor = await run_in_threadpool(identity, raw)
        if (
            actor["role"] != "clerk"
            or (actor["uid"], sid) in active
            or len(active) >= 8
        ):
            return await ws.close(code=1008)
        key = (actor["uid"], sid)
        active.add(key)
        await run_in_threadpool(flow.call, actor, sid, "new_draft", {})
        from .voice import bridge

        await asyncio.wait_for(
            bridge(ws, flow, actor, sid), min(900, max(1, actor["exp"] - time.time()))
        )
    except Exception as exc:
        try:
            from .voice import connection_error

            await ws.send_json(
                {
                    "type": "error",
                    "message": connection_error(exc, LOCAL),
                }
            )
        except Exception:
            pass
    finally:
        if key:
            active.discard(key)
        try:
            await ws.close()
        except RuntimeError:
            pass


dist = ROOT / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="web")
