"""Tests for QuestionDetector, RealtimeContextPrefetcher, Sarvam VAD, and RealtimeIntelligenceEngine."""

import asyncio
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = "sqlite:///./test_niks.db"

from agents.question_detector import QuestionDetector  # noqa: E402
from agents.realtime_intelligence import RealtimeIntelligenceEngine, UtteranceState  # noqa: E402
from agents.sarvam_realtime_stt import SarvamRealtimeSTTClient  # noqa: E402
from app.services.realtime_context import RealtimeContextPrefetcher  # noqa: E402


class TestRealtimeIntelligence(unittest.TestCase):
    def test_question_detector_english_hindi_hinglish_followups_and_statements(self):
        detector = QuestionDetector()

        # English
        for q in (
            "What is your experience with FastAPI?",
            "How do you handle high concurrency?",
            "Walk me through your RAG architecture",
            "Can you explain WebRTC signaling?",
        ):
            res = detector.detect(q, is_final=True)
            self.assertTrue(res["is_candidate"], f"Expected candidate for: {q}")

        # Hindi & Hinglish
        for q in (
            "Kya aap microservices architecture samjhao?",
            "Isko kaise handle karte ho?",
            "Kaise karoge scaling is system ki?",
        ):
            res = detector.detect(q, is_final=True)
            self.assertTrue(res["is_candidate"], f"Expected candidate for: {q}")

        # Contextual follow-ups
        for q in ("And what about performance?", "Why did you choose it?"):
            res = detector.detect(q, is_final=True)
            self.assertTrue(res["is_candidate"], f"Expected follow-up candidate for: {q}")
            self.assertEqual(res["question_type"], "follow_up")

        # Ordinary statements must NOT trigger
        for s in (
            "I worked on a project.",
            "That sounds interesting.",
            "I used Python and FastAPI.",
            "We deployed the application yesterday.",
        ):
            res = detector.detect(s, is_final=True)
            self.assertFalse(res["is_candidate"], f"Unexpected candidate for statement: {s}")

        # Incomplete partial fragment
        inc = detector.detect("What is the", is_final=False)
        self.assertTrue(inc["needs_more_context"])

    def test_sarvam_vad_configs_and_event_parsing(self):
        for vad_ms in (400, 600, 800):
            client = SarvamRealtimeSTTClient(api_key="test", silence_duration_ms=vad_ms, stream_type="fast")
            uri = client.build_ws_uri()
            self.assertIn("stream_type=fast", uri)
            self.assertIn(f"silence_duration_ms={vad_ms}", uri)

        vad_start = SarvamRealtimeSTTClient.parse_server_message('{"type":"events","data":{"signal_type":"START_SPEECH"}}')
        self.assertEqual(vad_start["kind"], "vad")
        self.assertEqual(vad_start["event"], "vad.speech_start")

        vad_end = SarvamRealtimeSTTClient.parse_server_message('{"type":"events","data":{"signal_type":"END_SPEECH"}}')
        self.assertEqual(vad_end["kind"], "vad")
        self.assertEqual(vad_end["event"], "vad.speech_end")

    def test_context_prefetch_cancellation_and_memory_bounds(self):
        async def _run():
            prefetcher = RealtimeContextPrefetcher(debounce_seconds=0.05, max_chunks=2)
            mem = prefetcher.get_memory("s1")
            for i in range(15):
                mem.add_utterance(f"utterance {i}")
            self.assertEqual(len(mem.recent_utterances), 12)

            with patch("app.services.realtime_context.rag_service.search_documents", return_value={"results": [{"content": "doc1"}]}) as mock_search:
                t1 = prefetcher.schedule_prefetch("s1", "What is FastAPI?")
                t2 = prefetcher.schedule_prefetch("s1", "How does ChromaDB store embeddings?")
                await asyncio.sleep(0.08)
                self.assertTrue(t1.cancelled())
                ctx = await prefetcher.get_or_prepare_context("s1", "How does ChromaDB store embeddings?")
                self.assertEqual(len(ctx.rag_chunks), 1)

                # Follow-up query rewrite uses last Q&A turn for ChromaDB search
                mem.add_qa("How does ChromaDB store embeddings?", "It stores vectors in HNSW.")
                await prefetcher.get_or_prepare_context("s1", "How would you scale it?")
                called_query = mock_search.call_args[0][0]
                self.assertIn("ChromaDB", called_query)
                prefetcher.clear_session("s1")

        asyncio.run(_run())

    def test_realtime_engine_streaming_cancellation_and_dedup(self):
        async def _run():
            events = []

            async def _publish(ev_type, payload):
                events.append((ev_type, payload))

            engine = RealtimeIntelligenceEngine("sess-rt-1", _publish)

            async def _fake_stream(*args, **kwargs):
                for tok in ("FastAPI ", "is ", "fast."):
                    await asyncio.sleep(0.01)
                    yield tok

            with patch("app.services.realtime_context.rag_service.search_documents", return_value={"results": []}), patch(
                "agents.realtime_intelligence.llm_gateway.generate_completion_stream",
                side_effect=_fake_stream,
            ):
                await engine.handle_vad_event("vad.speech_start")
                await engine.handle_partial_transcript("What is FastAPI")
                await engine.handle_partial_transcript("What is FastAPI?")
                await engine.handle_vad_event("vad.speech_end")
                await engine.handle_final_transcript("What is FastAPI?", source_type="tab_audio")
                # Duplicate final should be suppressed
                await engine.handle_final_transcript("What is FastAPI?", source_type="tab_audio")
                if engine._debounce_task is not None:
                    await engine._debounce_task
                if engine._active_answer_task is not None:
                    await engine._active_answer_task

                types = [t for t, _ in events]
                self.assertNotIn("question.candidate", types)
                self.assertIn("question.detected", types)
                self.assertIn("context.preparing", types)
                self.assertIn("context.ready", types)
                self.assertIn("assistant.answer.started", types)
                self.assertIn("assistant.answer.delta", types)
                self.assertIn("assistant.answer.completed", types)
                self.assertEqual(types.count("question.detected"), 1)

                completed_payload = [p for t, p in events if t == "assistant.answer.completed"][0]
                self.assertEqual(completed_payload["text"], "FastAPI is fast.")
                self.assertIn("latency_ms", completed_payload)
                self.assertEqual(engine.state, UtteranceState.ANSWER_COMPLETED)
                await engine.cleanup()

        asyncio.run(_run())
