"""Stateful conversation orchestration for text and audio turns."""

import uuid
from datetime import datetime, timezone
from typing import Any, Dict
from langchain_core.messages import HumanMessage

from app.services import llm_chain
from app.services.memory import memory_store
from app.services.storage import (
    append_activity_log,
    find_account,
    get_indian_date_info,
    load_accounts,
    load_ledger,
    normalize_future_reminder,
    save_accounts,
    save_ledger,
)


def _record_balance(account_id: str, account_name: str, entries=None) -> float:
    balance = 0.0
    for entry in (entries if entries is not None else load_ledger()):
        belongs = entry.get("account_id") == account_id or (
            not entry.get("account_id")
            and str(entry.get("customer_name", "")).strip().lower() == account_name.lower()
        )
        if not belongs:
            continue
        amount = float(entry.get("amount") or 0)
        kind = entry.get("transaction_type", "credit")
        balance += amount if kind == "credit" else -amount
    return balance


def _contexts():
    ledger = load_ledger()
    accounts = load_accounts(ledger)
    account_lines = [
        f"{account['name']}: ₹{_record_balance(account['id'], account['name'], ledger):g} net"
        for account in accounts
    ]
    ledger_lines = [
        f"{entry.get('customer_name', 'Unknown')}: {entry.get('transaction_type', 'credit')} ₹{entry.get('amount', 0)}"
        for entry in ledger[-12:]
    ]
    return accounts, ledger, "\n".join(account_lines), "\n".join(ledger_lines)


def _account_reply(action: str, name: str, language: str) -> str:
    hindi = "hindi" in language
    marathi = "marathi" in language and not hindi
    if action == "created":
        return f"{name} ka account bana diya." if hindi else f"{name} che account tayar kele." if marathi else f"Created the {name} account."
    if action == "already_exists":
        return f"{name} ka account pehle se hai." if hindi else f"{name} che account aadhich aahe." if marathi else f"An account for {name} already exists."
    if action == "deleted":
        return f"{name} ka account aur entries hata di." if hindi else f"{name} che account ani entries delete kelya." if marathi else f"Deleted the {name} account and its ledger entries."
    return f"{name} ka account nahi mila." if hindi else f"{name} che account sapadle nahi." if marathi else f"There is no account for {name}."


def _missing_details_reply(record: Dict[str, Any], language: str) -> str:
    missing = []
    if not str(record.get("customer_name") or "").strip():
        missing.append("customer")
    if not record.get("amount"):
        missing.append("amount")
    if "hindi" in language:
        if len(missing) == 2:
            return "Kis customer ka account aur kitni rakam?"
        return "Customer ka naam batayein." if missing[0] == "customer" else "Kitni rakam ki entry karni hai?"
    if "marathi" in language:
        if len(missing) == 2:
            return "Konatya customer sathi ani kiti rakam?"
        return "Customer che naav sanga." if missing[0] == "customer" else "Kiti rakamechi entry karaychi?"
    if len(missing) == 2:
        return "Which customer is this for, and what amount should I record?"
    return "Which customer is this for?" if missing[0] == "customer" else "What amount should I record?"


def _merge_record(previous: Dict[str, Any], turn: Dict[str, Any], message: str) -> Dict[str, Any]:
    """Merge a structured conversational update without losing unmentioned fields."""
    result = dict(previous)
    for key in (
        "customer_name", "amount", "items", "due_date", "reminder", "reminder_method",
        "transaction_type", "notes", "detected_language", "confirmation_message",
    ):
        value = turn.get(key)
        if key == "customer_name" and value:
            result[key] = value
        elif key == "amount" and value is not None and float(value) > 0:
            result[key] = value
        elif key == "items" and value:
            result[key] = value
        elif key in ("due_date", "notes", "confirmation_message") and value:
            result[key] = value
        elif key == "detected_language" and value:
            result[key] = value
    for key in turn.get("changed_fields") or []:
        if key in {"customer_name", "amount", "items", "due_date", "reminder", "reminder_method", "transaction_type", "notes"}:
            result[key] = turn.get(key)
    transcript = str(message or turn.get("original_transcript") or "").strip()
    previous_transcript = str(previous.get("original_transcript") or "").strip()
    if transcript and transcript != previous_transcript:
        result["original_transcript"] = f"{previous_transcript}; {transcript}" if previous_transcript else transcript
    result["status"] = "pending_confirmation"
    return result


