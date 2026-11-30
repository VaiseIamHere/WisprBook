"""Pydantic schema matching the existing server.js udhaar JSON schema."""

from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class Item(BaseModel):
    name: str = Field(description="Item name")
    quantity: Optional[str] = Field(default=None, description="Quantity with unit e.g. '2 kg'")
    price: Optional[float] = Field(default=0, description="Price in INR if mentioned")


class UdhaarRecord(BaseModel):
    is_ledger_related: bool = Field(description="True for coherent ledger or account-management requests")
    is_gibberish: bool = Field(description="True when speech is unintelligible or not a meaningful ledger request")
    request_type: Literal["transaction", "create_account", "delete_account", "balance_query", "account_query", "list_accounts", "other"] = Field(
        description="Classify the user's intent"
    )
    account_name: str = Field(default="", description="Account name spoken for account creation/deletion")
    customer_name: str = Field(default="", description="Customer's full name as spoken")
    amount: float = Field(default=0, description="Credit/udhaar amount in INR")
    items: List[Item] = Field(default_factory=list, description="Items purchased on credit")
    due_date: Optional[str] = Field(default=None, description="ISO 8601 due date")
    reminder: bool = Field(default=False, description="Whether a reminder was requested")
    reminder_method: Literal["whatsapp", "sms", "call", "none"] = Field(default="none")
    transaction_type: Literal["credit", "debit", "payment_received"] = Field(default="credit")
    notes: Optional[str] = Field(default=None, description="Additional context")
    detected_language: Literal[
        "hindi", "english", "marathi",
        "mixed-hindi-english", "mixed-marathi-english", "mixed-hindi-marathi", "mixed"
    ] = Field(default="mixed")
    original_transcript: str = Field(default="", description="Verbatim transcription")
    confirmation_message: str = Field(default="", description="Natural confirmation in user's language")


class InterpretDecision(BaseModel):
    action: Literal["accept", "cancel", "edit", "invalid"]
    language: Literal["english", "hindi", "marathi", "mixed"]
    edit_instruction: Optional[str] = Field(default=None)


class ConversationTurn(UdhaarRecord):
    """Structured intent and transaction details for one conversational turn."""

    action: Literal[
        "transaction", "create_account", "delete_account", "balance_query",
        "account_query", "list_accounts", "accept", "cancel", "edit", "other",
    ] = Field(description="What the user wants to do in this turn")
    edit_instruction: Optional[str] = Field(default=None)
    reply: str = Field(default="", description="Short TTS-friendly response in the user's language")
    changed_fields: List[str] = Field(default_factory=list, description="Fields explicitly changed or cleared by the latest user turn")
