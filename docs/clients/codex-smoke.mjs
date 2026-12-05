import { readFile } from "node:fs/promises";

class CheckError extends Error {}
const check = (condition, message) => {
  if (!condition) throw new CheckError(message);
};

function readKey(text) {
  const value = text?.trim();
  if (/^[A-Za-z0-9_-]{20,128}$/.test(value ?? "")) return value;
  const match = /^ *(?:export +)?GLINT_CORE_TOKEN[ \t]*[:=][ \t]*["']?([A-Za-z0-9_-]{20,128})["']?[ \t]*\r?$/m.exec(value ?? "");
  return match?.[1];
}

async function main() {
  check(process.env.GLINT_CORE_URL, "Set GLINT_CORE_URL to your Core HTTPS origin.");
  const core = new URL(process.env.GLINT_CORE_URL);
  check(core.protocol === "https:" && !core.username && !core.password &&
    core.pathname === "/" && !core.search && !core.hash,
  "GLINT_CORE_URL must be an HTTPS origin without a path or credentials.");

  const key = readKey(process.env.GLINT_CORE_TOKEN_FILE
    ? await readFile(process.env.GLINT_CORE_TOKEN_FILE, "utf8")
    : process.env.GLINT_CORE_TOKEN);
  check(key, "Load a limited Core key from a private file or the process environment.");

  const kinds = process.env.GLINT_INBOX_KINDS?.trim();
  const notKinds = process.env.GLINT_INBOX_NOT_KINDS?.trim();
  check(kinds || notKinds, "Set GLINT_INBOX_KINDS or GLINT_INBOX_NOT_KINDS to the agreed inbox split.");
  const matches = (filter, kind) => filter?.split(",").some((item) => item.trim() === kind);

  const url = new URL("/mcp", core);
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (process.argv.includes("--url-key")) url.pathname = "/mcp/k/" + key;
  else headers.Authorization = "Bearer " + key;

  let requestId = 0;
  let sessionId;
  let protocolVersion;
  async function rpc(method, params, notification = false) {
    const id = notification ? undefined : ++requestId;
    const requestHeaders = { ...headers };
    if (sessionId) requestHeaders["Mcp-Session-Id"] = sessionId;
    if (protocolVersion) requestHeaders["MCP-Protocol-Version"] = protocolVersion;
    const response = await fetch(url, {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    check(response.ok, method + " returned HTTP " + response.status);
    sessionId = response.headers.get("Mcp-Session-Id") ?? sessionId;
    if (notification) {
      await response.body?.cancel();
      console.log(method + " HTTP " + response.status);
      return;
    }
    check(response.headers.get("Content-Type")?.includes("application/json"),
      method + " did not return Core's JSON response.");
    const msg = await response.json();
    check(msg.jsonrpc === "2.0" && msg.id === id && msg.result && !msg.error && !msg.result.isError,
      method + " failed (response body withheld).");
    return { status: response.status, result: msg.result };
  }

  const init = await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "glint-codex-smoke", version: "1.0.0" },
  });
  protocolVersion = init.result.protocolVersion;
  check(init.result.serverInfo?.name === "glint-core" && /^\d{4}-\d{2}-\d{2}$/.test(protocolVersion),
    "initialize did not identify a Glint Core MCP server.");
  console.log(`initialize HTTP ${init.status} glint-core protocol=${protocolVersion}`);
  await rpc("notifications/initialized", undefined, true);

  const list = await rpc("tools/list", {});
  const tools = list.result.tools;
  check(Array.isArray(tools), "tools/list did not return a tool array.");
  const inbox = tools.find((tool) => tool.name === "agent_inbox");
  const properties = inbox?.inputSchema?.properties;
  check(properties?.markRead?.type === "boolean" && properties?.kinds?.type === "string" &&
    properties?.notKinds?.type === "string", "Core does not advertise read-only filtered inbox access. No inbox call was made.");
  console.log(`tools/list HTTP ${list.status} tools=${tools.length} agent_inbox=yes kinds/notKinds=yes`);
  if (process.argv.includes("--list-only")) return;

  const read = await rpc("tools/call", {
    name: "agent_inbox",
    arguments: { ...(kinds && { kinds }), ...(notKinds && { notKinds }), limit: 5, markRead: false },
  });
  const items = read.result.structuredContent?.items;
  check(Array.isArray(items), "agent_inbox did not return a structured items array.");
  check(items.every((item) => item.read === false && (!kinds || matches(kinds, item.kind)) &&
    !matches(notKinds, item.kind)), "Inbox response did not match the requested unread message filter.");
  console.log(`agent_inbox HTTP ${read.status} items=${items.length} markRead=false`);
}

main().catch((error) => {
  // Fetch errors can carry request URLs or message payloads. Never dump them.
  console.error(error instanceof CheckError ? error.message : "Core check failed (details withheld). Check the key file, network, TLS and Core origin.");
  process.exitCode = 1;
});
