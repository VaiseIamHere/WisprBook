"""
LangChain + Gemini chain for WisprBook.

Two chains:
  1. voice_to_record   – audio (base64) + prompt → structured UdhaarRecord JSON
  2. interpret_reply   – text transcript + pending record → accept/cancel/edit decision
  3. apply_edit        – pending record + edit instruction → updated UdhaarRecord JSON
  4. conversation_turn – stateful multi-turn chat using session memory
"""

import json
import os
from typing import Annotated, Any, Dict, TypedDict

from langchain_google_genai import ChatGoogleGenerativeAI
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages

from app.schemas import UdhaarRecord, InterpretDecision, ConversationTurn
from app.services.memory import memory_store
from app.services.storage import get_indian_date_info


class _ConversationState(TypedDict):
    """LangGraph state: messages are appended with the built-in message reducer."""

    system_text: str
    messages: Annotated[list[Any], add_messages]
    turn: Dict[str, Any]


_conversation_checkpointer = MemorySaver()


def _classify_conversation_node(state):
    structured = _make_model(temperature=0.1).with_structured_output(ConversationTurn)
    result: ConversationTurn = structured.invoke([
        SystemMessage(content=state["system_text"]),
        *state.get("messages", []),
    ])
    turn = result.model_dump()
    return {
        "turn": turn,
        "messages": [AIMessage(content=json.dumps(turn, ensure_ascii=False))],
    }


_conversation_builder = StateGraph(_ConversationState)
_conversation_builder.add_node("classify", _classify_conversation_node)
_conversation_builder.add_edge(START, "classify")
_conversation_builder.add_edge("classify", END)
_conversation_graph = _conversation_builder.compile(checkpointer=_conversation_checkpointer)

# ── Model factory ────────────────────────────────────────────────────────────

def _make_model(temperature: float = 0.0) -> ChatGoogleGenerativeAI:
    return ChatGoogleGenerativeAI(
        model="gemini-3.8-flash",
        google_api_key=os.environ.get("GEMINI_API_KEY", ""),
        temperature=temperature,
    )


# ── System prompts ───────────────────────────────────────────────────────────

UDHAAR_SYSTEM = """You are a voice assistant for Indian small business owners (kirana shops, plumbers, tailors) who track udhaar (credit) transactions.

Today's date is {today} ({weekday}), timezone Asia/Kolkata.

The user may speak Hindi, English, Marathi, or any code-switched mix (Hinglish, Marathlish, etc.).

Your tasks:
0. Transcribe the audio exactly (preserve language mix).
1. Classify request_type: transaction | create_account | delete_account | balance_query | other.
   - "naya khata banao", "create an account for X" → create_account
   - "add 150 rupees to X account" → transaction
   - "delete account for X" → delete_account
   - "what is X's balance?" → balance_query
2. Set is_ledger_related=true for transaction and account requests; false otherwise.
   Set is_gibberish=true for unintelligible/no meaningful speech.
3. Extract transaction fields only when request_type == transaction.
4. Produce a brief confirmation_message in the SAME language mix the user spoke.

Date rules (strict):
- Convert relative dates ("Friday", "kal", "parso") to the NEXT future occurrence from today ({today}, {weekday}).
- On {weekday}, if the user says a day name that matches yesterday or earlier this week, advance it one full week.
- A due_date or reminder_at must NEVER be in the past.
- Return due_date as ISO 8601 (YYYY-MM-DD).

Transaction type hints:
- "udhaar", "khata", "credit" → credit
- "paisa aaya", "payment mila", "paid" → payment_received
- Default: credit

Confirmation message examples (match user's language mix):
- Hinglish: "Ramesh Sharma ka ₹450 udhaar add kar diya — 2 kilo atta aur tel. Friday ko reminder lagega. Confirm karein?"
- Marathi-English: "Ramesh Sharma chya khatyat ₹450 udhaar add kela. Confirm karaycha?"
- English: "Added ₹450 credit for Ramesh Sharma. Confirm?"
"""

