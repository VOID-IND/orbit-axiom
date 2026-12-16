/** Synthetic in-memory inputs only. No storage host and no writes. */
import { performance } from "node:perf_hooks";
import { createDocument } from "../src/core/document-model/create";
import { sequentialIdGen } from "../src/core/schema/ids";
import {
  AxiomDocumentSchema,
  type AxiomDocument,
  type Entity,
  type Placement,
  type Relationship,
  type Route,
} from "../src/core/schema/document";
import { registerBuiltInTypes } from "../src/diagram-types/generic";
import { computeLayout } from "../src/layout";
import { encodeDocument, DocumentTooLargeError } from "../src/core/storage/codec";
import { validateDocument } from "../src/core/validation/run";
import { createThumbnail } from "../src/core/document-model/thumbnail";

registerBuiltInTypes();
function fixture(n: number): AxiomDocument {
  const ids = sequentialIdGen(1);
  const base = createDocument({ title: "Benchmark", type: "generic", ids });
  const pageId = base.pages[0]!.id,
    layerId = base.layers[0]!.id;
  const entities: Record<string, Entity> = {},
    placements: Record<string, Placement> = {};
  const relationships: Record<string, Relationship> = {},
    routes: Record<string, Route> = {};
  let previous = "";
  for (let i = 0; i < n; i++) {
    const entityId = ids.next("ent"),
      id = ids.next("plc");
    entities[entityId] = { id: entityId, type: "node", name: "Item " + i, attrs: {}, ports: [] };
    placements[id] = {
      id,
      pageId,
      layerId,
      entityId,
      x: (i % 100) * 200,
      y: Math.floor(i / 100) * 100,
      w: 160,
      h: 64,
      style: {},
      z: i,
    };
    if (previous) {
      const r = ids.next("rel"),
        link = ids.next("rte");
      relationships[r] = {
        id: r,
        type: "link",
        direction: "forward",
        source: { entityId: previous },
        target: { entityId },
        attrs: {},
      };
      routes[link] = { id: link, pageId, layerId, relationshipId: r, routing: "straight", style: {}, waypoints: [] };
    }
    previous = entityId;
  }
  return { ...base, entities, placements, relationships, routes };
}
async function median(f: () => unknown) {
  const times = [];
  for (let i = 0; i < 6; i++) {
    const t = performance.now();
    await f();
    if (i) times.push(performance.now() - t);
  }
  return times.sort((a, b) => a - b)[2]!.toFixed(2);
}
for (const count of [500, 2000, 10000]) {
  const doc = fixture(count),
    pageId = doc.pages[0]!.id;
  const valid = AxiomDocumentSchema.safeParse(doc);
  if (!valid.success && count < 10000) throw Error(JSON.stringify(valid.error.issues.slice(0, 2)));
  const issues = await median(() => validateDocument(doc));
  const thumb = await median(() => createThumbnail(doc));
  const layout = await median(() =>
    computeLayout(doc, { pageId, config: { algorithm: "grid", direction: "right", spacing: 32 } })
  );
  let packed = "";
  try {
    const chunks = encodeDocument(doc).chunks.length;
    packed = chunks + " chunks in " + (await median(() => encodeDocument(doc))) + " ms";
  } catch (e) {
    if (!(e instanceof DocumentTooLargeError)) throw e;
    packed = "exceeds chunk limit";
  }
  console.log([count, valid.success ? "valid" : "over entity limit", issues, thumb, layout, packed].join(" | "));
}
