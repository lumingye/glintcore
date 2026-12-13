import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CoreApp } from "./core.mjs";
import { musicRoute } from "./core/music.mjs";
const root = resolve(fileURLToPath(new URL("..", import.meta.url))),
  dataDir = resolve(process.env.GLINT_CORE_DATA_DIR || join(root, ".work", "data")),
  host =
    process.env.GLINT_CORE_ALLOW_EXTERNAL === "true"
      ? process.env.GLINT_CORE_HOST || "0.0.0.0"
      : "127.0.0.1",
  port = Number(process.env.GLINT_CORE_PORT || 4317),
  app = new CoreApp({ dbPath: join(dataDir, "glint-core.sqlite") }),
  initial = app.bootstrapOwner();
if (initial)
  console.error(
    "Glint Core initialized. Owner credential is stored in the configured private data directory.",
  );
const jsonHeaders = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  },
  send = (res, status, payload, headers = {}) => {
    res.writeHead(status, { ...jsonHeaders, ...headers });
    res.end(JSON.stringify(payload));
  },
  parseBody = (req) =>
    new Promise((ok, fail) => {
      const chunks = [];
      let size = 0, rejected = false;
      req.on("data", (c) => {
        if (rejected) return;
        size += c.length;
        // Asset uploads are base64 JSON. Keep the transport ceiling above the
        // 8 MiB decoded Core asset limit while still bounding request memory.
        if (size > 16000000) {
          const error = new Error(
            "request body too large: JSON body exceeds 16,000,000 characters (8 MiB file + base64)",
          );
          error.status = 413;
          rejected = true;
          fail(error);
        } else chunks.push(c);
      });
      req.on("end", () => {
        if (rejected) return;
        try {
          const raw = Buffer.concat(chunks, size).toString("utf8");
          ok(raw ? JSON.parse(raw) : {});
        } catch {
          fail(new Error("invalid JSON"));
        }
      });
      req.on("error", fail);
    }),
  tokenOf = (req) => {
    const v = req.headers.authorization || "";
    return v.startsWith("Bearer ") ? v.slice(7) : null;
  },
  auth = (req, scope = "read") => {
    const value = app.authorize(tokenOf(req), scope);
    // 只管几号的钥匙只能经 MCP 写，那边有逐条检查；HTTP 的写入口一律不给
    if (value.slots && scope !== "read") throw Object.assign(new Error("this key may only write through MCP"), { status: 403 });
    return { ...value, type: value.name === "owner" ? "USER" : "AGENT" };
  },
  requestCounts = new Map();
function rateLimit(req) {
  const key = req.socket.remoteAddress || "local",
    now = Date.now(),
    old = requestCounts.get(key);
  if (!old || old.at + 60000 <= now) {
    requestCounts.set(key, { at: now, count: 1 });
    return true;
  }
  old.count++;
  return old.count <= 120;
}
const routeId = (url, prefix) =>
  decodeURIComponent(url.pathname.slice(prefix.length).split("/")[0]);
const field = (type, extra = {}) => ({ type, ...extra }),
  object = (properties = {}, required = []) => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  });
