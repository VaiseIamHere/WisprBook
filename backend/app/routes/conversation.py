"""Continuous, session-aware conversation endpoint for text and browser audio."""

import base64
import uuid

from flask import Blueprint, request, jsonify

from app.services import llm_chain
from app.services.conversation import handle_turn
from app.services.memory import memory_store

conversation_bp = Blueprint("conversation", __name__)


@conversation_bp.post("/api/conversation")
def conversation():
    """
    Stateful multi-turn voice assistant.
    Accepts JSON {message, session_id}, or multipart {audio, session_id}.
    Returns reply, classified action, transaction payload, and the current pending draft.
    """
    if request.files:
        audio = request.files.get("audio")
        session_id = str(request.form.get("session_id") or uuid.uuid4())
        message = str(request.form.get("message") or "").strip()
        if audio:
            raw = audio.read()
            if not raw:
                return jsonify({"error": "Audio file is empty"}), 400
            mime_type = audio.mimetype or "audio/webm"
            if ";codecs=" in mime_type:
                mime_type = mime_type.split(";", 1)[0]
            try:
                message = llm_chain.transcribe_audio(base64.b64encode(raw).decode("ascii"), mime_type)
            except Exception as exc:
                return jsonify({"error": str(exc)}), 502
    else:
        body = request.get_json(silent=True) or {}
        message = str(body.get("message") or body.get("text") or "").strip()
        session_id = str(body.get("session_id") or uuid.uuid4())

    if not message:
        return jsonify({"error": "message or audio is required"}), 400

    try:
        result = handle_turn(session_id, message)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500

    result["session_id"] = session_id
    result["transcript"] = message if request.files else None
    return jsonify(result)


@conversation_bp.delete("/api/conversation/<session_id>")
def clear_session(session_id: str):
    """Clear conversation history and pending draft for a session."""
    llm_chain.clear_conversation_history(session_id)
    memory_store.clear(session_id)
    return jsonify({"success": True, "message": f"Session {session_id} cleared"})


@conversation_bp.post("/api/generate-tts")
def generate_tts():
    """
    Placeholder TTS endpoint (mirrors Node backend).
    Returns fallback_text so the browser uses Web Speech API.
    """
    body = request.get_json(force=True, silent=True) or {}
    text = body.get("text") or ""
    if not text:
        return jsonify({"error": "No text provided"}), 400
    return jsonify({
        "success": True,
        "audio": None,
        "fallback_text": text,
        "message": "Using browser speech synthesis for prototype",
    })
