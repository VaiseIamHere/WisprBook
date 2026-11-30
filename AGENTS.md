# Agent instructions

- Before making project changes, always read `Audit.md` to understand the latest recorded changes and current project state.
- At the end of every work run that changes the project, add a concise dated summary to `Audit.md`. Record the files or areas changed, the purpose, and any verification performed. Preserve earlier audit entries.
- Keep changes scoped to the user's request and preserve existing uncommitted work.
- The Flask application in `backend/` is the primary backend. The frontend must use its API; keep `server.js` only as a legacy/optional Node implementation unless the user explicitly requests changes to it.
- When replacing or deprecating behavior, remove its unused functions, event handlers, UI controls, imports, and other dead code in the same work run. Do not leave obsolete code paths behind.
