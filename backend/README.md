# WisprBook Flask Backend

This is WisprBook's backend. It runs on port `5000`, serves the frontend from the project-level `public/` directory, and uses Flask, LangChain, and Gemini.

## Setup and run

From `backend/`, create a virtual environment, install dependencies, and configure the Gemini key:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Set GEMINI_API_KEY in .env
python run.py
```

The application defaults to `http://localhost:5000` (frontend and API). `PORT`, `FLASK_DEBUG`, `LOG_ACTIVITY`, and comma-separated `CORS_ORIGINS` can be set in `.env`. `LOG_ACTIVITY` defaults to `true`; set it to `false` to stop writing `data/activity.log`. If `GEMINI_API_KEY` is missing or still has the example placeholder, Gemini-backed features return a visible warning instead of failing the request. Frontend API calls target port 5000 by default; set `window.WISPRBOOK_API_BASE` before `app.js` to override it for another deployment.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Health status |
| `POST` | `/api/process-voice` | Upload a browser `MediaRecorder` audio file and extract a structured draft or account action |
| `POST` | `/api/conversation` | Stateful text JSON (`message`, `session_id`) or multipart audio (`audio`, `session_id`) conversation |
| `DELETE` | `/api/conversation/<session_id>` | Clear a session and its pending draft |
| `POST` | `/api/reset` | Clear all saved ledger data and active in-process conversations |
| `POST` | `/api/interpret-response` | Interpret accept, cancel, or edit for an existing draft |
| `POST` | `/api/confirm` | Validate the account and save a confirmed transaction |
| `GET` | `/api/ledger` | Read confirmed transactions |
| `GET`, `POST` | `/api/accounts` | List or create customer accounts |
| `DELETE` | `/api/accounts/<account_id>` | Delete an account and its ledger entries |
| `POST` | `/api/generate-tts` | Return browser TTS fallback text |

The conversation endpoint returns `reply`, `action`, `session_id`, `draft`, and any relevant transaction/account/balance payload. Audio transcription and intent extraction happen in one Gemini request. Voice account creation is held as a pending action and requires a separate affirmative turn before the account is saved. Sessions retain recent message history, pending transactions, and pending actions in process memory; at most the latest eight messages are sent as conversational context for each model request. Ledger, account, and dated activity data are stored as JSON under the project-level `data/` directory; older ledger entries without account IDs are associated by customer name when accounts are loaded.

## Structure

```text
backend/
├── app/
│   ├── routes/       # Flask API blueprints
│   ├── services/     # LangChain/Gemini, conversation state, and JSON storage
│   ├── schemas.py    # Structured Gemini/Pydantic output models
│   └── __init__.py   # Flask app factory and CORS setup
├── run.py
├── requirements.txt
└── verify.py         # Offline route, state, and persistence checks
```

Run the no-network checks from this folder with `python -X utf8 verify.py` on Windows consoles.