INTERPRET_SYSTEM = """You are the voice interaction controller for a ledger app.
Classify the user's spoken reply to a pending ledger entry.
Pending entry: {record}

Return JSON with:
- action: exactly one of accept | cancel | edit | invalid
- language: english | hindi | marathi | mixed
- edit_instruction: (only for edit) the corrected detail as a plain instruction

Treat unrelated or unintelligible replies as invalid.
"haan", "confirm", "yes", "theek hai", "ho" → accept
"nahi", "cancel", "mat karo", "nako" → cancel
"X nahi Y karo", "change", "update", "add" → edit
"""

EDIT_SYSTEM = """Apply this spoken correction to the pending ledger entry.
Preserve ALL unchanged fields. Update original_transcript by appending the correction.
Create a fresh confirmation_message in {language}.

Current entry: {record}
Correction: {instruction}
"""

# ── Chain: audio → structured record ────────────────────────────────────────

def process_audio_to_record(audio_base64: str, mime_type: str) -> Dict[str, Any]:
    """Call Gemini with audio + structured output schema. Returns parsed UdhaarRecord dict."""
    indian = get_indian_date_info()
    system_text = UDHAAR_SYSTEM.format(today=indian["iso"], weekday=indian["weekday"])

    model = _make_model()
    structured = model.with_structured_output(UdhaarRecord)

    # LangChain Gemini multimodal message with base64 file content.
    msg = HumanMessage(content=[
        {
            "type": "file",
            "source_type": "base64",
            "data": audio_base64,
            "mime_type": mime_type,
        },
        {
            "type": "text",
            "text": system_text,
        },
    ])

    result: UdhaarRecord = structured.invoke([msg])
    return result.model_dump()


# ── Chain: interpret spoken reply ────────────────────────────────────────────

def interpret_reply(transcript: str, record: Dict[str, Any]) -> Dict[str, Any]:
    """Given a transcript of user's confirmation reply, return action/language/edit_instruction."""
    model = _make_model()
    structured = model.with_structured_output(InterpretDecision)

    system_text = INTERPRET_SYSTEM.format(record=json.dumps(record, ensure_ascii=False))
    msg = HumanMessage(content=transcript)

    result: InterpretDecision = structured.invoke([SystemMessage(content=system_text), msg])
    return result.model_dump()


# ── Chain: apply edit to pending record ─────────────────────────────────────

def apply_edit(record: Dict[str, Any], instruction: str, language: str) -> Dict[str, Any]:
    """Apply a spoken edit instruction to a pending record. Returns updated record dict."""
    model = _make_model()
    structured = model.with_structured_output(UdhaarRecord)

    system_text = EDIT_SYSTEM.format(
        record=json.dumps(record, ensure_ascii=False),
        instruction=instruction,
        language=language,
    )

    result: UdhaarRecord = structured.invoke([SystemMessage(content=system_text)])
    updated = result.model_dump()
    # Preserve immutable fields
    updated["id"] = record.get("id", updated.get("id"))
    updated["created_at"] = record.get("created_at", updated.get("created_at"))
    updated["created_on"] = record.get("created_on", updated.get("created_on"))
    updated["status"] = "pending_confirmation"
    return updated


# ── Chain: conversational multi-turn via text ─────────────────────────────────

CONV_SYSTEM = """You are a helpful, concise voice ledger assistant for Indian small business owners.
You manage udhaar (credit) transactions. Reply in the SAME language mix the user uses (Hindi/English/Marathi or any code-switch).

Today: {today} ({weekday}), IST.

If the user wants to log a transaction, ask for any missing details (name, amount).
Once you have enough info, produce a draft confirmation message.
Keep replies short — they will be spoken aloud via TTS.
"""

