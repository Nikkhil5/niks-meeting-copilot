import asyncio
import os
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = "sqlite:///./test_niks.db"

from app.database.session import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.event_bus import event_bus  # noqa: E402


class EventReplayAndPersistenceTests(unittest.TestCase):
    def setUp(self) -> None:
        init_db()
        self.client = TestClient(app)

    def test_monotonic_seq_ephemeral_vs_durable_and_ws_replay(self):
        res = self.client.post("/api/v1/sessions", json={"title": "Replay Test"})
        self.assertEqual(res.status_code, 201)
        sid = res.json()["session_id"]

        async def _emit():
            e1 = await event_bus.publish_event(sid, "transcription.partial", {"text": "Hel"})
            e2 = await event_bus.publish_event(sid, "transcription.final", {"text": "Hello?"})
            e3 = await event_bus.publish_event(sid, "context.ready", {"text": "Hello?", "chunk_count": 1})
            e4 = await event_bus.publish_event(sid, "assistant.answer.delta", {"text": "Hi"})
            e5 = await event_bus.publish_event(sid, "assistant.answer.completed", {"text": "Hi there"})
            return [e1["seq"], e2["seq"], e3["seq"], e4["seq"], e5["seq"]]

        seqs = asyncio.run(_emit())
        self.assertEqual(seqs, sorted(seqs))
        self.assertEqual(len(set(seqs)), 5)

        # Reconnect with last_seq=seq[1] -> replays only durable events > seq[1] (context.ready, answer.completed)
        with self.client.websocket_connect(f"/api/v1/sessions/{sid}/events?last_seq={seqs[1]}") as ws:
            conn = ws.receive_json()
            self.assertEqual(conn["type"], "session.connected")
            r1 = ws.receive_json()
            r2 = ws.receive_json()
            self.assertEqual(r1["type"], "context.ready")
            self.assertEqual(r2["type"], "assistant.answer.completed")


if __name__ == "__main__":
    unittest.main()
