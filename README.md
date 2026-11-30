# WisprBook

WisprBook is a voice-first ledger for small businesses. Speak naturally in Hindi, English, Marathi, or code-switched language to create customer accounts, record credit/debit entries, ask about accounts, and confirm or correct a pending entry.

## Architecture

- **Frontend:** Vanilla HTML, CSS, and browser JavaScript in `public/`. The browser records audio and sends each turn to the Flask conversation API.
- **Backend:** Python Flask in `backend/`, using LangChain/LangGraph for structured Gemini interactions; recent conversation history and pending actions live in process memory.
- **Persistence:** JSON files under `data/`, mounted as a named Docker volume when using Compose.
- **Speech:** Browser speech synthesis reads assistant replies; the backend interprets uploaded audio.

The Flask application serves both the frontend and API on port `5000`. The JavaScript in `public/app.js` runs in the browser and requires no JavaScript package installation.

## Run with Docker Compose

1. Copy `backend/.env.example` to `backend/.env` and set `GEMINI_API_KEY`.
2. From the project root, run:

   ```bash
   docker compose up --build
   ```

3. Open [http://localhost:5000](http://localhost:5000).

Compose builds and starts the complete app and preserves ledger data in its named volume. Stop it with `docker compose down`.

## Run locally without Docker

```powershell
python -m venv backend/.venv
backend/.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
Copy-Item backend/.env.example backend/.env
# Add GEMINI_API_KEY to backend/.env, then:
python backend/run.py
```

Open [http://localhost:5000](http://localhost:5000). Browser microphone access requires `localhost` or HTTPS.

## Conversation API

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/conversation` | Submit a text or audio turn with `session_id`; returns the reply, action, and pending draft |
| `DELETE` | `/api/conversation/<session_id>` | Clear conversation history and its pending draft |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/accounts` | List accounts |
| `POST` | `/api/accounts` | Create an account |
| `DELETE` | `/api/accounts/<account_id>` | Delete an account and its entries |
| `GET` | `/api/ledger` | List confirmed entries |

The backend also retains compatibility endpoints for direct audio extraction, confirmation, response interpretation, and browser TTS fallback.

## Project structure

```text
WisprBook/
├── backend/
│   ├── app/routes/       # Flask API routes
│   ├── app/services/     # Gemini, conversation memory, and JSON storage
│   ├── requirements.txt
│   └── run.py
├── public/
│   ├── index.html        # Voice-first UI
│   ├── style.css
│   └── app.js            # Browser frontend logic
├── Dockerfile
├── docker-compose.yml
└── data/                 # Persistent ledger, accounts, and activity files
```

See [backend/README.md](backend/README.md) for backend setup and API details.
