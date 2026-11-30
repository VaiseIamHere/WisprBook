"""
verify.py — WisprBook Python backend verification script.

Checks (without calling Gemini):
  1. All modules import cleanly
  2. Flask app factory creates the app with correct routes
  3. Storage helpers round-trip JSON correctly
  4. normalize_future_reminder always produces future dates
  5. SessionMemoryStore multi-turn memory retention
  6. InterpretDecision and UdhaarRecord schemas validate correctly
  7. /api/health endpoint returns 200

Run from the backend/ directory:
    python verify.py
"""

import sys
import os
import json
import importlib
import uuid
from datetime import date, timedelta
from pathlib import Path

# ── 0. Working directory ─────────────────────────────────────────────────────
HERE = Path(__file__).resolve().parent
os.chdir(HERE)
sys.path.insert(0, str(HERE))
os.environ.setdefault("GEMINI_API_KEY", "verify-only-key")

PASS = "\033[32m✔\033[0m"
FAIL = "\033[31m✘\033[0m"
failures = []
checks_run = 0


def check(name, fn):
    global checks_run
    checks_run += 1
    try:
        fn()
        print(f"  {PASS} {name}")
    except Exception as exc:
        print(f"  {FAIL} {name}: {exc}")
        failures.append(name)


print("\nWisprBook Python Backend — Verification\n")

# ── 1. Module imports ────────────────────────────────────────────────────────
print("1. Module imports")
for mod in [
    "app",
    "app.schemas",
    "app.services.storage",
    "app.services.memory",
    "app.routes.voice",
    "app.routes.confirm",
    "app.routes.accounts",
    "app.routes.ledger",
    "app.routes.interpret",
    "app.routes.conversation",
]:
    check(f"import {mod}", lambda m=mod: importlib.import_module(m))

# ── 2. Flask app + routes ────────────────────────────────────────────────────
print("\n2. Flask application")
from app import create_app  # noqa: E402

flask_app = create_app()
flask_app.config["TESTING"] = True
client = flask_app.test_client()


def _health():
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True


check("/api/health returns 200", _health)

EXPECTED_ROUTES = [
    "/",
    "/api/health",
    "/api/process-voice",
    "/api/confirm",
    "/api/accounts",
    "/api/ledger",
    "/api/interpret-response",
    "/api/conversation",
    "/api/generate-tts",
]


def _routes_registered():
    rules = {rule.rule for rule in flask_app.url_map.iter_rules()}
    for route in EXPECTED_ROUTES:
        assert route in rules, f"Route {route!r} not registered; found: {rules}"


check("All expected routes registered", _routes_registered)


def _frontend_assets():
    page = client.get("/")
    script = client.get("/app.js")
    styles = client.get("/style.css")
    assert page.status_code == script.status_code == styles.status_code == 200
    assert b"record-btn" in page.data
    assert b"WISPRBOOK_API_BASE" in script.data
    assert b"--" in styles.data


check("Flask serves the UI and its frontend assets", _frontend_assets)

# ── 3. Storage round-trip ────────────────────────────────────────────────────
print("\n3. Storage round-trip")
import io

from app.services import storage as _storage  # noqa: E402

_orig_data_dir = _storage.DATA_DIR
_tmp = HERE / "test-data"
_tmp.mkdir(exist_ok=True)
_storage.DATA_DIR = _tmp
_storage.LEDGER_FILE = _tmp / "verify-ledger.json"
_storage.ACCOUNTS_FILE = _tmp / "verify-accounts.json"
_storage.ACTIVITY_LOG_FILE = _tmp / "verify-activity.log"


def _ledger_roundtrip():
    sample = [{"id": "x", "customer_name": "Test", "amount": 100}]
    _storage.save_ledger(sample)
    loaded = _storage.load_ledger()
    assert loaded == sample, f"Mismatch: {loaded}"


def _accounts_roundtrip():
    _storage.save_ledger([])
    sample = [{"id": "y", "name": "Ramesh", "created_at": "2026-11-30T00:00:00Z"}]
    _storage.save_accounts(sample)
    loaded = _storage.load_accounts()
    assert loaded == sample, f"Mismatch: {loaded}"


