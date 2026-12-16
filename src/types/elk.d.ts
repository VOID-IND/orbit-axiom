declare module "elkjs/lib/elk.bundled.js" {
  const ELK: new () => { layout(graph: unknown): Promise<{ children?: Array<{ id: string; x?: number; y?: number }> }> };
  export default ELK;
}