const tools = [
  {
    name: "core_health",
    scope: "read",
    description: "Check Core health, schema version, and active modules.",
    inputSchema: object(),
  },
  {
    name: "audit_recent",
    scope: "admin",
    description: "Read recent safe audit events. limit is 1 to 500.",
    inputSchema: object({ limit: field("integer", { minimum: 1, maximum: 500 }) }),
  },
  { name: "study_decks", scope: "read", description: "List study decks.", inputSchema: object() },
  {
    name: "study_deck_create",
    scope: "study.write",
    description: "Create a study deck by name.",
    inputSchema: object({ name: field("string") }, ["name"]),
  },
  {
    name: "study_card_create",
    scope: "study.write",
    description:
      "Create a flashcard in an existing deck. There is a learning memory (study_find, study_memory): glance at it before teaching. By default a card the same as or very close to an existing one is not created; the existing one is returned with duplicate=true (dedupe=false to skip the check).",
    inputSchema: object(
      {
        deckId: field("string"),
        front: field("string"),
        back: field("string"),
        language: field("string"),
        cardType: field("string"),
        algorithm: field("string"),
        voice: { type: "object" },
        dedupe: field("boolean"),
      },
      ["deckId", "front", "back"],
    ),
  },
  {
    name: "study_snapshot",
    scope: "read",
    description: "Read due count, today's goal and streak for a study deck.",
    inputSchema: object({ deckId: field("string") }),
  },
  {
    name: "study_due",
    scope: "read",
    description: "List due study cards. now is Unix milliseconds; limit is 1 to 200.",
    inputSchema: object({
      deckId: field("string"),
      now: field("number"),
      limit: field("integer", { minimum: 1, maximum: 200 }),
    }),
  },
  {
    name: "study_deck_cards",
    scope: "read",
    description: "List cards in one deck with stable pagination and optional keyword search.",
    inputSchema: object(
      {
        deckId: field("string"),
        limit: field("integer", { minimum: 1, maximum: 200 }),
        cursor: field("string"),
        q: field("string"),
        includeFrozen: field("boolean"),
      },
      ["deckId"],
    ),
  },
  {
    name: "asset_list",
    scope: "read",
    description: "List safe user-owned display assets without file contents.",
    inputSchema: object({
      limit: field("integer", { minimum: 0, maximum: 200 }),
      mimeType: field("string"),
    }),
  },
  {
    name: "asset_upload",
    scope: "asset.write",
    description:
      "Upload a bounded PNG, JPEG, WebP, TTF, or OTF asset as base64; arbitrary paths and scripts are not accepted.",
    inputSchema: object(
      { name: field("string"), mimeType: field("string"), dataBase64: field("string") },
      ["dataBase64"],
    ),
  },
  {
    name: "asset_orphan_report",
    scope: "read",
    description:
      "Read-only orphan report: unreferenced assets, asset files without a database row, and dangling profile asset ids. Never deletes anything.",
    inputSchema: object(),
  },
  {
    name: "study_freeze",
    scope: "study.write",
    description: "Freeze a deck (pause it): its cards stop coming due, each keeps the time it had left, and study checks on a card bound to this deck stay quiet. eventKey is a stable idempotency key.",
    inputSchema: object({ deckId: field("string"), eventKey: field("string") }, ["deckId", "eventKey"]),
  },
  {
    name: "study_unfreeze",
    scope: "study.write",
    description: "Unfreeze a deck: each card comes due again after the time it had left when frozen.",
    inputSchema: object({ deckId: field("string"), eventKey: field("string") }, ["deckId", "eventKey"]),
  },
  {
    name: "study_review",
    scope: "study.write",
    description:
      "Score a card with FSRS. rating is 1 AGAIN, 2 HARD, 3 GOOD, or 4 EASY; eventKey is a stable idempotency key.",
    inputSchema: object(
      {
        cardId: field("string"),
        rating: field("integer", { enum: [1, 2, 3, 4] }),
        eventKey: field("string"),
      },
      ["cardId", "rating", "eventKey"],
    ),
  },
  {
    name: "study_history",
    scope: "read",
    description: "Read review history. limit is 1 to 500.",
    inputSchema: object({
      cardId: field("string"),
      limit: field("integer", { minimum: 1, maximum: 500 }),
    }),
  },
  {
    name: "study_freeze",
    scope: "study.write",
    description: "Freeze a deck and preserve remaining schedule intervals.",
    inputSchema: object({ deckId: field("string"), eventKey: field("string") }, [
      "deckId",
      "eventKey",
    ]),
  },
  {
    name: "study_unfreeze",
    scope: "study.write",
    description: "Unfreeze a deck and resume saved remaining intervals.",
    inputSchema: object({ deckId: field("string"), eventKey: field("string") }, [
      "deckId",
      "eventKey",
    ]),
  },
  {
    name: "study_card_update",
    scope: "study.write",
    description: "Edit card content without changing its FSRS schedule.",
    inputSchema: object(
      {
        cardId: field("string"),
        deckId: field("string"),
        front: field("string"),
        back: field("string"),
        language: field("string"),
        cardType: field("string"),
        voice: { type: "object" },
      },
      ["cardId"],
    ),
  },
  {
    name: "study_card_voice",
    scope: "study.write",
    description:
      "Bind, replace, or clear one study card voice. source is default, recording, tts, or mute; trigger is click or auto; recording requires audioAssetId from asset_list.",
    inputSchema: object(
      {
        cardId: field("string"),
        source: field("string"),
        trigger: field("string"),
        audioAssetId: field("string"),
        voice: { type: "object" },
      },
      ["cardId"],
    ),
  },
  {
    name: "study_card_copy",
    scope: "study.write",
    description: "Copy a card as a fresh card with a fresh FSRS schedule.",
    inputSchema: object({ cardId: field("string"), deckId: field("string") }, ["cardId"]),
  },
  {
    name: "study_card_archive",
    scope: "study.write",
    description: "Archive or restore a card without deleting its learning history.",
    inputSchema: object({ cardId: field("string"), archived: field("boolean") }, [
      "cardId",
      "archived",
    ]),
  },
  {
    name: "screen_card_put",
    scope: "content.write",
    description:
      "Put an HTML card on a GlintCore widget. The phone renders the HTML itself at the widget's real size. Reusing an id replaces that card (rev+1): html, files and pages are replaced as a whole, so send every page again (omitted pages are dropped); data stays. status ACTIVE means not archived; whether it shows now is decided by showFrom/showUntil. files maps relative paths used in the HTML (e.g. 'fonts/a.ttf', 'bg.png') to uploaded asset ids; pages maps extra html pages (e.g. 'edit.html', opened by data-edit) to their html text. Declare states with glint.states=[...]; mark tappable elements with data-action and optional data-goto. showFrom/showUntil are Unix ms; higher priority wins. silent=true: the phone does not chime when this version lands (surprises, routine updates). rules: default reminders that travel with the card, not with a widget slot, e.g. [{kind:'timer',time:'22:00',check:'study',toUser:true,text:'今天还没学习哦'},{kind:'change'}]; give each timer a stable key (e.g. key:'review') so a later version can change its time and keep the user's switch; each phone gets its own copy, new versions update it (removed ones are deleted) and the user's on/off is kept; omit rules to keep the current ones.",
    inputSchema: object(
      {
        id: field("string"),
        title: field("string"),
        html: field("string"),
        files: { type: "object" },
        pages: { type: "object" },
        silent: field("boolean"),
        rules: { type: "array", items: { type: "object" } },
        showFrom: field("number"),
        showUntil: field("number"),
        priority: field("integer", { minimum: -100, maximum: 100 }),
      },
      ["html"],
    ),
  },
  {
    name: "screen_card_list",
    scope: "read",
    description: "List screen cards (newest first).",
    inputSchema: object({
      includeArchived: field("boolean"),
      limit: field("integer", { minimum: 1, maximum: 200 }),
    }),
  },
  {
    name: "screen_card_get",
    scope: "read",
    description: "Get one screen card including its HTML and file map.",
    inputSchema: object({ id: field("string") }, ["id"]),
  },
  {
    name: "screen_card_archive",
    scope: "content.write",
    description: "Take a screen card off the widget (kept, not deleted).",
    inputSchema: object({ id: field("string") }, ["id"]),
  },
  {
    name: "screen_current",
    scope: "read",
    description: "What the widget should show right now, best first, and when that may change next. assignments and data times are for one phone: the given device, or the one that reported widgets last.",
    inputSchema: object({ device: field("string") }),
  },
  {
    name: "screen_events",
    scope: "read",
    description: "Recent taps reported by the widget (newest first).",
    inputSchema: object({
      cardId: field("string"),
      limit: field("integer", { minimum: 1, maximum: 500 }),
    }),
  },
  {
    name: "screen_widgets",
    scope: "read",
    description: "The widgets on the user's phone: number (slot), size in dp, who manages it (agent = you, user = only the user, shared = whoever changed last), which card and face each shows, what is assigned, and which cards the user dropped on each phone (hidden).",
    inputSchema: object(),
  },
  {
    name: "screen_widget_assign",
    scope: "content.write",
    description: "Show a card on one widget by its number. Widgets in mode agent follow this; shared ones follow it if it is newer than the user's own pick; user widgets ignore it. Empty cardId clears the assignment (back to the top card). confirmReplace and expectedShowing only matter on a shared widget where the user picked a different card themselves: then you must name the card they are looking at. Elsewhere they are ignored.",
    inputSchema: object({ slot: field("integer", { minimum: 1, maximum: 99 }), cardId: field("string"), device: field("string"), confirmReplace: field("boolean"), expectedShowing: field("string") }, ["slot"]),
  },
  {
    name: "screen_card_data_get",
    scope: "read",
    description: "Read a card's own data on the user's phone (e.g. their todo items or drawing). Newest phone if device is omitted.",
    inputSchema: object({ cardId: field("string"), device: field("string") }, ["cardId"]),
  },
  {
    name: "agent_inbox",
    scope: "read",
    description:
      "Your inbox from the phone: changes the user made to widgets or card contents, study checks, weekly mistakes, timed reminders. Nothing here wakes you; read it when you are about to reply to the user anyway. markRead=true marks what is returned as read. Filters (comma lists) let separate conversations split the mail: kinds (change, study, mistakes, remind, error), cards, slots, and notKinds/notCards/notSlots to leave those for another conversation.",
    inputSchema: object({
      all: field("boolean"), limit: field("integer"), markRead: field("boolean"),
      kinds: field("string"), cards: field("string"), slots: field("string"),
      notKinds: field("string"), notCards: field("string"), notSlots: field("string"),
    }),
  },
  {
    name: "screen_rules",
    scope: "read",
    description: "List the rules bound to the phone's widgets (change notes and daily timers), each with an on/off switch.",
    inputSchema: object({ device: field("string") }),
  },
  {
    name: "screen_rule_set",
    scope: "content.write",
    description:
      "Create or change a rule. Give slot to bind it to a widget, or leave slot out and give cardId to bind it to a card (it follows the card wherever it is shown). kind=change: tell you when the user changes that widget (one per slot, on by default). kind=timer: every day at time HH:MM (tz, default server's GLINT_TZ) run check none|study|mistakes; toUser shows a phone notification with text, toAgent puts a note in your inbox. check=study: whether the user studied today (text is the reminder if not). check=mistakes: this week's forgotten cards; with cardId also writes them into that card's data as mistakes. delete=true removes a timer.",
    inputSchema: object({
      id: field("string"), slot: field("integer"), kind: field("string"), time: field("string"), tz: field("string"),
      check: field("string"), text: field("string"), toUser: field("boolean"), toAgent: field("boolean"),
      cardId: field("string"), enabled: field("boolean"), device: field("string"), delete: field("boolean"),
    }),
  },
  {
    name: "study_find",
    scope: "read",
    description: "Learning memory: find existing cards the same as or close to this text (front or back), so you don't teach the same thing twice. Check before writing new cards.",
    inputSchema: object({ text: field("string"), deckId: field("string"), limit: field("integer") }, ["text"]),
  },
  {
    name: "study_memory",
    scope: "read",
    description:
      "Learning record, read in small pieces. Without deckId: just the decks (cards, due today, last studied, frozen). With deckId (id or name) pick one view: recent = last cards studied, each once (limit, default 20); mistakes = cards forgotten most in the last days (default 7, limit 10), each with its accuracy over the last recentDays (default 3) to show if it has been learned since; schedule = cards due per day for the next days (default 7) plus overdue. Ask only for what you need.",
    inputSchema: object({
      deckId: field("string"),
      view: field("string", { enum: ["recent", "mistakes", "schedule"] }),
      days: field("integer"),
      limit: field("integer"),
      recentDays: field("integer"),
    }),
  },
  {
    name: "screen_card_data_set",
    scope: "content.write",
    description: "Write a card's data object. First read screen_card_data_get, then pass its version as expectedVersion. A conflict rejects the write; read again and preserve the user's edits. by (optional, letters/digits/-) labels who wrote it in the history when several agents share one key.",
    inputSchema: object({ cardId: field("string"), data: field("object"), device: field("string"), expectedVersion: field("integer", { minimum: 0 }), by: field("string") }, ["cardId", "data", "expectedVersion"]),
  },
  {
    name: "screen_pair_code",
    scope: "admin",
    description:
      "Create a 6-digit single-use pairing code (valid 10 minutes) that the GlintCore app trades for a read-only token.",
    inputSchema: object(),
  },
];
tools.push(
  { name: "screen_card_history", scope: "read", description: "Read recent card data versions, full snapshots, authors and changes; does not mark inbox messages read.", inputSchema: object({ cardId: field("string"), device: field("string"), limit: field("integer", { minimum: 1, maximum: 100 }) }, ["cardId"]) },
  { name: "screen_card_delete", scope: "content.write", description: "Permanently delete an archived, unassigned screen card. User data and data history are retained.", inputSchema: object({ id: field("string"), confirm: field("boolean") }, ["id", "confirm"]) },
  { name: "advanced", scope: "read", description: "Advanced tools. With no arguments: what your key may do, and each tool's name, scope and one line. describe: a tool name, to get its full description and schema. tool and arguments: invoke that tool under your existing permissions.", inputSchema: object({ tool: field("string"), arguments: field("object"), describe: field("string") }) },
);
// 学习是可选的扩展：没开（GLINT_DLC=study）就不出现学习的工具
if (!app.dlc.has("study")) for (let i = tools.length - 1; i >= 0; i--) if (tools[i].name.startsWith("study_")) tools.splice(i, 1);
/** 手机配对拿到的身份（screen-…）只能碰自己那台手机的卡片数据，HTTP 和 MCP 都走这里；别的身份照它要的设备。 */
function deviceScope(actor, requested) {
  return actor?.name?.startsWith("screen-") ? actor.name : (requested || null);
}

