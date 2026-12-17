# AXIOM requirements

Product: AXIOM, "Give structure to complexity." A structured diagramming, system modelling and data visualization app
for VOID. App id `orbit.axiom`, repository `VOID-IND/orbit-axiom`. ORBIT Canvas stays the whiteboard and is not changed.

Status legend: **Ready** can be built on current contracts. **Partial** builds with a documented limit. **Blocked** needs a
Core change listed in [CONTRACT_GAPS](../../../docs/CONTRACT_GAPS.md).

## R1 Structured document model

As a user or agent, I want every diagram to be a structured document so that everything in it is identifiable,
editable, searchable and serializable.

1. WHEN a document is created THEN it SHALL have a stable id, schema version, revision, type, pages and layers. [M1, Ready]
2. The model SHALL separate the semantic model (entities, relationships), visual placements and routes, per-user
   viewport state, and workspace references. [M1, Ready]
3. The same entity SHALL be placeable in several views without duplicating its semantic record. [M1, Ready]
4. Every mutation SHALL pass through one command and transaction engine shared by the editor, importers and agent
   operations. [M1, Ready]
5. Documents SHALL migrate between schema versions and SHALL fail with a clear error on an unknown future version. [M1, Ready]
6. No renderer's internal format SHALL be the source of truth. [M1, Ready]

## R2 Persistence and history

1. Documents SHALL persist in VDK extension storage as an index record plus content-addressed chunks of at most 14 KiB.
   [M1, Ready]
2. A save SHALL be crash-consistent: readers see the old or the new revision, never a mix. [M1, Ready]
3. WHEN the stored revision differs from the base revision THEN the save SHALL be rejected with a conflict. [M1, Partial: G7]
4. The editor SHALL provide undo and redo that is separate from persisted revisions. [M2, Ready]
5. Revisions SHALL be restorable from inverse patches without storing full snapshots. [M2, Partial: G2]
6. Deleted documents SHALL move to trash and be restorable. [M1, Ready]
7. The UI SHALL report storage used against the installation quota and refuse a write that would exceed it. [M1, Partial: G2]
8. Local recovery of unsaved edits. [M2, Blocked: G11]

## R3 Document management

1. The dashboard SHALL list All, Recent, Favorites, Templates, Archived and Trash, with search, sort and filters by
   type, tag, folder and date. [M1, Ready]
2. A user SHALL create an empty document or one from a template, import a native document, rename, duplicate, move to
   a folder, favorite, tag, archive, restore and trash. [M1, Ready]
3. Cards SHALL show a thumbnail generated from the document geometry without loading all chunks. [M1, Ready]
4. Filtering by owner. [M1, Blocked: G10]
5. Documents created in a project tab SHALL be hosted in that project. [M1, Ready]
6. The app SHALL NOT implement its own authentication or workspace management. [M1, Ready]

## R4 Editor

1. The editor SHALL provide an infinite canvas with zoom, pan, fit, grid, snapping, guides, selection, marquee,
   grouping, nesting, locking, layers, z-order, minimap, and keyboard control. [M2, Ready]
2. The left sidebar SHALL provide a searchable element library, recent and favorite elements, outline, pages and layers.
   The right sidebar SHALL show a contextual inspector. Both SHALL be resizable and collapsible. [M2, Ready]
3. The header SHALL show document name, save status, undo and redo, diagram type, validation status and actions. [M2, Ready]
4. A command palette, in-diagram search, jump to node and a searchable shortcut reference SHALL exist. [M2, Ready]
5. Beginners SHALL see progressive disclosure, onboarding and useful empty states. [M2, Ready]

## R5 Nodes and connections

1. Nodes SHALL support typed ports, custom renderers, resize and rotation where valid. [M2, Ready]
2. Connections SHALL support direction, bidirectional, labels, straight, curved and orthogonal routes, arrowheads,
   waypoints, reconnect and validation against the diagram type's rules. [M2, Ready]
3. Dragging a connector into empty space SHALL open a searchable menu of compatible elements. [M2, Ready]
4. Connections SHALL keep their identity when nodes move, resize or regroup. [M2, Ready]
5. Visual connectors, semantic relationships and workspace relationships SHALL be distinct kinds. [M1, Ready]

## R6 Layout

