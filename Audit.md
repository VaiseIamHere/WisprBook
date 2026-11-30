# Project Audit

This file records the known project changes and current implementation state. New work runs should append a dated entry rather than replacing prior entries.

## Current project state

- WisprBook is a voice-first ledger application for small businesses. Its browser-based HTML/CSS/JavaScript frontend is served by the Flask backend in `backend/`, which runs on port 5000.
- The Flask API supports voice transaction extraction, spoken confirmation interpretation and editing, account creation/deletion, transaction confirmation, ledger/account reads, and `/api/conversation` for text or audio turns keyed by session ID. Recent conversational history and pending actions are held in process memory; JSON files share the project-level `data/` directory.
- The Python API includes Gemini structured audio extraction, account CRUD and voice actions, balance/account queries, account checks before saving, accept/cancel/edit handling, IST reminder normalization, ledger/account/activity persistence, and an in-process pending-draft state.
- The working tree contains existing changes across the frontend and Python backend. Preserve those changes; this audit records the visible scope without claiming an exact creation date or author.

## Known working-tree changes before this audit

- `.gitignore`: excludes the generated `data/` directory.
- `README.md`: documents the Flask backend, browser frontend, Docker Compose, and local Python setup.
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

### 2026-11-30 — Remove the retired Node backend

- Removed `server.js`, `package.json`, `pnpm-lock.yaml`, and the root Node-oriented `.env.example`. Kept `public/app.js` as browser frontend code. Removed the unused `node_modules/` ignore entry and stale Node server references from active Python documentation/comments; removed the obsolete port 3000 CORS origins.
- Rewrote the root README for the current Flask + browser frontend + Docker Compose architecture and updated the backend README and `AGENTS.md` to describe Flask as the only backend runtime.
- Verification: searched active project files for Node server, package manager, and port 3000 references; retained references in earlier audit entries as historical work records. No tests were run.

### 2026-11-30 — Rework the conversation and accounts layout

- Moved the conversation and accounts into a shared right-hand workspace next to the voice panel, widened the usable desktop grid without fixed minimum-width overflow, and kept a single-column flow for smaller screens.
- Added a theme-matched, keyboard-accessible Accounts show/hide control that exposes its state with `aria-expanded` and hides the account list/details together. Accounts remain open by default.
- Verification: reviewed the updated HTML structure and responsive CSS. No tests or browser checks were run.

### 2026-11-30 — Document current architecture

- Added `Architecture.md` to describe the current browser/Flask architecture, conversational request flow, API surface, Gemini/LangGraph integration, persistence and session-state boundaries, and Docker/local deployment.
- Updated `AGENTS.md` to direct agents to consult `Architecture.md` for current architecture and to update it alongside `Audit.md` whenever architectural changes are made.
- Verification: compared the document against the Flask app factory, route/service files, frontend, Dockerfile, Compose file, and root README. No tests were run.

### 2026-11-30 — Require account creation confirmation and handle optional configuration

- Changed conversational and compatibility voice account creation to stage a session-scoped pending action and create the account only after an affirmative response. A negative response cancels creation; the UI buttons now send account-specific approval/cancellation text. Existing ledger drafts are retained if account creation is declined.
- Added `LOG_ACTIVITY` handling to the shared activity-log writer, defaulting to enabled, and documented it in the backend environment example and setup guide.
- Added a shared Gemini API-key check and non-error warning responses for conversation, direct voice extraction, and reply interpretation routes. The browser shows the warning and stops the current listen loop without clearing session state; health/account/ledger operations remain usable without Gemini.
- Updated `Architecture.md` and the backend setup guide with the confirmation, logging, and missing-key behavior. Corrected `AGENTS.md` to require reading both `Audit.md` and `Architecture.md` while treating the architecture document as the current source of truth.
- Verification: reviewed the affected conversation, API, storage, and UI paths statically. No tests or runtime checks were run.

### 2026-11-30 — Stop the voice loop after completed actions

- Added an explicit `conversation_complete` field to conversational API results for saved entries, created/deleted accounts, cancellation, and unrelated terminal input.
- Updated the browser to honor the API completion flag (with action-name fallback for older responses), speak the final reply, then stop recording and clear the session. Clarification and pending-confirmation turns remain active.
- Updated `Architecture.md` to describe the completion contract between API and browser.
- Verification: statically reviewed terminal and non-terminal action handling. No tests or browser checks were run.

### 2026-11-30 — Reduce conversational API latency

- Combined audio transcription and intent/record extraction into one structured Gemini request for `/api/conversation`, removing the separate transcription call from the primary UI path.
- Made the LangGraph classifier request-scoped and supplied it with the latest eight session messages from the existing memory store, avoiding a second retained history and limiting prompt growth. Reused one ledger read while building account/balance context.
- Removed the unused legacy conversational text chain, separate conversation transcription helper, and checkpoint-clearing call; updated the offline verification script to match the new flow.
- Changed the processing state label to “Working on Your Request” and its sublabel to “Understanding your voice and details”; corrected the request-scoped graph description. Updated `Architecture.md`, the backend README, and the root README with the optimized flow and session-state design.
- Verification: reviewed route arguments, recent-history input, and API response transcript handling statically. No tests or runtime checks were run.

### 2026-11-30 â€” Add full application reset control

- Added a top-right Reset data button with a browser confirmation prompt. On confirmation it stops listening, resets the visible UI, and asks Flask to clear all account and ledger records, activity history, and in-process conversation sessions/pending actions.
- Added `POST /api/reset`, a `clear_all()` memory-store operation, and storage reset logic. Updated `Architecture.md` and the backend API guide to document the global reset endpoint and its effects.
- Verification: reviewed reset route, storage targets, session clearing, and UI state handling statically. No tests or runtime checks were run.

### 2026-11-30 â€” Match reset button styling

- Applied the existing account action button style to the top-right Reset data control so it shares the app's font, border, shadow, and hover treatment.
- Verification: reviewed the button class and existing shared CSS rules. No tests or browser checks were run.