const starterNames = ["screen_card_put", "screen_widgets", "screen_widget_assign", "agent_inbox", "screen_card_data_get", "screen_card_data_set", "screen_card_history", "advanced"];
const toolDescription = ({ name, description, inputSchema, outputSchema, scope }) => ({ name, description, inputSchema, requiredScope: scope, ...(outputSchema ? { outputSchema } : {}) });
/**
 * 只管几号的钥匙（陌生 AI 试写用）：读照常；写只给放卡、改卡片数据、指定小组件三样，
 * 而且只能新建卡或改自己建的卡、只能指定到允许的那几号；它放的卡排最低优先级、不带提醒，
 * 这样不会被别的小组件自己挑去显示，也碰不到用户的卡和数据。
 */
const LIMITED_WRITES = new Set(["screen_card_put", "screen_card_data_set", "screen_widget_assign", "screen_card_archive", "screen_card_delete"]);
function guardLimited(name, args, actor) {
  if (!actor?.slots) return args;
  // 信箱是大家共用的：只管几号的钥匙能看，不能标已读，免得别的会话漏看
  if (name === "agent_inbox" && args.markRead) throw Object.assign(new Error("this key may read the inbox but not mark it read; use markRead:false"), { status: 403 });
  const entry = tools.find((t) => t.name === name);
  if (!entry || entry.scope === "read") return args;
  if (!LIMITED_WRITES.has(name)) throw Object.assign(new Error("this key may only put, archive and delete its own cards, edit their data and assign widgets " + actor.slots.join(",")), { status: 403 });
  const own = (cardId) => {
    const c = app.db.prepare("SELECT created_by FROM screen_cards WHERE id=?").get(String(cardId));
    return c ? c.created_by === actor.name : null;
  };
  if (name === "screen_widget_assign") {
    if (!actor.slots.includes(Number(args.slot))) throw Object.assign(new Error("this key may only assign widgets " + actor.slots.join(",")), { status: 403 });
    return args;
  }
  if (name === "screen_card_put") {
    if (own(args.id) === false) throw Object.assign(new Error("this key may only change cards it created"), { status: 403 });
    if (args.rules !== undefined) throw Object.assign(new Error("this key may not set reminders"), { status: 403 });
    return { ...args, priority: -1000 };
  }
  // 自己放的卡自己能收
  if (name === "screen_card_archive" || name === "screen_card_delete") {
    if (own(args.id) !== true) throw Object.assign(new Error("this key may only archive or delete cards it created"), { status: 403 });
    return args;
  }
  if (own(args.cardId) !== true) throw Object.assign(new Error("this key may only edit data of cards it created"), { status: 403 });
  return args;
}

