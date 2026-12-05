import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const freePort = () =>
  new Promise((ok, bad) => {
    const s = net.createServer();
    s.once("error", bad);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });

const db2 = (dir, f) => {
  const d = new DatabaseSync(resolve(dir, "glint-core.sqlite"));
  try {
    f(d);
  } finally {
    d.close();
  }
};

// issue #8 第 2 条：信箱的 HTTP 地址曾经一直 404，只在 MCP 上测过所以没发现。这条走真的 HTTP。
test("agent inbox is reachable over HTTP: read, mark by id, then empty", async (t) => {
  mkdirSync(resolve(".work"), { recursive: true });
  const dir = mkdtempSync(resolve(".work", "http-inbox-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["server/index.mjs"], {
    cwd: resolve("."),
    env: { ...process.env, GLINT_CORE_DATA_DIR: dir, GLINT_CORE_PORT: String(port) },
    stdio: "ignore",
  });
  child.unref();
  t.after(async () => {
    if (child.exitCode == null) {
      child.kill();
      await new Promise((r) => setTimeout(r, 300));
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const base = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 25));
  }
  const owner = readFileSync(resolve(dir, "owner-token.txt"), "utf8").trim();
  const call = async (path, body) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + owner, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  // 服务器起来后表已经建好；直接写一封，模拟手机那边产生的变更
  const db = new DatabaseSync(resolve(dir, "glint-core.sqlite"));
  db.prepare("INSERT INTO agent_inbox(kind,text,at) VALUES('change','1 号小组件被用户改了',?)").run(Date.now());
  db.close();

  const first = await call("/api/agent/inbox?limit=20");
  assert.equal(first.status, 200);
  assert.equal(first.body.items.length, 1);
  const read = await call("/api/agent/inbox/read", { ids: first.body.items.map((i) => i.id) });
  assert.equal(read.status, 200);
  const again = await call("/api/agent/inbox?limit=20");
  assert.equal(again.body.items.length, 0);

  // 筛选走 HTTP：学习的对话只拿学习的信，别的留着
  db2(dir, (d) => {
    d.prepare("INSERT INTO agent_inbox(kind,text,at) VALUES('study','学了',?)").run(Date.now());
    d.prepare("INSERT INTO agent_inbox(kind,text,at) VALUES('change','冰箱',?)").run(Date.now());
  });
  const study = await call("/api/agent/inbox?kind=study");
  assert.deepEqual(study.body.items.map((i) => i.text), ["学了"]);
  const rest = await call("/api/agent/inbox?notKind=study");
  assert.deepEqual(rest.body.items.map((i) => i.text), ["冰箱"]);

  // 带密钥的链接：有限权限的钥匙能用，管理员钥匙和错的钥匙都不行
  const key = await call("/api/credentials", { name: "web-client", scopes: ["read", "content.write"] });
  assert.equal(key.status, 201);
  const rpc = async (path, method) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const init = await rpc("/mcp/k/" + key.body.token, "initialize");
  assert.equal(init.status, 200);
  const list = await rpc("/mcp/k/" + key.body.token, "tools/list");
  assert.ok(list.body.result.tools.some((t) => t.name === "agent_inbox"));
  assert.equal((await rpc("/mcp/k/" + owner, "tools/list")).status, 403);
  assert.equal((await rpc("/mcp/k/" + "x".repeat(43), "tools/list")).status, 401);

  // 只读钥匙看不了审计；不存在的卡要说「card not found」
  const ro = await call("/api/credentials", { name: "ro-review", scopes: ["read"] });
  const tool = async (name, args) => (await (await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + ro.body.token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json());
  const audit = await tool("advanced", { tool: "audit_recent", arguments: {} });
  assert.ok(audit.error || audit.result?.isError, "read-only key must not read the audit log");
  // HTTP 跟 MCP 一样：只读钥匙看不了审计，也写不了东西
  const roHttp = (path, method = "POST", body = {}) => fetch(base + path, { method, headers: { authorization: "Bearer " + ro.body.token, "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body) }).then((r) => r.status);
  assert.equal(await roHttp("/api/audit", "GET"), 403);
  assert.equal(await roHttp("/api/screen/widgets", "POST", { widgets: [] }), 403);
  assert.equal(await roHttp("/api/screen/events", "POST", { events: [] }), 403);
  assert.equal(await roHttp("/api/screen/data", "POST", { cardId: "x", device: "screen-x", data: {} }), 403);
  assert.match(JSON.stringify(await tool("agent_inbox", { markRead: true })), /markRead needs content.write/);
  const missing = await tool("screen_card_data_get", { cardId: "no-such-card" });
  assert.match(JSON.stringify(missing), /card not found/);

  // 只管 6 号的钥匙（给陌生 AI 试写）：只能新建、改自己的卡，只能指定 6 号，HTTP 写不了
  const mine = await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + owner, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "screen_card_put", arguments: { id: "user-todo", title: "用户的待办", html: "<p>t</p>" } } }) });
  assert.equal(mine.status, 200);
  const lim = await call("/api/credentials", { name: "slot6-try", scopes: ["read", "content.write"], slots: [6] });
  assert.equal(lim.status, 201);
  const ltool = async (name, args) => JSON.stringify(await (await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + lim.body.token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json());
  assert.doesNotMatch(await ltool("screen_card_put", { id: "stranger-1", title: "试试", html: "<p>hi</p>", priority: 99 }), /isError":true/);
  assert.match(await ltool("screen_card_get", { id: "stranger-1" }), /priority\\?":-1000/);
  assert.match(await ltool("screen_card_put", { id: "user-todo", title: "x", html: "<p>x</p>" }), /only change cards it created/);
  assert.match(await ltool("screen_card_put", { id: "stranger-2", title: "x", html: "<p>x</p>", rules: [{ kind: "change" }] }), /may not set reminders/);
  assert.doesNotMatch(await ltool("screen_card_data_set", { cardId: "stranger-1", data: { a: 1 }, device: "screen-x", expectedVersion: 0 }), /isError":true/);
  assert.match(await ltool("screen_card_data_set", { cardId: "user-todo", data: { a: 1 }, device: "screen-x", expectedVersion: 0 }), /only edit data of cards it created/);
  assert.match(await ltool("screen_widget_assign", { slot: 2, cardId: "stranger-1" }), /only assign widgets 6/);
  // 优先级被改要说出来；自己的卡能收，别人的不能
  assert.match(await ltool("screen_card_put", { id: "stranger-3", title: "x", html: "<p>x</p>", priority: 5 }), /priorityClamped/);
  assert.doesNotMatch(await ltool("screen_card_archive", { id: "stranger-3" }), /isError":true/);
  assert.match(await ltool("screen_card_archive", { id: "user-todo" }), /only archive or delete cards it created/);
  assert.match(await ltool("advanced", { tool: "screen_card_delete", arguments: { id: "user-todo", confirm: true } }), /only archive or delete cards it created/);
  assert.match(await ltool("advanced", { tool: "screen_rule_set", arguments: { slot: 6, kind: "change" } }), /may only put, archive and delete its own cards/);
  // 查得到自己能做什么；同一把钥匙几个窗口能在历史里分开
  assert.match(await ltool("advanced", {}), /"slots":\[6\]/);
  assert.match(await ltool("agent_inbox", { markRead: true }), /may read the inbox but not mark it read/);
  assert.doesNotMatch(await ltool("agent_inbox", { markRead: false }), /isError":true/);
  const limRead = await fetch(base + "/api/agent/inbox/read", { method: "POST", headers: { authorization: "Bearer " + lim.body.token, "content-type": "application/json" }, body: JSON.stringify({ all: true }) });
  assert.equal(limRead.status, 403);
  assert.doesNotMatch(await ltool("screen_card_data_set", { cardId: "stranger-1", data: { a: 2 }, device: "screen-x", expectedVersion: 1, by: "window-a" }), /isError":true/);
  assert.match(await ltool("screen_card_history", { cardId: "stranger-1", device: "screen-x" }), /slot6-try\/window-a/);
  const httpWrite = await fetch(base + "/api/screen/data", { method: "POST", headers: { authorization: "Bearer " + lim.body.token, "content-type": "application/json" }, body: JSON.stringify({ cardId: "stranger-1", device: "screen-x", data: { b: 1 } }) });
  assert.equal(httpWrite.status, 403);

  // 手机配对拿到的身份进不了 MCP（审查：MCP 读卡片数据和历史没限制设备）
  const code = await call("/api/screen/pair-codes", {});
  const paired = await (await fetch(base + "/api/screen/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: code.body.code }) })).json();
  assert.ok(paired.token);
  const phoneRpc = await fetch(base + "/mcp", { method: "POST", headers: { authorization: "Bearer " + paired.token, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
  assert.equal(phoneRpc.status, 403);
});
