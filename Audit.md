# Project Audit

This file records the known project changes and current implementation state. New work runs should append a dated entry rather than replacing prior entries.

## Current project state

- WisprBook is a voice-first ledger application for small businesses. Its vanilla HTML/CSS/JavaScript frontend is served by the primary Flask backend in `backend/`, which runs on port 5000. The Node.js/Express server remains available as an optional legacy implementation.
- The Flask API supports voice transaction extraction, spoken confirmation interpretation and editing, account creation/deletion, transaction confirmation, ledger/account reads, and `/api/conversation` for text or audio turns keyed by session ID. LangGraph retains messages and JSON files share the project-level `data/` directory.
- The Python API includes Gemini structured audio extraction, account CRUD and voice actions, balance/account queries, account checks before saving, accept/cancel/edit handling, IST reminder normalization, ledger/account/activity persistence, and an in-process pending-draft state.
- The working tree contains existing uncommitted changes across the Node backend, frontend, and Python backend. Preserve those changes; this audit records the visible scope without claiming an exact creation date or author.

## Known working-tree changes before this audit

- `.gitignore`: excludes the generated `data/` directory.
- `README.md`: now documents Flask as primary, Python setup, and Node as optional.
- `server.js`: adds persistent ledger and account storage, activity logging with India-local dates, future reminder normalization, account APIs and voice account actions, account checks before transaction confirmation, and an API for interpreting spoken accept/cancel/edit responses.
- `public/app.js`: uses the session-based conversation endpoint for voice, edits, confirmation, and cancellation; it retains account/ledger rendering and refreshes after changes.
- `public/index.html` and `public/style.css`: add account navigation/listing, account transaction views, and related layout and styling.
- `backend/`: Python Flask/LangChain/Gemini implementation, API routes, conversation state, JSON persistence, requirements, and offline verification script.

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

### 2026-11-30 — Make Flask the primary frontend backend

- Updated `AGENTS.md` to require the frontend to use the primary Flask API. `public/app.js` now targets port 5000 by default, with `window.WISPRBOOK_API_BASE` as a deployment override; Flask serves `/` and the existing `public/` assets.
- Changed `pnpm start`/`pnpm dev` to launch Flask, retained Node under `pnpm run start:node`/`pnpm run dev:node`, and updated the root and backend READMEs and CORS example to describe the new primary path.
- Added verification coverage for Flask serving the UI and frontend assets.
- Verification: `python -X utf8 verify.py` passed 38/38 checks, `python -m compileall -q app` passed, and `node --check public/app.js` passed. Gemini network calls were mocked; no live credential check was performed.

### 2026-11-30 — Containerize the application

- Added a Python 3.12 Docker image, a single-service Compose setup exposing the frontend/API on port 5000, a persistent named volume for ledger data, and an HTTP health check. Added `.dockerignore` and updated the root README with `docker compose up --build` instructions.
- Verification: `docker compose config --quiet` passed. Image build and runtime checks could not run because Docker Desktop's Linux engine pipe was unavailable (`dockerDesktopLinuxEngine` not found); `docker compose build` was attempted both in the sandbox and with elevated permission.

### 2026-11-30 — Verify the container with Docker Desktop running

- Reused the existing Dockerfile and Compose configuration without changes after the Docker engine became available.
- Verification: `docker compose up --build -d` built and started successfully; `docker compose ps` reported the service healthy; frontend and `/app.js` returned HTTP 200 and `/api/health` returned `ok`. The service was left running on port 5000.

### 2026-11-30 — Connect the frontend to stateful conversations

- Replaced the frontend's one-shot voice/confirmation flow with session-keyed multipart audio and text turns through `/api/conversation`. The UI now speaks each response, automatically resumes microphone capture with pause-based turn detection, retains corrections and confirmations in the backend draft, and clears terminal sessions after save, cancel, or unintelligible input.
- Removed the deprecated browser confirmation recognizer, one-shot `/api/process-voice`, `/api/confirm`, and `/api/interpret-response` frontend code paths, plus their obsolete retry and replay controls. Kept the API routes for existing compatibility. Added the project rule in `AGENTS.md` to remove dead code when deprecating behavior.
- Improved the conversation prompt to use canonical names from the known-account list when a spoken reference is clear, and to ask when it is ambiguous. Pending-draft gibberish/unrelated turns now clear the draft and end the loop without saving.
- Verification: static search found no references in `public/` to the removed frontend endpoints, recognition handlers, or controls. `docker compose up --build -d` rebuilt and restarted the application successfully. No test suite was run.
