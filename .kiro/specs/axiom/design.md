# AXIOM design

## 1. Constraints that shape the design

The app runs as a VOID **code app** on platform API 1.2. It ships as one bundle in an opaque-origin frame with no network, no workers and no `localStorage`. It reaches VOID only through the SDK bridge:

- `commands.batch`: atomic and conditional, at most 32 changes and 256 KiB.
- `commands.query`: indexed equality and seek pages.
- `commands.quota`.
- `prefs`, `host.download`, `host.confirm` and `host.graph`.

Records are at most 16 KiB. The quota is consent-bound (5000 records, 32 MiB). See [CONTRACT_GAPS](../../../docs/CONTRACT_GAPS.md).

## 2. Layers

```
UI (React)                    features/*, components/
  │ dispatches commands, reads selectors
State (document session)      state/  (in-memory; viewport and selection are per user and never persisted)
  │
Core (pure TypeScript, no DOM, no VOID imports)
  schema/        Zod schemas, ids, versions
  document-model/ constructors, selectors, indexes
  commands/      command handlers, transactions, batch operations, inverse patches
  migrations/    schemaVersion N → N+1
  storage/       canonical sizing, chunk packer, hashing, codec
  diagram-types/ registry and type definitions
  validation/    rule framework
  layout/        layout algorithms (M2)
Integrations
  integrations/vdk/     DocumentStore over the SDK Collection API
  integrations/lattice/ publication mapping (M4)
  integrations/mcp/     operation schema exposed to agents (M5)
```

Core never imports React, the SDK or a renderer. Everything the editor, importers and agents can do is a
**command**. UI components dispatch commands and render selectors.

## 3. Canonical document model

Version 1, independent of any renderer. All ids are prefixed random strings (`nod_…`, `rel_…`).

| Part | Contents | Persisted | Notes |
| --- | --- | --- | --- |
| Identity | `id`, `schemaVersion`, `revision`, `type`, `title`, `description`, `tags`, `folder`, timestamps | yes | `revision` increases by one per committed save. |
| **Semantic model** | `entities` (id, type, name, description, `ports`, `attrs`), `relationships` (id, type, source `{entityId, portId?}`, target, `direction`, `label`, `attrs`) | yes | Authoritative for meaning, validation and export. |
| **Visual model** | `pages`, `layers`, `groups`, `placements` (entity placed on a page and layer, position, size, rotation, style), `routes` (relationship drawn on a page, routing, waypoints, style), `annotations` (notes, text, shapes, purely visual connectors) | yes | A placement references an entity. An entity can have many placements. |
| Data | `datasets` (typed columns, rows), `charts` (spec bound to a dataset, placed on a page) | yes | Charts hold real data and a structured spec. |
| Workspace | `refs` (kind, targetId, label, role) | yes | Plain data. Lattice edges are owned by Core, not by this array. |
| Layout and view | per-page layout configuration, grid and snap defaults | yes | Algorithm choice is stored, node positions are results. |
| **Viewport** | zoom, pan, selection, panel sizes | **no** | Per user and per session. |

Relationship kinds are kept apart: a **visual connector** is an annotation, a **semantic relationship** is in
`relationships`, and a **workspace relationship** is a Lattice edge owned by Core. Dragging a route never changes a
relationship, and deleting a route does not delete the relationship unless the user asks.

## 4. Commands, transactions and batch operations

```ts
type Command = { type: "node.create", ... } | { type: "relationship.create", ... } | ...
apply(doc, command, ctx) → { doc, patches, inverse, effects }       // pure, built on immer produceWithPatches
transact(doc, commands, opts) → { ok: true, doc, patches, inverse, revisionDelta } | { ok: false, errors }
```

- A transaction applies commands in order on a draft, validates invariants after each command (referential integrity,
  unique ids, diagram-type rules, limits) and returns structured errors with the failing command index. Nothing is
  committed on failure.
