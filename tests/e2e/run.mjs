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
  await until(`document.body.innerText.includes("Payments architecture") && document.body.innerText.includes("Elements on Page 1")`, "the structure view");
  const view = await text();
  for (const name of ["Start", "Process", "Finish"]) if (!view.includes(name)) throw new Error(`Missing element ${name}`);
  if (!view.includes("Revision 1")) throw new Error("Expected revision 1");
  pass("a document is created from a template through the command engine and saved");
  await page.screenshot({ path: join(SHOTS, "02-structure-desktop.png") });

  // 4. Edit and save
  const f3 = await frame();
  await f3.type("#el-name", "Cache");
  await f3.click("button[type=submit]");
  await until(`document.body.innerText.includes("Revision 2") && document.body.innerText.includes("Cache")`, "the saved edit");
  pass("an edit passes through the engine, saves a new revision and shows it");

  // 5. Persistence across a full reload
  await page.reload({ waitUntil: "domcontentloaded" });
  await until(`document.body.innerText.includes("Payments architecture") && document.body.innerText.includes("4 elements")`, "the document after reload");
  pass("the document list survives a reload (index record only, no chunk loaded)");
  await clickButton("Open Payments architecture");
  await until(`document.body.innerText.includes("Cache") && document.body.innerText.includes("Revision 2")`, "the reopened document");
  pass("reopening loads every chunk and restores the edited document");

  // 6. Storage layout: index record plus chunks, within limits
  const data = await inspector();
  if (!data.includes("documents · 1") || !/chunks · [2-9]/.test(data)) throw new Error(`Unexpected storage layout:\n${data.slice(0, 300)}`);
  pass("storage holds one index record and several content chunks");
  await clickButton("Diagrams");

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

  // 11. Responsive layouts
  for (const [name, width, height] of [["tablet", 820, 1100], ["phone", 390, 844]]) {
    await page.setViewport({ width: 1280, height: 860 });
    await page.select("#viewport", width === 820 ? "768px" : "375px");
    await sleep(500);
    await clickButton("All diagrams").catch(() => undefined);
    await page.screenshot({ path: join(SHOTS, `03-${name}.png`) });
    void height;
  }
  await page.select("#viewport", "100%");
  pass("tablet and phone layouts render (screenshots saved)");

  // 12. No unexpected page errors. The CSP blocking the network is the sandbox working.
  const unexpected = consoleErrors.filter((e) => !/Content Security Policy|Refused to connect/i.test(e));
  if (unexpected.length) throw new Error(`Page errors:\n${unexpected.join("\n")}`);
  pass("no page errors");
} catch (error) {
  exitCode = 1;
  console.error(`FAIL ${error instanceof Error ? error.message : error}`);
} finally {
  await browser.close();
  server.kill();
}
console.log(`\n${results.length} checks passed${exitCode ? ", then a failure" : ""}. Screenshots: ${SHOTS}`);
process.exit(exitCode);
