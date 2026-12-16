# AXIOM

**Give structure to complexity.** AXIOM is a structured diagramming, system modelling and data visualization app for
[VOID](https://void-eua6-ten.vercel.app). It is maintained in its own repository and distributed through VOID Market.

Every diagram is a structured document. Each element and relationship has a stable id, a type and attributes, so
people and agents can edit, search and serialize it the same way. ORBIT Canvas stays VOID's free-form whiteboard.

**Status:** milestone 4, VOID integration. The document model, storage, document manager, visual editor, eight diagram
types (flowchart, architecture, ER with SQL, UML class, use case, sequence, mind map, charts) and Lattice integration
(published elements, links to tasks, events, competitions and records, element deep links) are complete and tested. See [COMPATIBILITY](docs/COMPATIBILITY.md) for what works today.

## Requirements

- Node.js 20 or newer.
- A VOID host on platform API **1.2** at Core migration `0038` or later. Earlier hosts reject packages over 512 KiB.
- `@void-platform/*` 0.2.0.

## Develop

```sh
npm install
npm run dev          # local preview at http://localhost:3000
npm test             # 173 unit and storage tests
npm run test:e2e     # Chrome against `void dev` (set CHROME_PATH if Chrome is elsewhere)
npm run typecheck
npm run check        # void validate and void build --check
```

To test inside a real local VOID stack, run the following from a VOID Core checkout. It creates a new disposable
database on each start.

```sh
VOID_APP_RUNTIME_DEMO=1 VOID_APP_DIR=/path/to/orbit-axiom bash examples/orbit-canvas/dev.sh
# in this repository, once the stack is up:
node tests/integration/void-core.mjs
```

The integration test installs AXIOM from Market, creates a diagram, publishes an element, links it to a task and an
app record from inside AXIOM, checks that Core refuses a stale link change, opens the element from its Lattice link,
and checks trash and permanent delete.

To try AXIOM in your own workspace without review, run `npx void login`, then `npx void dev --live --workspace "Name"`.

## Layout

```
src/core/          pure TypeScript: schema, document model, commands, batch, migrations, storage codec, validation
src/diagram-types/ diagram-type registry and built-in types
src/integrations/  VOID adapters (vdk/store.ts: conditional, atomic chunked storage)
src/features/      document manager and editor (canvas, library, inspector, panels, palette)
src/state/         editor session: undo, autosave, history notes, recovery
src/layout/        ELK, grid and circular layouts
src/renderers/     shape, marker and chart geometry
src/formats/       SQL DDL, CSV and JSON tables, and the import and export registry
src/components/    accessible primitives: dialog, menu, icons, thumbnail
tests/             core, storage, e2e (void dev) and integration (VOID Core)
docs/              contract status, compatibility, architecture
.kiro/specs/axiom/ requirements, design and task plan
```

## Release

```sh
npm run build        # commit app/: reviewers approve exactly these bytes
npm run check
npx void pack        # prints the package SHA-256
git push && npx void submit --workspace "Name"
```

## License

Proprietary. VOID-IND.
