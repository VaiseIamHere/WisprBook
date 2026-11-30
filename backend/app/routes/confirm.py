"""
Confirm route: POST /api/confirm
Transaction confirmation endpoint for clients using the compatibility API.
"""

from datetime import datetime, timezone

from flask import Blueprint, request, jsonify

from app.services.storage import (
    load_ledger, save_ledger, load_accounts, find_account,
    append_activity_log, normalize_future_reminder, get_indian_date_info,
)

confirm_bp = Blueprint("confirm", __name__)


@confirm_bp.post("/api/confirm")
def confirm():
    record = request.get_json(force=True, silent=True)
    if not record or not record.get("id"):
        return jsonify({"error": "No record provided"}), 400

    accounts = load_accounts()
    account = find_account(accounts, str(record.get("customer_name") or ""))
    if not account:
        return jsonify({"error": f"Create an account for {record.get('customer_name')} before saving this entry."}), 409

    indian = get_indian_date_info()
    record["status"] = "confirmed"
    record["account_id"] = account["id"]
    record["confirmed_at"] = datetime.now(timezone.utc).isoformat()
    record["confirmed_on"] = indian["iso"]
    record["time_zone"] = "Asia/Kolkata"
    normalize_future_reminder(record)

    ledger = load_ledger()
    ledger.append(record)
    save_ledger(ledger)

    append_activity_log({
        "event": "transaction_confirmed",
        "record_id": record["id"],
        "customer_name": record.get("customer_name"),
        "amount": record.get("amount"),
        "due_date": record.get("due_date"),
        "reminder_at": record.get("reminder_at"),
    })

    return jsonify({
        "success": True,
        "message": "Transaction confirmed and saved to ledger",
        "data": record,
        "ledger_size": len(ledger),
    })