def _find_account():
    accounts = [{"id": "z", "name": "Ramesh Sharma", "created_at": "2026-11-30"}]
    found = _storage.find_account(accounts, "ramesh sharma")
    assert found is not None
    not_found = _storage.find_account(accounts, "Unknown")
    assert not_found is None


def _activity_log():
    _storage.append_activity_log({"event": "test"})
    log_text = _storage.ACTIVITY_LOG_FILE.read_text(encoding="utf-8")
    entry = json.loads(log_text.strip().split("\n")[-1])
    assert entry["event"] == "test"
    assert "log_date" in entry
    assert "logged_at" in entry


check("Ledger JSON round-trip", _ledger_roundtrip)
check("Accounts JSON round-trip", _accounts_roundtrip)


def _migrate_legacy_customer_accounts():
    _storage.save_accounts([])
    _storage.save_ledger([{"customer_name": "Legacy Customer", "amount": 10}])
    migrated = _storage.load_accounts()
    assert len(migrated) == 1
    assert migrated[0]["name"] == "Legacy Customer"
    assert migrated[0]["id"]


check("Legacy ledger customers migrate to accounts", _migrate_legacy_customer_accounts)
check("find_account case-insensitive", _find_account)
check("Activity log append", _activity_log)

# Restore
_storage.DATA_DIR = _orig_data_dir
_storage.LEDGER_FILE = _orig_data_dir / "ledger.json"
_storage.ACCOUNTS_FILE = _orig_data_dir / "accounts.json"
_storage.ACTIVITY_LOG_FILE = _orig_data_dir / "activity.log"

# ── 4. normalize_future_reminder ─────────────────────────────────────────────
print("\n4. Future reminder normalization")
from app.services.storage import normalize_future_reminder, get_indian_date_info  # noqa: E402


def _reminder_past_date():
    record = {"reminder": True, "due_date": "2020-01-01"}
    normalize_future_reminder(record)
    today = date.fromisoformat(get_indian_date_info()["iso"])
    assert date.fromisoformat(record["due_date"]) >= today, f"Still in past: {record['due_date']}"


def _reminder_no_date():
    record = {"reminder": True, "due_date": None}
    normalize_future_reminder(record)
    today = date.fromisoformat(get_indian_date_info()["iso"])
    assert date.fromisoformat(record["due_date"]) > today


def _reminder_already_future():
    future = (date.today() + timedelta(days=30)).isoformat()
    record = {"reminder": True, "due_date": future}
    normalize_future_reminder(record)
    assert record["due_date"] == future  # unchanged


def _reminder_false():
    record = {"reminder": False, "due_date": "2020-01-01"}
    normalize_future_reminder(record)
    assert record["due_date"] == "2020-01-01"  # not touched


check("Past date advanced to future", _reminder_past_date)
check("None date set to tomorrow+", _reminder_no_date)
check("Future date unchanged", _reminder_already_future)
check("No reminder: date untouched", _reminder_false)

# ── 5. Session memory multi-turn ─────────────────────────────────────────────
print("\n5. Session memory")
from app.services.memory import SessionMemoryStore  # noqa: E402
from langchain_core.messages import HumanMessage, AIMessage  # noqa: E402


def _memory_multiturn():
    store = SessionMemoryStore()
    sid = str(uuid.uuid4())
    store.add_human(sid, "Hello")
    store.add_ai(sid, "Hi there!")
    store.add_human(sid, "Add udhaar for Ramesh")
    history = store.get_history(sid)
    assert len(history) == 3
    assert isinstance(history[0], HumanMessage)
    assert isinstance(history[1], AIMessage)
    assert history[2].content == "Add udhaar for Ramesh"


def _memory_draft():
    store = SessionMemoryStore()
    sid = str(uuid.uuid4())
    draft = {"customer_name": "Ganesh", "amount": 200}
    store.set_draft(sid, draft)
    assert store.get_draft(sid) == draft
    store.clear_draft(sid)
    assert store.get_draft(sid) is None


def _memory_clear():
    store = SessionMemoryStore()
    sid = str(uuid.uuid4())
    store.add_human(sid, "hi")
    store.set_draft(sid, {"x": 1})
    store.clear(sid)
    assert store.get_history(sid) == []
    assert store.get_draft(sid) is None


