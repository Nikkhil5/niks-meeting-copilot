"""Isolated per-session LiveKit room worker registry and lifecycle manager."""

import asyncio
import logging
from typing import Dict, Optional

logger = logging.getLogger(__name__)


class AgentSessionManager:
    """Tracks active LiveKit agent tasks by session_id so sessions never mix audio."""

    def __init__(self) -> None:
        self._tasks: Dict[str, asyncio.Task] = {}

    def register(self, session_id: str, task: asyncio.Task) -> None:
        existing = self._tasks.get(session_id)
        if existing and not existing.done():
            existing.cancel()
        self._tasks[session_id] = task

    async def stop_session(self, session_id: str) -> None:
        task = self._tasks.pop(session_id, None)
        if task and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        logger.info("Stopped agent session %s", session_id)

    async def shutdown_all(self) -> None:
        for sid in list(self._tasks.keys()):
            await self.stop_session(sid)

    def get_active_count(self) -> int:
        return sum(1 for t in self._tasks.values() if not t.done())


agent_session_manager = AgentSessionManager()
