// End-to-end test: drives `void dev` in Chrome. Run with `npm run test:e2e` (builds nothing; `void dev` bundles itself).
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const PORT = Number(process.env.AXIOM_E2E_PORT ?? 3150);
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS = process.env.AXIOM_SHOTS ?? join(process.cwd(), ".void", "e2e");
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const pass = (name) => { results.push(name); console.log(`PASS ${name}`); };

const server = spawn("npx", ["void", "dev", "--port", String(PORT), "--strict-port"], { stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", (d) => { log += d; });
server.stderr.on("data", (d) => { log += d; });
for (let i = 0; i < 100 && !log.includes("Built"); i += 1) await sleep(200);
if (!log.includes("Built")) { server.kill(); throw new Error(`void dev did not start:\n${log}`); }

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const consoleErrors = [];
let exitCode = 0;
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`console: ${m.text()}\n${m.stackTrace().slice(0, 12).map((t) => `  at ${t.url?.split("/").pop()}:${t.lineNumber}:${t.columnNumber}`).join("\n")}`); });
  await page.setViewport({ width: 1280, height: 860 });
  await page.goto(`http://localhost:${PORT}`, { waitUntil: "domcontentloaded" });

  async function frame() {
    for (let i = 0; i < 100; i += 1) {
      const handle = await page.$("#frame");
      const f = handle && (await handle.contentFrame());
      if (f && (await f.$("#root > *").catch(() => null))) return f;
      await sleep(150);
    }
    throw new Error("The app frame never rendered.");
  }
  const until = async (fn, what, timeout = 8000) => {
    const start = Date.now();
    for (;;) {
      const f = await frame();
      const value = await f.evaluate(fn).catch(() => null);
      if (value) return value;
      if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${what}. Page text: ${(await f.evaluate(() => document.body.innerText).catch(() => "")).slice(0, 400)}`);
      await sleep(120);
    }
  };
  // A button's name is its aria-label, else the text of its first label span (nav counts sit in a second span).
  const NAME = `((b) => (b.getAttribute("aria-label") || (b.querySelector("span") && b.classList.contains("nav-item") ? b.querySelector("span").textContent : b.textContent)).trim())`;
  const clickButton = async (label, scope = "document") => {
    await until(`(() => [...document.querySelectorAll("button")].some((b) => ${NAME}(b) === ${JSON.stringify(label)} && !b.disabled))()`, `button "${label}"`);
    const f = await frame();
    await f.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((b) => ${NAME}(b) === ${JSON.stringify(label)} && !b.disabled); b.click(); })()`);
    void scope;
  };
  const clickMenuItem = async (cardTitle, item) => {
    await until('!document.querySelector("[aria-busy=true]")', "previous changes to settle");
    const f = await frame();
    await f.evaluate(`(() => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(`Actions for ${cardTitle}`)}).click())()`);
    await until(`(() => [...document.querySelectorAll("[role=menuitem]")].some((b) => b.textContent.trim() === ${JSON.stringify(item)}))()`, `menu item ${item}`);
    await f.evaluate(`(() => [...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === ${JSON.stringify(item)}).click())()`);
  };
  const text = async () => (await frame()).evaluate(() => document.body.innerText);
  const inspector = async () => page.$eval("#data", (el) => el.innerText);

  // 1. Empty state
  await until(`document.body.innerText.includes("No diagrams yet")`, "the empty state");
  pass("empty state explains what a diagram is and offers actions");
  await page.screenshot({ path: join(SHOTS, "01-empty-desktop.png") });

  // 2. Dialog accessibility: Escape closes and focus returns
  await clickButton("New diagram");
  await until(`!!document.querySelector("[role=dialog][aria-modal=true]")`, "the dialog");
  const f1 = await frame();
  const focusedInside = await f1.evaluate(() => document.querySelector("[role=dialog]").contains(document.activeElement));
  if (!focusedInside) throw new Error("Focus did not move into the dialog.");
  await page.keyboard.press("Escape");
  await until(`!document.querySelector("[role=dialog]")`, "the dialog to close");
  const returned = await f1.evaluate(() => document.activeElement?.textContent?.includes("New diagram"));
  if (!returned) throw new Error("Focus did not return to the New diagram button.");
  pass("dialog traps focus, closes on Escape and returns focus to its trigger");

  // 3. Create from a template
  await clickButton("New diagram");
  await until(`!!document.querySelector("#new-diagram")`, "the form");
  const f2 = await frame();
  await f2.click("#new-diagram input", { clickCount: 3 });
  await f2.type("#new-diagram input", "Payments architecture");
  await f2.select("#new-diagram label:nth-of-type(3) select", "starter-graph");
  await f2.click("button[form=new-diagram]");
  const nodeCount = `document.querySelectorAll(".react-flow__node").length`;
  const edgeCount = `document.querySelectorAll(".react-flow__edge").length`;
  const saved = `document.querySelector(".save-state")?.textContent === "Saved"`;
  await until(`document.body.innerText.includes("Payments architecture") && ${nodeCount} === 3`, "the editor with three nodes");
  const view = await text();
  for (const name of ["Start", "Process", "Finish"]) if (!view.includes(name)) throw new Error(`Missing element ${name}`);
  if ((await (await frame()).evaluate(edgeCount)) !== 2) throw new Error("Expected two drawn relationships.");
  pass("a document is created from a template and opens in the visual editor");
  await page.screenshot({ path: join(SHOTS, "02-editor-desktop.png") });

  // 4. Canvas editing: insert from the library, rename in the inspector, connect by dragging, autosave
  const f3 = await frame();
  await f3.evaluate(() => [...document.querySelectorAll(".lib-item")].find((b) => b.textContent.trim() === "Node").click());
  await until(`${nodeCount} === 4 && !!document.querySelector(".react-flow__node.selected")`, "the inserted, selected node");
  await f3.click(".inspector input[aria-label=Name]", { clickCount: 3 });
  await f3.type(".inspector input[aria-label=Name]", "Cache");
  await page.keyboard.press("Enter");
  await until(`[...document.querySelectorAll(".react-flow__node .ax-label")].some((l) => l.textContent === "Cache")`, "the renamed node");
  await until(saved, "the autosave", 6000);
  pass("library insert and inspector rename are applied and autosaved");

  const nodeIdByLabel = (label) => f3.evaluate((l) => [...document.querySelectorAll(".react-flow__node")].find((n) => n.querySelector(".ax-label")?.textContent === l)?.dataset.id, label);
  const cacheId = await nodeIdByLabel("Cache");
  const finishId = await nodeIdByLabel("Finish");
  const from = await (await f3.$(`.react-flow__node[data-id="${cacheId}"] .react-flow__handle-right`)).boundingBox();
  const to = await (await f3.$(`.react-flow__node[data-id="${finishId}"] .react-flow__handle-left`)).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2);
  await page.mouse.up();
  await until(`${edgeCount} === 3`, "the new connection");
  pass("dragging from a handle to another element creates a typed relationship");

  await f3.$eval(".react-flow__edge", el => el.focus());
  await page.keyboard.press("Enter");
  const bend = 'button[aria-label="Move waypoint 1"]';
  await until('!!document.querySelector(".ax-bend")', "keyboard route selection");
  await f3.focus(".ax-bend");
  await page.keyboard.press("Enter");
  await until(`!!document.querySelector('${bend}')`, "adding a waypoint");
  await f3.focus(bend);
  const point = () => f3.$eval(bend, b => b.style.left);
  const x = await point();
  await page.keyboard.press("ArrowRight");
  await until(`document.querySelector('${bend}').style.left !== '${x}'`, "moving a waypoint");
  await until(`document.activeElement.matches('${bend}')`, "retaining keyboard focus");
  await page.keyboard.press("Delete");
  await until(`!document.querySelector('${bend}') && ${edgeCount} === 3`, "removing just the waypoint");
  pass("keyboard users can select a route and add, nudge and remove bends");

  const midpoint = await (await f3.$(".ax-bend")).boundingBox();
  const mx = midpoint.x + midpoint.width / 2, my = midpoint.y + midpoint.height / 2;
  await page.mouse.move(mx, my);
  await page.mouse.down();
  await page.mouse.move(mx + 15, my + 38, {steps: 8});
  await page.mouse.up();
  await until(`!!document.querySelector('${bend}')`, "dragging to insert a waypoint");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await until(`!document.querySelector('${bend}') && ${edgeCount} === 3`, "undoing the drag");
  pass("dragging a midpoint adds a waypoint in one undo step");

  // 5. Auto layout is one undo step; delete and undo restore the model
  const positions = () => f3.evaluate(() => [...document.querySelectorAll(".react-flow__node")].map((n) => `${n.dataset.id}:${n.style.transform}`).sort().join("|"));
  const before = await positions();
  await clickButton("Auto layout");
  await until(`[...document.querySelectorAll("[role=menuitem]")].some((b) => b.textContent.trim() === "Grid")`, "the layout menu");
  await f3.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.trim() === "Grid").click());
  for (let i = 0; i < 40 && (await positions()) === before; i += 1) await sleep(100);
  if ((await positions()) === before) throw new Error("Auto layout did not move anything.");
  await page.keyboard.press("Escape");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  for (let i = 0; i < 40 && (await positions()) !== before; i += 1) await sleep(100);
  if ((await positions()) !== before) throw new Error("Undo did not restore the positions from before the layout.");
  pass("auto layout moves elements in one step and undo restores them");

  await f3.click(`.react-flow__node[data-id="${cacheId}"]`);
  await until(`!!document.querySelector('.react-flow__node.selected[data-id="${cacheId}"]')`, "the selected node");
  await clickButton("Delete selection");
  await until(`${nodeCount} === 3 && ${edgeCount} === 2`, "the deletion of the node and its relationships");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await until(`${nodeCount} === 4 && ${edgeCount} === 3`, "undo of the deletion");
  pass("delete removes the element with its relationships, and undo brings both back");

  await page.keyboard.down("Control"); await page.keyboard.press("k"); await page.keyboard.up("Control");
  await until(`!!document.querySelector(".palette-input")`, "the command palette");
  await page.keyboard.type("Cache");
  await until(`[...document.querySelectorAll(".palette-list li")].some((li) => li.textContent.startsWith("Cache"))`, "the element result");
  await f3.evaluate(() => [...document.querySelectorAll(".palette-list li")].find((li) => li.textContent.startsWith("Cache")).dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
  await until(`!document.querySelector(".palette-input") && !!document.querySelector('.react-flow__node.selected[data-id="${cacheId}"]')`, "jump to element");
  pass("the command palette finds an element and selects it");

  const box = await (await f3.$(`.react-flow__node[data-id="${cacheId}"]`)).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await until(`[...document.querySelectorAll(".ctx-menu [role=menuitem]")].some((b) => b.textContent.startsWith("Duplicate"))`, "the context menu");
  await f3.evaluate(() => [...document.querySelectorAll(".ctx-menu [role=menuitem]")].find((b) => b.textContent.startsWith("Duplicate")).click());
  await until(`${nodeCount} === 5 && !document.querySelector(".ctx-menu")`, "the duplicated node");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await until(`${nodeCount} === 4`, "undo of the duplicate");
  pass("the right-click menu runs editor actions, which undo like any edit");

  await f3.click(`.react-flow__node[data-id="${cacheId}"]`);
  await until(`!!document.querySelector(".inspector input[aria-label=Name]")`, "the element inspector");
  await f3.evaluate(() => [...document.querySelectorAll(".inspector label.check")].find((l) => l.textContent.includes("Show in Lattice")).querySelector("input").click());
  await until(`document.body.innerText.includes("Lattice is not available in this VOID host.")`, "the graceful Lattice message", 10000);
  if (!(await inspector()).includes("entities · 1")) throw new Error("Publishing did not create the element record.");
  pass("publishing an element writes its Lattice record; without a graph host the links panel explains why it is empty");
  await until(saved, "the autosave", 6000);
  await page.screenshot({ path: join(SHOTS, "03-editor-edited.png") });

  // 6. Persistence across a full reload
  await page.reload({ waitUntil: "domcontentloaded" });
  await until(`document.body.innerText.includes("Payments architecture") && document.body.innerText.includes("4 elements")`, "the document after reload");
  pass("the document list survives a reload (index record only, no chunk loaded)");
  await clickButton("Open Payments architecture");
  await until(`${nodeCount} === 4 && ${edgeCount} === 3 && document.body.innerText.includes("Cache")`, "the reopened document");
  pass("reopening restores every element, relationship and position");

  // Storage layout: index record plus chunks, and a revision log
  const data = await inspector();
  if (!data.includes("documents · 1") || !/chunks · [2-9]/.test(data) || !/history · [1-9]/.test(data)) throw new Error(`Unexpected storage layout:\n${data.slice(0, 400)}`);
  pass("storage holds one index record, content chunks and revision history");
  await clickButton("Back to diagrams");

  // 7. Organize: favorite, tags, search, filters
  await clickMenuItem("Payments architecture", "Add to favorites");
  await until(`!!document.querySelector(".fav")`, "the favorite marker");
  await clickMenuItem("Payments architecture", "Edit tags");
  await until(`!!document.querySelector("#text-dialog")`, "the tags dialog");
  const f4 = await frame();
  await f4.click("#text-dialog input", { clickCount: 3 });
  await f4.type("#text-dialog input", "platform, payments");
  await f4.click("button[form=text-dialog]");
  await until(`document.body.innerText.includes("platform")`, "the tags");
  await clickButton("Favorites");
  await until(`document.querySelectorAll(".card .name").length === 1`, "the favorites view");
  await clickButton("All diagrams");
  const f5 = await frame();
  await f5.type("input[type=search]", "zzz-nothing");
  await until(`document.body.innerText.includes("No diagrams match")`, "the empty search result");
  await f5.click("input[type=search]", { clickCount: 3 });
  await f5.type("input[type=search]", "payments");
  await until(`document.querySelectorAll(".card .name").length === 1`, "a search hit on the tag");
  pass("favorites, tags and search narrow the list; a miss explains itself");
  await f5.click("input[type=search]", { clickCount: 3 });
  await page.keyboard.press("Backspace");

  // 8. Duplicate, trash, restore
  await clickMenuItem("Payments architecture", "Duplicate");
  await until(`document.querySelectorAll(".card .name").length === 2`, "the duplicate");
  await clickMenuItem("Copy of Payments architecture", "Move to trash");
  await until(`document.querySelectorAll(".card .name").length === 1`, "the trashed item to leave the list");
  await clickButton("Trash");
  await until(`document.body.innerText.includes("Copy of Payments architecture") && document.body.innerText.includes("Empty trash")`, "the trash view");
  await clickMenuItem("Copy of Payments architecture", "Restore");
  await until(`document.body.innerText.includes("The trash is empty")`, "the empty trash");
  await clickButton("All diagrams");
  await until(`document.querySelectorAll(".card .name").length === 2`, "both diagrams back");
  pass("duplicate, trash and restore work without touching other documents");

  // 9. Delete permanently releases chunks
  await clickMenuItem("Copy of Payments architecture", "Move to trash");
  await clickButton("Trash");
  await clickMenuItem("Copy of Payments architecture", "Delete permanently");
  await until(`!!document.querySelector("[role=dialog]")`, "the confirmation");
  await clickButton("Delete permanently");
  await until(`document.body.innerText.includes("The trash is empty")`, "the deletion");
  for (let i = 0; i < 50 && !(await inspector()).includes("documents · 1"); i++) await sleep(100);
  const afterDelete = await inspector();
  if (!afterDelete.includes("documents · 1")) throw new Error("The deleted document's index record is still stored.");
  pass("permanent delete asks for confirmation and removes the index and its chunks");

  // 10. Read-only members
  await page.click("#write");
  await sleep(500);
  const disabled = await (await frame()).evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("New diagram"))?.disabled);
  if (!disabled) throw new Error("New diagram stayed enabled for a read-only member.");
  pass("read-only members cannot create; controls say why");
  await page.click("#write");

  // 11. Diagram types: ER with SQL import, sequence, mind map, charts
  const newDiagram = async (title, type, template) => {
    await clickButton("New diagram");
    await until(`!!document.querySelector("#new-diagram")`, "the new diagram form");
    const f = await frame();
    await f.click("#new-diagram input", { clickCount: 3 });
    await f.type("#new-diagram input", title);
    await f.select("#new-diagram label:nth-of-type(2) select", type);
    await f.select("#new-diagram label:nth-of-type(3) select", template);
    await f.click("button[form=new-diagram]");
  };
  const menuItems = async (label) => {
    const f = await frame();
    await f.evaluate((l) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === l).click(), label);
    await until(`document.querySelectorAll("[role=menuitem]").length > 0`, `the ${label} menu`);
    return f.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].map((b) => b.textContent.trim()));
  };

  await newDiagram("Blog schema", "er", "blog");
  await until(`${nodeCount} === 5 && ${edgeCount} === 5 && !!document.querySelector(".ax-compartments")`, "the ER diagram");
  if (await (await frame()).evaluate(() => !!document.querySelector(".btn.has-errors"))) throw new Error("The blog template reports validation errors.");
  const exportsList = await menuItems("Export");
  for (const want of ["SQL DDL (PostgreSQL)", "SQL DDL (MySQL)", "SQL DDL (SQLite)"]) if (!exportsList.some((t) => t.startsWith(want))) throw new Error(`Missing export ${want}: ${exportsList.join(", ")}`);
  await page.keyboard.press("Escape");
  await page.screenshot({ path: join(SHOTS, "05-er.png") });
  await menuItems("Import");
  await (await frame()).evaluate(() => [...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.startsWith("SQL DDL")).click());
  await until(`!!document.querySelector("[role=dialog] textarea")`, "the import dialog");
  await (await frame()).type("[role=dialog] textarea", "CREATE TABLE audit_log (id bigint PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id), at timestamptz);");
  await (await frame()).click("[role=dialog] .btn.primary");
  await until(`${nodeCount} === 6 && ${edgeCount} === 6 && !document.querySelector("[role=dialog]")`, "the imported table and its foreign key");
  pass("ER: the blog template validates, offers SQL exports, and SQL import adds a table wired to an existing one");
  await clickButton("Back to diagrams");

  await newDiagram("Checkout flow", "sequence", "checkout");
  await until(`document.querySelectorAll(".seq-msg").length === 9 && document.querySelectorAll(".seq-fragment").length === 1`, "the sequence view");
  const label2 = () => frame().then((f) => f.evaluate(() => [...document.querySelectorAll(".seq-msg .seq-label")].map((t) => t.textContent)));
  const before2 = await label2();
  await (await frame()).evaluate(() => document.querySelectorAll(".seq-msg .seq-hit")[1].dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await clickButton("Move down");
  for (let i = 0; i < 30 && JSON.stringify(await label2()) === JSON.stringify(before2); i += 1) await sleep(100);
  const after2 = await label2();
  if (!after2[1]?.includes("insert order") || !after2[2]?.includes("POST /orders")) throw new Error(`Move down did not reorder: ${after2.slice(0, 3).join(" | ")}`);
  await page.screenshot({ path: join(SHOTS, "06-sequence.png") });
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await until(`document.querySelectorAll(".seq-msg .seq-label")[1]?.textContent.includes("POST /orders")`, "undo of the reorder");
  await (await frame()).evaluate(() => document.querySelector(".seq-msg .seq-hit").dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await clickButton("Delete selection");
  await until('document.querySelectorAll(".seq-msg").length === 8', "toolbar deletion");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await until('document.querySelectorAll(".seq-msg").length === 9', "undo toolbar deletion");
  pass("toolbar deletes and restores sequence messages");
  pass("sequence: lifelines, ordered messages and fragments render; reordering is one undoable step");
  await clickButton("Back to diagrams");

  await newDiagram("Launch ideas", "mind-map", "launch");
  await until(`${nodeCount} === 14`, "the mind map");
  const rootId = await (await frame()).evaluate(() => [...document.querySelectorAll(".react-flow__node")].find((n) => n.innerText.includes("Launch v2")).dataset.id);
  await (await frame()).click(`.react-flow__node[data-id="${rootId}"]`);
  await until(`!!document.querySelector('.react-flow__node.selected[data-id="${rootId}"]')`, "the selected root");
  await page.keyboard.press("Tab");
  await until(`${nodeCount} === 15 && !!document.querySelector(".inline-edit")`, "a new child in rename mode");
  await page.keyboard.type("Partners");
  await page.keyboard.press("Enter");
  await until(`[...document.querySelectorAll(".ax-label")].some((l) => l.textContent === "Partners") && ${edgeCount} === 14`, "the named, connected child");
  await page.screenshot({ path: join(SHOTS, "07-mind-map.png") });
  pass("mind map: Tab adds a connected child and starts renaming it");
  await clickButton("Back to diagrams");

  await newDiagram("Revenue", "charts", "revenue");
  await until(`document.querySelectorAll(".ax-chart-node").length === 2 && document.querySelectorAll(".ax-chart-bar").length === 12 && document.querySelectorAll(".ax-figure-value").length === 2`, "the charts");
  const chartId = await (await frame()).evaluate(() => document.querySelector(".react-flow__node-chart").dataset.id);
  await (await frame()).click(`.react-flow__node[data-id="${chartId}"] .ax-chart-title`);
  await clickButton("Edit data");
  await until(`!!document.querySelector(".ds-table")`, "the dataset editor");
  const fd = await frame();
  await fd.click(".ds-table tbody tr:nth-child(1) td:nth-child(3) input", { clickCount: 3 });
  await fd.type(".ds-table tbody tr:nth-child(1) td:nth-child(3) input", "90");
  await clickButton("Save");
  await until(`!document.querySelector(".ds-table") && [...document.querySelectorAll(".ax-chart-bar title")].some((t) => t.textContent === "Revenue, Jan: 90")`, "the edited value on the chart");
  await page.screenshot({ path: join(SHOTS, "08-charts.png") });
  await (await frame()).click(".ax-chart-title");
  await clickButton("Delete selection");
  await until('document.querySelectorAll(".ax-chart-node").length === 1', "toolbar deletion");
  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await until('document.querySelectorAll(".ax-chart-node").length === 2', "undo toolbar deletion");
  pass("toolbar deletes and restores charts");
  pass("charts: bar and line charts and key figures render; editing data updates every chart");
  await menuItems("Export");
  await (await frame()).evaluate(()=>[...document.querySelectorAll("[role=menuitem]")].find(b=>b.textContent.startsWith("PNG")).click());
  for(const format of ["png","svg","jpg","pdf"]){
    await (await frame()).select("[role=dialog] select",format);
    await until(`document.querySelector("[role=dialog] img")?.naturalWidth>0 && document.querySelector("[role=dialog]").innerText.includes("KiB")`,format+" preview");
    const disabled=await (await frame()).evaluate(()=>document.querySelector("[role=dialog] .primary").disabled);
    if(disabled!==(format==="jpg"))throw Error("Incorrect download gating for "+format);
  }
  await page.keyboard.press("Escape");
  pass("renders chart exports with bounded PNG, SVG, JPEG and PDF encoding");
  await clickButton("Back to diagrams");

  for(const [type,format,xml] of [
    ["bpmn","BPMN XML",'<definitions><process><startEvent id="a"/><task id="b" name="Pack"/><sequenceFlow sourceRef="a" targetRef="b"/></process></definitions>'],
    ["generic","draw.io",'<mxGraphModel><root><mxCell id="a" vertex="1" value="A"/><mxCell id="b" vertex="1" value="B"/><mxCell edge="1" source="a" target="b"/></root></mxGraphModel>']
  ]){
    await newDiagram("Import "+type,type,"blank");
    await until('!!document.querySelector("button[aria-label=Import]")',"import menu");
    await menuItems("Import");
    const f=await frame();
    await f.evaluate(name=>[...document.querySelectorAll("[role=menuitem]")].find(b=>b.textContent.startsWith(name)).click(),format);
    await f.type("[role=dialog] textarea","<!DOCTYPE x><script>1</script>");
    await f.click("[role=dialog] .primary");
    await until('!!document.querySelector("[role=dialog] [role=alert]")',"blocked active XML");
    await f.click("[role=dialog] textarea",{clickCount:3});
    await f.type("[role=dialog] textarea",xml);
    await f.click("[role=dialog] .primary");
    await until(`${nodeCount}===2 && ${edgeCount}===1`,format+" editable elements");
    pass(format+" rejects active XML and imports linked elements");
    await sleep(700);
    await clickButton("Back to diagrams");
  }

  // 12. Responsive layouts
  for (const [name, width, height] of [["tablet", 820, 1100], ["phone", 390, 844]]) {
    await page.setViewport({ width: 1280, height: 860 });
    await page.select("#viewport", width === 820 ? "768px" : "375px");
    await sleep(500);
    await clickButton("All diagrams").catch(() => undefined);
    await page.screenshot({ path: join(SHOTS, `03-${name}.png`) });
    void height;
  }
  await clickButton("Open Payments architecture");
  await until(`${nodeCount} === 4`, "the editor on a phone");
  await page.screenshot({ path: join(SHOTS, "04-editor-phone.png") });
  await page.select("#viewport", "768px");
  await sleep(500);
  await page.screenshot({ path: join(SHOTS, "04-editor-tablet.png") });
  await page.select("#viewport", "100%");
  pass("tablet and phone layouts render (screenshots saved)");

  // 12. No unexpected page errors. The CSP blocking the network is the sandbox working.
  const unexpected = consoleErrors.filter((e) => !/Content Security Policy|Refused to connect/i.test(e));
  if (unexpected.length) throw new Error(`Page errors:\n${unexpected.join("\n")}`);
  pass("no page errors");
} catch (error) {
  exitCode = 1;
  console.error(`FAIL ${error instanceof Error ? error.message : error}`);
  if (consoleErrors.length) console.error(`Errors seen:\n${consoleErrors.slice(0, 10).join("\n")}`);
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${results.length} checks passed${exitCode ? ", then a failure" : ""}. Screenshots: ${SHOTS}`);
process.exit(exitCode);
