# ADR 0001 · Renderer and layout engine

Accepted, 16 December 2026.

## Context

AXIOM runs in VOID's sandboxed frame. The frame allows one nonce-authorized module script, with no `unsafe-eval`, no workers and no network. The bundle is limited to 5 MiB. The editor needs pan and zoom, selection, typed handles, reconnection, resizing, a minimap and touch gestures.

## Decision

- **Interaction:** `@xyflow/react` 12 (MIT). xyflow node and edge objects are derived from the AXIOM document on every render and never stored. Every change goes back through AXIOM commands.
- **Layout:**
  - ELK 0.9 (`elkjs/lib/elk.bundled.js`, EPL-2.0) provides layered, tree, radial and force layouts.
  - Without a `workerUrl`, the bundled build uses its in-thread worker shim, so it needs no `Worker` or `blob:` script. 300 nodes lay out in about 80 ms in Node.
  - ELK is loaded with a dynamic `import()`. In the single bundle this defers parsing and running the 1.6 MB engine until the first layout.
  - AXIOM implements circular and grid layouts itself.
- **Fallback renderers:** sequence diagrams and charts use dedicated SVG renderers on the same document model. A general graph canvas cannot represent them well.

## Checks

- Neither library contains `eval` or `new Function`.
- The production bundle stays under 5 MiB. This is checked in CI with `void build`.
- EPL-2.0 permits redistributing the unmodified library. Its source location is recorded in `THIRD_PARTY_NOTICES.md`.
