# AXIOM

**Give structure to complexity.** AXIOM is a structured diagramming, system modelling and data visualization app for
[VOID](https://void-eua6-ten.vercel.app). It is maintained in its own repository and distributed through VOID Market.

Every diagram is a structured document. Each element and relationship has a stable id, a type and attributes, so
people can edit it and authorized agents can inspect it. ORBIT Canvas stays VOID's free-form whiteboard.

**0.5.0 local candidate** adds headless generic graph creation and editing through VOID MCP. See [the local protocol test](docs/RELEASE.md).

**0.4.2** adds a Delete control when a component is selected. Undo reverses an editor deletion.
Library changes appear immediately and roll back on failure. The matching VOID Core update hides trashed
diagrams and children in Lattice, restores their links and batches storage operations. Upgrade both together.

**0.4.0** adds four read-only agent tools, 17 starter diagram families, chart transformations,
editable interchange formats and page exports. See [compatibility](docs/COMPATIBILITY.md) for fidelity and
[release checks](docs/RELEASE.md) for the agent protocol, limits and manual tests. Live collaboration remains pending.

## Requirements

- Node.js 20 or newer.
- A VOID host on platform API **1.2** at Core migration `0038` or later. Earlier hosts reject packages over 512 KiB.
- `@void-platform/*` 0.3.0 and planner-enabled Core (ADR 0035).

## Develop

```sh
npm ci  # after the five VDK 0.3.0 packages are published
# Before publication, use bash scripts/local-vdk.sh instead with a built sibling void-sdk checkout.
npm run dev          # local preview at http://localhost:3000
npm test             # unit and storage tests
npm run benchmark    # synthetic large diagrams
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

The integration test installs AXIOM from Market, creates a diagram, checks headless reads and denials, publishes an element, links it to a task and an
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
src/formats/       diagram interchange, tables, SQL, image and PDF output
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
