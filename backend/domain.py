import os
import time
from datetime import date, datetime, timedelta
from secrets import token_hex
from zoneinfo import ZoneInfo
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, ValidationError

Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")]
Count = Annotated[int, Field(ge=1, le=100000, strict=True)]


class Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Search(Args):
    query: str = Field(min_length=1, max_length=100)


class Version(Args):
    revision: int = Field(ge=0)


class Line(Args):
    product: Key
    quantity: Count
    unit: Literal["carton", "piece"]


class Edit(Version):
    customer: Key | None = None
    lines: list[Line] | None = Field(default=None, min_length=1, max_length=12)
    delivery: str | None = Field(default=None, max_length=20)


class Confirm(Version):
    challenge: Key


class Commit(Version):
    request_id: Key


class Order(Args):
    order_id: Key


class Decision(Args):
    approval: Key
    revision: int
    decision: Literal["approved", "rejected"]
    reason: str = Field(default="", max_length=250)


MODELS = {
    "find_customer": Search,
    "find_product": Search,
    "update_order_draft": Edit,
    "validate_order": Version,
    "request_credit_approval": Version,
    "get_approval_status": Args,
    "prepare_order_confirmation": Version,
    "commit_order": Commit,
    "get_order_status": Order,
    "cancel_order": Order,
    "new_draft": Args,
    "confirm": Confirm,
    "decide": Decision,
}
LIVE_TOOLS = tuple(
    list(MODELS)[:9]
)  # Cancellation uses an authenticated manager screen.


class Fault(Exception):
    def __init__(self, code, message, **details):
        self.result = dict(status=code, message=message, **details)
        super().__init__(message)


def require(ok, code, message):
    if not ok:
        raise Fault(code, message)


def now():
    return time.time()


def uid(prefix):
    return prefix + "-" + token_hex(8)


PROCESS_CLOCK = uid("clock")


def row(tx, table, key):
    result = tx.get(table, key)
    require(result is not None, "not_found", "Record unavailable.")
    return result


def audit(tx, user, event, draft, **details):
    tx.put(
        "audit_events",
        dict(id=uid("ev"), at=now(), user=user, event=event, draft=draft, **details),
    )


def resolve_date(value):
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    if value.lower() in ("kal", "tomorrow", "कल"):
        return str(today + timedelta(days=1))
    if value.lower() in ("today", "aaj", "आज"):
        return str(today)
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise Fault("clarification", "Give a delivery date, today, or tomorrow.")
    require(parsed >= today, "clarification", "Choose today or a future delivery date.")
    return parsed.isoformat()


def find(tx, table, query):
    def normalized(value):
        return " ".join(value.casefold().replace("·", " ").replace("-", " ").split())

    q = normalized(query)
    items = tx.all(table)

    def names(item):
        return [
            normalized(s) for s in [item["id"], item["name"], *item.get("aliases", [])]
        ]

    exact = [i for i in items if q in names(i)]
    matches = exact or [i for i in items if q and any(q in label for label in names(i))]
    return dict(
        status="resolved" if len(matches) == 1 else "clarification",
        matches=[dict(id=i["id"], name=i["name"]) for i in matches],
    )


def quote(tx, d):
    require(
        d.get("customer") and d.get("lines") and d.get("delivery"),
        "clarification",
        "Choose a retailer, order line and delivery date.",
    )
    resolve_date(d["delivery"])
    c = row(tx, "customers", d["customer"])
    items = []
    for line in d["lines"]:
        p = row(tx, "products", line["product"])
        stock = row(tx, "inventory", p["id"])
        units = line["quantity"] * (p["pack"] if line["unit"] == "carton" else 1)
        price = c["prices"].get(p["id"], p["price"])
        available = stock["on_hand"] - stock["reserved"]
        items.append(
            dict(
                **line,
                name=p["name"],
                units=units,
                pack=p["pack"],
                price=price,
                amount=units * price,
                available=available,
            )
        )
    total = sum(x["amount"] for x in items)
    exposure = c["receivables"] + c["committed"]
    return dict(
        customer=c["name"],
        delivery=d["delivery"],
        items=items,
        total=total,
        current=exposure,
        projected=exposure + total,
        limit=c["limit"],
        exception=exposure + total > c["limit"],
        stock_ok=all(x["units"] <= x["available"] for x in items),
    )


def terms(q):
    return {
        **q,
        "items": [{k: v for k, v in x.items() if k != "available"} for x in q["items"]],
        "stock_ok": True,
    }


def approval_state(a, d, q):
    if a["revision"] != d["revision"] or a["terms"] != terms(q):
        return "stale"
    if now() >= a["expires"]:
        return "expired"
    return a["status"]


