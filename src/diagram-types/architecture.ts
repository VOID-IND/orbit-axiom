import type { Issue } from "../core/validation/issues";
import { buildTemplate, entitiesOf, findCycle, incoming, names, outgoing } from "./helpers";
import type { AttrField, DiagramType } from "./registry";

const CLIENTS = ["client", "mobile", "user"] as const;
const COMPUTE = ["service", "function", "container", "worker"] as const;
const EDGE = ["gateway", "load-balancer", "cdn"] as const;
const DATA = ["database", "cache", "storage", "search"] as const;
const MESSAGING = ["queue", "topic"] as const;
const BOUNDARIES = ["boundary", "region", "network"] as const;

const OWNED: AttrField[] = [
  { key: "technology", label: "Technology", kind: "text", placeholder: "For example Go, Node.js" },
  { key: "owner", label: "Owning team", kind: "text" },
  { key: "repository", label: "Repository", kind: "text", placeholder: "org/repo" },
];

/** System architecture: clients, services, data stores and messaging, with typed calls and data flows. */
export const architectureType: DiagramType = {
  id: "architecture",
  name: "System architecture",
  category: "Software",
  description: "Clients, services, gateways, data stores and queues, joined by calls, reads, writes and events.",
  nodeTypes: [
    { id: "client", name: "Web client", category: "Clients", defaultSize: { w: 150, h: 60 }, shape: "rounded", badge: "WEB", keywords: ["browser", "frontend", "spa"], fields: OWNED },
    { id: "mobile", name: "Mobile app", category: "Clients", defaultSize: { w: 150, h: 60 }, shape: "rounded", badge: "APP", keywords: ["ios", "android"], fields: OWNED },
    { id: "user", name: "Person", category: "Clients", description: "A person or role using the system.", defaultSize: { w: 64, h: 96 }, shape: "actor", keywords: ["actor", "customer", "operator"] },
    { id: "service", name: "Service", category: "Compute", defaultSize: { w: 170, h: 64 }, shape: "rounded", badge: "SVC", keywords: ["api", "backend", "microservice"], fields: OWNED },
    { id: "function", name: "Function", category: "Compute", description: "A serverless function.", defaultSize: { w: 150, h: 60 }, shape: "rounded", badge: "FN", keywords: ["lambda", "serverless"], fields: OWNED },
    { id: "container", name: "Container", category: "Compute", defaultSize: { w: 160, h: 60 }, shape: "rect", badge: "CTR", keywords: ["docker", "pod"], fields: OWNED },
    { id: "worker", name: "Worker", category: "Compute", description: "A background job processor.", defaultSize: { w: 160, h: 60 }, shape: "rounded", badge: "JOB", keywords: ["job", "cron", "consumer"], fields: OWNED },
    { id: "gateway", name: "API gateway", category: "Edge", defaultSize: { w: 160, h: 60 }, shape: "hexagon", badge: "API", keywords: ["ingress", "proxy"] },
    { id: "load-balancer", name: "Load balancer", category: "Edge", defaultSize: { w: 160, h: 56 }, shape: "hexagon", badge: "LB", keywords: ["lb", "alb", "nginx"] },
    { id: "cdn", name: "CDN", category: "Edge", defaultSize: { w: 140, h: 56 }, shape: "hexagon", badge: "CDN", keywords: ["edge", "cache"] },
    { id: "database", name: "Database", category: "Data", defaultSize: { w: 130, h: 80 }, shape: "cylinder", badge: "DB", keywords: ["sql", "postgres", "mysql", "storage"],
      fields: [{ key: "engine", label: "Engine", kind: "select", options: ["PostgreSQL", "MySQL", "SQLite", "SQL Server", "MongoDB", "DynamoDB", "Other"] }, { key: "replicas", label: "Replicas", kind: "number" }] },
    { id: "cache", name: "Cache", category: "Data", defaultSize: { w: 130, h: 72 }, shape: "cylinder", badge: "KV", keywords: ["redis", "memcached"],
      fields: [{ key: "engine", label: "Engine", kind: "select", options: ["Redis", "Memcached", "Other"] }, { key: "ttl", label: "Default TTL", kind: "text" }] },
    { id: "storage", name: "Object storage", category: "Data", defaultSize: { w: 140, h: 64 }, shape: "rect", badge: "OBJ", keywords: ["s3", "blob", "bucket", "files"] },
    { id: "search", name: "Search index", category: "Data", defaultSize: { w: 140, h: 64 }, shape: "cylinder", badge: "IDX", keywords: ["elasticsearch", "opensearch"] },
    { id: "queue", name: "Queue", category: "Messaging", defaultSize: { w: 160, h: 52 }, shape: "queue", badge: "MQ", keywords: ["sqs", "rabbitmq", "jobs"] },
    { id: "topic", name: "Event topic", category: "Messaging", defaultSize: { w: 160, h: 52 }, shape: "queue", badge: "PUB", keywords: ["kafka", "pubsub", "events", "stream"] },
    { id: "external", name: "External system", category: "External", defaultSize: { w: 160, h: 76 }, shape: "cloud", keywords: ["third party", "saas", "vendor"],
      fields: [{ key: "vendor", label: "Vendor", kind: "text" }, { key: "sla", label: "SLA", kind: "text" }] },
    { id: "boundary", name: "System boundary", category: "Boundaries", defaultSize: { w: 420, h: 280 }, shape: "frame", container: true, keywords: ["system", "context"] },
    { id: "region", name: "Region or zone", category: "Boundaries", defaultSize: { w: 480, h: 320 }, shape: "frame", container: true, keywords: ["aws", "az", "datacenter"] },
    { id: "network", name: "Network", category: "Boundaries", defaultSize: { w: 420, h: 260 }, shape: "frame", container: true, keywords: ["vpc", "subnet"] },
  ],
  relationshipTypes: [
    {
      id: "calls", name: "Calls", defaultDirection: "forward", allowSelf: false, allowParallel: true,
      sources: [...CLIENTS, ...COMPUTE, ...EDGE], targets: [...COMPUTE, ...EDGE, "external"],
      markerEnd: "arrow", routing: "orthogonal", description: "A synchronous request that waits for a response.",
      fields: [{ key: "protocol", label: "Protocol", kind: "select", options: ["HTTPS", "HTTP", "gRPC", "GraphQL", "WebSocket", "TCP", "Other"] }, { key: "auth", label: "Authentication", kind: "text" }],
    },
    {
      id: "reads", name: "Reads from", defaultDirection: "forward", allowSelf: false, allowParallel: false,
      sources: [...COMPUTE, ...EDGE], targets: [...DATA], markerEnd: "open", routing: "orthogonal", description: "Reads data from a store.",
    },
    {
      id: "writes", name: "Writes to", defaultDirection: "forward", allowSelf: false, allowParallel: false,
      sources: [...COMPUTE], targets: [...DATA], markerEnd: "arrow", routing: "orthogonal", description: "Writes data to a store.",
    },
    {
      id: "publishes", name: "Publishes to", defaultDirection: "forward", allowSelf: false, allowParallel: false,
      sources: [...COMPUTE, "gateway", "external"], targets: [...MESSAGING], line: "dashed", markerEnd: "arrow", routing: "orthogonal",
      description: "Sends messages or events asynchronously.", fields: [{ key: "event", label: "Message or event", kind: "text" }],
    },
    {
      id: "consumes", name: "Consumed by", defaultDirection: "forward", allowSelf: false, allowParallel: false,
      sources: [...MESSAGING], targets: [...COMPUTE], line: "dashed", markerEnd: "arrow", routing: "orthogonal", description: "Messages are delivered to a consumer.",
    },
    {
      id: "uses", name: "Uses", defaultDirection: "forward", allowSelf: false, allowParallel: false,
      sources: ["user"], targets: [...CLIENTS.filter((c) => c !== "user"), "external"], markerEnd: "open", routing: "straight", description: "A person uses an application.",
    },
    {
      id: "depends", name: "Depends on", defaultDirection: "forward", allowSelf: false, allowParallel: false,
      sources: "*", targets: "*", line: "dotted", markerEnd: "open", description: "Any other dependency, such as configuration or deployment order.",
    },
  ],
  checkConnection(source, target, rel) {
    if ((BOUNDARIES as readonly string[]).includes(source.type) || (BOUNDARIES as readonly string[]).includes(target.type)) {
      if (rel.id !== "depends") return { ok: false, message: "Boundaries group elements. Draw connections between the elements inside them.", suggestion: "Move elements into the boundary to show containment." };
    }
    return { ok: true };
  },
  validators: [
    (doc) => {
      const issues: Issue[] = [];
      for (const db of entitiesOf(doc, ...DATA)) {
        if (incoming(doc, db.id, "reads", "writes", "depends").length === 0) issues.push({ code: "architecture.unused-store", severity: "warning", kind: "entity", elementId: db.id, message: `Nothing reads from or writes to "${db.name}".`, suggestion: "Connect the services that use it, or remove it." });
        else if (incoming(doc, db.id, "writes").length === 0 && db.type !== "storage" && db.type !== "search") issues.push({ code: "architecture.read-only-store", severity: "info", kind: "entity", elementId: db.id, message: `Nothing writes to "${db.name}".`, suggestion: "If another system fills it, add that system and a write." });
      }
      for (const q of entitiesOf(doc, ...MESSAGING)) {
        if (incoming(doc, q.id, "publishes").length === 0) issues.push({ code: "architecture.no-publisher", severity: "warning", kind: "entity", elementId: q.id, message: `Nothing publishes to "${q.name}".`, suggestion: "Add a Publishes to connection from the producer." });
        if (outgoing(doc, q.id, "consumes").length === 0) issues.push({ code: "architecture.no-consumer", severity: "warning", kind: "entity", elementId: q.id, message: `Nobody consumes "${q.name}".`, suggestion: "Add a Consumed by connection to a worker or service." });
      }
      const cycle = findCycle(doc, "calls");
      if (cycle) issues.push({ code: "architecture.call-cycle", severity: "warning", kind: "entity", elementId: cycle[0], message: `Synchronous calls form a loop: ${names([...cycle, cycle[0]!], doc)}.`, suggestion: "A loop of blocking calls can deadlock or cascade failures. Make one step asynchronous." });
      for (const e of entitiesOf(doc, ...COMPUTE, ...EDGE, "external")) {
        const touching = Object.values(doc.relationships).some((r) => r.source.entityId === e.id || r.target.entityId === e.id);
        if (!touching) issues.push({ code: "architecture.isolated", severity: "info", kind: "entity", elementId: e.id, message: `"${e.name}" is not connected to anything.` });
      }
      return issues;
    },
  ],
  defaultLayout: { algorithm: "layered", direction: "right", spacing: 56 },
  templates: [
    { id: "blank", name: "Blank architecture", description: "An empty page.", build: () => [] },
    {
      id: "web-app", name: "Web application", description: "Browser, load balancer, API, database, cache and a background worker.",
      build: () => buildTemplate([
        { ref: "$u", type: "user", name: "Customer", x: 0, y: 40 },
        { ref: "$c", type: "client", name: "Web app", x: 120, y: 58 },
        { ref: "$lb", type: "load-balancer", name: "Load balancer", x: 330, y: 60 },
        { ref: "$api", type: "service", name: "API", x: 550, y: 58, attrs: { technology: "Node.js" } },
        { ref: "$db", type: "database", name: "Primary database", x: 790, y: 0, attrs: { engine: "PostgreSQL" } },
        { ref: "$kv", type: "cache", name: "Session cache", x: 790, y: 120, attrs: { engine: "Redis" } },
        { ref: "$q", type: "queue", name: "Jobs", x: 545, y: 220 },
        { ref: "$w", type: "worker", name: "Email worker", x: 550, y: 330 },
        { ref: "$x", type: "external", name: "Email provider", x: 790, y: 322 },
      ], [
        { type: "uses", from: "$u", to: "$c" },
        { type: "calls", from: "$c", to: "$lb", attrs: { protocol: "HTTPS" } },
        { type: "calls", from: "$lb", to: "$api", attrs: { protocol: "HTTP" } },
        { type: "writes", from: "$api", to: "$db" },
        { type: "reads", from: "$api", to: "$kv" },
        { type: "writes", from: "$api", to: "$kv" },
        { type: "publishes", from: "$api", to: "$q", attrs: { event: "send-email" } },
        { type: "consumes", from: "$q", to: "$w" },
        { type: "calls", from: "$w", to: "$x", attrs: { protocol: "HTTPS" } },
      ]),
    },
    {
      id: "events", name: "Event-driven services", description: "Services that communicate through an event topic.",
      build: () => buildTemplate([
        { ref: "$g", type: "gateway", name: "API gateway", x: 0, y: 120 },
        { ref: "$o", type: "service", name: "Orders", x: 220, y: 40 },
        { ref: "$odb", type: "database", name: "Orders DB", x: 220, y: 160 },
        { ref: "$t", type: "topic", name: "order-events", x: 460, y: 46 },
        { ref: "$p", type: "service", name: "Payments", x: 700, y: 0 },
        { ref: "$s", type: "service", name: "Shipping", x: 700, y: 100 },
        { ref: "$n", type: "function", name: "Notify customer", x: 700, y: 200 },
      ], [
        { type: "calls", from: "$g", to: "$o", attrs: { protocol: "HTTPS" } },
        { type: "writes", from: "$o", to: "$odb" },
        { type: "publishes", from: "$o", to: "$t", attrs: { event: "order.created" } },
        { type: "consumes", from: "$t", to: "$p" },
        { type: "consumes", from: "$t", to: "$s" },
        { type: "consumes", from: "$t", to: "$n" },
      ]),
    },
  ],
};
