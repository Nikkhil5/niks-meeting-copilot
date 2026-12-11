"""Unit and integration tests for single-user NIKS v1 APIs, LiveKit tokens, Sarvam Realtime STT, and Agent bridge."""

import asyncio
import json
import os
import struct
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = "sqlite:///./test_niks.db"
os.environ["APP_ENV"] = "development"
os.environ["LIVEKIT_URL"] = "wss://test.livekit.cloud"
os.environ["LIVEKIT_API_KEY"] = "test_lk_key"
os.environ["LIVEKIT_API_SECRET"] = "test_lk_secret_1234567890"

from agents.audio_processor import (  # noqa: E402
    BoundedAudioQueue,
    convert_to_sarvam_pcm16,
    downmix_to_mono_int16,
)
from agents.sarvam_realtime_stt import SarvamRealtimeSTTClient  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.security import create_livekit_token, decode_jwt  # noqa: E402
from app.database.session import Base, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.schemas.transcript import TranscriptEvent  # noqa: E402
from app.services.event_bus import SessionEventBus  # noqa: E402


class TestSimplifiedLocalNiks(unittest.TestCase):
    def setUp(self) -> None:
        Base.metadata.drop_all(bind=engine)
        init_db()

    def test_audio_downmix_and_resample_to_16khz_mono(self):
        stereo_samples = []
        for _ in range(480):
            stereo_samples.extend([1000, 3000])
        raw_pcm = struct.pack(f"<{len(stereo_samples)}h", *stereo_samples)

        mono = downmix_to_mono_int16(raw_pcm, channels=2)
        self.assertEqual(len(mono), 480 * 2)
        self.assertEqual(struct.unpack("<h", mono[:2])[0], 2000)

        resampled = convert_to_sarvam_pcm16(raw_pcm, sample_rate=48000, channels=2)
        self.assertEqual(len(resampled), 160 * 2)

    def test_bounded_audio_queue_drops_oldest_on_overflow(self):
        q = BoundedAudioQueue(maxsize=2)
        q.put_nowait_drop_oldest(b"f1")
        q.put_nowait_drop_oldest(b"f2")
        q.put_nowait_drop_oldest(b"f3")

        self.assertEqual(q.dropped_frames, 1)
        self.assertEqual(q.qsize, 2)
        self.assertEqual(asyncio.run(q.get()), b"f2")
        self.assertEqual(asyncio.run(q.get()), b"f3")

    def test_sarvam_realtime_client_payload_and_parsing(self):
        client = SarvamRealtimeSTTClient(
            api_key="test_key",
            ws_url="wss://api.sarvam.ai/speech-to-text-realtime/ws",
            model="saaras:v4",
            language_code="auto",
        )
        uri = client.build_ws_uri()
        self.assertIn("wss://api.sarvam.ai/speech-to-text-realtime/ws", uri)
        self.assertIn("model=saaras%3Av4", uri)

        payload = json.loads(client.build_audio_payload(b"\x01\x00\x02\x00"))
        self.assertEqual(payload["event"], "audio_input")

        partial = client.parse_server_message(
            json.dumps({"event": "partial", "data": {"transcript": "hello world", "is_final": False}})
        )
        self.assertIsNotNone(partial)
        self.assertEqual(partial["kind"], "transcript")
        self.assertFalse(partial["is_final"])

        final = client.parse_server_message(
            json.dumps({"event": "final", "data": {"transcript": "hello world.", "is_final": True, "language_code": "en-IN"}})
        )
        self.assertIsNotNone(final)
        self.assertTrue(final["is_final"])
        self.assertEqual(final["text"], "hello world.")

    def test_livekit_token_generation_and_verification(self):
        lk_jwt = create_livekit_token(
            room_name="niks-room-1",
            identity="niks-tab_audio",
            metadata={"source_type": "tab_audio"},
            can_publish=True,
            can_subscribe=True,
        )
        settings = get_settings()
        lk_claims = decode_jwt(lk_jwt, settings.LIVEKIT_API_SECRET)
        self.assertEqual(lk_claims["iss"], settings.LIVEKIT_API_KEY)
        self.assertEqual(lk_claims["video"]["room"], "niks-room-1")
        self.assertTrue(lk_claims["video"]["roomJoin"])
        self.assertTrue(lk_claims["video"]["canPublish"])

    def test_transcript_event_ordering_and_deduplication(self):
        bus = SessionEventBus()
        sid = "sess-order-1"

        e2 = TranscriptEvent(
            event_id="ev-2",
            session_id=sid,
            sequence_number=2,
            text="second",
            is_final=True,
        )
        e1 = TranscriptEvent(
            event_id="ev-1",
            session_id=sid,
            sequence_number=1,
            text="first",
            is_final=True,
        )

        self.assertEqual(asyncio.run(bus.handle_transcript_event(e2)), [])
        res1 = asyncio.run(bus.handle_transcript_event(e1))
        self.assertEqual([r.sequence_number for r in res1], [1, 2])
        self.assertEqual(asyncio.run(bus.handle_transcript_event(e1)), [])

    def test_single_user_session_livekit_agent_bridge_ws_and_qa(self):
        client = TestClient(app)

        # 1. Create session
        resp = client.post("/api/v1/sessions", json={"title": "Local Sync"})
        self.assertEqual(resp.status_code, 201)
        session_data = resp.json()
        sid = session_data["session_id"]

        # 2. Get LiveKit token
        lk_resp = client.post(
            "/api/v1/livekit/token",
            json={"session_id": sid, "source_type": "tab_audio"},
        )
        self.assertEqual(lk_resp.status_code, 200)
        self.assertEqual(lk_resp.json()["room_name"], session_data["livekit_room"])

        # 3. Connect WebSocket & ingest transcript event via Agent HTTP bridge
        with client.websocket_connect(f"/api/v1/sessions/{sid}/events") as ws:
            connected_msg = ws.receive_json()
            self.assertEqual(connected_msg["type"], "session.connected")

            ingest_resp = client.post(
                f"/api/v1/sessions/{sid}/transcript-events",
                json={
                    "session_id": sid,
                    "source_type": "tab_audio",
                    "sequence_number": 1,
                    "text": "Let us ship on Friday.",
                    "is_final": True,
                },
            )
            self.assertEqual(ingest_resp.status_code, 200)
            self.assertEqual(ingest_resp.json()["emitted_count"], 1)

            ws_event = ws.receive_json()
            self.assertEqual(ws_event["type"], "transcription.final")
            self.assertEqual(ws_event["payload"]["text"], "Let us ship on Friday.")

        # 4. Verify transcript persisted in SQLite
        tr_resp = client.get(f"/api/v1/sessions/{sid}/transcripts")
        self.assertEqual(tr_resp.status_code, 200)
        self.assertEqual(tr_resp.json()["count"], 1)

        # 5. Mocked Gemini + RAG Q&A
        with patch("app.services.context_engine.rag_service.search_documents", return_value={"results": []}), patch(
            "app.services.context_engine.llm_gateway.generate_completion",
            return_value={
                "content": json.dumps(
                    {
                        "answer": "We decided to ship on Friday.",
                        "meeting_context": "Let us ship on Friday.",
                        "recommended_action": "Finalize QA",
                        "confidence": "high",
                    }
                )
            },
        ):
            qa_resp = client.post(
                "/api/v1/qa/ask",
                json={"session_id": sid, "question": "When are we shipping?"},
            )
            self.assertEqual(qa_resp.status_code, 200)
            self.assertEqual(qa_resp.json()["answer"], "We decided to ship on Friday.")

        # 6. End session
        end_resp = client.post(f"/api/v1/sessions/{sid}/end")
        self.assertEqual(end_resp.status_code, 200)
        self.assertEqual(end_resp.json()["status"], "ended")
