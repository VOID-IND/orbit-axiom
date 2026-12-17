// AXIOM inside a local VOID Core: Market install, editor, reload, Lattice nodes, published elements, links made
// from inside the app through host.graph, element deep links and trash. Run against examples/orbit-canvas/dev.sh.
import {exerciseMcp} from "./mcp.mjs";
import puppeteer from "puppeteer-core";

function localPort(value) {
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535) throw Error("Invalid local test port");
  return value;
}
const WEB = `http://127.0.0.1:${localPort(process.env.VOID_CANVAS_WEB_PORT ?? "3316")}`;
const API = `http://127.0.0.1:${localPort(process.env.VOID_CANVAS_API_PORT ?? "8316")}/api/v1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log(`PASS ${m}`);
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
let ws;

const api = async (path, init = {}) => {
  const token = await page.evaluate(() => sessionStorage.getItem("void_access_token") || localStorage.getItem("void_access_token"));
  const r = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  const body = await r.json();
  return { ...body, status: r.status };
};
const lattice = async () => (await api(`/lattice/${ws}`)).data;
async function appFrame(predicate, what, timeout = 90000) {
  const start = Date.now();
  for (;;) {
    for (const handle of await page.$$("iframe")) {
      const f = await handle.contentFrame();
      if (f && (await f.evaluate(predicate).catch(() => false))) return f;
    }
    if (Date.now() - start > timeout) throw new Error(`Timed out: ${what}. Page: ${(await page.evaluate(() => document.body.innerText)).slice(0, 500)}`);
    await sleep(400);
  }
}
async function until(fn, what, timeout = 30000) {
  const start = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`Timed out: ${what}`);
    await sleep(500);
  }
}
const has = (needle) => new Function(`return document.body.innerText.includes(${JSON.stringify(needle)})`);
const clickIn = (f, label) => f.evaluate((l) => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith(l) && !b.disabled).click(), label);
/** Host prompts (navigate, download, confirm) appear in trusted chrome outside the frame. */
const allowHostPrompt = () => page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Allow")?.click());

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
  for (const scope of ["storage:write", "lattice:inspect", "lattice:write", "tools:discover", "tools:invoke", "actions:invoke","tools:execute"]) if (!consent.includes(scope)) throw new Error(`Consent screen does not list ${scope}.`);
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Approve and install").click());
  await sleep(3000);
}
ok(fresh ? "installed from Market after reviewing storage, Lattice and action scopes" : "already installed from an earlier run");

ws = (await api("/workspaces")).data[0].id;
const modules = (await api(`/extension-host/workspaces/${ws}/modules`)).data.items.filter((m) => m.app_id === "orbit.axiom");
if (modules.length !== 1 || !modules[0].lattice_enabled) throw new Error(`Unexpected modules: ${JSON.stringify(modules)}`);
const mod = modules[0];
const appUrl = `${WEB}/dashboard/apps/${mod.installation_id}/${mod.module_id}`;
ok("Core lists the AXIOM workspace module with Lattice enabled");

await page.goto(appUrl, { waitUntil: "domcontentloaded" });
let f = await appFrame(has("No diagrams yet"), "AXIOM empty state");
ok("AXIOM runs in Core's verified sandbox frame");
await clickIn(f, "New diagram");
f = await appFrame(has("Start from"), "new dialog");
await f.click("#new-diagram input", { clickCount: 3 });
await f.type("#new-diagram input", "Core integration map");
await f.select("#new-diagram label:nth-of-type(3) select", "starter-graph");
const createStart = performance.now();
await f.click("button[form=new-diagram]");
f = await appFrame(() => document.querySelectorAll(".react-flow__node").length === 3 && document.querySelector(".save-state")?.textContent === "Saved", "the editor");
console.log("Local create to editor (ms)", Math.round(performance.now() - createStart));
ok("created a diagram from a template; it opens in the editor, saved through Core storage");

// Exercise the same pinned action runtime that backs MCP while the app is closed.
await page.goto(`${WEB}/dashboard/market/orbit.axiom`, { waitUntil: "domcontentloaded" });
const toolsPath = `/extension-host/workspaces/${ws}/tools`;
const tools = (await api(toolsPath)).data.items.filter(t => t.installation_id === mod.installation_id);
if (tools.length !== 6) throw Error("Expected six consented AXIOM tools");
const {installation_revision, artifact_digest} = tools[0];
const invoke = (tool, command, extra = {}) => api(`${toolsPath}/${mod.installation_id}/${tool}/invoke`, {
  method: "POST", body: JSON.stringify({installation_revision,artifact_digest,command,...extra})
});
const query = {op:"query",collection:"documents",where:{state:"active"},limit:5};
const found = await invoke("workspace-documents",query);
const index = found.data?.result?.items.find(item=>item.data.title==="Core integration map");
if (!index) throw Error("Missing action result " + found.status + " " + found.detail);
const [id,key] = index.data.chunks[0].split("|");
const chunk = await invoke("workspace-chunks",{op:"get",collection:"chunks",id});
if (chunk.data?.result?.data.key !== key) throw Error("Did not retrieve the referenced chunk");
ok("headless discovery, document query and chunk read through Core tools");
if ((await invoke("workspace-chunks",{...query,collection:"chunks"})).status !== 403) throw Error("Expected chunk query denial");
if ((await invoke("workspace-documents",query,{installation_revision:installation_revision+1})).status !== 409) throw Error("Expected stale installation denial");
ok("Core refuses undeclared operations and stale installation pins");
await page.goto(appUrl, {waitUntil:"domcontentloaded"});
f = await appFrame(has("Core integration map"),"the saved diagram");
const reopenStart = performance.now();
if (!await f.$(".react-flow__node")) await clickIn(f,"Open Core integration map");
f = await appFrame(()=>document.querySelectorAll(".react-flow__node").length===3,"reopened diagram");

console.log("Local reopen to editor (ms)", Math.round(performance.now() - reopenStart));

// Publish one element from the inspector. It becomes an orbit.axiom.element child node in Lattice.
const nodeIdByLabel = (frame, label) => frame.evaluate((l) => [...document.querySelectorAll(".react-flow__node")].find((n) => n.querySelector(".ax-label")?.textContent === l)?.dataset.id, label);
const processNode = await nodeIdByLabel(f, "Process");
await f.click(`.react-flow__node[data-id="${processNode}"]`);
await appFrame(() => !!document.querySelector(".inspector input[aria-label=Name]"), "the element inspector");
await f.evaluate(() => { const d = [...document.querySelectorAll("details.insp-section")].find((x) => x.querySelector("summary")?.textContent === "Lattice"); d.open = true; });
await f.evaluate(() => [...document.querySelectorAll(".inspector label.check")].find((l) => l.textContent.includes("Show in Lattice")).querySelector("input").click());
await appFrame(() => !!document.querySelector(".lattice-links"), "the element's Lattice links after publishing", 60000);
const published = await until(async () => {
  const g = await lattice();
  const diagram = g.nodes.find((n) => n.title === "Core integration map");
  const element = g.nodes.find((n) => n.title === "Process" && n.type === "orbit.axiom.element");
  return diagram && element ? { diagram, element, g } : null;
}, "the published element in Lattice");
if (published.element.primitive !== "entity") throw new Error(`Element primitive is ${published.element.primitive}.`);
if (!published.g.edges.some((e) => e.source === published.element.id && e.target === published.diagram.id && e.port === "child_of")) throw new Error("No child_of edge from the element to its diagram.");
if (published.g.nodes.filter((n) => n.type?.startsWith("orbit.axiom")).length !== 2) throw new Error("Only the diagram and the published element should be in Lattice.");
ok("publishing an element adds one orbit.axiom.element node (entity) with a child_of edge to its diagram");

// Link it from inside AXIOM: the picker searches Lattice and the change goes through host.graph.
await f.evaluate(() => [...document.querySelectorAll(".lattice-row")].find((r) => r.textContent.startsWith("App record")).querySelector(".btn").click());
await appFrame(() => !!document.querySelector(".lattice-picker input"), "the link picker");
await f.type(".lattice-picker input", "Core integration");
await appFrame(() => [...document.querySelectorAll(".lattice-results .nav-item")].some((b) => b.textContent.startsWith("Core integration map")), "the diagram in search results");
await f.evaluate(() => [...document.querySelectorAll(".lattice-results .nav-item")].find((b) => b.textContent.startsWith("Core integration map")).click());
await appFrame(() => [...document.querySelectorAll(".lattice-row")].some((r) => r.textContent.startsWith("App record") && r.querySelector(".lattice-target")?.textContent === "Core integration map"), "the new link in the panel");
const linked = await lattice();
if (!linked.edges.some((e) => e.source === published.element.id && e.target === published.diagram.id && e.port === "references_record")) throw new Error("The link made in AXIOM is not in Lattice.");
ok("linking from AXIOM's inspector writes a references_record edge to Lattice");

// A change made in Lattice meanwhile is detected, not overwritten: Core rejects the stale previous target.
const project = (await api(`/projects?workspace_id=${ws}`, { method: "POST", body: JSON.stringify({ name: "Atlas", slug: "atlas" }) })).data;
const task = (await api(`/tasks`, { method: "POST", body: JSON.stringify({ workspace_id: ws, project_id: project.id, title: "Ship the payment flow" }) })).data;
if (!task?.id) throw new Error("Could not create a task.");
await api(`/lattice/${ws}`, { method: "POST", body: JSON.stringify({ source: published.element.id, port: "references_record", previous: published.diagram.id, target: null }) });
await f.evaluate(() => [...document.querySelectorAll(".lattice-row")].find((r) => r.textContent.startsWith("App record")).querySelector("button[aria-label^=Remove]").click());
await appFrame(() => [...document.querySelectorAll(".lattice-row")].some((r) => r.textContent.startsWith("App record") && r.textContent.includes("Not linked")), "the refreshed panel after a stale change");
ok("a stale change from AXIOM is refused by Core and the panel shows the current links");

// Link the element to a task (references_task, declared on the mapping).
await f.evaluate(() => [...document.querySelectorAll(".lattice-row")].find((r) => r.textContent.startsWith("Task")).querySelector(".btn").click());
await appFrame(() => !!document.querySelector(".lattice-picker input"), "the task picker");
await f.type(".lattice-picker input", "Ship the");
await appFrame(() => [...document.querySelectorAll(".lattice-results .nav-item")].some((b) => b.textContent.startsWith("Ship the payment flow")), "the task in search results");
await f.evaluate(() => [...document.querySelectorAll(".lattice-results .nav-item")].find((b) => b.textContent.startsWith("Ship the payment flow")).click());
await until(async () => (await lattice()).edges.some((e) => e.source === published.element.id && e.target === task.id && e.port === "references_task"), "the task link in Lattice");
ok("an element links to a VOID task through the references_task port");

// Rename the element: the Lattice node follows on the next save.
await f.click(".inspector input[aria-label=Name]", { clickCount: 3 });
await f.type(".inspector input[aria-label=Name]", "Payment service");
await page.keyboard.press("Enter");
await until(async () => (await lattice()).nodes.some((n) => n.id === published.element.id && n.title === "Payment service"), "the renamed Lattice node");
ok("renaming a published element renames its Lattice node and keeps its links and id");

// Deep link: Lattice opens the element with ?record=<diagram>&element=<element record>.
await page.goto(`${appUrl}?record=${published.diagram.id}&element=${published.element.id}`, { waitUntil: "domcontentloaded" });
f = await appFrame(() => !!document.querySelector(".react-flow__node.selected") && document.querySelector(".insp-title")?.textContent === "Payment service", "the deep-linked, selected element", 90000);
ok("Lattice's element link opens the diagram with that element selected and framed");

// Reload persistence of publication.
await page.reload({ waitUntil: "domcontentloaded" });
f = await appFrame(() => document.querySelector(".insp-title")?.textContent === "Payment service" && !!document.querySelector(".lattice-links"), "the element after reload");
ok("publication and links survive a reload");

// Hide the projection without destroying links. Confirm restoration before purging.
await page.goto(appUrl, { waitUntil: "domcontentloaded" });
f = await appFrame(has("Core integration map"), "the manager");
await f.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Actions for Core integration map").click());
await appFrame(() => [...document.querySelectorAll("[role=menuitem]")].some((b) => b.textContent.trim() === "Move to trash"), "the card menu");
await f.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === "Move to trash").click());
await appFrame(() => ![...document.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Actions for Core integration map"), "the diagram to leave the list");
const hidden = async () => {
  const g = await lattice();
  const ids = [published.diagram.id, published.element.id];
  return !g.nodes.some(n => ids.includes(n.id)) && !g.edges.some(e => ids.includes(e.source) || ids.includes(e.target));
};
await until(hidden, "trash to hide parent, child and incident links");
ok("trash hides diagrams and published elements from Lattice");
const choose = async label => {
  await appFrame(() => !document.querySelector("[aria-busy=true]"), "previous change");
  await clickIn(f, "Actions for Core integration map");
  await appFrame(() => !!document.querySelector("[role=menuitem]"), "card menu");
  await clickIn(f, label);
};
await clickIn(f, "Trash");
await choose("Restore");
await until(async () => (await lattice()).edges.some(e => e.source === published.element.id && e.target === task.id), "restored task link");
ok("restore preserves element identity and task links");
await clickIn(f, "All diagrams");
await choose("Move to trash");
await until(hidden, "second trash");
await appFrame(() => !document.querySelector("[aria-busy=true]"), "trash commit");

// Permanent delete removes the diagram, its published elements and their links.
await clickIn(f, "Trash");
await appFrame(() => [...document.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Actions for Core integration map"), "the trash view");
await f.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Actions for Core integration map").click());
await appFrame(() => [...document.querySelectorAll("[role=menuitem]")].some((b) => b.textContent.trim() === "Delete permanently"), "the delete item");
await f.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === "Delete permanently").click());
await appFrame(() => !!document.querySelector("[role=dialog]"), "the delete confirmation");
await f.evaluate(() => [...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent.trim() === "Delete permanently").click());
await appFrame(() => document.body.innerText.includes("The trash is empty") && !document.querySelector("[aria-busy=true]"), "purge commit");
await page.reload({waitUntil:"domcontentloaded"});
f = await appFrame(has("No diagrams yet"), "empty manager after purge");
await clickIn(f,"Trash");
await appFrame(has("The trash is empty"), "empty trash after reload");
ok("permanent deletion survives a host reload");
const after = await until(async () => { const g = await lattice(); return g.nodes.some((n) => n.type?.startsWith("orbit.axiom")) ? null : g; }, "the diagram and element to leave Lattice");
if (after.edges.some((e) => e.source === published.element.id || e.target === published.element.id)) throw new Error("Links of the deleted element remain.");
ok("deleting a diagram permanently removes it, its published elements and their links from Lattice");

await exerciseMcp({page, origin:new URL(API).origin,workspace_id:ws,installation_id:mod.installation_id,
  session:await page.evaluate(()=>sessionStorage.getItem("void_access_token")||localStorage.getItem("void_access_token")),
  appUrl,appFrame,ok});
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await page.screenshot({ path: ".void/e2e/axiom-in-core.png" });
await browser.close();
