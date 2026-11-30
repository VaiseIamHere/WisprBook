"""
Ledger route: GET /api/ledger
"""

from flask import Blueprint, jsonify
from app.services.memory import memory_store
from app.services.storage import load_ledger, reset_saved_data

ledger_bp = Blueprint("ledger", __name__)


@ledger_bp.get("/api/ledger")
def get_ledger():
    ledger = load_ledger()
    return jsonify({"success": True, "data": ledger, "total": len(ledger)})


@ledger_bp.post("/api/reset")
def reset_application():
    """Clear all saved ledger data and in-process conversation sessions."""
    reset_saved_data()
    memory_store.clear_all()
    return jsonify({"success": True, "message": "All saved data and sessions have been reset."})
