"""
Accounts routes: GET/POST /api/accounts, DELETE /api/accounts/<id>
Account CRUD endpoints for the Flask application.
"""

import uuid
from datetime import datetime, timezone

from flask import Blueprint, request, jsonify

from app.services.storage import (
    load_ledger, save_ledger, load_accounts, save_accounts,
    find_account, find_account_by_id, append_activity_log,
)

accounts_bp = Blueprint("accounts", __name__)


@accounts_bp.get("/api/accounts")
def list_accounts():
    accounts = load_accounts()
    ledger = load_ledger()

    def entry_count(account):
        return sum(
            1 for e in ledger
            if e.get("account_id") == account["id"]
            or (not e.get("account_id") and str(e.get("customer_name", "")).lower() == account["name"].lower())
        )

    return jsonify({
        "success": True,
        "data": [{**a, "entry_count": entry_count(a)} for a in accounts],
    })


@accounts_bp.post("/api/accounts")
def create_account():
    name = str((request.get_json(force=True, silent=True) or {}).get("name") or "").strip()
    if not name:
        return jsonify({"error": "Account name is required"}), 400

    accounts = load_accounts()
    if find_account(accounts, name):
        return jsonify({"error": "An account with that name already exists."}), 409

    account = {"id": str(uuid.uuid4()), "name": name,
                "created_at": datetime.now(timezone.utc).isoformat()}
    accounts.append(account)
    save_accounts(accounts)
    append_activity_log({"event": "account_created", "account_id": account["id"],
                          "account_name": account["name"]})
    return jsonify({"success": True, "data": account}), 201


@accounts_bp.delete("/api/accounts/<account_id>")
def delete_account(account_id: str):
    accounts = load_accounts()
    account = find_account_by_id(accounts, account_id)
    if not account:
        return jsonify({"error": "Account not found"}), 404

    ledger = load_ledger()
    removed = [
        e for e in ledger
        if e.get("account_id") == account["id"]
        or (not e.get("account_id") and str(e.get("customer_name", "")).lower() == account["name"].lower())
    ]
    new_ledger = [e for e in ledger if e not in removed]
    save_ledger(new_ledger)

    new_accounts = [a for a in accounts if a["id"] != account["id"]]
    save_accounts(new_accounts)

    append_activity_log({"event": "account_deleted", "account_id": account["id"],
                          "account_name": account["name"],
                          "removed_entry_count": len(removed)})

    return jsonify({"success": True, "removed_entry_count": len(removed)})