1. The app SHALL provide layered, tree, radial, circular, force, grid, swimlane-aware and connected-component layouts
   with overlap and crossing reduction and orthogonal routing. [M2, Partial: G13]
2. Layouts SHALL apply to a document, page, selection, group or subgraph, respect locked elements, and be undoable. [M2, Ready]

## R7 Diagram types

1. A registry SHALL define, per type, node types, relationship types, connection rules, symbols, validators, layouts,
   templates and import and export adapters. [M1 registry, M3 types, Ready]
2. Milestone 3 SHALL deliver complete workflows for flowchart, system architecture, ER, UML class, UML use case,
   UML sequence, mind map and basic charts. Later milestones add the remaining families. [M3, M6, Ready]
3. Cloud-provider icon packs SHALL ship only where their license permits redistribution. [M6, Partial]

## R8 Data visualization

1. Charts SHALL be driven by editable datasets and structured specifications, never by static images. [M3, M6, Ready]
2. Datasets SHALL support CSV and JSON import, filtering, sorting, aggregation, validation and formatting. XLSX import
   is evaluated in M6. [M3, M6, Ready]

## R9 VOID and Lattice integration

1. The app SHALL register through the official manifest and VDK contracts, with elements mapped to `visual` documents. [M1, Ready]
2. Each document SHALL appear in Lattice and be hosted in its project when created in a project tab. [M1, Ready]
3. Open from a Lattice node with a deep link to a page or element. [M4, Blocked: G12]
4. Create, remove and reconnect shared relationships from within AXIOM. [M4, Blocked: G4, G6]
5. Entity-level publication to Lattice with explicit settings. [M4, Blocked: G5]
6. The app SHALL handle archive, uninstall and permission revocation without orphaned references. [M4, Ready]

## R10 MCP and agent access

1. Authorized MCP clients SHALL create, inspect and modify documents through a validated, typed operation interface. [M5, local generic graph subset: G1]
2. A batch SHALL support temporary references, dry run, revision conflicts, idempotency keys, size limits, structured
   errors and atomic application. [M1 engine, M5 exposure]
3. Every persistent editor operation SHALL have a documented agent operation. [M1, Ready]
4. Tool enforcement SHALL be server-side and SHALL treat document text as untrusted. [M5, local generic graph subset: G1]

## R11 Import and export

1. A versioned native format SHALL round-trip the full editable document. [M1, Ready]
2. Adapters SHALL cover Mermaid, PlantUML, DOT, draw.io, CSV, JSON, SQL DDL, BPMN and Vega-Lite, each labelled fully
   editable, partial, render-only or unsupported. [M6, Ready]
3. Imported XML and SVG SHALL be sanitized and never execute scripts. [M6, Ready]
4. SVG, PNG, JPEG and PDF output SHALL be generated in the app. Host saves support PNG, PDF and SVG source. JPEG is preview only. [M6, Partial: G3]

## R12 Validation and assistance

1. A validation framework SHALL report affected element, explanation and suggested fix without changing semantics
   unprompted. [M3, Ready]
2. Deterministic assistance SHALL include compatible-node suggestions, duplicate detection, statistics, dependency
   tracing and path highlighting. [M3, M6, Ready]
3. The editor SHALL work completely without AI. VOID AI integration SHALL use the existing model gateway only. [M6, Partial]

## R13 Collaboration

1. The app SHALL refresh on `records-changed` and detect conflicts. [M2, Ready]
2. Presence, live cursors, comments. [M7, Blocked: G10, G17]

## R14 Design and accessibility

1. The UI SHALL use VOID's `--void-*` tokens, native light and dark themes, compact controls and no decorative effects. [M1, Ready]
2. The app SHALL work on desktop, tablet and phone with distinct interaction models, visible focus, keyboard access,
   reduced motion, sufficient contrast and color-independent semantics. [M1 to M7, Ready]

## R15 Quality gates

1. Each milestone SHALL end with passing tests before the next starts.
2. Unimplemented features SHALL be tracked in the [feature matrix](../../../docs/COMPATIBILITY.md) and never presented as working.
3. Performance targets SHALL be measured on generated large documents. [M7]
4. The manifest and package SHALL pass `void validate --strict` and fit the 5 MiB bundle limit. [M1 to M7]
