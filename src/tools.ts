import type { JsonObject, Mutation, PlannerContext, RecordItem } from "@void-platform/sdk";
import { createDocument } from "./core/document-model/create";
import { createThumbnail } from "./core/document-model/thumbnail";
import { applyBatch } from "./core/commands/batch";
import { decodeDocument, encodeDocument, type ChunkDraft, type IndexFields } from "./core/storage/codec";
import { registerBuiltInTypes } from "./diagram-types/generic";
import type { IdGen } from "./core/schema/ids";
import type { AxiomDocument } from "./core/schema/document";
import { produceWithPatches } from "immer";
import { canonicalSize } from "./core/storage/canonical";

registerBuiltInTypes();

interface Input {
  recordId?: string;
  baseRevision?: number;
  title?: string;
  nodes?: { key: string; name: string; x?: number; y?: number }[];
  edges?: { from: string; to: string; label?: string }[];
  rename?: { id: string; name: string }[];
}

export function plan(ctx: PlannerContext<Input>) {
  const { input, reads, tool } = ctx;
  const now = () => ctx.now;
  let n = 0;
  const ids: IdGen = {
    next(prefix) {
      const i = n++;
      const seed = ctx.ids[i % ctx.ids.length]!.replaceAll("-", "");
      const token = BigInt("0x" + seed.slice(0, 15))
        .toString(36)
        .padStart(12, "0");
      return prefix + "_" + token.slice(-11) + Math.floor(i / ctx.ids.length).toString(36);
    },
  };
  const existing = reads[0] as RecordItem | undefined;
  const index = existing?.data as (IndexFields & { state: string; docId: string; chunks: string[] }) | undefined;
  const prior = reads.slice(1) as RecordItem[];
  let doc: AxiomDocument;
  if (tool === "edit-diagram") {
    if (!existing || !index) return { reads: [{ op: "get", collection: "documents", id: input.recordId }] };
    if (index.state !== "active" || index.kind !== "generic" || index.rev !== input.baseRevision)
      return { conflict: true };
    if (index.chunks.length > 14) throw Error("Diagram exceeds atomic edit limit");
    if (!prior.length)
      return { reads: index.chunks.map((ref) => ({ op: "get", collection: "chunks", id: ref.split("|")[0] })) };
    const chunks = prior.map((row, i) => {
      const data = row.data as unknown as ChunkDraft;
      if (
        data.doc !== index.docId ||
        [row.id, data.key, data.seq, data.hash, row.revision].join("|") !== index.chunks[i]
      )
        throw Error("Invalid chunk");
      return data;
    });
    doc = decodeDocument({ index, chunks });
    if (doc.type !== "generic" || doc.id !== index.docId) throw Error("Invalid graph");
  } else if (tool === "create-diagram") {
    doc = createDocument({ type: "generic", title: input.title!, workspaceId: ctx.workspaceId, ids, now });
  } else throw Error("Unsupported tool");

  const ops: unknown[] = [];
  if (existing && input.title) ops.push({ op: "document.update", patch: { title: input.title } });
  for (const { id, name } of input.rename ?? []) {
    if (!Object.hasOwn(doc.entities, id) || doc.entities[id]!.published)
      throw Error("Rename requires an unpublished node");
    ops.push({ op: "entity.update", id, patch: { name } });
  }
  const refs = new Map(Object.values(doc.entities).map((e) => [e.id, e.id]));
  const start = Math.max(-240, ...Object.values(doc.placements).map((p) => p.x + p.w - 160)) + 240;
  for (const [i, node] of (input.nodes ?? []).entries()) {
    if (refs.has(node.key)) throw Error("Duplicate key");
    const id = "$n" + i;
    refs.set(node.key, id);
    ops.push(
      { op: "entity.create", id, value: { type: "node", name: node.name } },
      {
        op: "placement.create",
        value: { entityId: id, x: node.x ?? start + (i % 4) * 240, y: node.y ?? Math.floor(i / 4) * 140 },
      }
    );
  }
  for (const [i, edge] of (input.edges ?? []).entries()) {
    const source = refs.get(edge.from),
      target = refs.get(edge.to);
    if (!source || !target) throw Error("Unknown endpoint");
    ops.push(
      {
        op: "relationship.create",
        id: "$r" + i,
        value: { type: "link", source: { entityId: source }, target: { entityId: target }, label: edge.label },
      },
      { op: "route.create", value: { relationshipId: "$r" + i } }
    );
  }
  if (!ops.length) throw Error("No changes");
  const result = applyBatch(doc, { operations: ops, baseRevision: doc.revision }, { ids, now });
  if (!result.ok) throw Error("Invalid edit");
  const next = { ...result.doc, revision: doc.revision + 1, updatedAt: ctx.now };
  const encoded = encodeDocument(next);
  const changes: Mutation[] = [];
  const add = (collection: string, data: unknown) => {
    const id = ctx.ids[changes.length]!;
    changes.push({ op: "create", collection, data: data as JsonObject });
    return id;
  };
  const chunks = encoded.chunks.map((c) => [add("chunks", c), c.key, c.seq, c.hash, 1].join("|"));
  const data = {
    ...existing?.data,
    ...encoded.index,
    docId: next.id,
    state: "active",
    chunks,
    thumbnail: createThumbnail(next),
  };
  let recordId: string;
  if (existing) {
    recordId = existing.id;
    changes.push({
      op: "replace",
      collection: "documents",
      id: recordId,
      revision: existing.revision!,
      data: data as unknown as JsonObject,
    });
    for (const row of prior) changes.push({ op: "remove", collection: "chunks", id: row.id, revision: row.revision! });
    const [, , inverse] = produceWithPatches(doc, (draft) => {
      Object.assign(draft, result.doc);
    });
    const history = { doc: next.id, rev: next.revision, at: ctx.now, summary: "MCP diagram edit", patches: inverse };
    add("history", canonicalSize(history) < 14336 ? history : { ...history, patches: [], truncated: true });
  } else recordId = add("documents", data);
  return {
    changes,
    output: {
      recordId,
      title: next.title,
      revision: next.revision,
      nodes: Object.values(next.entities).map(({ id, name }) => ({ id, name })),
    },
  };
}
