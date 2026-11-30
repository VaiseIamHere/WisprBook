# Agent instructions

- Before making project changes, read `Audit.md` for recent change history and `Architecture.md` for the current architecture. Treat `Architecture.md` as the architecture source of truth; do not use historical audit entries to infer the current design.
- At the end of every work run that changes the project, add a concise dated summary to `Audit.md`. Record the files or areas changed, the purpose, and any verification performed. Preserve earlier audit entries.
- Whenever a change affects the architecture, update `Architecture.md` in the same work run and record that documentation update in `Audit.md`.
- Keep changes scoped to the user's request and preserve existing uncommitted work.
- The Flask application in `backend/` is the sole application backend. Keep the browser frontend on its Flask APIs; do not introduce another backend runtime.
- When replacing or deprecating behavior, remove its unused functions, event handlers, UI controls, imports, and other dead code in the same work run. Do not leave obsolete code paths behind.
