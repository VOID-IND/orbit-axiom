# AXIOM feature and format compatibility

AXIOM version 0.5.0 local candidate with ADR 0035. Requires a VOID host at Core migration 0038 or later. The matrix lists what works today. Everything else is marked as
planned or blocked and is not shown as working in the app.

Status values: **Works** is implemented and tested. **Planned** is scheduled, with the milestone in brackets.
**Blocked** depends on a platform capability; see [CONTRACT_GAPS](CONTRACT_GAPS.md).

## Documents and storage

| Feature | Status |
| --- | --- |
| Canonical document model v1: semantic, visual, data and workspace layers | Works |
| Command and transaction engine, inverse patches, structured errors | Works |
| Batch operations: temporary references, dry run, base revision, idempotency, 500-operation limit | Works |
| Migrations framework, refusing unknown future versions | Works |
| Chunked storage with conditional, atomic index swap | Works |
| Conflict detection between tabs and devices | Works |
| Quota requested at install (5000 records, 32 MiB), with usage shown | Works |
| Dashboard views: all, recent, favorites, templates, archived, trash | Works |
| Search, type, tag, folder and date filters, sorting | Works |
| Create from a template, import native files, rename, duplicate, folders, tags, favorites, archive, trash, restore, permanent delete | Works |
| Storage clean-up of orphaned chunks | Works |
| Thumbnails stored as numbers, drawn as SVG | Works |
| Owner filter | Deferred (needs the `user:read` scope) |
| Revision history browser and restore (last 30 saves; restore is itself undoable) | Works |
| Recovery of unsaved edits after a crash or closed tab (host `recovery` slot, 24 hours, documents up to 120 KiB) | Works |

## Editor

| Feature | Status |
| --- | --- |
| Canvas: zoom, pan, fit, minimap, grid and snap, marquee and multi-select | Works |
| Element library with search and recent items; click to insert in free space, or drag to place | Works |
| Inline rename, contextual inspector with type-specific fields, style, position, ports | Works |
| Connect by dragging between handles; rules decide the relationship type; invalid targets are refused | Works |
| Quick-create menu when a connection is dropped on empty canvas | Works |
| Reconnect an end, reverse, change type (keeps the relationship id), hide on a page | Works |
| Groups, locking, layers, z-order, align and distribute | Works |
| Copy, cut, paste and duplicate inside AXIOM | Works |
| Copy and paste between browser tabs or other apps | Not supported (the sandbox has no clipboard read access) |
| Selection toolbar deletion for graph elements, sequence messages and charts, with undo | Works |
| Undo and redo, autosave, save status, conflict banner | Works |
| Auto layout: layered, tree, radial, circular, force, grid; whole page or selection | Works |
| Command palette, jump to element, shortcuts dialog, right-click menus | Works |
| Resizable side panels; panel and minimap preferences saved per user | Works |
| Alignment guides while dragging | Nearest visible edge or center, four screen pixels, geometry tested |
| Adding waypoints by dragging a connection | Works with midpoint drag or Enter, arrow keys and Delete |

## Diagram types