- Undo and redo store inverse patches in memory, separate from persisted revisions.
- `batch(doc, operations, { dryRun, idempotencyKey, baseRevision })` accepts operations with temporary references
  (`"$web"`) that resolve to fresh ids, returns a preview diff on `dryRun`, rejects a stale `baseRevision`, rejects
  duplicate idempotency keys, and enforces `MAX_BATCH_OPERATIONS`. The batch is the same code path the editor uses.
- Layout, import and template creation emit commands. They never mutate documents directly.

## 5. Persistence over VDK storage

Collections: `documents` holds index records, is mapped to Lattice and indexed on `state`. `chunks` holds immutable content and is indexed on `doc`. M2 adds a revision history collection.

```
documents:  { title, kind, state, favorite, tags, folder, rev, schemaVersion, stats, thumbnail, updatedAt, chunks: [chunkRef…] }
chunks:     { doc, key, hash, seq, items: [...] }          // ≤ 14 KiB measured as Core measures size
```

- `chunkRef = { id, key, hash }`. `key` names the logical part (`semantic`, `page:<id>`, `datasets`…) and `hash` is the
  content hash of the canonical items.
- **Write:**
  1. Read the index and its record revision.
  2. Stage new chunks in batches of at most 32 changes. Nothing references them yet.
  3. Commit one atomic batch that replaces the index under a revision precondition and removes replaced chunks.
  4. On conflict, remove the staged chunks and report the conflict.
- **Read:** `get` the index, then `get` its chunks with at most 4 requests in flight.
- **Dashboard:** lists only `documents`. Thumbnails and stats live in the index, so no chunk is loaded.
- **Recovery:** a repair scan lists `chunks` and deletes those no index references.
- **Quota:** the store reads `commands.quota()` and refuses a write before sending anything when it would not fit.
- Size is measured with Core's rule: canonical JSON, sorted keys, ASCII-escaped.

## 6. Diagram-type registry

```ts
interface DiagramType {
  id, name, category, nodeTypes[], relationshipTypes[], connectionRules(source, target, rel) → Result,
  defaultLayout, validators[], templates[], importers[], exporters[]
}
```

M1 ships the registry and a `generic` type. M3 registers flowchart, architecture, ER, UML class, use case, sequence,
mind map and charts. Sequence diagrams and charts use dedicated renderer adapters on the same document model.

## 7. Rendering (M2)

Evaluate `@xyflow/react` for graph interaction and ELK (`elkjs`, worker-less) for layout. Render adapters read
selectors and emit commands, and a renderer's node and edge objects are derived, never stored. The final choice is
recorded in an ADR after a bundle-size and performance spike against the 5 MiB limit.

## 8. VOID integration

- **Manifest:** two modules, `axiom` (`workspace.page`) and `axiom-project` (`project.tab`), each with one `visual`
  element mapping on `documents`. Scopes: `projects:read`, `storage:read`, `storage:write`, `lattice:read`.
- **Lattice:** documents appear as `orbit.axiom.diagram`. Project-tab documents are hosted in their project.
- **Not claimed:** entity-level publication, in-app link editing, deep links from Lattice. See G4 to G6 and G12.

## 9. Agent interface

All operations are defined once in `core/commands` with Zod input schemas, then exposed by `integrations/mcp`:
`axiom.apply_operations` (batch, dry run), `axiom.get_document`, `axiom.list_documents`, `axiom.validate`,
`axiom.get_schema`, plus document and revision tools. A thin tool per common action wraps the same batch. Nothing
is registered with MCP until Core supports app tools (G1). The M1 deliverable is the typed operation schema, the
batch engine and its tests.

## 10. Security

- All text is untrusted. It is rendered as text, never as HTML. Imports are parsed, not evaluated.
- Strict Zod validation on every command input and every record read. Unknown future schema versions are refused.
- No network, no eval, no dynamic code. Bundle checks run in CI.
- Server-side authorization is Core's: CapBAC, consent, pinned artifact and revision.

## 11. Testing

Unit tests for core with Vitest. Storage tests through `@void-platform/testing`, which applies Core's schema and size
rules. UI tests in jsdom. End-to-end tests drive `void dev` in Chrome. Core integration is tested by installing the
package into a local VOID stack.
