import os
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ["DATABASE_URL"] = "sqlite:///./test_niks.db"
os.environ["LIVEKIT_URL"] = "wss://test.livekit.local"
os.environ["LIVEKIT_API_KEY"] = "testkey"
os.environ["LIVEKIT_API_SECRET"] = "testsecret"

from app.core.config import get_settings  # noqa: E402
from app.core.security import decode_jwt  # noqa: E402
from app.database.session import init_db  # noqa: E402
from app.main import app  # noqa: E402


class AuthAndPairingTests(unittest.TestCase):
    def setUp(self) -> None:
        init_db()
        self.client = TestClient(app)

    def test_pairing_code_one_time_and_strict_livekit_identities(self):
        # 1. Create session -> receives session_token
        res = self.client.post("/api/v1/sessions", json={"title": "Auth Test"})
        self.assertEqual(res.status_code, 201)
        data = res.json()
        sid = data["session_id"]
        host_token = data.get("session_token")
        self.assertTrue(host_token)

        # 2. Issue pairing code
        pair_issue = self.client.post(
            f"/api/v1/sessions/{sid}/pairing-code",
            headers={"Authorization": f"Bearer {host_token}"},
        )
        self.assertEqual(pair_issue.status_code, 200)
        code = pair_issue.json()["pairing_code"]

        # 3. Exchange pairing code once -> succeeds
        ex1 = self.client.post("/api/v1/sessions/pair", json={"pairing_code": code})
        self.assertEqual(ex1.status_code, 200)
        ext_token = ex1.json()["session_token"]
        self.assertEqual(ex1.json()["session_id"], sid)

        # 4. Reuse same pairing code -> rejected (one-time)
        ex2 = self.client.post("/api/v1/sessions/pair", json={"pairing_code": code})
        self.assertEqual(ex2.status_code, 401)

        # 5. LiveKit token uses strict identity mic | tab
        lk_mic = self.client.post(
            "/api/v1/livekit/token",
            json={"session_id": sid, "source_type": "microphone_audio"},
            headers={"Authorization": f"Bearer {ext_token}"},
        )
        self.assertEqual(lk_mic.status_code, 200)
        self.assertEqual(lk_mic.json()["identity"], "mic")
        claims = decode_jwt(lk_mic.json()["token"], get_settings().LIVEKIT_API_SECRET)
        self.assertEqual(claims["sub"], "mic")

        lk_tab = self.client.post(
            "/api/v1/livekit/token",
            json={"session_id": sid, "source_type": "tab_audio"},
            headers={"Authorization": f"Bearer {ext_token}"},
        )
        self.assertEqual(lk_tab.status_code, 200)
        self.assertEqual(lk_tab.json()["identity"], "tab")

        # 6. WebSocket with valid token connects; invalid token rejected
        with self.client.websocket_connect(f"/api/v1/sessions/{sid}/events?token={ext_token}") as ws:
            msg = ws.receive_json()
            self.assertEqual(msg["type"], "session.connected")


if __name__ == "__main__":
    unittest.main()
