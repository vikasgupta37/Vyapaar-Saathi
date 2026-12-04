"""HTTP authorization checks and a fake upstream Gemini session for deterministic tests."""

import asyncio
import os
import tempfile
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from backend.domain import Workflow
from backend.seed import seed
from backend.store import SQLite
from backend.voice import bridge


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient

        cls.tmp = tempfile.TemporaryDirectory()
        with patch.dict(
            os.environ,
            dict(
                APP_ENV="local",
                DEV_AUTH="1",
                STORAGE="sqlite",
                VOICE_ENABLED="0",
                SQLITE_PATH=str(Path(cls.tmp.name) / "api.sqlite"),
            ),
        ):
            from backend.main import app
        cls.client = TestClient(app)
        cls.clerk = {
            "Authorization": "Bearer "
            + cls.client.post("/api/local/clerk", json={}).json()["token"]
        }

    @classmethod
    def tearDownClass(cls):
        cls.client.close()
        cls.tmp.cleanup()

    def test_auth_origin_and_size(self):
        self.assertEqual(self.client.get("/api/workspace/example").status_code, 401)
        self.assertEqual(
            self.client.post(
                "/api/local/manager", headers={"Origin": "https://example.org"}, json={}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                "/api/tool/test/new_draft",
                headers=self.clerk,
                json={"padding": "x" * 20000},
            ).status_code,
            413,
        )

    def test_signed_role_required(self):
        r = self.client.post(
            "/api/tool/demo/decide",
            headers=self.clerk,
            json={"approval": "a", "revision": 1, "decision": "approved"},
        )
        self.assertEqual((r.status_code, r.json()["status"]), (403, "denied"))
        r = self.client.get("/api/schemas", headers=self.clerk)
        self.assertIn("commit_order", r.json())
        self.assertEqual(self.client.get("/ready").status_code, 200)

    def test_production_fails_closed(self):
        import subprocess
        import sys

        env = {**os.environ, "K_SERVICE": "test", "DEV_AUTH": "1", "APP_ENV": "local"}
        result = subprocess.run(
            [sys.executable, "-c", "import backend.main"], env=env, capture_output=True
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"Cloud requires", result.stderr)


class FakeBrowser:
    def __init__(self):
        self.inbox = asyncio.Queue()
        self.events = asyncio.Queue()
        self.pcm = []

    async def send_json(self, msg):
        await self.events.put(msg)

    async def send_bytes(self, data):
        self.pcm.append(data)

    async def receive(self):
        return await self.inbox.get()

    async def until(self, kind):
        while True:
            msg = await asyncio.wait_for(self.events.get(), 3)
            if msg["type"] == kind:
                return msg


class FakeLive:
    def __init__(self):
        self.inbox = asyncio.Queue()
        self.replies = asyncio.Queue()
        self.say = []
        self.audio = asyncio.Queue()

    async def receive(self):
        yield await self.inbox.get()

    async def send_client_content(self, **args):
        self.say.append(args)

    async def send_tool_response(self, **args):
        await self.replies.put(args)

    async def send_realtime_input(self, **args):
        await self.audio.put(args)


try:
    from google.genai import types
except ImportError:
    types = None


@unittest.skipUnless(
    types, "Install backend/cloud-requirements.txt for SDK event tests"
)
class MockGeminiBridge(unittest.IsolatedAsyncioTestCase):
    def test_live_policy_error_identifies_project(self):
        from backend.voice import connection_error

        error = RuntimeError(
            "1008 None. Permission denied on resource project test-project."
        )
        with patch.dict(os.environ, {"GOOGLE_CLOUD_PROJECT": "test-project"}):
            self.assertIn(
                "denied Gemini Live access to test-project",
                connection_error(error, True),
            )

    async def test_native_frames_cancelled_tool_and_confirmed_order(self):
        import json

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        store = SQLite(Path(tmp.name) / "voice.sqlite")
        store.run("unit", seed)
        flow = Workflow(store)
        actor = dict(org="unit", uid="mock", role="clerk")
        sid = "voice-test"
        flow.call(actor, sid, "new_draft", {})
        flow.call(
            actor,
            sid,
            "update_order_draft",
            dict(
                revision=0,
                customer="C03",
                delivery="kal",
                lines=[dict(product="P01", quantity=1, unit="carton")],
            ),
        )
        ws, live = FakeBrowser(), FakeLive()

        @asynccontextmanager
        async def connect(**kwargs):
            self.assertEqual(kwargs["config"].response_modalities, ["AUDIO"])
            yield live

        async def close():
            pass

        sdk = SimpleNamespace(
            _api_client=SimpleNamespace(_websocket_ssl_ctx={}),
            aio=SimpleNamespace(live=SimpleNamespace(connect=connect), aclose=close),
        )

        async def send(**kwargs):
            await live.inbox.put(types.LiveServerMessage(**kwargs))

        with (
            patch("backend.voice.voice_credentials", return_value=object()),
            patch("google.genai.Client", return_value=sdk),
            patch.dict(os.environ, {"GOOGLE_CLOUD_PROJECT": "mock"}),
        ):
            task = asyncio.create_task(bridge(ws, flow, actor, sid))
            try:
                await ws.until("ready")
                await ws.inbox.put({"type": "websocket.receive", "bytes": bytes(960)})
                audio = await asyncio.wait_for(live.audio.get(), 2)
                self.assertEqual(audio["audio"].mime_type, "audio/pcm;rate=16000")
                await send(
                    tool_call={
                        "function_calls": [
                            {
                                "name": "update_order_draft",
                                "id": "old",
                                "args": {"revision": 1, "delivery": "2099-01-01"},
                            }
                        ]
                    }
                )
                await send(tool_call_cancellation={"ids": ["old"]})
                await send(server_content={"interrupted": True})
                await ws.until("interrupt")
                await asyncio.sleep(0.09)
                self.assertEqual(
                    flow.call(actor, sid, "get_approval_status", {})["draft"][
                        "revision"
                    ],
                    1,
                )
                await send(
                    tool_call={
                        "function_calls": [
                            {
                                "name": "prepare_order_confirmation",
                                "id": "review",
                                "args": {"revision": 1},
                            }
                        ]
                    }
                )
                reply = await asyncio.wait_for(live.replies.get(), 2)
                result = reply["function_responses"][0].response
                self.assertNotIn("challenge", result)
                await send(
                    server_content={
                        "output_transcription": {"text": result["readback"]},
                        "model_turn": {
                            "parts": [
                                {
                                    "inline_data": {
                                        "mime_type": "audio/pcm;rate=24000",
                                        "data": bytes(960),
                                    }
                                }
                            ]
                        },
                        "turn_complete": True,
                    }
                )
                marker = (await ws.until("turn_end"))["marker"]
                self.assertTrue(marker)
                self.assertEqual(len(ws.pcm), 1)
                await ws.inbox.put(
                    {
                        "type": "websocket.receive",
                        "text": json.dumps({"type": "played", "marker": marker}),
                    }
                )
                await asyncio.sleep(0.02)
                await send(
                    server_content={
                        "input_transcription": {"text": "Confirm order."},
                        "turn_complete": True,
                    }
                )
                await ws.until("turn_end")
                orders = store.run("unit", lambda t: t.all("orders"))
                self.assertEqual(len(orders), 1)
                self.assertIn(orders[0]["id"], str(live.say[-1]))
            finally:
                await ws.inbox.put({"type": "websocket.disconnect"})
                await asyncio.wait_for(task, 3)