| Type | Status |
| --- | --- |
| Generic graph (registry reference type, charts allowed) | Works |
| Flowchart: start, end, process, decision, input or output, subprocess, document, data store; checks for missing start or end, dead ends, unreachable steps, one-way and unlabelled decisions | Works |
| System architecture: clients, services, functions, workers, gateways, load balancers, CDN, databases, caches, storage, search, queues, topics, external systems, boundaries; calls, reads, writes, publishes, consumes, uses, depends; checks for unused stores, queues without producers or consumers, synchronous call loops | Works |
| Entity relationship: tables with typed columns and keys, views, foreign keys with crow's foot cardinality and ON DELETE; checks keys, referenced columns, types and SET NULL | Works |
| UML class: classes, abstract classes, interfaces, enumerations, packages; inheritance, realization, association, aggregation, composition, dependency with multiplicities and roles; checks inheritance loops and abstract operations | Works |
| Use case: actors, use cases, system boundary; association, include, extend (with extension points), generalization | Works |
| Sequence: participants, actors, boundaries, controllers, stores; synchronous, asynchronous, reply and create messages; activation bars; alt, opt, loop, par, critical and break fragments; reorder with Alt and arrow keys | Works (dedicated view; zoom buttons do not apply to it) |
| Mind map: central topic, topics and ideas as a tree, cross-links, Tab to add a child | Works |
| Charts and data: bar, line, area, pie and scatter charts, grouped or stacked, key figures | Works |
| BPMN, C4, roadmap, dependency map, knowledge graph, org chart and 11 UML families | Editable starter graphs with typed nodes, links and templates. No execution, calendar scheduling, waveform editor or full standards conformance |
| Histogram, Pareto, step and waterfall | Geometry tested. Filtering, sorting, sum and mean derive views from editable data |
| Licensed provider packs, XLSX | Unsupported. Use generic symbols and CSV or JSON |

## VOID integration

| Feature | Status |
| --- | --- |
| Install, consent and quota through Market | Works (0.4.0 installed in disposable Core with tool consent) |
| Documents as `orbit.axiom.diagram` visual nodes in Lattice | Works |
| Project-tab diagrams hosted in their project | Works (Core partition) |
| Link diagrams to projects and research from Lattice | Works (tested link, relink, unlink) |
| Lattice "Open record" opens the diagram | Works |
| Lattice links for a diagram and for each published element, edited in the inspector, with stale changes detected | Works (tested in Core) |
| Publishing selected elements to Lattice as `orbit.axiom.element` nodes, renamed with the element | Works (tested in Core), up to 200 per diagram |
| Links to tasks, calendar events, competitions and app records | Works (tested with a task and an app record) |
| Lattice element links open the diagram with that element selected | Works (tested in Core) |
| Trash hides diagrams, children and links in updated Core. Restore reveals them with the same IDs. Archive stays visible. Permanent delete removes them | Works (tested in Core) |
| Custom relationship predicates in Lattice | Blocked (G6) |
| MCP read access | Four tools discovered through Core. Workspace query, chunk get, denied chunk query and stale revision tested with the app closed. External MCP client and project invocation pending |
| MCP editing through AXIOM's rules | Works locally for active workspace generic graphs via planner.v1. Other families, project edits and hosted ChatGPT remain pending. |

## Formats

| Format | Import | Export |
| --- | --- | --- |
| AXIOM native JSON (`axiom.document` v1) | Works, lossless | Works, lossless (host download) |
| SQL DDL (PostgreSQL, MySQL, SQLite) for ER diagrams | Works: CREATE TABLE and ALTER TABLE … FOREIGN KEY; skipped statements are listed | Works: structure only, parents first, cyclic keys as ALTER TABLE |
| CSV and JSON tables for datasets | Works, in the dataset editor (types inferred) | Works: JSON or CSV of the first dataset, formulas neutralised |
| Mermaid, PlantUML, DOT | Partial editable named nodes and directed arrows. Simple sequence messages for Mermaid and PlantUML | Structure and simplified labels |
| draw.io and BPMN XML | Partial editable single uncompressed page or process | Graph structure or sequence flows only. Positions and styles can change |
| Vega-Lite | Inline x/y values and simple bar, line, area or point marks | First supported chart at index zero, first series, original rows |
| SVG, PNG, JPEG, PDF | Unsupported | Simplified visible page. Chrome previews tested. Host saves PNG, SVG source (.svg.txt) and single raster PDF subject to approval. JPEG preview only |

## Platforms

| Surface | Status |
| --- | --- |
| Desktop, 1280 px and wider | Works |
| Tablet, 768 px | Works: manager and editor with both side panels |
| Phone, 375 px | Works: manager; editor with panels as drawers |
| Touch targets of 44 px on coarse pointers, reduced motion, visible focus | Works |