check("Multi-turn history retention", _memory_multiturn)
check("Draft pending record store/clear", _memory_draft)
check("Session full clear", _memory_clear)

# ── 6. Pydantic schemas ───────────────────────────────────────────────────────
print("\n6. Schema validation")
from app.schemas import UdhaarRecord, InterpretDecision  # noqa: E402


def _udhaar_schema():
    r = UdhaarRecord(
        is_ledger_related=True,
        is_gibberish=False,
        request_type="transaction",
        customer_name="Ramesh",
        amount=450,
        transaction_type="credit",
        original_transcript="Ramesh ka 450 udhaar",
        confirmation_message="₹450 Ramesh ke liye. Confirm?",
        detected_language="mixed-hindi-english",
    )
    assert r.amount == 450
    d = r.model_dump()
    assert d["transaction_type"] == "credit"


def _interpret_schema():
    d = InterpretDecision(action="edit", language="hindi", edit_instruction="500 karo")
    assert d.action == "edit"


check("UdhaarRecord model validation", _udhaar_schema)
check("InterpretDecision model validation", _interpret_schema)

# ── 7. Flask endpoint: /api/ledger returns empty list without DB ──────────────
print("\n7. Endpoint smoke tests (no Gemini)")

# Keep all route writes under the dedicated verification fixture directory.
_storage.DATA_DIR = _tmp
_storage.LEDGER_FILE = _tmp / "verify-ledger.json"
_storage.ACCOUNTS_FILE = _tmp / "verify-accounts.json"
_storage.ACTIVITY_LOG_FILE = _tmp / "verify-activity.log"


def _ledger_endpoint():
    resp = client.get("/api/ledger")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True
    assert isinstance(data["data"], list)


def _accounts_endpoint():
    resp = client.get("/api/accounts")
    assert resp.status_code == 200
    data = resp.get_json()
    assert data["success"] is True


def _tts_endpoint():
    resp = client.post(
        "/api/generate-tts",
        json={"text": "Hello"},
        content_type="application/json",
    )
    assert resp.status_code == 200
    assert resp.get_json()["fallback_text"] == "Hello"


def _process_voice_no_file():
    resp = client.post("/api/process-voice")
    assert resp.status_code == 400


def _confirm_no_body():
    resp = client.post("/api/confirm", json={}, content_type="application/json")
    assert resp.status_code == 400


check("GET /api/ledger", _ledger_endpoint)
check("GET /api/accounts", _accounts_endpoint)
check("POST /api/generate-tts", _tts_endpoint)
check("POST /api/process-voice (no file) → 400", _process_voice_no_file)
check("POST /api/confirm (no body) → 400", _confirm_no_body)

from app.services import llm_chain as _llm_chain  # noqa: E402
from app.services.memory import memory_store as _memory_store  # noqa: E402
from app.schemas import ConversationTurn  # noqa: E402


def _classifier_uses_recent_session_history():
    original_factory = _llm_chain._make_model
    _memory_store.clear("runnable-memory-check")
    observed_calls = []

    class FakeModel:
        def with_structured_output(self, schema):
            class FakeStructuredModel:
                def invoke(self, messages):
                    assert messages[-1].type == "human"
                    observed_calls.append(messages)
                    return schema(
                        action="other", request_type="other", is_ledger_related=True,
                        is_gibberish=False, reply="I can help with the ledger.",
                    )
            return FakeStructuredModel()

    _llm_chain._make_model = lambda **kwargs: FakeModel()
    try:
        for message in ("First turn", "Second turn"):
            _llm_chain.classify_conversation_turn("runnable-memory-check", message, None, "", "")
            _memory_store.add_human("runnable-memory-check", message)
            _memory_store.add_ai("runnable-memory-check", f"Reply to {message}")
        second_call = [message.content for message in observed_calls[1]]
        assert "First turn" in second_call
        assert "Reply to First turn" in second_call
        assert second_call[-1] == "Second turn"
    finally:
        _llm_chain._make_model = original_factory
        _memory_store.clear("runnable-memory-check")


