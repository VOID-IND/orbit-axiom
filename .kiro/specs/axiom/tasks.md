# AXIOM implementation plan

Platform: VOID API 1.2 with `@void-platform/*` 0.2.0.

Legend: `[x]` done and tested, `[ ]` not started, `[~]` blocked by a Core contract (see CONTRACT_GAPS).

## Milestone 1: Foundation

- [x] 1.1 Study VOID and VDK contracts. Record limits and gaps in `docs/CONTRACT_GAPS.md`.
- [x] 1.2 Write requirements, design and tasks (this folder).
- [x] 1.3 Scaffold `orbit.axiom` with `create-void-app`. Manifest (platform API 1.2) with two modules, `documents` and `chunks` collections, a 5000-record and 32 MiB quota, indexes, and `visual` element mappings.
- [x] 1.4 Design system: VOID `--void-*` tokens, compact dark and light styles.
- [x] 1.5 Canonical document schema v1 (Zod), ids, limits, migrations framework.
- [x] 1.6 Command and transaction engine with inverse patches and structured errors.
- [x] 1.7 Batch operations: temp refs, dry run, base revision, idempotency, size limit.
- [x] 1.8 Diagram-type registry and `generic` type.
- [x] 1.9 Storage codec: Core-compatible size measuring, chunk packer, content hashing.
- [x] 1.10 `DocumentStore` over 1.2 commands: conditional atomic index swap, staged chunks, ≤32-change batches, list, load, conflict, trash, restore, archive, duplicate, delete, repair, quota.
- [x] 1.11 Native export and import with validation, plus thumbnail generation.
- [x] 1.12 Document manager UI: views, search, sort, filters, create, templates, import, rename, duplicate, move, favorite, tags, archive, trash, quota.
- [x] 1.13 Read-only document outline view to prove load, save and reload end to end (replaced by the editor in M2).
- [x] 1.14 Tests: core, storage, UI, and Chrome end to end through `void dev`.
- [x] 1.15 Install into local VOID Core 0037. Verify consent and quota, Lattice node, link and relink and unlink, and the deep link (`tests/integration/void-core.mjs`).

## Milestone 2: Universal editor

- [x] 2.1 Renderer spike: `@xyflow/react` 12 and ELK 0.9 against bundle and performance budgets. ADR `docs/decisions/0001-renderer-and-layout.md`.
- [x] 2.2 Canvas: zoom, pan, fit, grid, snap, selection, marquee (Shift+drag), keyboard, context menus.
- [x] 2.2a Alignment guides while dragging. Guides are visual. Grid snapping remains separate.
- [x] 2.3 Element library (search, recent, drag or click), outline, pages and layers, contextual inspector, resizable panels.
- [x] 2.4 Nodes, ports, connectors, reconnect, quick-create menu on an unfinished connection, validation badges.
- [x] 2.4a Waypoint editing on the canvas. Pointer and keyboard, undoable.
- [x] 2.5 Groups, nesting, locking, z-order, clipboard (in app), duplicate.
- [x] 2.6 Undo and redo (200 steps), autosave, save status, revision log and restore, conflict banner with reload or save as copy.
- [x] 2.7 Layout engine (layered, tree, radial, circular, force, grid; components separated; locked items stay put).
- [x] 2.8 Command palette, jump to element, shortcuts dialog, empty states.
- [x] 2.9 Responsive layouts: side panels on desktop and tablet, drawers below 720 px.
- [x] 2.10 Recovery of unsaved edits through the `recovery` slot, and panel preferences in `preferences`.

## Milestone 3: Professional diagram engines

- [x] 3.1 Flowchart, system architecture, ER (SQL DDL export for PostgreSQL, MySQL, SQLite, and DDL import), UML class, use case, sequence (dedicated view), mind map (Tab adds a child), basic charts.
- [x] 3.2 Templates, semantic schemas and validation rules for each. Every template is tested to validate without warnings and without overlapping elements.
- [x] 3.3 Dataset editor, CSV and JSON import, chart specification and SVG renderer (bar, line, area, pie, scatter; grouped and stacked).

## Milestone 4: Native VOID integration

- [x] 4.1 Element mapping for documents and project-tab hosting (done in 1.3 and 1.15).
- [x] 4.2 Lifecycle: trash hides the diagram, children and links until restore, archive remains visible, permanent delete removes them; copies are not published; storage repair removes orphaned chunks. Uninstall and revocation are Core behaviour (records kept, nodes hidden) and were not retested here.
- [x] 4.3a Deep link from Lattice to the document (`context.params.record`).
- [x] 4.3 In-app Lattice links (`host.graph`) for diagrams and published elements, entity publication through the `entities` child collection, task, event, competition and record ports, element deep links. Verified in local Core (`tests/integration/void-core.mjs`, 15 checks).
- [~] 4.4 Custom relationship predicates in Lattice (G6).

## Milestone 5: MCP tools

- [x] 5.1 Operation schemas and batch engine (done in 1.7).
- [x] 5.2 Read-only `action.v1` tools (`get`, `query`) for agent discovery and reading. Headless reads tested through Core. Local OAuth MCP discovery verified. Hosted client verification pending.
- [~] 5.3 Agent editing through AXIOM's command engine (G1). Local OAuth MCP create, edit, retry, conflict and UI reopen verified for generic workspace graphs. Additional diagram families and hosted clients remain pending.

## Milestone 6: Extended families, import and export

- [x] 6.1 Starter palettes and templates for 17 families and four additional chart types. See the compatibility matrix for fidelity.
- [x] 6.2 Mermaid, PlantUML, DOT, draw.io, CSV, JSON, SQL DDL, BPMN, Vega-Lite adapters with fidelity labels.
- [x] 6.3 SVG, PNG, JPEG and PDF generation.
- [x] 6.4a Native JSON export through `host.download`.
- [x] 6.4 Host download path for PNG, SVG source and PDF.
- [~] 6.4b JPEG download needs a host file type change. Preview works.

## Milestone 7: Hardening

- [x] 7.1 Keyboard, focus, touch and responsive layout checks. Manual screen reader review pending.
- [x] 7.2 Performance benchmarks at 500, 2000 and 10000 nodes.
- [x] 7.3 Security review and fuzzing of importers.
- [x] 7.4 Documentation set, compatibility matrix, marketplace checklist.
- [~] 7.5 Presence, cursors, comments (G10, G17).
