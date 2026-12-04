import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from backend.domain import Workflow, Fault
from backend.commands import command
from backend.seed import seed
from backend.store import SQLite
from backend.voice import SpeechGate


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "test.sqlite"
        self.store = SQLite(self.path)
        self.store.run("demo", seed)
        self.flow = Workflow(self.store)
        self.clerk = dict(org="demo", uid="c", role="clerk")
        self.manager = dict(org="demo", uid="m", role="manager")
        self.call("new_draft")

    def call(self, name, args=None, who=None, sid="session"):
        return self.flow.call(who or self.clerk, sid, name, args or {})

    def edit(self, customer="C03", qty=1, product="P01", revision=0, sid="session"):
        return self.call(
            "update_order_draft",
            dict(
                revision=revision,
                customer=customer,
                lines=[dict(product=product, unit="carton", quantity=qty)],
                delivery="kal",
            ),
            sid=sid,
        )

    def confirm(self, rev=1, sid="session"):
        p = self.call("prepare_order_confirmation", dict(revision=rev), sid=sid)
        self.call("confirm", dict(revision=rev, challenge=p["challenge"]), sid=sid)
        return p

    def commit(self, sid="session", rev=1):
        return self.call(
            "commit_order", dict(revision=rev, request_id="req-" + sid), sid=sid
        )

    def approval(self):
        self.edit("C01", 6)
        return self.call("request_credit_approval", dict(revision=1))["approval"]["id"]

    def decide(self, key, decision="approved", who=None):
        return self.call(
            "decide",
            dict(approval=key, revision=1, decision=decision),
            who or self.manager,
        )

    def rejects(self, code, fn, *args, **kw):
        with self.assertRaises(Fault) as caught:
            fn(*args, **kw)
        self.assertEqual(caught.exception.result["status"], code)

    def test_in_policy_exact_money_and_multiple_lines(self):
        self.edit(qty=2)
        p = self.confirm()
        self.assertEqual(
            (p["quote"]["items"][0]["units"], p["quote"]["total"]), (24, 117600)
        )
        self.assertEqual(self.commit()["order"]["status"], "committed")

    def test_ambiguous_names_and_units(self):
        for name, word in [("find_customer", "Sharma Stores"), ("find_product", "oil")]:
            r = self.call(name, {"query": word})
            self.assertEqual((r["status"], len(r["matches"])), ("clarification", 2))
        self.rejects(
            "clarification",
            command,
            self.flow,
            self.clerk,
            "session",
            0,
            "item 6 detergent",
        )

    def test_correction_and_calendar_date(self):
        self.edit("C01", 10)
        r = command(
            self.flow,
            self.clerk,
            "session",
            1,
            "item 6 cartons detergent; delivery kal",
        )
        d = r["draft"]
        self.assertEqual((d["revision"], d["lines"][0]["quantity"]), (2, 6))
        self.assertEqual(
            d["delivery"],
            str(datetime.now(ZoneInfo("Asia/Kolkata")).date() + timedelta(days=1)),
        )

    def test_insufficient_stock(self):
        self.edit(qty=2, product="P02")
        self.rejects("insufficient_stock", self.confirm)

    def test_credit_gate_and_exact_approval(self):
        key = self.approval()
        self.rejects("awaiting_approval", self.confirm)
        self.rejects("denied", self.decide, key, who=self.clerk)
        self.decide(key)
        self.rejects("approved", self.decide, key)
        q = self.confirm()["quote"]
        self.assertEqual((q["projected"], q["total"]), (5242000, 342000))
        self.commit()

    def test_rejected(self):
        self.decide(self.approval(), "rejected")
        self.rejects("rejected", self.confirm)

    def test_expired_approval(self):
        key = self.approval()
        self.decide(key)
        with patch("backend.domain.now", return_value=9999999999):
            self.rejects("approval_required", self.confirm)

    def test_correction_invalidates_both_gates(self):
        self.decide(self.approval())
        self.confirm()
        self.edit("C01", 7, revision=1)
        self.rejects("stale", self.commit)
        self.rejects("approval_required", self.commit, rev=2)
        self.assertIsNone(self.call("get_approval_status")["draft"]["confirmation"])

    def test_wrong_context_and_no_confirmation(self):
        self.edit()
        self.rejects("confirmation_required", self.commit)
        self.call("prepare_order_confirmation", {"revision": 1})
        self.rejects("stale", self.call, "confirm", dict(revision=1, challenge="wrong"))
        self.rejects("confirmation_required", self.commit)
        self.rejects(
            "denied",
            self.call,
            "get_approval_status",
            {},
            dict(org="different", uid="c", role="clerk"),
        )

    def test_persistent_response_loss_and_cancel_once(self):
        self.edit()
        self.confirm()
        o = self.commit()["order"]
        self.flow = Workflow(SQLite(self.path))
        self.assertEqual(self.commit()["order"]["id"], o["id"])
        self.rejects("denied", self.call, "cancel_order", dict(order_id=o["id"]))
        for _ in range(2):
            self.call("cancel_order", dict(order_id=o["id"]), self.manager)
        count, stock, credit = self.store.run(
            "demo",
            lambda tx: (
                len(tx.all("orders")),
                tx.get("inventory", "P01"),
                tx.get("customers", "C03"),
            ),
        )
        self.assertEqual((count, stock["reserved"], credit["committed"]), (1, 0, 0))

    def test_concurrent_last_carton(self):
        self.store.run(
            "demo",
            lambda t: t.put("inventory", {"id": "P02", "on_hand": 24, "reserved": 0}),
        )
        for sid in ["a", "b"]:
            self.call("new_draft", sid=sid)
            self.edit(product="P02", sid=sid)
            self.confirm(sid=sid)

        def attempt(sid):
            try:
                return self.commit(sid)["status"]
            except Fault as e:
                return e.result["status"]

        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(
                pool.map(attempt, ["a", "b"]), ["committed", "insufficient_stock"]
            )

    def test_changed_exposure_invalidates_approved_terms(self):
        self.decide(self.approval())
        self.confirm()
        self.store.run(
            "demo",
            lambda t: t.put(
                "customers", {**t.get("customers", "C01"), "receivables": 4950000}
            ),
        )
        self.rejects("approval_required", self.commit)

    def test_invalid_payload_and_combined_lines(self):
        self.rejects(
            "invalid", self.call, "update_order_draft", dict(revision=0, role="manager")
        )
        r = command(
            self.flow,
            self.clerk,
            "session",
            0,
            "customer Mehta Mart; item 2 cartons detergent; item 1 piece salt; delivery kal",
        )
        self.assertEqual(len(r["draft"]["lines"]), 2)
        self.assertEqual(self.confirm()["quote"]["total"], 119800)


