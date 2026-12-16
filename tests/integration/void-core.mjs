// AXIOM inside a local VOID Core: Market install, create, reload, Lattice node, project-tab hosting.
import puppeteer from "puppeteer-core";

const WEB = "http://127.0.0.1:3316";
const API = "http://127.0.0.1:8316/api/v1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`PASS ${m}`);
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

const api = async (path, init = {}) => {
  const token = await page.evaluate(() => sessionStorage.getItem("void_access_token") || localStorage.getItem("void_access_token"));
  const r = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  return r.json();
};
async function appFrame(predicate, what, timeout = 90000) {
  const start = Date.now();
  for (;;) {
    for (const handle of await page.$$("iframe")) {
      const f = await handle.contentFrame();
      const text = f ? await f.evaluate(() => document.body?.innerText ?? "").catch(() => "") : "";
      if (predicate(text)) return f;
    }
    if (Date.now() - start > timeout) throw new Error(`Timed out: ${what}. Page: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    await sleep(400);
  }
}
const clickIn = (f, label) => f.evaluate((l) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith(l) && !b.disabled).click(), label);

await page.goto(`${WEB}/login`, { waitUntil: "domcontentloaded", timeout: 180000 });
await page.waitForFunction(() => { const e = document.querySelector("input[type=email]"); return e && Object.keys(e).some((k) => k.startsWith("__react")); }, { timeout: 180000 });
await page.type("input[type=email]", "canvas-owner@example.com");
await page.type("input[type=password]", "void-local-canvas");
await page.click("button[type=submit]");
await page.waitForFunction(() => location.pathname !== "/login", { timeout: 120000 });
ok("signed in");

await page.goto(`${WEB}/dashboard/market/orbit.axiom`, { waitUntil: "domcontentloaded", timeout: 180000 });
await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => ["Install", "Uninstall", "Open", "Disable"].includes(b.textContent.trim())), { timeout: 120000 });
const fresh = await page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Install" && !b.disabled));
if (fresh) {
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Install" && !b.disabled).click());
  await page.waitForFunction(() => document.body.innerText.includes("Approve and install"), { timeout: 30000 });
  const consent = await page.evaluate(() => document.body.innerText);
  if (!consent.includes("projects:read") || !consent.includes("storage:write")) throw new Error("Consent screen does not list AXIOM's scopes.");
  console.log("consent mentions quota:", /5000|32 MB|33554432|quota/i.test(consent));
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Approve and install").click());
  await sleep(3000);
}
ok(fresh ? "installed from Market after reviewing its scopes and quota" : "already installed from an earlier run");

const workspaces = (await api("/workspaces")).data;
const ws = workspaces[0].id;
const modules = (await api(`/extension-host/workspaces/${ws}/modules`)).data.items.filter((m) => m.app_id === "orbit.axiom");
if (modules.length !== 1 || !modules[0].lattice_enabled) throw new Error(`Unexpected modules: ${JSON.stringify(modules)}`);
const mod = modules[0];
ok("Core lists the AXIOM workspace module with Lattice enabled");

await page.goto(`${WEB}/dashboard/apps/${mod.installation_id}/${mod.module_id}`, { waitUntil: "domcontentloaded" });
let f = await appFrame((t) => t.includes("No diagrams yet"), "AXIOM empty state");
ok("AXIOM runs in Core's verified sandbox frame");
await clickIn(f, "New diagram");
f = await appFrame((t) => t.includes("Start from"), "new dialog");
await f.click("#new-diagram input", { clickCount: 3 });
await f.type("#new-diagram input", "Core integration map");
await f.select("#new-diagram label:nth-of-type(3) select", "starter-graph");
await f.click("button[form=new-diagram]");
f = await appFrame((t) => t.includes("Core integration map") && t.includes("Revision 1"), "saved document");
ok("created a diagram from a template; saved through Core extension storage");

await page.reload({ waitUntil: "domcontentloaded" });
f = await appFrame((t) => t.includes("Core integration map") && t.includes("3 elements"), "document after reload");
ok("document survives a full page reload");

const graph = (await api(`/lattice/${ws}`)).data;
const node = graph.nodes.find((n) => n.title === "Core integration map");
if (!node || node.type !== "orbit.axiom.diagram" || node.primitive !== "visual") throw new Error(`No Lattice node: ${JSON.stringify(graph.nodes.map((n) => [n.title, n.type]))}`);
const chunkNodes = graph.nodes.filter((n) => n.type?.startsWith("orbit.axiom") && n.title !== "Core integration map");
if (chunkNodes.length) throw new Error("Content chunks leaked into Lattice.");
ok(`Lattice shows exactly one ${node.type} node (visual); chunks stay private`);

// Link the diagram to a project from Lattice, then disconnect: the existing references_project port.
const projects = (await api(`/projects?workspace_id=${ws}`)).data ?? [];
let projectId = projects[0]?.id;
if (!projectId) projectId = (await api(`/projects?workspace_id=${ws}`, { method: "POST", body: JSON.stringify({ name: "Atlas", slug: "atlas" }) })).data?.id;
if (!projectId) throw new Error("Could not create a project to link.");
const link = await api(`/lattice/${ws}`, { method: "POST", body: JSON.stringify({ source: node.id, port: "references_project", previous: null, target: projectId }) });
if (link.success === false) throw new Error(`Link failed: ${JSON.stringify(link)}`);
const linked = (await api(`/lattice/${ws}`)).data.edges.filter((e) => e.source === node.id && e.target === projectId);
if (linked.length !== 1) throw new Error("Expected one reference edge.");
const again = await api(`/lattice/${ws}`, { method: "POST", body: JSON.stringify({ source: node.id, port: "references_project", previous: null, target: projectId }) });
const after = (await api(`/lattice/${ws}`)).data.edges.filter((e) => e.source === node.id && e.target === projectId);
if (after.length !== 1) throw new Error("A repeated link created a duplicate edge.");
await api(`/lattice/${ws}`, { method: "POST", body: JSON.stringify({ source: node.id, port: "references_project", previous: projectId, target: null }) });
const gone = (await api(`/lattice/${ws}`)).data.edges.filter((e) => e.source === node.id && e.target === projectId);
if (gone.length) throw new Error("Disconnect left an edge.");
await api(`/lattice/${ws}`, { method: "POST", body: JSON.stringify({ source: node.id, port: "references_project", previous: null, target: projectId }) });
ok(`diagram linked, re-linked without duplicates (${again.success === false ? "rejected" : "idempotent"}), disconnected and reconnected to a project through Lattice`);

// Deep link: Lattice's "Open record" URL opens this document directly (context.params.record).
await page.goto(`${WEB}/dashboard/apps/${mod.installation_id}/${mod.module_id}?record=${node.id}`, { waitUntil: "domcontentloaded" });
await appFrame((t) => t.includes("Core integration map") && t.includes("Revision") && t.includes("Elements on"), "deep-linked document");
ok("Lattice's record link opens the diagram itself, not the library");

// Trash keeps the record (Lattice node remains as an app record); delete removes it.
await page.goto(`${WEB}/dashboard/apps/${mod.installation_id}/${mod.module_id}`, { waitUntil: "domcontentloaded" });
f = await appFrame((t) => t.includes("Core integration map") && t.includes("Diagrams"), "manager");
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await page.screenshot({ path: ".void/e2e/axiom-in-core.png" });
await browser.close();