def _stamp_record(record: Dict[str, Any]) -> Dict[str, Any]:
    result = dict(record)
    for key in ("action", "edit_instruction", "reply", "changed_fields"):
        result.pop(key, None)
    indian = get_indian_date_info()
    result.setdefault("id", str(uuid.uuid4()))
    result.setdefault("created_at", datetime.now(timezone.utc).isoformat())
    result.setdefault("created_on", indian["iso"])
    result["time_zone"] = "Asia/Kolkata"
    result["status"] = "pending_confirmation"
    normalize_future_reminder(result)
    return result


def _finish(session_id: str, message: str, action: str, **payload):
    user_message = payload.pop("user_message", "")
    history = memory_store.get_history(session_id)
    if len(history) < 2 or not isinstance(history[-2], HumanMessage) or history[-2].content != user_message:
        memory_store.add_human(session_id, user_message)
    memory_store.add_ai(session_id, message)
    conversation_complete = action in {"saved", "account_created", "account_deleted", "cancelled", "unrelated"}
    return {"success": True, "reply": message, "action": action, **payload,
            "conversation_complete": conversation_complete,
            "transcript": user_message,
            "draft": memory_store.get_draft(session_id)}


def handle_turn(session_id: str, user_message: str, audio_input=None) -> Dict[str, Any]:
    """Run one conversational turn and persist pending/saved state as appropriate."""
    if not llm_chain.has_api_key():
        return {
            "success": True,
            "reply": llm_chain.API_KEY_REQUIRED_WARNING,
            "action": "api_key_required",
            "draft": memory_store.get_draft(session_id),
            "pending_action": memory_store.get_pending_action(session_id),
        }

    draft = memory_store.get_draft(session_id)
    pending_action = memory_store.get_pending_action(session_id)
    accounts, ledger, account_context, ledger_context = _contexts()
    turn = llm_chain.classify_conversation_turn(
        session_id, user_message, draft, account_context, ledger_context,
        pending_action, audio_input,
    )
    if audio_input:
        user_message = str(turn.get("original_transcript") or "").strip() or "Voice input"
    action = turn.get("action", "other")
    language = turn.get("detected_language", "mixed")
    account_name = str(turn.get("account_name") or turn.get("customer_name") or "").strip()

    if pending_action and pending_action.get("type") == "create_account" and action not in ("accept", "cancel"):
        pending_name = pending_action.get("account_name", "that account")
        message = f"Please confirm creating the account for {pending_name}, or say no to cancel."
        if "hindi" in language:
            message = f"{pending_name} ka account banane ke liye haan bolkar confirm karein, ya nahi bolkar cancel karein."
        elif "marathi" in language:
            message = f"{pending_name} che account banavnyasathi ho mhanun confirm kara, nahi mhanun cancel kara."
        return _finish(session_id, message, "awaiting_account_confirmation",
                       pending_action=pending_action, user_message=user_message)

    if action == "create_account":
        if not account_name:
            return _finish(session_id, turn.get("reply") or "What name should I use for the account?", "clarify", user_message=user_message)
        existing = find_account(accounts, account_name)
        if existing:
            message = _account_reply("already_exists", existing["name"], language)
            return _finish(session_id, message, "account_exists", account=existing, user_message=user_message)
        pending_action = {
            "type": "create_account",
            "account_name": account_name,
            "detected_language": language,
        }
        memory_store.set_pending_action(session_id, pending_action)
        if "hindi" in language:
            message = f"Kya main {account_name} ka account bana doon? Haan bolkar confirm karein, ya nahi bolkar cancel karein."
        elif "marathi" in language:
            message = f"{account_name} che account tayar karu ka? Ho mhanun confirm kara, nahi mhanun cancel kara."
        else:
            message = f"Should I create the account for {account_name}? Say yes to create it or no to cancel."
        return _finish(session_id, message, "awaiting_account_confirmation",
                       pending_action=pending_action, user_message=user_message)

    if action == "delete_account":
        account = find_account(accounts, account_name)
        if not account:
            return _finish(session_id, _account_reply("not_found", account_name or "That", language),
                           "account_not_found", user_message=user_message)
        removed = [entry for entry in ledger if entry.get("account_id") == account["id"] or (
            not entry.get("account_id") and str(entry.get("customer_name", "")).lower() == account["name"].lower()
        )]
        save_ledger([entry for entry in ledger if entry not in removed])
        save_accounts([item for item in accounts if item["id"] != account["id"]])
        if draft and str(draft.get("customer_name") or "").lower() == account["name"].lower():
            memory_store.clear_draft(session_id)
            draft = None
        append_activity_log({"event": "account_deleted", "account_id": account["id"],
                             "account_name": account["name"], "removed_entry_count": len(removed),
                             "source": "conversation"})
        return _finish(session_id, _account_reply("deleted", account["name"], language),
                       "account_deleted", user_message=user_message)

    if action == "balance_query":
        account = find_account(accounts, account_name)
        if not account:
            message = _account_reply("not_found", account_name or "That", language)
            return _finish(session_id, message, "account_not_found", user_message=user_message)
        balance = _record_balance(account["id"], account["name"], ledger)
        message = f"{account['name']} ka net balance ₹{balance:g} hai." if "hindi" in language else (
            f"{account['name']} cha net balance ₹{balance:g} aahe." if "marathi" in language else
            f"{account['name']}'s net ledger balance is ₹{balance:g}."
        )
        return _finish(session_id, message, "balance", account=account, balance=balance,
                       user_message=user_message)

    if action == "account_query":
        account = find_account(accounts, account_name)
        exists = account is not None
        if "hindi" in language:
            message = f"Haan, {account_name} ka account hai." if exists else f"Nahi, {account_name} ka account nahi hai."
        elif "marathi" in language:
            message = f"Ho, {account_name} che account aahe." if exists else f"Nahi, {account_name} che account nahi."
        else:
            message = f"Yes, there is an account for {account_name}." if exists else f"There is no account for {account_name}."
        return _finish(session_id, message, "account_query", account=account,
                       exists=exists, user_message=user_message)

    if action == "list_accounts":
        names = [item["name"] for item in accounts]
        if not names:
            message = "Abhi koi account nahi hai." if "hindi" in language else (
                "Aata kontahi account nahi." if "marathi" in language else "There are no accounts yet."
            )
        elif "hindi" in language:
            message = "Accounts hain: " + ", ".join(names) + "."
        elif "marathi" in language:
            message = "Accounts aahet: " + ", ".join(names) + "."
        else:
            message = "Your accounts are: " + ", ".join(names) + "."
        return _finish(session_id, message, "accounts_listed", accounts=accounts,
                       user_message=user_message)

    if (turn.get("is_gibberish") or not turn.get("is_ledger_related")) and not (
        pending_action and action in ("accept", "cancel")
    ):
        memory_store.clear_draft(session_id)
        memory_store.clear_pending_action(session_id)
        if "hindi" in language:
            reply = "Main ise ledger ki baat nahi samajh paya. Koi entry save nahi hui; yeh conversation band kar raha hoon."
        elif "marathi" in language:
            reply = "Mala he ledger vishayache bolne samajale nahi. Entry save keli nahi; hi conversation band karat aahe."
        else:
            reply = "I couldn't understand that as a ledger request. Nothing was saved; I am ending this conversation."
        return _finish(session_id, reply, "unrelated", user_message=user_message)

    if action == "accept":
        if pending_action and pending_action.get("type") == "create_account":
            pending_name = str(pending_action.get("account_name") or "").strip()
            account = find_account(accounts, pending_name)
            if account:
                message = _account_reply("already_exists", account["name"], language)
            else:
                account = {"id": str(uuid.uuid4()), "name": pending_name,
                           "created_at": datetime.now(timezone.utc).isoformat()}
                accounts.append(account)
                save_accounts(accounts)
                append_activity_log({"event": "account_created", "account_id": account["id"],
                                     "account_name": account["name"], "source": "conversation"})
                message = _account_reply("created", account["name"], language)
            memory_store.clear_pending_action(session_id)

            if draft and str(draft.get("customer_name") or "").strip().lower() == account["name"].lower():
                if not draft.get("customer_name") or not draft.get("amount"):
                    message += " " + _missing_details_reply(draft, language)
                    return _finish(session_id, message, "clarification_needed", account=account,
                                   transaction=draft, user_message=user_message)
                message += " " + (draft.get("confirmation_message") or "Please confirm the pending entry.")
                return _finish(session_id, message, "awaiting_confirmation", account=account,
                               transaction=draft, user_message=user_message)
            return _finish(session_id, message, "account_created", account=account,
                           user_message=user_message)

        if not draft:
            return _finish(session_id, turn.get("reply") or "There is no pending entry to confirm.",
                           "no_pending_entry", user_message=user_message)
        if not str(draft.get("customer_name") or "").strip() or not draft.get("amount"):
            message = _missing_details_reply(draft, language)
            return _finish(session_id, message, "clarification_needed", transaction=draft,
                           user_message=user_message)
        account = find_account(accounts, str(draft.get("customer_name") or ""))
        if not account:
            memory_store.set_draft(session_id, draft)
            name = draft.get("customer_name") or "this customer"
            message = f"There is no account for {name}. Please create that account first, then confirm the entry."
            return _finish(session_id, message, "account_missing", user_message=user_message)
        draft = _stamp_record(draft)
        draft["account_id"] = account["id"]
        draft["status"] = "confirmed"
        indian = get_indian_date_info()
        draft["confirmed_at"] = datetime.now(timezone.utc).isoformat()
        draft["confirmed_on"] = indian["iso"]
        entries = load_ledger()
        entries.append(draft)
        save_ledger(entries)
        append_activity_log({"event": "transaction_confirmed", "record_id": draft["id"],
                             "customer_name": draft.get("customer_name"), "amount": draft.get("amount"),
                             "due_date": draft.get("due_date"), "reminder_at": draft.get("reminder_at"),
                             "source": "conversation"})
        memory_store.clear_draft(session_id)
        message = "Entry saved to your ledger." if "hindi" not in language and "marathi" not in language else (
            "Entry ledger mein save ho gayi." if "hindi" in language else "Entry ledger madhye save keli."
        )
        return _finish(session_id, message, "saved", transaction=draft, user_message=user_message)

    if action == "cancel":
        if pending_action and pending_action.get("type") == "create_account":
            memory_store.clear_pending_action(session_id)
            message = "Account creation cancelled. Nothing was created." if "hindi" not in language and "marathi" not in language else (
                "Account banana cancel kiya. Kuch create nahi hua." if "hindi" in language else
                "Account tayar karne radd kele. Kahi create kele nahi."
            )
            if draft:
                if "hindi" in language:
                    message += " Ledger entry pending hai; aage badhne ke liye account banaiye, ya entry bhi cancel karein."
                elif "marathi" in language:
                    message += " Ledger entry ajun pending aahe; pudhe janyasathi account tayar kara, nahi tar entry suddha radd kara."
                else:
                    message += " The ledger entry is still pending; create the account to continue or cancel the entry too."
                return _finish(session_id, message, "account_creation_cancelled",
                               transaction=draft, user_message=user_message)
            return _finish(session_id, message, "cancelled", user_message=user_message)
        if draft:
            memory_store.clear_draft(session_id)
            message = "Entry cancelled. Nothing was saved." if "hindi" not in language and "marathi" not in language else (
                "Entry radd kar di. Kuch save nahi hua." if "hindi" in language else "Entry radd keli. Kahi save kele nahi."
            )
            return _finish(session_id, message, "cancelled", user_message=user_message)
        return _finish(session_id, turn.get("reply") or "There is no pending entry to cancel.",
                       "no_pending_entry", user_message=user_message)

    if action in ("edit", "transaction"):
        if draft:
            draft = _merge_record(draft, turn, user_message)
        else:
            draft = _stamp_record(turn)
        memory_store.set_draft(session_id, draft)
        if not draft.get("customer_name") or not draft.get("amount"):
            reply = turn.get("reply") or _missing_details_reply(draft, language)
            return _finish(session_id, reply, "clarification_needed", transaction=draft,
                           user_message=user_message)
        account = find_account(accounts, str(draft.get("customer_name") or ""))
        if not account:
            reply = f"There is no account for {draft['customer_name']}. Please create that account first; your entry details are held for this conversation."
            if "hindi" in language:
                reply = f"{draft['customer_name']} ka account nahi hai. Pehle account banaiye; entry ki details is conversation mein rakhi hain."
            elif "marathi" in language:
                reply = f"{draft['customer_name']} che account nahi. Adhi account tayar kara; entry che details sambhalun thevle aahet."
            return _finish(session_id, reply, "account_missing", transaction=draft,
                           user_message=user_message)
        message = str(draft.get("confirmation_message") or turn.get("reply") or "Please confirm this entry.")
        return _finish(session_id, message, "awaiting_confirmation", transaction=draft,
                       user_message=user_message)

    if action == "other" and draft:
        reply = turn.get("reply") or "Your entry is still pending. Say what to change, confirm it, or cancel it."
        return _finish(session_id, reply, "awaiting_confirmation", transaction=draft,
                       user_message=user_message)

    return _finish(session_id, turn.get("reply") or "I can help with ledger entries, accounts, and balances.",
                   "help", user_message=user_message)
