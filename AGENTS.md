# Instructions for coding agents

AXIOM (`orbit.axiom`) is a VOID code app on platform API 1.2. Read these before changing anything:

1. `.kiro/specs/axiom/` (requirements, design, tasks)
2. `docs/CONTRACT_GAPS.md` (what VOID provides and what is still open)
3. `docs/COMPATIBILITY.md` (what works today)

Rules:
- Every persistent change goes through `src/core/commands` (`transact` or `applyBatch`). Never mutate a document directly, and never make a renderer's format the source of truth.
- `src/core` stays pure TypeScript with no React, DOM or SDK imports.
- Storage writes go through `DocumentStore`, which uses conditional, atomic `app.commands.batch` calls. Do not use the legacy `storage.*` CRUD for writes.
- Keep records under 16 KiB measured as Core measures them (`canonicalSize`), batches at most 32 changes, and the bundle under 5 MiB.
- The frame has no network. Treat all document text as untrusted, and render it as text, never as HTML.
- Use `--void-*` CSS variables. No gradients, glows or decorative color. Color is for state only.
- Do not mark a feature as working in `docs/COMPATIBILITY.md` until it has a test.
- Run `npm run typecheck`, `npm test`, `npm run build` and `npx void validate --strict` before finishing. Run `npm run test:e2e` for UI changes.
