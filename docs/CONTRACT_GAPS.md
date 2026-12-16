# VOID contract status for AXIOM

Checked on 16 December 2026 against:

- VOID Core `ab40ce8`: platform API 1.2, migrations through `0037_private_slots`, ADRs 0031 to 0033 and `docs/state/PLATFORM_V2.md`.
- `@void-platform/{sdk,cli,manifest,testing}` 0.2.0 from npm.

AXIOM 0.2.0 requires platform API **1.2.0**. A host still on 1.1 (Core `0034`) refuses the manifest at install time. If a 1.1 host does run it, the app stops with an explanation.

**Status values**

- **Used:** AXIOM relies on the capability today, with tests.
- **Available:** the platform provides it and a later AXIOM milestone will use it.
- **Open:** the platform does not provide it, so the feature is blocked or degraded.

| ID | Need | 1.2 platform | AXIOM status |
| --- | --- | --- | --- |
| G1 | Agents create and edit documents (MCP) | `action.v1` tools run typed `get/query/create/replace/remove` on declared collections. ADR 0031 rules out geometry, diagram semantics, layout, transforms and app-level inverse-patch validation. | **Open** for full agent editing. A raw writer would bypass AXIOM's command engine and integrity rules, and ADR 0031 and the 1.2 guide warn against that. AXIOM will expose read-only `get`/`query` actions in M5 and keep writes in the app. Batch semantics for agents need the isolated planner ADR 0031 describes as future work. |
| G2 | Larger storage | A consent-bound `storage.quota` up to 10 000 records and 64 MiB. | **Used.** The manifest requests 5000 records and 32 MiB, and the consent screen shows it. Usage comes from `commands.quota()`. |
| G3 | Export files | `host.download` with a user prompt, up to 8 MiB. Active SVG exports as `.svg.txt`. | **Used** for native JSON export. Image exports come in M6. |
| G4 | Read and edit Lattice links in the app | `host.graph` search, inspect, navigate, change (needs `lattice:inspect` and `lattice:write`). | **Available.** M4 will add the inspector panel. Links are edited from Lattice today (tested). |
| G5 | Publish selected entities to Lattice | Child collections with `publishedField`, a `parentCollection` and immutable parents. One projection per partition and collection. | **Available.** M4 adds an `entities` child collection whose records are visible only when flagged `shared: true`. Documents are mapped today. |
| G6 | Links to tasks, events and other records | Ports `references_task`, `references_calendar`, `references_competition` and `references_record`, one target per port. | **Available** for M4. Custom predicates such as "implements" remain **Open**. They stay AXIOM-internal relationships. |
| G7 | No lost updates | Revision preconditions under database locks. | **Used.** Saves and metadata edits are conditional. A test races two saves and exactly one wins. |
| G8 | Atomic writes | Atomic batches of 32 changes and 256 KiB, with idempotency keys. | **Used.** Chunks are staged, then the index swap and chunk removals commit in one batch. A failed swap leaves the old revision intact (tested). |
| G9 | Filtering | Indexed equality on up to 8 fields, sort by id or updated time, seek pages. No free-text search. | **Used** for paging. `state` and `doc` are indexed. Text search stays in the app. |
| G10 | User identity | `context.user` with `user:read`. | **Available.** It is not requested yet, because owner filters and presence are not built and the scope would widen consent. |
| G11 | Preferences and recovery | `prefs` with a 16 KiB preferences slot and a 128 KiB, 24-hour recovery slot. | **Used.** Panel sizes and minimap in `preferences`; unsaved edits of documents up to 120 KiB in `recovery`. |
| G12 | Deep links | `context.params.record` and `element`. | **Used.** Lattice's "Open record" opens the document (tested in Core). `element` selects and frames that element when it is an entity or placement id; published element records come in M4. |
| G13 | Web Workers | Design only (ADR 0033). | **Open.** Layout runs in cooperative main-thread chunks. |
| G14 | Code splitting | Design only. Still one bundle of at most 5 MiB. | **Open.** Bundle size is gated. Engines load with in-bundle dynamic `import()`. |
| G15 | Confirmations | `host.confirm` in trusted host chrome. | **Available.** AXIOM's own dialogs are used today. `host.confirm` will be added for agent-proposed destructive changes. |
| G16 | Richer record schemas | `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` and `uniqueItems` added. No `$ref`, `oneOf` or `pattern`. | Collection schemas stay structural. Zod validates content before every write. |
| G17 | Realtime collaboration | Design only (polling outbox in ADR 0033). | **Open.** Refresh on `records-changed` plus revision conflicts. No presence. |
| G18 | Byte accounting | ASCII-escaped canonical JSON, unchanged. | **Used.** The packer measures with Core's rule and leaves 12% headroom. |

## Summary

- **Remaining blockers:** full agent editing (G1), workers and code splitting (G13, G14), and realtime presence (G17). Each is a platform-level design item in ADR 0031 or ADR 0033, not something AXIOM can solve alone.
- **Ready but not yet used:** in-app Lattice inspection and editing, entity publication, preferences and recovery, and user identity. They are scheduled in the [task plan](../.kiro/specs/axiom/tasks.md).