def _account_check_and_persistence():
    _storage.save_accounts([])
    _storage.save_ledger([])
    pending = {"id": "missing-account-entry", "customer_name": "No Such Account", "amount": 100}
    denied = client.post("/api/confirm", json=pending)
    assert denied.status_code == 409
    assert _storage.load_ledger() == []

    account = {"id": "test-account", "name": "Ramesh", "created_at": "2026-11-30T00:00:00Z"}
    _storage.save_accounts([account])
    pending.update({"id": "saved-entry", "customer_name": "Ramesh", "transaction_type": "credit"})
    saved = client.post("/api/confirm", json=pending)
    assert saved.status_code == 200
    stored = _storage.load_ledger()
    assert len(stored) == 1
    assert stored[0]["account_id"] == account["id"]
    assert stored[0]["status"] == "confirmed"


def _conversation_memory_across_turns():
    _memory_store.clear("multi-turn-check")
    _storage.save_accounts([])
    _storage.save_ledger([])
    original = _llm_chain.classify_conversation_turn
    turns = [
        {"action": "transaction", "request_type": "transaction", "is_ledger_related": True,
         "is_gibberish": False, "customer_name": "", "amount": 0, "items": [],
         "transaction_type": "credit", "detected_language": "english",
         "original_transcript": "Add an entry", "confirmation_message": "", "reply": ""},
        {"action": "transaction", "request_type": "transaction", "is_ledger_related": True,
         "is_gibberish": False, "customer_name": "Ganesh", "amount": 200, "items": [],
         "transaction_type": "credit", "detected_language": "english",
         "original_transcript": "Ganesh, 200", "confirmation_message": "Ganesh, 200 credit. Confirm?", "reply": ""},
    ]
    _llm_chain.classify_conversation_turn = lambda *args, **kwargs: turns.pop(0)
    try:
        first = client.post("/api/conversation", json={"session_id": "multi-turn-check", "message": "Add an entry"}).get_json()
        assert first["action"] == "clarification_needed"
        assert first["draft"] is not None
        second = client.post("/api/conversation", json={"session_id": "multi-turn-check", "message": "Ganesh, 200"}).get_json()
        assert second["action"] == "account_missing"
        assert second["draft"]["customer_name"] == "Ganesh"
        assert second["draft"]["amount"] == 200
        history = _memory_store.get_history("multi-turn-check")
        assert len(history) == 4
        assert history[0].content == "Add an entry"
        assert history[2].content == "Ganesh, 200"
    finally:
        _llm_chain.classify_conversation_turn = original
        _memory_store.clear("multi-turn-check")


def _edit_before_confirm():
    _memory_store.clear("edit-flow-check")
    account = {"id": "ganesh-account", "name": "Ganesh", "created_at": "2026-11-30T00:00:00Z"}
    _storage.save_accounts([account])
    _storage.save_ledger([])
    _memory_store.set_draft("edit-flow-check", {
        "id": "draft-entry", "customer_name": "Ganesh", "amount": 450,
        "transaction_type": "debit", "items": [], "reminder": False,
        "detected_language": "english", "original_transcript": "Ganesh 450 credit",
        "confirmation_message": "Ganesh, 450 credit. Confirm?", "status": "pending_confirmation",
    })
    original = _llm_chain.classify_conversation_turn
    try:
        _llm_chain.classify_conversation_turn = lambda *args, **kwargs: {
            "action": "edit", "detected_language": "english", "customer_name": "Ganesh",
            "amount": 500, "items": [], "transaction_type": "credit", "changed_fields": ["amount"],
            "confirmation_message": "Ganesh, 500 credit. Confirm?", "original_transcript": "",
        }
        edited = client.post("/api/conversation", json={
            "session_id": "edit-flow-check", "message": "Nahi, 450 nahi 500 kar do",
        }).get_json()
        assert edited["action"] == "awaiting_confirmation"
        assert edited["draft"]["amount"] == 500
        assert _storage.load_ledger() == []  # edits are not saved before acceptance

        _llm_chain.classify_conversation_turn = lambda *args, **kwargs: {
            "action": "accept", "detected_language": "english", "reply": "Confirmed",
        }
        accepted = client.post("/api/conversation", json={
            "session_id": "edit-flow-check", "message": "Haan confirm karo",
        }).get_json()
        assert accepted["action"] == "saved"
        stored = _storage.load_ledger()
        assert len(stored) == 1 and stored[0]["amount"] == 500
        assert stored[0]["transaction_type"] == "debit"
        assert stored[0]["account_id"] == account["id"]
    finally:
        _llm_chain.classify_conversation_turn = original
        _memory_store.clear("edit-flow-check")


