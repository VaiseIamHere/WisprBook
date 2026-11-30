"""
Voice processing route: POST /api/process-voice
Audio extraction endpoint retained for API compatibility; the frontend uses /api/conversation.
"""

import base64
import uuid
from datetime import datetime, timezone

from flask import Blueprint, request, jsonify

from app.services import llm_chain
from app.services.memory import memory_store
from app.services.storage import (
    load_ledger, load_accounts, save_accounts,
    find_account, append_activity_log,
    normalize_future_reminder, get_indian_date_info,
)

voice_bp = Blueprint("voice", __name__)


@voice_bp.post("/api/process-voice")
def process_voice():
    if "audio" not in request.files:
        return jsonify({"error": "No audio file provided"}), 400

    if not llm_chain.has_api_key():
        return jsonify({
            "success": True,
            "valid": False,
            "warning": llm_chain.API_KEY_REQUIRED_WARNING,
        })

    audio_file = request.files["audio"]
    raw_bytes = audio_file.read()
    if not raw_bytes:
        return jsonify({"error": "Audio file is empty"}), 400

    mime_type = audio_file.mimetype or "audio/webm"
    # Normalise webm codec variant
    if mime_type in ("audio/webm;codecs=opus", "audio/webm;codecs=pcm"):
        mime_type = "audio/webm"

    audio_b64 = base64.b64encode(raw_bytes).decode("utf-8")

    try:
        parsed = llm_chain.process_audio_to_record(audio_b64, mime_type)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500

    # Non-ledger / gibberish
    if not parsed.get("is_ledger_related") or parsed.get("is_gibberish"):
        return jsonify({
            "success": True,
            "valid": False,
            "is_gibberish": bool(parsed.get("is_gibberish")),
            "transcript": parsed.get("original_transcript", ""),
            "detected_language": parsed.get("detected_language", "mixed"),
        })

    accounts = load_accounts()
    spoken_account_name = str(parsed.get("account_name") or parsed.get("customer_name") or "").strip()

    # ── Account creation ────────────────────────────────────────────────────
    if parsed["request_type"] == "create_account":
        if not spoken_account_name:
            return jsonify({"success": True, "account_action": "create_missing_name",
                            "detected_language": parsed.get("detected_language")})
        existing = find_account(accounts, spoken_account_name)
        if existing:
            return jsonify({"success": True, "account_action": "already_exists",
                            "account_name": existing["name"],
                            "detected_language": parsed.get("detected_language")})
        session_id = str(request.form.get("session_id") or uuid.uuid4())
        pending_action = {
            "type": "create_account",
            "account_name": spoken_account_name,
            "detected_language": parsed.get("detected_language", "mixed"),
        }
        memory_store.set_pending_action(session_id, pending_action)
        language = pending_action["detected_language"]
        if "hindi" in language:
            message = f"Kya main {spoken_account_name} ka account bana doon? Haan bolkar confirm karein, ya nahi bolkar cancel karein."
        elif "marathi" in language:
            message = f"{spoken_account_name} che account tayar karu ka? Ho mhanun confirm kara, nahi mhanun cancel kara."
        else:
            message = f"Should I create the account for {spoken_account_name}? Say yes to create it or no to cancel."
        return jsonify({"success": True, "action": "awaiting_account_confirmation",
                        "account_action": "confirmation_required", "account_name": spoken_account_name,
                        "pending_action": pending_action, "session_id": session_id,
                        "confirmation_message": message, "detected_language": language})

    # ── Account deletion ────────────────────────────────────────────────────
    if parsed["request_type"] == "delete_account":
        account = find_account(accounts, spoken_account_name)
        if not account:
            return jsonify({"success": True, "account_action": "not_found",
                            "account_name": spoken_account_name,
                            "detected_language": parsed.get("detected_language")})
        ledger = load_ledger()
        removed = [
            e for e in ledger
            if e.get("account_id") == account["id"]
            or (not e.get("account_id") and str(e.get("customer_name", "")).lower() == account["name"].lower())
        ]
        new_ledger = [e for e in ledger if e not in removed]
        from app.services.storage import save_ledger
        save_ledger(new_ledger)
        new_accounts = [a for a in accounts if a["id"] != account["id"]]
        save_accounts(new_accounts)
        append_activity_log({"event": "account_deleted", "account_id": account["id"],
                              "account_name": account["name"],
                              "removed_entry_count": len(removed), "source": "voice"})
        return jsonify({"success": True, "account_action": "deleted",
                        "account_name": account["name"], "removed_entry_count": len(removed),
                        "detected_language": parsed.get("detected_language")})

    # ── Other non-transaction ───────────────────────────────────────────────
    if parsed["request_type"] != "transaction":
        return jsonify({"success": True, "valid": False, "is_gibberish": False,
                        "detected_language": parsed.get("detected_language")})

    # ── Transaction: check account exists ───────────────────────────────────
    customer_name = str(parsed.get("customer_name") or "").strip()
    matching_account = find_account(accounts, customer_name)
    if not matching_account:
        return jsonify({"success": True, "account_missing": True,
                        "account_name": customer_name,
                        "detected_language": parsed.get("detected_language")})

    # Stamp metadata
    indian = get_indian_date_info()
    parsed["id"] = str(uuid.uuid4())
    parsed["created_at"] = datetime.now(timezone.utc).isoformat()
    parsed["created_on"] = indian["iso"]
    parsed["time_zone"] = "Asia/Kolkata"
    parsed["status"] = "pending_confirmation"
    normalize_future_reminder(parsed)

    append_activity_log({
        "event": "voice_processed",
        "record_id": parsed["id"],
        "customer_name": parsed.get("customer_name"),
        "amount": parsed.get("amount"),
        "original_transcript": parsed.get("original_transcript"),
    })

    return jsonify({"success": True, "data": parsed})
