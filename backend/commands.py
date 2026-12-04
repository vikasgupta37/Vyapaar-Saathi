"""Small, explicit text grammar for offline operation. No simulated Gemini."""

import re
from .domain import Fault


def command(flow, actor, sid, revision, text):
    text = text.strip()
    names = {
        "check": "validate_order",
        "request approval": "request_credit_approval",
        "review": "prepare_order_confirmation",
        "status": "get_approval_status",
    }
    if text.lower() in names:
        name = names[text.lower()]
        return flow.call(
            actor,
            sid,
            name,
            {} if name == "get_approval_status" else {"revision": revision},
        )
    edits = {}
    for section in text.split(";"):
        parts = section.strip().split(maxsplit=1)
        if len(parts) != 2:
            raise Fault(
                "clarification",
                "Use customer NAME; item QTY UNIT PRODUCT; delivery DATE.",
            )
        field, value = parts
        if field.lower() == "customer":
            result = flow.call(actor, sid, "find_customer", {"query": value})
            if result["status"] != "resolved":
                return {
                    **result,
                    "section": section.strip(),
                    "message": "Choose the exact retailer, including branch.",
                }
            edits["customer"] = result["matches"][0]["id"]
        elif field.lower() == "item":
            match = re.fullmatch(r"(\d+)\s+(cartons?|pieces?)\s+(.+)", value, re.I)
            if not match:
                raise Fault(
                    "clarification", "Specify quantity, carton or piece, and product."
                )
            result = flow.call(actor, sid, "find_product", {"query": match[3]})
            if result["status"] != "resolved":
                return {
                    **result,
                    "section": section.strip(),
                    "message": "Choose the exact product.",
                }
            edits.setdefault("lines", []).append(
                dict(
                    product=result["matches"][0]["id"],
                    quantity=int(match[1]),
                    unit=match[2].lower().rstrip("s"),
                )
            )
        elif field.lower() == "delivery":
            edits["delivery"] = value
        else:
            raise Fault(
                "clarification",
                "Use customer, item, delivery, check, request approval, review, or status.",
            )
    return flow.call(actor, sid, "update_order_draft", dict(revision=revision, **edits))