class MockVoiceEvents(unittest.TestCase):
    quote = dict(
        customer="Mehta Mart",
        items=[dict(quantity=6, unit="carton", name="Detergent powder")],
        delivery="2026-12-02",
        total=342000,
    )

    def prepare(self, gate, revision, marker):
        from backend.readback import readback

        gate.prepare(dict(revision=revision, challenge=marker, quote=self.quote))
        gate.output_text(readback(self.quote))

    def test_trusted_transcript_only_after_playback(self):
        g = SpeechGate()
        self.prepare(g, 2, "marker")
        g.transcript("confirm order")
        self.assertIsNone(g.finish())
        self.prepare(g, 2, "marker")
        g.playback("other")
        g.transcript("confirm order")
        self.assertIsNone(g.finish())
        self.prepare(g, 2, "marker")
        g.playback("marker")
        g.transcript("confirm ")
        g.transcript("order.")
        self.assertEqual(g.finish(), (2, "marker"))
        self.assertIsNone(g.finish())

    def test_interruption_or_qualified_affirmation(self):
        for words in ["yes but six", "don't confirm order", "okay"]:
            gate = SpeechGate()
            self.prepare(gate, 1, "a")
            gate.playback("a")
            gate.transcript(words)
            self.assertIsNone(gate.finish())
        gate.clear()
        gate.playback("a")
        gate.transcript("confirm order")
        self.assertIsNone(gate.finish())

    def test_conflicting_second_summary_cannot_arm(self):
        gate = SpeechGate()
        self.prepare(gate, 1, "a")
        gate.output_text("Actually make it sixty cartons.")
        self.assertIsNone(gate.marker())
