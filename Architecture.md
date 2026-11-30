# WisprBook Architecture

This document describes the current implementation. Use it as the source of truth for the architecture; `Audit.md` records the history of changes.

## System overview

WisprBook is a browser-based voice ledger application prototype backed by one Python Flask service. Flask serves both the static frontend and the JSON API on port `5000`.

```mermaid
flowchart LR
    Owner[Shop owner]
    Browser[Browser UI<br/>public/]
    Flask[Flask application<br/>backend/app/]
    Flow[Conversation orchestration<br/>conversation.py]
    Graph[LangGraph + Gemini<br/>one-call audio and intent extraction]
    Session[In-process session state<br/>history + pending drafts]
    Files[JSON persistence<br/>data/]

    Owner -->|speaks| Browser
    Browser -->|audio or text + session_id| Flask
    Flask --> Flow
    Flow --> Graph
    Flow --> Session
    Flow --> Files
    Graph --> Flow
    Flask -->|reply, action, draft| Browser
    Browser -->|spoken reply via Web Speech API| Owner
```

## Frontend

- `public/index.html`, `public/style.css`, and `public/app.js` implement the UI with vanilla browser technologies; there is no frontend build step or JavaScript package runtime.
- Flask serves `public/index.html` at `/` and serves the other public assets as static files.
- The UI has a voice-entry panel, a conversation/current-entry area, and an Accounts panel with a show/hide control. The layout becomes a single column on narrower screens.
- The browser records audio with `MediaRecorder`, detects pauses for automatic turn submission where supported, and uses browser speech synthesis to read assistant replies.
- `public/app.js` sends audio or button-generated text turns to `POST /api/conversation`. It creates a browser session ID and reuses it across turns so clarifications, edits, and confirmations refer to the same pending draft. `window.WISPRBOOK_API_BASE` can override the API base; by default it targets the current host on port `5000`.

## Flask application

- `backend/run.py` is the local development entry point and defaults to `0.0.0.0:5000`.
- `backend/app/__init__.py` contains the application factory. It configures the 25 MB request limit and API CORS origins, registers route blueprints, serves the frontend, and exposes `GET /api/health`.
- API handlers are grouped as Flask blueprints in `backend/app/routes/`.
- `backend/app/schemas.py` defines Pydantic structures for transaction records, interpreted replies, and conversational turns.
- `backend/app/services/` contains the conversation orchestration, LangChain/Gemini interactions, in-process memory, and JSON persistence.

## Request and conversation flow

1. The browser submits a multipart audio request or a JSON text request to `POST /api/conversation`, including `session_id`.
2. For audio, the route reads and base64-encodes the upload. It passes the audio directly to the conversation service without making a separate transcription request.
3. `services/conversation.py` loads the session's pending ledger draft, pending action, recent message history, and current account/ledger context. It asks `services/llm_chain.py` to classify the turn and return structured fields using the `ConversationTurn` schema.
4. A request-scoped LangGraph graph invokes the structured Gemini classifier once. For an audio turn, that same model request transcribes the speech and classifies/extracts its intent. The graph receives at most the eight most recent session messages to keep context useful without sending the full history on every turn.
5. The conversation service applies the action: ask for missing details, stage account creation for explicit confirmation, delete an account, answer account/balance queries, update a draft, accept or cancel a pending action/draft, or save a confirmed transaction. Account creation is not persisted until a separate affirmative turn.
6. The API returns a short `reply`, an `action`, a `conversation_complete` flag, and when relevant the current `draft` or `transaction`. The browser displays the result, speaks the reply, then clears the session and stops listening when the flag is true. Clarifications, pending confirmations, and queries remain active.

The browser can also clear a session with `DELETE /api/conversation/<session_id>`.

## API surface

The browser's primary conversational flow uses:

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/conversation` | Submit a text or audio turn and continue a session |
| `DELETE` | `/api/conversation/<session_id>` | Clear session history and its pending draft |
| `POST` | `/api/reset` | Clear all accounts, ledger entries, activity history, and in-process conversation sessions |
| `GET` | `/api/health` | Health check |
| `GET` / `POST` | `/api/accounts` | List or create accounts |
| `DELETE` | `/api/accounts/<account_id>` | Delete an account and its ledger entries |
| `GET` | `/api/ledger` | List confirmed ledger entries |

The Flask app also registers compatibility endpoints for direct audio processing (`POST /api/process-voice`), direct confirmation (`POST /api/confirm`), reply interpretation (`POST /api/interpret-response`), and browser TTS fallback (`POST /api/generate-tts`). Direct audio account-creation requests now return a pending action and session ID; the caller must submit a later affirmative turn through `/api/conversation` before the account is written. These endpoints are available in the backend but are not the main frontend conversation flow.

## Data and state

- `backend/app/services/storage.py` reads and writes `data/ledger.json` and `data/accounts.json`; `data/activity.log` is append-only JSON Lines activity history when `LOG_ACTIVITY=true` (the default). Set `LOG_ACTIVITY=false` to disable activity-log writes. The data directory is resolved relative to the project root and created as needed.
- Account records use IDs and names. Ledger entries refer to accounts by ID; older entries without an account ID can be associated by customer name. Account balance context is derived from ledger entries.
- Reminder requests are normalized to a future date in `Asia/Kolkata`, and a `reminder_at` timestamp is stored. The current architecture records reminder timing; it has no separate reminder delivery worker.
- Conversation message history, pending ledger drafts, and pending account-creation actions are held in the process-local `memory_store`. The LangGraph graph is request-scoped and receives a recent-history window from this store. Session state is cleared on restart and is not shared across multiple Flask workers or replicas.
- `POST /api/reset`, called by the header's Reset data button after browser confirmation, empties account and ledger files, removes the activity log, and clears all in-process sessions and pending actions.
- Gemini-backed routes check `GEMINI_API_KEY` before making model calls. When it is missing or still set to the example placeholder, they return a user-visible warning; health, account, ledger, and direct transaction-confirmation routes do not require the key.

## Running and deployment

- **Local:** install `backend/requirements.txt`, configure `backend/.env` from `backend/.env.example`, and run `python backend/run.py` from the project root. `GEMINI_API_KEY` is required for Gemini-backed requests.
- **Docker Compose:** the root `Dockerfile` builds one Python 3.12 image, installs backend requirements, and copies the Flask app and `public/`. `docker-compose.yml` runs one service on port `5000`, provides environment files, and mounts the named `wisprbook-data` volume at `/app/data`.
- The container health check calls `/api/health`. Flask debug mode is disabled in the Compose service.

## Current design boundaries

- Flask is the sole application backend; there is no active Node.js server runtime.
- The current persistence layer is local JSON files, and conversational state is process-local memory. The implementation is suited to a single-instance prototype and would need shared durable storage/session state before using multiple workers or replicas.
- Gemini is an external dependency for transcription and structured language understanding. Browser speech synthesis is handled client-side.
