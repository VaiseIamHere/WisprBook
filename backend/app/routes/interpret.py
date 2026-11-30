"""
Interpret-response route: POST /api/interpret-response
Spoken response interpretation endpoint for clients using the compatibility API.
"""

from flask import Blueprint, request, jsonify

from app.services import llm_chain
from app.services.storage import normalize_future_reminder

interpret_bp = Blueprint("interpret", __name__)


@interpret_bp.post("/api/interpret-response")
def interpret_response():
    body = request.get_json(force=True, silent=True) or {}
    transcript = str(body.get("transcript") or "").strip()
    record = body.get("record")

    if not transcript or not record:
        return jsonify({"error": "transcript and record are required"}), 400

    if not llm_chain.has_api_key():
        return jsonify({
            "success": True,
            "action": "api_key_required",
            "warning": llm_chain.API_KEY_REQUIRED_WARNING,
        })

    try:
        decision = llm_chain.interpret_reply(transcript, record)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500

    if decision["action"] == "edit":
        try:
            updated = llm_chain.apply_edit(record, decision.get("edit_instruction") or transcript, decision["language"])
            normalize_future_reminder(updated)
            decision["record"] = updated
        except Exception as exc:
            return jsonify({"error": f"Edit failed: {exc}"}), 500

    return jsonify({"success": True, **decision})
