"""
LangChain-based conversational memory.
Each session is keyed by session_id; the message history is stored in memory
(suitable for a single-process dev server; swap for Redis or DB in production).
"""

from typing import Dict, List
from langchain_core.messages import BaseMessage
from langchain_core.chat_history import InMemoryChatMessageHistory


class SessionMemoryStore:
    """Simple in-process session store. Thread-safe enough for a single-worker Flask dev server."""

    def __init__(self):
        self._sessions: Dict[str, InMemoryChatMessageHistory] = {}
        # Pending draft record keyed by session_id
        self._drafts: Dict[str, dict] = {}
        # Pending non-ledger actions (for example, account creation) by session_id
        self._pending_actions: Dict[str, dict] = {}

    # ── Message history ──────────────────────────────────────────────────────

    def get_history(self, session_id: str) -> List[BaseMessage]:
        return self.get_chat_history(session_id).messages

    def get_chat_history(self, session_id: str) -> InMemoryChatMessageHistory:
        return self._sessions.setdefault(session_id, InMemoryChatMessageHistory())

    def add_human(self, session_id: str, text: str) -> None:
        self.get_chat_history(session_id).add_user_message(text)

    def add_ai(self, session_id: str, text: str) -> None:
        self.get_chat_history(session_id).add_ai_message(text)

    def clear(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)
        self._drafts.pop(session_id, None)
        self._pending_actions.pop(session_id, None)

    def clear_all(self) -> None:
        """Remove all in-process conversation histories and pending actions."""
        self._sessions.clear()
        self._drafts.clear()
        self._pending_actions.clear()

    # ── Draft pending record ─────────────────────────────────────────────────

    def get_draft(self, session_id: str) -> dict | None:
        return self._drafts.get(session_id)

    def set_draft(self, session_id: str, record: dict) -> None:
        self._drafts[session_id] = record

    def clear_draft(self, session_id: str) -> None:
        self._drafts.pop(session_id, None)

    def get_pending_action(self, session_id: str) -> dict | None:
        return self._pending_actions.get(session_id)

    def set_pending_action(self, session_id: str, action: dict) -> None:
        self._pending_actions[session_id] = action

    def clear_pending_action(self, session_id: str) -> None:
        self._pending_actions.pop(session_id, None)

# Global singleton
memory_store = SessionMemoryStore()
