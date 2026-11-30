"""
JSON persistence: ledger, accounts, and activity log.
Data is stored under <project_root>/data/ for persistent ledger and account records.
"""

import json
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

# Resolve data directory relative to the project root (two levels up from backend/app/)
_HERE = Path(__file__).resolve().parent          # backend/app/
_PROJECT_ROOT = _HERE.parent.parent              # WisprBook/
DATA_DIR = _PROJECT_ROOT / "data"
LEDGER_FILE = DATA_DIR / "ledger.json"
ACCOUNTS_FILE = DATA_DIR / "accounts.json"
ACTIVITY_LOG_FILE = DATA_DIR / "activity.log"


def _ensure_data_dir() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)


# ── India / IST helpers ──────────────────────────────────────────────────────

def get_indian_date_info(dt: Optional[datetime] = None) -> Dict[str, str]:
    """Return {'iso': 'YYYY-MM-DD', 'weekday': 'Monday'} in IST."""
    import zoneinfo
    ist = zoneinfo.ZoneInfo("Asia/Kolkata")
    if dt is None:
        dt = datetime.now(ist)
    else:
        dt = dt.astimezone(ist)
    return {
        "iso": dt.strftime("%Y-%m-%d"),
        "weekday": dt.strftime("%A"),
    }


def parse_iso_date(date_str: Optional[str]):
    """Parse YYYY-MM-DD string → date object, or None."""
    if not date_str:
        return None
    try:
        from datetime import date
        return date.fromisoformat(date_str)
    except ValueError:
        return None


def normalize_future_reminder(record: Dict[str, Any]) -> Dict[str, Any]:
    """
    Ensure due_date and reminder_at are always in the future.
    Normalize a reminder date to a future date in India Standard Time.
    """
    if not record.get("reminder"):
        return record

    from datetime import date, timedelta
    today_str = get_indian_date_info()["iso"]
    today = date.fromisoformat(today_str)

    due = parse_iso_date(record.get("due_date"))
    if due is None:
        due = today + timedelta(days=1)

    # Advance by weeks until due is strictly in the future
    while due < today:
        due += timedelta(weeks=1)

    record["due_date"] = due.isoformat()
    record["reminder_at"] = f"{due.isoformat()}T09:00:00+05:30"
    return record


# ── Ledger ───────────────────────────────────────────────────────────────────

def load_ledger() -> List[Dict[str, Any]]:
    _ensure_data_dir()
    try:
        if LEDGER_FILE.exists():
            data = json.loads(LEDGER_FILE.read_text(encoding="utf-8"))
            return data if isinstance(data, list) else []
    except Exception:
        pass
    return []


def save_ledger(ledger: List[Dict[str, Any]]) -> None:
    _ensure_data_dir()
    LEDGER_FILE.write_text(json.dumps(ledger, ensure_ascii=False, indent=2), encoding="utf-8")


# ── Accounts ─────────────────────────────────────────────────────────────────

def load_accounts(ledger: Optional[List[Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
    _ensure_data_dir()
    accounts: List[Dict[str, Any]] = []
    try:
        if ACCOUNTS_FILE.exists():
            data = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))
            accounts = data if isinstance(data, list) else []
    except Exception:
        accounts = []

    # Associate older ledger records without account IDs by their customer name.
    known_names = {str(account.get("name", "")).strip().lower() for account in accounts}
    migrated = False
    for entry in (ledger if ledger is not None else load_ledger()):
        name = str(entry.get("customer_name") or "").strip()
        if name and name.lower() != "unknown" and name.lower() not in known_names:
            accounts.append({
                "id": str(uuid.uuid4()),
                "name": name,
                "created_at": entry.get("created_at") or datetime.now(timezone.utc).isoformat(),
            })
            known_names.add(name.lower())
            migrated = True
    if migrated or not ACCOUNTS_FILE.exists():
        save_accounts(accounts)
    return accounts


def save_accounts(accounts: List[Dict[str, Any]]) -> None:
    _ensure_data_dir()
    ACCOUNTS_FILE.write_text(json.dumps(accounts, ensure_ascii=False, indent=2), encoding="utf-8")


def reset_saved_data() -> None:
    """Clear all persisted ledger, account, and activity-log data."""
    save_ledger([])
    save_accounts([])
    try:
        ACTIVITY_LOG_FILE.unlink(missing_ok=True)
    except OSError:
        # Empty the log if the filesystem does not allow deleting the file.
        ACTIVITY_LOG_FILE.write_text("", encoding="utf-8")


def find_account(accounts: List[Dict[str, Any]], name: str) -> Optional[Dict[str, Any]]:
    name_lower = name.strip().lower()
    return next((a for a in accounts if a["name"].lower() == name_lower), None)


def find_account_by_id(accounts: List[Dict[str, Any]], account_id: str) -> Optional[Dict[str, Any]]:
    return next((a for a in accounts if a["id"] == account_id), None)


# ── Activity log ─────────────────────────────────────────────────────────────

def append_activity_log(event: Dict[str, Any]) -> None:
    if os.getenv("LOG_ACTIVITY", "true").strip().lower() != "true":
        return
    _ensure_data_dir()
    indian = get_indian_date_info()
    entry = {
        "logged_at": datetime.now(timezone.utc).isoformat(),
        "log_date": indian["iso"],
        "log_time_zone": "Asia/Kolkata",
        **event,
    }
    with ACTIVITY_LOG_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
