import { createHash, randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";

// Only the disposable Core stack. Exercise public OAuth endpoints and JSON-RPC, without minting tokens in test code.
export async function exerciseMcp({ page, session, origin, workspace_id, installation_id, appUrl, appFrame, ok }) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  await page.goto(origin + "/health");
  const redirect_uri = "http://127.0.0.1:3599/callback";
  const post = async (path, payload, token) => {
    const res = await fetch(origin + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw Error(path + " " + res.status + " " + (await res.text()).slice(0, 160));
    return res.json();
  };
  const { client_id } = await post("/oauth/register", {
    client_name: "Local MCP acceptance",
    redirect_uris: [redirect_uri],
  });
  const verifier = randomBytes(48).toString("base64url");
  const auth = await post(
    "/oauth/authorize/approve",
    {
      client_id,
      redirect_uri,
      workspace_id,
      scopes: ["extensions:read", "extensions:invoke", "extensions:actions"],
      resource: origin + "/mcp",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    },
    session
  );
  const code = new URL(auth.data.redirect_to).searchParams.get("code");
  const { access_token } = await post("/oauth/token", {
    client_id,
    grant_type: "authorization_code",
    code,
    redirect_uri,
    code_verifier: verifier,
  });
  assert.ok(access_token);
  const rpc = async (method, params) =>
    (await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, access_token)).result;
  const tools = (await rpc("tools/list", {})).tools;
  assert.ok(tools.find((t) => t.name === "invoke_extension_tool"));
  const call = async (name, args, fail = false) => {
    const result = await rpc("tools/call", { name, arguments: args });
    if (fail) {
      assert.equal(result.isError, true);
      return;
    }
    const text = result.content[0].text;
    if (result.isError) throw Error(text.slice(0, 200));
    assert.ok(text.startsWith("<untrusted_external_data>"));
    return JSON.parse(text.split("\n").slice(1, -1).join("\n"));
  };
  const found = (await call("discover_extension_tools", { workspace_id })).items.filter(
    (t) => t.installation_id === installation_id
  );
  const plan = async (tool_id, input, key, dryRun = false, fail = false) => {
    const target = found.find((t) => t.tool.id === tool_id);
    assert.equal(target.tool.operation.type, "planner.v1");
    assert.ok(target.tool.operation.inputSchema);
    const { installation_revision, artifact_digest } = target;
    return (
      await call(
        "invoke_extension_tool",
        {
          workspace_id,
          installation_id,
          tool_id,
          installation_revision,
          artifact_digest,
          command: { op: "plan", key, input, dryRun },
        },
        fail
      )
    )?.result;
  };
  ok("OAuth PKCE client discovers typed AXIOM tools through MCP");
  const input = {
    title: "MCP checkout",
    nodes: [
      { key: "a", name: "Store" },
      { key: "b", name: "API" },
    ],
    edges: [{ from: "a", to: "b" }],
  };
  const key = randomUUID();
  assert.equal((await plan("create-diagram", input, key, true)).dryRun, true);
  const created = await plan("create-diagram", input, key);
  assert.deepEqual(await plan("create-diagram", input, key), created);
  const { recordId, nodes, revision } = created.output;
  assert.equal(revision, 1);
  ok("MCP creates a diagram with the frame closed and retries return the same record");
  const edit = {
    recordId,
    baseRevision: revision,
    title: "Checkout v2",
    rename: [{ id: nodes[1].id, name: "Gateway" }],
    nodes: [{ key: "c", name: "Orders" }],
    edges: [{ from: nodes[1].id, to: "c" }],
  };
  const updated = await plan("edit-diagram", edit, randomUUID());
  assert.equal(updated.output.revision, 2);
  await plan("edit-diagram", edit, randomUUID(), false, true);
  ok("MCP edits the diagram and rejects a stale edit");
  await page.goto(appUrl, { waitUntil: "domcontentloaded" });
  const manager = await appFrame(
    () => !!document.querySelector('[aria-label="Open Checkout v2"]'),
    "committed MCP diagram"
  );
  assert.equal(await manager.evaluate(() => document.querySelectorAll(".card-open").length), 1);
  await manager.click('[aria-label="Open Checkout v2"]');
  const editor = await appFrame(() => document.querySelectorAll(".react-flow__edge").length === 2, "MCP links");
  assert.deepEqual(
    await editor.evaluate(() => [...document.querySelectorAll(".ax-label")].map((n) => n.textContent).sort()),
    ["Gateway", "Orders", "Store"]
  );
  ok("AXIOM opens the edited graph with three nodes and two links, with no preview or retry duplicates");
}
