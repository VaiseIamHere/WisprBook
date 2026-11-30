"""
Ledger route: GET /api/ledger
"""

from flask import Blueprint, jsonify
from app.services.storage import load_ledger

ledger_bp = Blueprint("ledger", __name__)


@ledger_bp.get("/api/ledger")
def get_ledger():
    ledger = load_ledger()
    return jsonify({"success": True, "data": ledger, "total": len(ledger)})