def conversation_turn(session_id: str, user_message: str) -> str:
    """
    Multi-turn conversational chat using LangChain message history.
    Returns the assistant's reply text.
    """
    indian = get_indian_date_info()
    system_text = CONV_SYSTEM.format(today=indian["iso"], weekday=indian["weekday"])

    model = _make_model(temperature=0.3)

    prompt = ChatPromptTemplate.from_messages([
        ("system", system_text),
        MessagesPlaceholder(variable_name="history"),
        ("human", "{input}"),
    ])

    chain = prompt | model

    history = memory_store.get_history(session_id)
    response = chain.invoke({"history": history, "input": user_message})
    reply_text = response.content if hasattr(response, "content") else str(response)

    # Persist to memory
    memory_store.add_human(session_id, user_message)
    memory_store.add_ai(session_id, reply_text)

    return reply_text


def transcribe_audio(audio_base64: str, mime_type: str) -> str:
    """Transcribe a browser audio clip with Gemini's multimodal input support."""
    model = _make_model()
    message = HumanMessage(content=[
        {"type": "file", "source_type": "base64", "data": audio_base64, "mime_type": mime_type},
        {"type": "text", "text": "Transcribe the speech exactly. Preserve Hindi, English, Marathi, and code-switching. Return only the transcription; do not answer it."},
    ])
    response = model.invoke([message])
    content = response.content if hasattr(response, "content") else response
    if isinstance(content, list):
        return " ".join(str(part.get("text", "")) if isinstance(part, dict) else str(part) for part in content).strip()
    return str(content).strip()


def classify_conversation_turn(
    session_id: str,
    user_message: str,
    draft: Dict[str, Any] | None,
    account_context: str,
    ledger_context: str,
) -> Dict[str, Any]:
    """Classify one turn and extract its ledger fields using LangChain structured output."""
    indian = get_indian_date_info()
    system_text = f"""You are WisprBook, a concise voice-first ledger assistant for Indian small businesses.
Today is {indian['iso']} ({indian['weekday']}) in Asia/Kolkata. Reply in the user's language: Hindi, English, Marathi, or their code-switched mix. Keep spoken replies brief.

Classify the latest turn's action as one of transaction, create_account, delete_account, balance_query, account_query, list_accounts, accept, cancel, edit, other.
- "Naya khata banao for Mithai wala" is create_account; adding an amount/entry to a customer is transaction.
- "Haan confirm karo" / "yes" for a pending draft is accept; "nahi cancel" is cancel.
- Corrections such as "450 nahi 500 kar do" or "Add 1 kg sugar too" are edit.
- Asking what an account owes or its balance is balance_query.
- Asking whether a named account exists is account_query; asking to see all customer accounts is list_accounts.
- If a pending transaction is incomplete, interpret short replies as the missing detail for that transaction.

Current pending transaction: {draft or 'none'}
Known accounts and current balances: {account_context or 'none'}
Recent ledger context: {ledger_context or 'none'}

For transaction or edit actions, return the complete best-known transaction fields, preserving fields from the pending transaction unless corrected. Do not invent a customer or amount. Set request_type consistently. For account actions and balance queries, put the target in account_name. Set is_ledger_related true for supported ledger actions, false for unrelated input; set is_gibberish for unintelligible speech. Populate reply and confirmation_message with a TTS-friendly response in the user's language. For accept/cancel, keep reply concise.
Known accounts are the source of truth. When the speaker clearly refers to one by pronunciation, transliteration, or a familiar nickname, return that account's exact saved name in customer_name/account_name. If multiple accounts could match, do not guess: leave the transaction customer_name empty and ask a short spoken clarification naming the candidates. Never silently substitute a merely similar name.
When editing a pending transaction, include changed_fields with only the fields the user explicitly changed, including fields to clear (for example reminder=false or due_date=null). Preserve all other fields.
Date rules: convert relative due dates to ISO dates using today above; named weekdays refer to the next future occurrence unless the user clearly means today. Never return a past reminder date."""

    result = _conversation_graph.invoke(
        {"system_text": system_text, "messages": [HumanMessage(content=user_message)]},
        config={"configurable": {"thread_id": session_id}},
    )
    return result["turn"]


def clear_conversation_history(session_id: str) -> None:
    """Remove a session's persisted LangGraph checkpoint and message history."""
    _conversation_checkpointer.delete_thread(session_id)
