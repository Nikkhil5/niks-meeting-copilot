import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient

from app.main import app
from app.database.session import SessionLocal
from app.models.db_models import MeetingSession
from app.schemas.transcript import StructuredQAResponse


class TestQASessionIsolation(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_missing_session_id_returns_422(self):
        res = self.client.post("/api/v1/qa/ask", json={"question": "What is my role?"})
        self.assertEqual(res.status_code, 422)

    def test_unknown_session_id_returns_404(self):
        res = self.client.post(
            "/api/v1/qa/ask",
            json={"question": "What is my role?", "session_id": "nonexistent-session-999"},
        )
        self.assertEqual(res.status_code, 404)

    def test_valid_session_id_succeeds(self):
        db = SessionLocal()
        try:
            sess = MeetingSession(
                id="valid-qa-session-1",
                title="QA Isolation Test",
                livekit_room="niks-room-valid-qa",
                status="active",
            )
            db.merge(sess)
            db.commit()
        finally:
            db.close()

        mock_resp = StructuredQAResponse(
            answer="Test answer",
            key_points=["Point 1"],
            sources=[],
            confidence="high",
            model_used="gemini-3.5-flash-lite",
        )
        with patch("app.api.v1.qa.context_engine.answer_question", return_value=mock_resp) as mock_ans:
            res = self.client.post(
                "/api/v1/qa/ask",
                json={"question": "What is my role?", "session_id": "valid-qa-session-1"},
            )
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["answer"], "Test answer")
            mock_ans.assert_called_once()
            self.assertEqual(mock_ans.call_args.kwargs["session_id"], "valid-qa-session-1")


if __name__ == "__main__":
    unittest.main()
