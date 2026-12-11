"""Standalone LiveKit Agent worker entrypoint (`python -m agents.entrypoint`)."""

import asyncio
import logging
import signal
import sys
from pathlib import Path

# Ensure backend/ is on sys.path when invoked as a script or module
_BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from agents.meeting_agent import MeetingRoomAgent
from agents.session_manager import agent_session_manager
from app.core.config import get_settings
from app.database.session import db_session_scope, init_db
from app.models.db_models import MeetingSession

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("agents.entrypoint")


async def watch_active_sessions(poll_interval: float = 2.0) -> None:
    """Poll active MeetingSessions and ensure each has an isolated LiveKit agent task."""
    init_db()
    known_active: set[str] = set()
    agents_by_id: dict[str, MeetingRoomAgent] = {}

    while True:
        with db_session_scope() as db:
            active_rows = (
                db.query(MeetingSession)
                .filter(MeetingSession.status.in_(["active", "paused"]))
                .all()
            )
            current_ids = {r.id for r in active_rows}

            for row in active_rows:
                if row.id not in known_active:
                    agent = MeetingRoomAgent(
                        session_id=row.id,
                        room_name=row.livekit_room,
                    )
                    agent.set_paused(row.status == "paused")
                    agents_by_id[row.id] = agent
                    task = asyncio.create_task(agent.run())
                    agent_session_manager.register(row.id, task)
                    known_active.add(row.id)
                    logger.info("Spawned agent for session %s (room=%s)", row.id, row.livekit_room)
                else:
                    agent = agents_by_id.get(row.id)
                    if agent is not None:
                        agent.set_paused(row.status == "paused")

            for ended_id in list(known_active - current_ids):
                await agent_session_manager.stop_session(ended_id)
                agents_by_id.pop(ended_id, None)
                known_active.discard(ended_id)

        await asyncio.sleep(poll_interval)


async def main() -> None:
    settings = get_settings()
    if not settings.LIVEKIT_URL or not settings.LIVEKIT_API_KEY or not settings.LIVEKIT_API_SECRET:
        logger.error("LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET must be set to run the LiveKit agent.")
        return

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    watcher = asyncio.create_task(watch_active_sessions())
    await stop_event.wait()
    watcher.cancel()
    await agent_session_manager.shutdown_all()


if __name__ == "__main__":
    asyncio.run(main())
