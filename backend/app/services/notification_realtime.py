"""Authenticated per-user WebSocket room manager for real-time notifications."""

import asyncio
import threading
import uuid
from typing import Any

from fastapi import WebSocket


class NotificationBroker:
    """Delivers notification events strictly to authenticated connections of the target user."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._rooms: dict[uuid.UUID, set[WebSocket]] = {}
        self._loop: asyncio.AbstractEventLoop | None = None

    def capture_loop(self) -> None:
        """Capture the running asyncio event loop so sync services can dispatch broadcasts."""
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            self._loop = None

    def register(self, user_id: uuid.UUID, websocket: WebSocket) -> None:
        self.capture_loop()
        with self._lock:
            self._rooms.setdefault(user_id, set()).add(websocket)

    def unregister(self, user_id: uuid.UUID, websocket: WebSocket) -> None:
        with self._lock:
            sockets = self._rooms.get(user_id)
            if not sockets:
                return
            sockets.discard(websocket)
            if not sockets:
                self._rooms.pop(user_id, None)

    async def _send_to_room(self, user_id: uuid.UUID, payload: dict[str, Any]) -> None:
        with self._lock:
            targets = list(self._rooms.get(user_id, ()))
        if not targets:
            return
        stale: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.unregister(user_id, ws)

    def publish_to_user(self, user_id: uuid.UUID, payload: dict[str, Any]) -> None:
        """Schedule delivery to a specific user's room safely from sync or async context."""
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None

        if running is loop:
            loop.create_task(self._send_to_room(user_id, payload))
        else:
            asyncio.run_coroutine_threadsafe(self._send_to_room(user_id, payload), loop)


notification_broker = NotificationBroker()
