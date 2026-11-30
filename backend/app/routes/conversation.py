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
        audio_input = None
        if audio:
            if not llm_chain.has_api_key():
                return jsonify({
                    "success": True,
                    "action": "api_key_required",
                    "reply": llm_chain.API_KEY_REQUIRED_WARNING,
                    "warning": llm_chain.API_KEY_REQUIRED_WARNING,
                    "session_id": session_id,
                    "draft": memory_store.get_draft(session_id),
                    "pending_action": memory_store.get_pending_action(session_id),
                })
            raw = audio.read()
            if not raw:
                return jsonify({"error": "Audio file is empty"}), 400
            mime_type = audio.mimetype or "audio/webm"
            if ";codecs=" in mime_type:
                mime_type = mime_type.split(";", 1)[0]
            audio_input = {
                "audio_base64": base64.b64encode(raw).decode("ascii"),
                "mime_type": mime_type,
            }
    else:
        body = request.get_json(silent=True) or {}
        message = str(body.get("message") or body.get("text") or "").strip()
        session_id = str(body.get("session_id") or uuid.uuid4())
        audio_input = None

    if not message and not audio_input:
        return jsonify({"error": "message or audio is required"}), 400

    if not llm_chain.has_api_key():
        return jsonify({
            "success": True,
            "action": "api_key_required",
            "reply": llm_chain.API_KEY_REQUIRED_WARNING,
            "warning": llm_chain.API_KEY_REQUIRED_WARNING,
            "session_id": session_id,
            "draft": memory_store.get_draft(session_id),
            "pending_action": memory_store.get_pending_action(session_id),
        })

    try:
        result = handle_turn(session_id, message, audio_input=audio_input)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500

    result["session_id"] = session_id
    return jsonify(result)


@conversation_bp.delete("/api/conversation/<session_id>")
def clear_session(session_id: str):
    """Clear conversation history and pending draft for a session."""
    memory_store.clear(session_id)
    return jsonify({"success": True, "message": f"Session {session_id} cleared"})


@conversation_bp.post("/api/generate-tts")
def generate_tts():
    """
    Placeholder endpoint returning text for browser speech synthesis.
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
