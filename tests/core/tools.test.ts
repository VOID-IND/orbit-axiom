import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { validateManifestText } from "@void-platform/manifest";

it("registers strictly read-only, surface-specific diagram actions", () => {
  const result = validateManifestText(readFileSync("void.manifest.json", "utf8"));
  expect(result.errors).toEqual([]);
  const m = result.manifest!;
  expect(m.tools).toHaveLength(4);
  for (const { id } of m.modules) {
    for (const collection of ["documents", "chunks"]) {
      expect(m.tools!.map((t) => t.operation)).toContainEqual({
        type: "action.v1",
        moduleId: id,
        collections: [collection],
        allow: collection === "documents" ? ["get", "query"] : ["get"],
      });
    }
  }
});
