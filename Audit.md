# Project Audit

This file records the known project changes and current implementation state. New work runs should append a dated entry rather than replacing prior entries.

## Current project state

- WisprBook is a voice-first ledger application for small businesses. The existing frontend is vanilla HTML/CSS/JavaScript, and the existing primary backend is Node.js with Express and Gemini integration.
- The Node backend currently supports voice transaction extraction, spoken confirmation interpretation and editing, account creation/deletion, transaction confirmation, and ledger/account reads. It stores account and ledger data in JSON files and writes dated activity events.
- A separate Flask backend exists under `backend/` and runs independently on port 5000. It now mirrors the Node API and adds `/api/conversation` for text or audio turns keyed by session ID. LangGraph retains messages and JSON files share the project-level `data/` directory.
- The Python API includes Gemini structured audio extraction, account CRUD and voice actions, balance/account queries, account checks before saving, accept/cancel/edit handling, IST reminder normalization, ledger/account/activity persistence, and an in-process pending-draft state.
- The working tree already contains uncommitted changes in `.gitignore`, `README.md`, `server.js`, `public/app.js`, `public/index.html`, and `public/style.css`, in addition to the new `backend/` directory. These changes were present before this audit document was created; the audit records their visible scope without claiming an exact creation date or author.

## Known working-tree changes before this audit

- `.gitignore`: excludes the generated `data/` directory.
- `README.md`: documents browser speech recognition and JSON ledger/activity persistence, and shows the data directory in the project layout.
- `server.js`: adds persistent ledger and account storage, activity logging with India-local dates, future reminder normalization, account APIs and voice account actions, account checks before transaction confirmation, and an API for interpreting spoken accept/cancel/edit responses.
- `public/app.js`: adds account state and UI handling, localized responses for invalid voice input and account actions, voice-based confirmation/cancellation/editing, and refreshes the ledger and accounts after changes.
- `public/index.html` and `public/style.css`: add account navigation/listing, account transaction views, and related layout and styling.
- `backend/`: Python Flask/LangChain/Gemini implementation, API routes, conversation state, JSON persistence, requirements, and offline verification script. The frontend is still wired to the existing Node service; run Flask separately on port 5000.

## Work runs

### 2026-11-30 — Add Python backend scaffold

- Added `backend/requirements.txt` with Flask, Flask-Cors, and python-dotenv dependencies.
- Added `backend/app/__init__.py` with a Flask application factory, environment-based CORS origins, a JSON health endpoint, and a request-size error response.
- Added `backend/run.py` as the local development entry point (default port 5000), `backend/.env.example`, `backend/.gitignore`, and setup/run documentation in `backend/README.md`.
- Verification: inspected the created file list. No tests or runtime checks were run.

### 2026-11-30 — Add agent instructions and project audit

- Added this `AGENTS.md` with the instruction to read and maintain `Audit.md` on every project work run, and to preserve existing uncommitted work.
- Added `Audit.md` with the known project state, a summary of visible working-tree changes, and the Python scaffold work run.
- Verification: inspected the working-tree status and diff summary; no tests were run.

### 2026-11-30 — Complete Python conversational backend

- Reconciled the audit with the backend routes and services already present in the uncommitted `backend/` tree; the Python implementation was beyond the health-only scaffold described above.
- Added LangGraph session checkpoints to the conversation classifier and connected `/api/conversation` to accept text or WebM audio, retain multi-turn context, clarify incomplete transactions, interpret edits/acceptance/cancellation, and return reply/action/draft payloads. Added account and balance queries to the conversational flow and session clearing.
- Completed the Python voice/API parity paths for Gemini structured extraction, voice account create/delete, account-gated transaction drafts and confirmations, IST reminder normalization, and JSON persistence. Added migration of existing ledger customers into account storage.
- Updated `backend/requirements.txt`, `backend/README.md`, `backend/app/schemas.py`, `backend/app/services/llm_chain.py`, `backend/app/services/conversation.py`, `backend/app/services/memory.py`, `backend/app/services/storage.py`, `backend/app/routes/conversation.py`, and `backend/verify.py`; added `backend/test-data/.gitkeep`. Left `server.js` and `public/` unchanged.
- Verification: `python -X utf8 verify.py` passed 37/37 checks, including LangGraph session memory, multi-turn clarification, edit-before-confirm, account checks, audio upload handling, and JSON persistence. `python -m compileall -q app` completed successfully. Gemini network calls were mocked; live API credentials were not exercised.
