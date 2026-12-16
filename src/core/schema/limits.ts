/** Hard limits. Storage limits mirror VOID Core (see docs/CONTRACT_GAPS.md). */
export const LIMITS = {
  /** Core rejects records above 16 KiB of canonical, ASCII-escaped JSON. */
  recordBytes: 16 * 1024,
  /** Chunks stay below the record limit with 12% headroom for escaping differences. */
  chunkBytes: 14 * 1024,
  /** Per installation, across all collections. */
  installationRecords: 1000,
  installationBytes: 4 * 1024 * 1024,
  /** The index record lists every chunk. */
  maxChunksPerDocument: 160,
  maxPages: 100,
  maxLayersPerPage: 32,
  maxEntities: 5000,
  maxRelationships: 10000,
  maxPlacements: 10000,
  maxRoutes: 10000,
  maxAnnotations: 2000,
  maxGroups: 1000,
  maxDatasets: 50,
  maxColumns: 64,
  maxRowsPerDataset: 5000,
  maxCharts: 200,
  maxRefs: 100,
  maxPortsPerEntity: 32,
  maxWaypoints: 32,
  maxTags: 12,
  maxBatchOperations: 500,
  maxAppliedBatches: 32,
  titleLength: 120,
  nameLength: 120,
  textLength: 4000,
} as const;