def _conversation_accepts_audio_upload():
    original_classify = _llm_chain.classify_conversation_turn
    captured = {}
    _storage.save_accounts([])
    _storage.save_ledger([])
    def classify_audio(*args, **kwargs):
        captured["audio_input"] = kwargs.get("audio_input") or args[6]
        return {
            "action": "list_accounts", "detected_language": "english",
            "is_ledger_related": True, "is_gibberish": False,
            "original_transcript": "show my accounts",
        }
    _llm_chain.classify_conversation_turn = classify_audio
    try:
        response = client.post("/api/conversation", data={
            "session_id": "audio-session-check",
            "audio": (io.BytesIO(b"fake-webm-audio"), "turn.webm", "audio/webm"),
        }, content_type="multipart/form-data").get_json()
        assert response["session_id"] == "audio-session-check"
        assert response["transcript"] == "show my accounts"
        assert response["action"] == "accounts_listed"
        assert captured["audio_input"]["audio_base64"] == "ZmFrZS13ZWJtLWF1ZGlv"
        assert captured["audio_input"]["mime_type"] == "audio/webm"
    finally:
        _llm_chain.classify_conversation_turn = original_classify
        _memory_store.clear("audio-session-check")


def _process_voice_upload_and_account_gate():
    original = _llm_chain.process_audio_to_record
    captured = {}
    _storage.save_accounts([])
    _storage.save_ledger([])
    _llm_chain.process_audio_to_record = lambda audio, mime: captured.update({"audio": audio, "mime": mime}) or {
        "is_ledger_related": True, "is_gibberish": False, "request_type": "transaction",
        "customer_name": "Missing Customer", "amount": 100, "transaction_type": "credit",
        "items": [], "reminder": False, "detected_language": "english",
        "original_transcript": "Missing Customer 100 credit", "confirmation_message": "Confirm?",
    }
    try:
        response = client.post("/api/process-voice", data={
            "audio": (io.BytesIO(b"browser-webm-bytes"), "turn.webm", "audio/webm"),
        }, content_type="multipart/form-data").get_json()
        assert captured["audio"] == "YnJvd3Nlci13ZWJtLWJ5dGVz"
        assert captured["mime"] == "audio/webm"
        assert response["account_missing"] is True
        assert response["account_name"] == "Missing Customer"
    finally:
        _llm_chain.process_audio_to_record = original


check("Confirmation requires an existing account and persists JSON", _account_check_and_persistence)
check("Conversation classifier receives recent session history", _classifier_uses_recent_session_history)
check("Conversation retains details across clarification turns", _conversation_memory_across_turns)
check("Edit remains pending until acceptance, then persists", _edit_before_confirm)
check("Conversation accepts uploaded audio in an existing session", _conversation_accepts_audio_upload)
check("Voice upload reaches Gemini extraction and enforces account gate", _process_voice_upload_and_account_gate)
_storage.DATA_DIR = _orig_data_dir
_storage.LEDGER_FILE = _orig_data_dir / "ledger.json"
_storage.ACCOUNTS_FILE = _orig_data_dir / "accounts.json"
_storage.ACTIVITY_LOG_FILE = _orig_data_dir / "activity.log"
for _path in (_tmp / "verify-ledger.json", _tmp / "verify-accounts.json", _tmp / "verify-activity.log"):
    _path.unlink(missing_ok=True)

# ── Summary ──────────────────────────────────────────────────────────────────
print(f"\n{'─'*50}")
total = checks_run
passed = total - len(failures)
print(f"Results: {passed}/{total} passed")
if failures:
    print("Failed:")
    for f in failures:
        print(f"  • {f}")
    sys.exit(1)
else:
    print("All checks passed ✔")
    sys.exit(0)