def validate(tx, d):
    q = quote(tx, d)
    a = tx.get("approvals", d["approval"]) if d.get("approval") else None
    state = approval_state(a, d, q) if a else None
    if not q["stock_ok"]:
        status = "insufficient_stock"
    elif q["exception"] and state != "approved":
        status = {"pending": "awaiting_approval", "rejected": "rejected"}.get(
            state, "approval_required"
        )
    else:
        status = "ready_for_confirmation"
    return status, q, state


class Workflow:
    def __init__(self, store):
        self.store = store

    def call(self, actor, session, name, payload, active=None):
        require(name in MODELS, "invalid", "Unknown workflow action.")
        try:
            args = MODELS[name].model_validate(payload).model_dump(exclude_none=True)
        except ValidationError:
            raise Fault("invalid", "Check the fields and units for this action.")
        started = time.monotonic()

        def execute(tx):
            require(
                active is None or active(), "stale", "The voice turn was interrupted."
            )
            result = self.execute(tx, actor, session, name, args)
            require(
                active is None or active(), "stale", "The voice turn was interrupted."
            )
            return result

        try:
            result = self.store.run(actor["org"], execute)
        except Fault as exc:
            outcome = exc.result["status"]
            self.store.run(
                actor["org"],
                lambda t: audit(
                    t,
                    actor["uid"],
                    "Action declined",
                    session,
                    action=name,
                    outcome=outcome,
                ),
            )
            raise
        return {**result, "tool_ms": round((time.monotonic() - started) * 1000, 2)}

    def execute(self, tx, actor, sid, name, a):
        user, role = actor["uid"], actor["role"]
        if name in ("find_customer", "find_product"):
            return find(
                tx, "customers" if name == "find_customer" else "products", a["query"]
            )
        if name == "get_order_status":
            return dict(status="ok", order=row(tx, "orders", a["order_id"]))
        if name == "cancel_order":
            require(role == "manager", "denied", "A manager must cancel the order.")
            o = row(tx, "orders", a["order_id"])
            if o["status"] != "cancelled":
                self.reserve(tx, o, -1)
                o["status"] = "cancelled"
                tx.put("orders", o)
                d = row(tx, "order_drafts", o["draft"])
                d["state"] = "cancelled"
                tx.put("order_drafts", d)
                audit(tx, user, "Order cancelled", d["id"], order=o["id"])
            return dict(status="cancelled", order=o)
        if name == "decide":
            require(role == "manager", "denied", "Manager access required.")
            approval = row(tx, "approvals", a["approval"])
            d = row(tx, "order_drafts", approval["draft"])
            q = quote(tx, d)
            status = approval_state(approval, d, q)
            require(
                status == "pending"
                and a["revision"] == d["revision"]
                and d["approval"] == approval["id"],
                status if status != "pending" else "stale",
                "Request is no longer pending for this revision.",
            )
            approval.update(
                status=a["decision"], reason=a["reason"], manager=user, decided=now()
            )
            tx.put("approvals", approval)
            d["state"] = validate(tx, d)[0]
            tx.put("order_drafts", d)
            audit(tx, user, "Credit " + a["decision"], d["id"], revision=d["revision"])
            return dict(status=a["decision"])
        require(role == "clerk", "denied", "Order clerk access required.")
        d = tx.get("order_drafts", sid)
        if name == "new_draft":
            if not d:
                d = dict(
                    id=sid,
                    owner=user,
                    revision=0,
                    state="draft",
                    lines=[],
                    customer=None,
                    delivery=None,
                    created=now(),
                    clock=PROCESS_CLOCK,
                    started=time.monotonic(),
                    approval=None,
                    confirmation=None,
                )
                tx.put("order_drafts", d)
            require(d["owner"] == user, "denied", "Draft unavailable.")
            return dict(status=d["state"], draft=d)
        require(d and d["owner"] == user, "denied", "Draft unavailable.")
        if name == "commit_order":
            previous = tx.get("operation_requests", a["request_id"])
            require(
                not previous or previous["draft"] == sid,
                "key_conflict",
                "Request ID already used for another draft.",
            )
        if name == "commit_order" and d.get("order") and a["revision"] == d["revision"]:
            o = row(tx, "orders", d["order"])
            audit(tx, user, "Duplicate prevented", sid, order=o["id"])
            return dict(status=o["status"], order=o, duplicate=True)
        if name == "get_approval_status":
            if d.get("order"):
                return dict(status=d["state"], order=row(tx, "orders", d["order"]))
            return dict(
                status=validate(tx, d)[0]
                if d["lines"] and d["delivery"] and d["customer"]
                else d["state"],
                draft=d,
            )
        require(
            not d.get("order"), "closed", "This order is closed. Start a new draft."
        )
        require(
            a["revision"] == d["revision"],
            "stale",
            "Draft changed. Review the latest revision.",
        )
        if name == "update_order_draft":
            changes = {k: v for k, v in a.items() if k != "revision"}
            if "customer" in changes:
                row(tx, "customers", changes["customer"])
            if "lines" in changes:
                keys = [i["product"] for i in changes["lines"]]
                require(
                    len(keys) == len(set(keys)),
                    "invalid",
                    "Combine repeated product lines.",
                )
                for key in keys:
                    row(tx, "products", key)
            if "delivery" in changes:
                changes["delivery"] = resolve_date(changes["delivery"])
            if any(d.get(k) != v for k, v in changes.items()):
                d.update(
                    **changes,
                    revision=d["revision"] + 1,
                    approval=None,
                    confirmation=None,
                    state="draft",
                )
                if d["customer"] and d["lines"] and d["delivery"]:
                    d["state"] = validate(tx, d)[0]
                tx.put("order_drafts", d)
                audit(tx, user, "Draft updated", sid, revision=d["revision"])
            return dict(status=d["state"], draft=d)
        status, q, apstate = validate(tx, d)
        result = dict(
            status=status, quote=q, approval_state=apstate, revision=d["revision"]
        )
        if name == "validate_order":
            return result
        if name == "request_credit_approval":
            if status == "awaiting_approval":
                return result
            require(
                status == "approval_required",
                status,
                "This draft cannot request approval.",
            )
            ap = tx.put(
                "approvals",
                dict(
                    id=uid("ap"),
                    draft=sid,
                    revision=d["revision"],
                    terms=terms(q),
                    status="pending",
                    created=now(),
                    expires=now() + int(os.getenv("APPROVAL_TTL", "300")),
                ),
            )
            d.update(approval=ap["id"], state="awaiting_approval", confirmation=None)
            tx.put("order_drafts", d)
            audit(tx, user, "Approval requested", sid, revision=d["revision"])
            return dict(status=d["state"], approval=ap)
        require(
            status == "ready_for_confirmation",
            status,
            "Review stock, credit and approval before continuing.",
        )
        if name == "prepare_order_confirmation":
            d.update(
                state=status,
                confirmation=dict(
                    id=uid("review"),
                    revision=d["revision"],
                    terms=terms(q),
                    session=sid,
                    accepted=False,
                ),
            )
            audit(tx, user, "Read-back prepared", sid, revision=d["revision"])
            tx.put("order_drafts", d)
            return dict(**result, challenge=d["confirmation"]["id"])
        c = d.get("confirmation")
        require(
            c
            and c["session"] == sid
            and c["revision"] == d["revision"]
            and c["terms"] == terms(q),
            "confirmation_required",
            "Review the current order summary first.",
        )
        if name == "confirm":
            require(c["id"] == a["challenge"], "stale", "Review the latest summary.")
            c.update(accepted=True, at=now(), by=user)
            d["state"] = "confirmed"
            audit(
                tx,
                user,
                "Clerk confirmed",
                sid,
                revision=d["revision"],
                challenge=c["id"],
            )
            tx.put("order_drafts", d)
            return dict(status="confirmed")
        require(
            c["accepted"],
            "confirmation_required",
            "Waiting for explicit clerk confirmation.",
        )
        require(
            not tx.get("operation_requests", a["request_id"]),
            "key_conflict",
            "Request ID already used.",
        )
        order = dict(
            id=uid("VS").upper(),
            draft=sid,
            revision=d["revision"],
            customer_id=d["customer"],
            quote=q,
            created=now(),
            status="committed",
            approval=d["approval"],
            completion_seconds=round(
                max(
                    0,
                    time.monotonic() - d["started"]
                    if d.get("clock") == PROCESS_CLOCK
                    else now() - d["created"],
                ),
                2,
            ),
        )
        self.reserve(tx, order, 1)
        tx.put("orders", order)
        tx.put(
            "operation_requests", dict(id=a["request_id"], order=order["id"], draft=sid)
        )
        d.update(state="committed", order=order["id"])
        tx.put("order_drafts", d)
        audit(tx, user, "Order saved", sid, order=order["id"])
        return dict(status="committed", order=order)

    @staticmethod
    def reserve(tx, order, direction):
        for i in order["quote"]["items"]:
            stock = row(tx, "inventory", i["product"])
            stock["reserved"] += direction * i["units"]
            tx.put("inventory", stock)
        c = row(tx, "customers", order["customer_id"])
        c["committed"] += direction * order["quote"]["total"]
        tx.put("customers", c)