function mcpCall(name, args, actor) {
  args = guardLimited(name, args, actor);
  switch (name) {
    case "advanced": {
      // 查询式：先只给名字和一句话，要哪个再 describe（以前一次吐 59 个完整 schema，两万多字）
      if (args.describe) {
        const d = tools.find((t) => t.name === args.describe && t.name !== "advanced");
        if (!d) throw new Error("unknown advanced tool");
        return toolDescription(d);
      }
      if (!args.tool)
        return {
          you: { name: actor.name, scopes: actor.scopes, ...(actor.slots ? { slots: actor.slots, note: "this key may only put, archive and delete its own cards, edit their data and assign the widgets in slots" } : {}) },
          tools: tools.filter((t) => !starterNames.includes(t.name)).map((t) => ({ name: t.name, scope: t.scope, summary: t.description.split(/(?<=\.)\s/)[0].slice(0, 120) })),
          next: "advanced {describe: name} for a tool's schema; advanced {tool, arguments} to call it",
        };
      const entry = tools.find(t => t.name === args.tool && t.name !== "advanced");
      if (!entry) throw new Error("unknown advanced tool");
      if (!actor.scopes.includes("admin") && entry.scope !== "read" && !actor.scopes.includes(entry.scope)) throw new Error("insufficient permission: requires " + entry.scope);
      const bad = validateArgs(entry.inputSchema, args.arguments || {});
      if (bad) throw new Error(bad);
      return mcpCall(entry.name, args.arguments || {}, actor);
    }
    case "screen_card_history": return app.screenCardHistory({ ...args, device: deviceScope(actor, args.device) });
    case "screen_card_delete":
      if (args.confirm !== true) throw new Error("confirm=true is required for deletion");
      return app.deleteScreenCard(args.id, actor.name);
    case "core_health":
      return app.health();
    case "audit_recent":
      return app.auditHistory(args.limit);
    case "study_decks":
      return app.listDecks();
    case "study_deck_create":
      return app.createDeck(args.name, actor.name);
    case "study_card_create": {
      if (args.dedupe !== false) {
        const same = app.studyFind({ text: args.front, deckId: args.deckId, limit: 1 })[0];
        if (same && same.score >= 0.85) return { ...app.card(same.id), duplicate: true, score: same.score };
      }
      return app.createCard(args, actor.name);
    }
    case "agent_inbox":
      if (actor.name.startsWith("screen-")) throw new Error("agent credential required; screen device credentials cannot read the inbox");
      // 标已读会改状态，跟 HTTP 一样要写权限
      if (args.markRead && !actor.scopes.includes("admin") && !actor.scopes.includes("content.write"))
        throw Object.assign(new Error("markRead needs content.write; read with markRead:false"), { status: 403 });
      return { items: app.agentInbox({ ...args, unread: !args.all, markRead: !!args.markRead }) };
    case "screen_rules":
      return { rules: app.listScreenRules(args.device || null) };
    case "screen_rule_set":
      if (args.delete) return app.deleteScreenRule({ device: args.device || app.listScreenRules().find((r) => r.id === args.id)?.device, id: args.id }, actor.name);
      return app.setScreenRule(args, actor.name);
    case "study_find":
      return { matches: app.studyFind(args) };
    case "study_memory":
      return app.studyMemory(args);
    case "study_snapshot":
      return app.snapshot(args.deckId || null);
    case "study_due":
      return app.dueCards(args);
    case "study_deck_cards":
      return app.deckCards(args.deckId, args);
    case "asset_list":
      return app.listAssets(args.limit, { mimeType: args.mimeType });
    case "asset_upload":
      return app.uploadAsset(args, actor.name);
    case "asset_orphan_report":
      return app.assetOrphanReport();
    case "study_freeze":
      return app.freezeDeck(args.deckId, actor.name, args.eventKey);
    case "study_unfreeze":
      return app.unfreezeDeck(args.deckId, actor.name, args.eventKey);
    case "study_review":
      return app.review(args.cardId, args.rating, actor.name, args.eventKey);
    case "study_history":
      return app.history(args.cardId, args.limit);
    case "study_freeze":
      return app.freezeDeck(args.deckId, actor.name, args.eventKey);
    case "study_unfreeze":
      return app.unfreezeDeck(args.deckId, actor.name, args.eventKey);
    case "study_card_update":
      return app.updateCard(args.cardId, args, actor.name);
    case "study_card_voice":
      return app.setCardVoice(
        args.cardId,
        args.voice || {
          source: args.source,
          trigger: args.trigger,
          audioAssetId: args.audioAssetId || null,
        },
        actor.name,
      );
    case "study_card_copy":
      return app.copyCard(args.cardId, args, actor.name);
    case "study_card_archive":
      return app.archiveCard(args.cardId, args.archived, actor.name);
    case "screen_card_put": {
      const card = app.putScreenCard(args, actor.name);
      // 受限钥匙的卡优先级固定 -1000，只在指定给它的小组件上出现；告诉调用方，别以为传的优先级生效了
      return actor?.slots ? { ...card, priorityClamped: true, note: "cards from this key always get priority -1000: they only show on the widgets it assigns" } : card;
    }
    case "screen_card_list":
      return app.listScreenCards(args);
    case "screen_card_get":
      return app.getScreenCard(args.id, true);
    case "screen_card_archive":
      return app.archiveScreenCard(args.id, actor.name);
    case "screen_current":
      // 不指定手机就看最近报过小组件的那台，跟 screen_widgets、screen_widget_assign 一致（以前 assignments 永远是空的）
      return app.currentScreenCards(deviceScope(actor, args.device) ?? app.db.prepare("SELECT device FROM screen_widgets ORDER BY seen_at DESC LIMIT 1").get()?.device ?? null);
    case "screen_events":
      return app.screenCardEvents(args);
    case "screen_widgets":
      return { widgets: app.listScreenWidgets(), hidden: app.hiddenScreenCards() };
    case "screen_widget_assign":
      return app.assignScreenWidget(args, actor.name);
    case "screen_card_data_get":
      return app.getScreenCardData(args.cardId, deviceScope(actor, args.device));
    case "screen_card_data_set": {
      // 同一把钥匙好几个窗口在用：历史里记成「钥匙名/标签」，分得清是哪个
      if (args.by != null && !/^[a-z0-9-]{1,24}$/i.test(String(args.by))) throw new Error("by must be 1-24 letters, digits or -");
      const { by, ...rest } = args;
      return app.putScreenCardData({ ...rest, device: deviceScope(actor, args.device) }, by ? `${actor.name}/${by}` : actor.name);
    }
    case "screen_pair_code":
      return app.createScreenPairCode(actor.name);
    default:
      throw new Error("unknown MCP tool");
  }
}
function rpcError(res, id, code, message) {
  return send(res, 200, { jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}
function validateArgs(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args))
    return "arguments must be an object";
  for (const key of schema.required || [])
    if (args[key] === undefined) return "missing required argument: " + key;
  for (const [key, rule] of Object.entries(schema.properties || {})) {
    if (args[key] === undefined) continue;
    const v = args[key],
      actual = Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
    if (
      rule.type === "integer" &&
      (!Number.isInteger(v) ||
        (rule.minimum != null && v < rule.minimum) ||
        (rule.maximum != null && v > rule.maximum))
    )
      return "invalid argument: " + key;
    if (rule.type === "number" && (actual !== "number" || !Number.isFinite(v)))
      return "invalid argument: " + key;
    if (rule.type === "string" && actual !== "string") return "invalid argument: " + key;
    if (rule.type === "boolean" && actual !== "boolean") return "invalid argument: " + key;
    if (rule.type === "object" && actual !== "object") return "invalid argument: " + key + " must be an object";
    if (rule.type === "array" && actual !== "array") return "invalid argument: " + key + " must be an array";
    if (rule.enum && !rule.enum.includes(v)) return "invalid enum value: " + key;
  }
  if (schema.additionalProperties === false)
    for (const k of Object.keys(args)) if (!schema.properties[k]) return "unknown argument: " + k;
  return null;
}
// GlintCore: HTML cards rendered on the phone. Returns true when it answered the request.
async function screenRoute(req, res, url) {
  const p = url.pathname,
    m = req.method,
    done = (...args) => (send(...args), true);
  if (p === "/api/screen/pair" && m === "POST") {
    const body = await parseBody(req);
    return done(res, 201, app.redeemScreenPairCode(body));
  }
  if (p === "/api/screen/pair-codes" && m === "POST") {
    const actor = auth(req, "admin");
    return done(res, 201, app.createScreenPairCode(actor.name));
  }
  if (p === "/api/screen/current" && m === "GET") {
    const actor = auth(req);
    return done(res, 200, app.currentScreenCards(actor.name));
  }
  if (p === "/api/screen/widgets" && m === "POST") {
    // 只有手机报自己的小组件；别的钥匙要管理员
    const actor = auth(req);
    if (!actor.name.startsWith("screen-")) auth(req, "admin");
    return done(res, 200, app.reportScreenWidgets(actor.name, await parseBody(req)));
  }
  if (p === "/api/screen/data" && m === "POST") {
    const actor = auth(req);
    // a phone writes its own data; agents with content.write may name a device
    const body = await parseBody(req);
    const own = actor.name.startsWith("screen-");
    if (!own) auth(req, "content.write");
    return done(res, 200, app.putScreenCardData({ ...body, device: deviceScope(actor, body.device) }, actor.name));
  }
  if (p.startsWith("/api/screen/data/") && m === "GET") {
    const actor = auth(req);
    const id = decodeURIComponent(p.slice("/api/screen/data/".length));
    return done(res, 200, app.getScreenCardData(id, deviceScope(actor, url.searchParams.get("device"))));
  }
  if (p === "/api/agent/inbox" && m === "GET") {
    const actor = auth(req);
    if (actor.name.startsWith("screen-")) throw Object.assign(new Error("agent credential required; screen device credentials cannot read the inbox"), { status: 403 });
    const q = (k) => url.searchParams.get(k) ?? undefined;
    return done(res, 200, {
      items: app.agentInbox({
        unread: q("all") !== "1", limit: q("limit"),
        kinds: q("kind"), cards: q("card"), slots: q("slot"), notKinds: q("notKind"), notCards: q("notCard"), notSlots: q("notSlot"),
      }),
    });
  }
  if (p === "/api/agent/inbox/read" && m === "POST") {
    auth(req, "content.write");
    return done(res, 200, app.markAgentInboxRead(await parseBody(req)));
  }
  if (p === "/api/screen/rules" && m === "GET") {
    const actor = auth(req);
    const own = actor.name.startsWith("screen-");
    return done(res, 200, { rules: app.listScreenRules(own ? actor.name : url.searchParams.get("device")) });
  }
  if (p === "/api/screen/rules" && m === "POST") {
    const actor = auth(req, "content.write");
    return done(res, 200, app.setScreenRule(await parseBody(req), actor.name));
  }
  if (p === "/api/screen/rules/toggle" && m === "POST") {
    // a phone may switch its own rules on and off
    const actor = auth(req);
    const body = await parseBody(req);
    const own = actor.name.startsWith("screen-");
    if (!own) auth(req, "content.write");
    return done(res, 200, app.toggleScreenRule({ ...body, device: own ? actor.name : body.device }, actor.name));
  }
  if (p === "/api/screen/reminders/ack" && m === "POST") {
    const actor = auth(req);
    if (!actor.name.startsWith("screen-")) auth(req, "content.write");
    return done(res, 200, app.ackReminders(actor.name, (await parseBody(req)).ids));
  }
  if (p === "/api/screen/widgets" && m === "GET") {
    auth(req);
    return done(res, 200, { widgets: app.listScreenWidgets(), hidden: app.hiddenScreenCards() });
  }
  if (p === "/api/screen/widgets/assign" && m === "POST") {
    const actor = auth(req, "content.write");
    return done(res, 200, app.assignScreenWidget(await parseBody(req), actor.name));
  }
  if (p === "/api/screen/events" && m === "POST") {
    const actor = auth(req);
    if (!actor.name.startsWith("screen-")) auth(req, "content.write");
    return done(res, 200, app.recordScreenEvents(await parseBody(req)));
  }
  if (p === "/api/screen/events" && m === "GET") {
    auth(req);
    return done(res, 200, app.screenCardEvents({ cardId: url.searchParams.get("cardId") || undefined, limit: url.searchParams.get("limit") }));
  }
  if (p === "/api/screen/cards" && m === "GET") {
    auth(req);
    return done(res, 200, app.listScreenCards({ includeArchived: url.searchParams.get("all") === "1" }));
  }
  if (p === "/api/screen/cards" && m === "POST") {
    const actor = auth(req, "content.write");
    return done(res, 201, app.putScreenCard(await parseBody(req), actor.name));
  }
  if (p.startsWith("/api/screen/cards/")) {
    const parts = p.slice("/api/screen/cards/".length).split("/").map(decodeURIComponent),
      id = parts[0];
    if (parts.length === 1 && m === "GET") {
      auth(req);
      return done(res, 200, app.getScreenCard(id, true));
    }
    if (parts.length === 2 && parts[1] === "archive" && m === "POST") {
      const actor = auth(req, "content.write");
      return done(res, 200, app.archiveScreenCard(id, actor.name));
    }
    if (parts.length >= 3 && parts[1] === "files" && m === "GET") {
      auth(req);
      const f = app.screenCardFile(id, parts.slice(2).join("/"));
      res.writeHead(200, {
        "content-type": f.mimeType,
        "cache-control": "no-store",
        "x-glint-card-rev": String(f.rev),
      });
      res.end(f.data);
      return true;
    }
  }
  return false;
}
async function handle(req, res) {
  if (!rateLimit(req)) return send(res, 429, { error: "rate limit exceeded" });
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname.length > 1 && url.pathname.endsWith("/"))
    url.pathname = url.pathname.slice(0, -1);
  // 带密钥的链接：/mcp/k/<钥匙>，给不能设请求头的客户端（网页版、手机 app 的连接器）。
  // 只收有限权限的钥匙；管理员钥匙放进链接太危险，直接拒绝。链接本身就是密码，别分享，也别让反向代理把路径记进日志。
  const link = /^\/mcp\/k\/([A-Za-z0-9_-]{20,128})$/.exec(url.pathname);
  if (link) {
    if (req.headers.authorization) return send(res, 400, { error: "use either the link key or an Authorization header, not both" });
    let who;
    try {
      who = app.authorize(link[1], "read");
    } catch {
      return send(res, 401, { error: "invalid credentials" });
    }
    if (who.scopes.includes("admin"))
      return send(res, 403, { error: "admin keys cannot be used in a link; create a limited key (read, content.write) for this client" });
    req.headers.authorization = "Bearer " + link[1];
    url.pathname = "/mcp";
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "same-origin",
      "access-control-allow-headers": "authorization,content-type",
    });
    return res.end();
  }
  try {
    if (url.pathname === "/api/health" && req.method === "GET") return send(res, 200, app.health());
    if (url.pathname === "/api/auth/bootstrap" && req.method === "POST") {
      const result = app.bootstrapOwner();
      return result
        ? send(res, 201, { name: result.name, token: result.token, scopes: result.scopes })
        : send(res, 409, { error: "owner already initialized" });
    }
    if (url.pathname === "/mcp" && req.method === "POST") {
      const actor = auth(req, "read"),
        body = await parseBody(req);
      // 手机配对拿到的身份只用来同步自己的卡，不给进 MCP（读信箱、读别的手机都在这扇门后面）
      if (actor.name.startsWith("screen-")) return send(res, 403, { error: "phone credentials cannot use MCP" });
      if (body.jsonrpc !== "2.0" || typeof body.method !== "string")
        return rpcError(res, body.id, -32600, "invalid request");
      if (body.method === "initialize")
        return send(res, 200, {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion: "2025-03-26",
            serverInfo: { name: "glint-core", version: "0.4.0" },
            capabilities: { tools: { listChanged: false } },
          },
        });
      if (body.method === "notifications/initialized") {
        res.writeHead(202);
        return res.end();
      }
      if (body.method === "tools/list")
        return send(res, 200, {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: (process.env.GLINT_MCP_TOOLSET === "all" ? tools : starterNames.map(name => tools.find(t => t.name === name))).map(({ name, description, inputSchema, outputSchema }) => ({
              name,
              description,
              inputSchema,
              ...(outputSchema ? { outputSchema } : {}),
            })),
          },
        });
      if (body.method === "tools/call") {
        const entry = tools.find((x) => x.name === body.params?.name);
        if (!entry) return rpcError(res, body.id, -32602, "unknown tool");
        const args = body.params?.arguments || {};
        // Compatibility with clients that used to stringify the untyped data argument.
        if (entry.name === "screen_card_data_set" && typeof args.data === "string") {
          try { args.data = JSON.parse(args.data); } catch { return rpcError(res, body.id, -32602, "data must be an object; invalid JSON string"); }
        }
        const bad = validateArgs(entry.inputSchema, args);
        if (bad) return rpcError(res, body.id, -32602, bad);
        try {
          app.authorize(tokenOf(req), entry.scope);
          const value = mcpCall(entry.name, body.params.arguments || {}, actor),
            structuredContent = Array.isArray(value)
              ? { items: value }
              : value && typeof value === "object"
                ? value
                : { value };
          return send(res, 200, {
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: value == null ? "not found" : JSON.stringify(value) ?? "not found" }], structuredContent: value === undefined ? { value: null } : structuredContent },
          });
        } catch (error) {
          return send(res, 200, {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              isError: true,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ error: String(error.message || "tool call failed") }),
                },
              ],
              structuredContent: { error: String(error.message || "tool call failed") },
            },
          });
        }
      }
      return rpcError(res, body.id, -32601, "method not found");
    }
    if (!url.pathname.startsWith("/api/")) return send(res, 404, { error: "not found" });
    if (!app.dlc.has("study") && /^\/api\/(decks|study|import\/cards\.csv)(\/|$)/.test(url.pathname)) return send(res, 404, { error: "not found (study is an optional DLC: start the server with GLINT_DLC=study)" });
    // 信箱的两个地址也写在 screenRoute 里（issue #8 第 2 条：原来只转 /api/screen/，信箱一直 404）
    if (url.pathname.startsWith("/api/screen/") || url.pathname.startsWith("/api/agent/")) {
      if (await screenRoute(req, res, url)) return;
    }
    if (await musicRoute(req, res, url, { app, auth, send, parseBody })) return;
    if (url.pathname === "/api/credentials" && req.method === "POST") {
      const actor = auth(req, "admin"),
        body = await parseBody(req);
      return send(res, 201, app.createCredential(body.name, body.scopes, actor.name, { slots: body.slots ?? null }));
    }
    if (url.pathname.startsWith("/api/credentials/") && req.method === "DELETE") {
      const actor = auth(req, "admin");
      app.revokeCredential(routeId(url, "/api/credentials/"), actor.name);
      return send(res, 204, {});
    }
    if (url.pathname === "/api/decks" && req.method === "GET") {
      auth(req);
      return send(res, 200, app.listDecks());
    }
    if (url.pathname === "/api/decks" && req.method === "POST") {
      const actor = auth(req, "study.write"),
        body = await parseBody(req);
      return send(res, 201, app.createDeck(body.name, actor.name));
    }
    if (
      url.pathname.startsWith("/api/study/cards/") &&
      url.pathname.endsWith("/voice") &&
      req.method === "PUT"
    ) {
      const actor = auth(req, "study.write"),
        id = routeId(url, "/api/study/cards/"),
        body = await parseBody(req);
      return send(res, 200, app.setCardVoice(id, body.voice || body, actor.name));
    }
    if (url.pathname.startsWith("/api/study/cards/") && req.method === "PATCH") {
      const actor = auth(req, "study.write"),
        id = routeId(url, "/api/study/cards/"),
        body = await parseBody(req);
      return send(res, 200, app.updateCard(id, body, actor.name));
    }
    if (
      url.pathname.startsWith("/api/study/cards/") &&
      url.pathname.endsWith("/copy") &&
      req.method === "POST"
    ) {
      const actor = auth(req, "study.write"),
        id = routeId(url, "/api/study/cards/"),
        body = await parseBody(req);
      return send(res, 201, app.copyCard(id, body, actor.name));
    }
    if (
      url.pathname.startsWith("/api/study/cards/") &&
      url.pathname.endsWith("/archive") &&
      req.method === "POST"
    ) {
      const actor = auth(req, "study.write"),
        id = routeId(url, "/api/study/cards/"),
        body = await parseBody(req);
      return send(res, 200, app.archiveCard(id, body.archived !== false, actor.name));
    }
    if (
      url.pathname.startsWith("/api/decks/") &&
      url.pathname.endsWith("/cards") &&
      req.method === "GET"
    ) {
      auth(req);
      const id = routeId(url, "/api/decks/");
      return send(
        res,
        200,
        app.deckCards(id, {
          limit: Number(url.searchParams.get("limit") || 50),
          cursor: url.searchParams.get("cursor") || 0,
          q: url.searchParams.get("q") || "",
          includeFrozen: url.searchParams.get("includeFrozen") !== "false",
          includeArchived: url.searchParams.get("includeArchived") !== "false",
        }),
      );
    }
    if (url.pathname === "/api/study/cards" && req.method === "POST") {
      const actor = auth(req, "study.write"),
        body = await parseBody(req);
      return send(res, 201, app.createCard(body, actor.name));
    }
    if (url.pathname === "/api/assets/orphan-report" && req.method === "GET") {
      auth(req);
      return send(res, 200, app.assetOrphanReport());
    }
    if (url.pathname === "/api/assets" && req.method === "GET") {
      auth(req);
      return send(
        res,
        200,
        app.listAssets(Number(url.searchParams.get("limit") || 100), {
          mimeType: url.searchParams.get("mimeType") || "",
        }),
      );
    }
    if (url.pathname === "/api/assets" && req.method === "POST") {
      const actor = auth(req, "asset.write"),
        body = await parseBody(req);
      return send(res, 201, app.uploadAsset(body, actor));
    }
    if (
      url.pathname.startsWith("/api/assets/") &&
      url.pathname.endsWith("/file") &&
      req.method === "GET"
    ) {
      auth(req);
      const id = routeId(url, "/api/assets/");
      const x = app.readAsset(id);
      res.writeHead(200, {
        "content-type": x.asset.mimeType,
        "cache-control": "private, max-age=3600",
      });
      return res.end(x.data);
    }
    if (url.pathname.startsWith("/api/assets/") && req.method === "GET") {
      auth(req);
      return send(res, 200, app.getAsset(routeId(url, "/api/assets/")));
    }
    if (url.pathname.startsWith("/api/assets/") && req.method === "DELETE") {
      const actor = auth(req, "asset.write");
      return send(res, 200, app.deleteAsset(routeId(url, "/api/assets/"), actor));
    }
    if (url.pathname === "/api/study/due" && req.method === "GET") {
      auth(req);
      return send(
        res,
        200,
        app.dueCards({
          deckId: url.searchParams.get("deckId") || null,
          limit: Number(url.searchParams.get("limit") || 50),
        }),
      );
    }
    if (url.pathname === "/api/study/snapshot" && req.method === "GET") {
      auth(req);
      return send(res, 200, app.snapshot(url.searchParams.get("deckId") || null));
    }
    if (url.pathname === "/api/study/review" && req.method === "POST") {
      const actor = auth(req, "study.write"),
        body = await parseBody(req);
      return send(res, 200, app.review(body.cardId, body.rating, actor.name, body.eventKey));
    }
    if (url.pathname === "/api/study/history" && req.method === "GET") {
      auth(req);
      return send(
        res,
        200,
        app.history(
          url.searchParams.get("cardId") || null,
          Number(url.searchParams.get("limit") || 100),
        ),
      );
    }
    if (url.pathname === "/api/study/goal" && req.method === "POST") {
      const actor = auth(req, "study.write"),
        body = await parseBody(req);
      return send(res, 200, app.setGoal(body.target, body.date, actor.name));
    }
    if (url.pathname === "/api/import/cards.csv" && req.method === "POST") {
      const actor = auth(req, "study.write"),
        body = await parseBody(req);
      return send(res, 200, app.importCardsCsv(body.csv, body.deckId, actor.name));
    }
    if (
      url.pathname.startsWith("/api/study/decks/") &&
      url.pathname.endsWith("/freeze") &&
      req.method === "GET"
    ) {
      auth(req);
      return send(res, 200, app.deckFreeze(routeId(url, "/api/study/decks/")));
    }
    if (
      url.pathname.startsWith("/api/study/decks/") &&
      url.pathname.endsWith("/freeze") &&
      req.method === "POST"
    ) {
      const actor = auth(req, "study.write"),
        id = routeId(url, "/api/study/decks/"),
        body = await parseBody(req);
      return send(res, 200, app.freezeDeck(id, actor.name, body.eventKey));
    }
    if (
      url.pathname.startsWith("/api/study/decks/") &&
      url.pathname.endsWith("/unfreeze") &&
      req.method === "POST"
    ) {
      const actor = auth(req, "study.write"),
        id = routeId(url, "/api/study/decks/"),
        body = await parseBody(req);
      return send(res, 200, app.unfreezeDeck(id, actor.name, body.eventKey));
    }
    if (url.pathname === "/api/audit" && req.method === "GET") {
      auth(req, "admin");
      return send(res, 200, app.auditHistory(Number(url.searchParams.get("limit") || 100)));
    }
    return send(res, 404, { error: "not found" });
  } catch (error) {
    const message = String(error.message || "request failed"),
      status =
        error.status ||
        (/authentication|required credentials|invalid credentials/.test(message)
          ? 401
          : /permission/.test(message)
            ? 403
            : /not found/.test(message)
              ? 404
              : /too large/.test(message)
                ? 413
                : 400);
    return send(res, status, {
      error: message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.fields ? { fields: error.fields } : {}),
      ...(error.currentRevision != null ? { currentRevision: error.currentRevision } : {}),
    });
  }
}
const server = createServer(handle);
// 到点的提醒：每分钟看一次（手机来取卡时也会先看一次）
setInterval(() => {
  try {
    app.tickScreenRules();
  } catch (e) {
    console.error("screen rules tick failed", e);
  }
}, 60_000).unref();
server.listen(port, host, () =>
  console.error("Glint Core listening on http://" + host + ":" + port),
);
const stop = () =>
  server.close(() => {
    app.close();
    process.exit(0);
  });
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
export { app, server, tools };
