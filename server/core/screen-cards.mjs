// Screen cards: self-contained HTML cards that the GlintCore phone app
// renders itself (offscreen WebView) at the widget's real size.
// Core only stores cards, hands them out, and collects tap events.
// Tables are created idempotently here so the main schema version is untouched.
import { createHash, randomInt, randomUUID } from "node:crypto";
import { ensureScreenDataTables, screenDataMethods } from "./screen-data.mjs";

const MAX_HTML_BYTES = 512 * 1024;
const MAX_FILES = 24;
const PAIR_TTL_MS = 10 * 60 * 1000;
const PAIR_MAX_FAILS = 5;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PATH_RE = /^[A-Za-z0-9_-][A-Za-z0-9._/-]{0,159}$/;

const fail = (message, status = 400) => {
  const e = new Error(message);
  e.status = status;
  return e;
};
const readJson = (text, fallback) => {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};
const optTime = (v, name) => {
  if (v === undefined || v === null) return null;
  if (!Number.isFinite(v) || v < 0) throw fail("invalid " + name);
  return Math.floor(v);
};

/** Who decides what a widget shows. Old phone builds sent auto/pinned. */
const WIDGET_MODES = { agent: "agent", user: "user", shared: "shared", auto: "agent", pinned: "user" };

export function ensureScreenCardTables(db) {
  db.exec(
    [
      "CREATE TABLE IF NOT EXISTS screen_cards(id TEXT PRIMARY KEY,title TEXT NOT NULL DEFAULT '',rev INTEGER NOT NULL,html TEXT NOT NULL,files_json TEXT NOT NULL DEFAULT '{}',show_from INTEGER,show_until INTEGER,priority INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ARCHIVED')),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,created_by TEXT NOT NULL)",
      "CREATE INDEX IF NOT EXISTS screen_cards_idx ON screen_cards(status,show_from,show_until)",
      "CREATE TABLE IF NOT EXISTS screen_card_events(event_id TEXT PRIMARY KEY,event_key TEXT NOT NULL UNIQUE,card_id TEXT NOT NULL,rev INTEGER,action TEXT NOT NULL,state TEXT,device TEXT,at INTEGER NOT NULL,received_at INTEGER NOT NULL)",
      "CREATE INDEX IF NOT EXISTS screen_card_events_idx ON screen_card_events(card_id,at)",
      "CREATE TABLE IF NOT EXISTS screen_widgets(device TEXT NOT NULL,slot INTEGER NOT NULL,w INTEGER,h INTEGER,mode TEXT NOT NULL,card_id TEXT,state TEXT,seen_at INTEGER NOT NULL,PRIMARY KEY(device,slot))",
      "CREATE TABLE IF NOT EXISTS screen_card_data(device TEXT NOT NULL,card_id TEXT NOT NULL,data_json TEXT NOT NULL,updated_at INTEGER NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(device,card_id))",
      "CREATE TABLE IF NOT EXISTS screen_devices(device TEXT PRIMARY KEY,hidden_json TEXT NOT NULL DEFAULT '[]',seen_at INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS screen_widget_assign(device TEXT NOT NULL,slot INTEGER NOT NULL,card_id TEXT NOT NULL,updated_at INTEGER NOT NULL,updated_by TEXT NOT NULL,PRIMARY KEY(device,slot))",
      "CREATE TABLE IF NOT EXISTS screen_pair_codes(code_hash TEXT PRIMARY KEY,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,used_at INTEGER,fails INTEGER NOT NULL DEFAULT 0,created_by TEXT NOT NULL)",
    ].join(";"),
  );
  // 卡片附带的其他网页（比如编辑页 edit.html），资源库不收网页，就存在卡片行里
  if (!db.prepare("PRAGMA table_info(screen_cards)").all().some((c) => c.name === "pages_json"))
    db.exec("ALTER TABLE screen_cards ADD COLUMN pages_json TEXT NOT NULL DEFAULT '{}'");
  // silent：这一版换上桌面时手机不叮（惊喜、例行的自动更新）
  if (!db.prepare("PRAGMA table_info(screen_cards)").all().some((c) => c.name === "silent"))
    db.exec("ALTER TABLE screen_cards ADD COLUMN silent INTEGER NOT NULL DEFAULT 0");
  // rules_json：卡片自带的默认提醒（跟着卡走，不跟小组件编号），每台手机第一次见到时生成一份，之后用户的开关不被覆盖
  if (!db.prepare("PRAGMA table_info(screen_cards)").all().some((c) => c.name === "rules_json"))
    db.exec("ALTER TABLE screen_cards ADD COLUMN rules_json TEXT NOT NULL DEFAULT '[]'");
  // slots_json：钥匙只能管哪几号小组件（null＝不限）。给陌生 AI 试写用
  if (!db.prepare("PRAGMA table_info(credentials)").all().some((c) => c.name === "slots_json"))
    db.exec("ALTER TABLE credentials ADD COLUMN slots_json TEXT");
  ensureScreenDataTables(db);
  // Add a real owner kind for card packages, preserving all existing reference rows.
  if (!db.prepare("SELECT sql FROM sqlite_master WHERE name='asset_references'").get().sql.includes("'screen_card'")) {
    db.exec("BEGIN IMMEDIATE; ALTER TABLE asset_references RENAME TO asset_references_before_screen; CREATE TABLE asset_references(asset_id TEXT NOT NULL REFERENCES assets(id),owner_type TEXT NOT NULL CHECK(owner_type IN ('display_profile','content','display','presentation','study_card','screen_card')),owner_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('font','background','frame','audio','file')),created_at INTEGER NOT NULL,PRIMARY KEY(asset_id,owner_type,owner_id,role)); INSERT INTO asset_references SELECT * FROM asset_references_before_screen; DROP TABLE asset_references_before_screen; CREATE INDEX asset_references_idx ON asset_references(owner_type,owner_id); COMMIT;");
  }
  // Backfill old cards, including archived cards. Missing legacy files stay diagnosable.
  const ins = db.prepare("INSERT OR IGNORE INTO asset_references(asset_id,owner_type,owner_id,role,created_at) SELECT id,'screen_card',?,'file',? FROM assets WHERE id=?");
  for (const r of db.prepare("SELECT id,files_json,updated_at FROM screen_cards").all())
    for (const assetId of Object.values(readJson(r.files_json, {}))) ins.run(r.id, r.updated_at, assetId);
}

/** 卡片自带的默认提醒：最多 8 条，change（改了告诉 AI）或 timer（每天几点，check none|study|mistakes）。 */
function cardRules(list) {
  if (!Array.isArray(list)) throw fail("rules must be an array");
  if (list.length > 8) throw fail("too many rules (max 8)");
  const out = list.map((r, i) => {
    if (!r || typeof r !== "object") throw fail(`rules[${i}] must be an object`);
    const kind = r.kind ?? "timer";
    if (kind !== "change" && kind !== "timer") throw fail(`rules[${i}].kind must be change or timer`);
    const out = { kind, enabled: r.enabled !== false };
    if (kind === "timer") {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.time))) throw fail(`rules[${i}].time must be HH:MM`);
      const check = r.check ?? "none";
      if (!["none", "study", "mistakes"].includes(check)) throw fail(`rules[${i}].check must be none, study or mistakes`);
      Object.assign(out, { time: r.time, check, text: String(r.text ?? "").slice(0, 300), toUser: !!r.toUser, toAgent: r.toAgent !== false });
      if (r.tz) out.tz = String(r.tz);
      // key：这条提醒的名字，卡出新版靠它认出是同一条（以前按排第几认，删掉前面一条，后面的开关就串了）。
      // 不给就用「时间-检查」，改时间会被当成新的一条；想改时间还留住开关，就给一个固定的 key
      if (r.key != null && !/^[a-z0-9-]{1,24}$/i.test(String(r.key))) throw fail(`rules[${i}].key must be 1-24 letters, digits or -`);
      out.key = r.key != null ? String(r.key) : `${String(r.time).replace(":", "")}${check === "none" ? "" : "-" + check}`;
    }
    return out;
  });
  const keys = out.filter((r) => r.kind === "timer").map((r) => r.key);
  if (new Set(keys).size !== keys.length) throw fail("two reminders share a key (same time and check); give each one its own key");
  return out;
}

// 卡里用到日期（或者写了 <meta name="glint-refresh" content="daily">），手机每天零点重画一次
const DAILY = /<meta[^>]+glint-refresh[^>]+daily|new Date\(|Date\.now\(/i;
// 学习卡写 <meta name="glint-study-deck" content="卡组id">：这张卡只管这一个卡组。
// 它的「学没学」「这周错题」提醒只看这个卡组，几样东西一起学也不会混。
const STUDY_DECK = /<meta[^>]+name=["']glint-study-deck["'][^>]*content=["']([^"']{1,80})["']/i;
export const studyDeckOf = (html) => (String(html ?? "").match(STUDY_DECK) || [])[1] || null;
const asCard = (r, withHtml = false) => {
  const files = readJson(r.files_json, {});
  return {
    id: r.id,
    title: r.title,
    rev: r.rev,
    status: r.status,
    priority: r.priority,
    silent: !!r.silent,
    daily: DAILY.test(String(r.html ?? "") + String(r.pages_json ?? "")),
    studyDeck: studyDeckOf(r.html),
    rules: readJson(r.rules_json, []),
    showFrom: r.show_from,
    showUntil: r.show_until,
    files: ["index.html", ...Object.keys(readJson(r.pages_json, {})), ...Object.keys(files)],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    createdBy: r.created_by,
    ...(withHtml ? { html: r.html, fileAssets: files } : {}),
  };
};

export const screenCardMethods = {
  /** Create a card, or replace it (rev + 1) when the id already exists. */
  putScreenCard(input = {}, actor = "agent") {
    const html = input.html;
    if (typeof html !== "string" || !html.trim()) throw fail("html is required");
    if (Buffer.byteLength(html, "utf8") > MAX_HTML_BYTES) throw fail("html too large (max 512 KiB)", 413);
    const id = input.id === undefined ? randomUUID() : String(input.id);
    if (!ID_RE.test(id)) throw fail("invalid id: use 1-64 letters, digits, _ or -");
    const files = input.files ?? {};
    if (!files || typeof files !== "object" || Array.isArray(files)) throw fail("files must be an object of path -> assetId");
    const entries = Object.entries(files);
    if (entries.length > MAX_FILES) throw fail("too many files (max " + MAX_FILES + ")");
    for (const [path, assetId] of entries) {
      if (!PATH_RE.test(path) || path.includes("..") || path === "index.html")
        throw fail("invalid file path: " + path);
      if (typeof assetId !== "string" || !this.db.prepare("SELECT id FROM assets WHERE id=?").get(assetId))
        throw fail("asset not found for " + path, 404);
    }
    const pages = input.pages ?? {};
    if (!pages || typeof pages !== "object" || Array.isArray(pages)) throw fail("pages must be an object of path -> html");
    let total = Buffer.byteLength(html, "utf8");
    for (const [path, page] of Object.entries(pages)) {
      if (!PATH_RE.test(path) || path.includes("..") || path === "index.html" || !/\.html?$/.test(path) || files[path])
        throw fail("invalid page path: " + path);
      if (typeof page !== "string") throw fail("page must be html text: " + path);
      total += Buffer.byteLength(page, "utf8");
    }
    if (total > MAX_HTML_BYTES) throw fail("html too large (max 512 KiB with pages)", 413);
    const showFrom = optTime(input.showFrom, "showFrom"),
      showUntil = optTime(input.showUntil, "showUntil");
    if (showFrom != null && showUntil != null && showUntil <= showFrom)
      throw fail("showUntil must be after showFrom");
    const priority = Number.isInteger(input.priority) ? input.priority : 0;
    const title = String(input.title ?? input.id ?? "Card").trim().slice(0, 200);
    if (!title) throw fail("title must not be empty");
    const silent = input.silent ? 1 : 0;
    const parsedRules = input.rules === undefined ? null : cardRules(input.rules);
    if (parsedRules?.some((r) => r.check && r.check !== "none") && !this.dlc?.has("study")) throw fail("check study and mistakes need the study DLC (start the server with GLINT_DLC=study)");
    const studyDeck = studyDeckOf(html);
    if (studyDeck && this.dlc?.has("study") && !this.db.prepare("SELECT id FROM decks WHERE id=?").get(studyDeck))
      throw fail("study deck not found: create the deck first, then put its id in <meta name=\"glint-study-deck\">", 404);
    const rules = parsedRules == null ? null : JSON.stringify(parsedRules);
    const now = this.clock();
    const card = this.tx(() => {
      const old = this.db.prepare("SELECT * FROM screen_cards WHERE id=?").get(id);
      if (old) {
        this.db
          .prepare(
            "UPDATE screen_cards SET title=?,rev=?,html=?,files_json=?,pages_json=?,show_from=?,show_until=?,priority=?,silent=?,status='ACTIVE',updated_at=? WHERE id=?",
          )
          .run(title, old.rev + 1, html, JSON.stringify(files), JSON.stringify(pages), showFrom, showUntil, priority, silent, now, id);
        if (rules != null) this.db.prepare("UPDATE screen_cards SET rules_json=? WHERE id=?").run(rules, id);
      } else {
        this.db
          .prepare(
            "INSERT INTO screen_cards(id,title,rev,html,files_json,pages_json,show_from,show_until,priority,silent,status,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,'ACTIVE',?,?,?)",
          )
          .run(id, title, 1, html, JSON.stringify(files), JSON.stringify(pages), showFrom, showUntil, priority, silent, now, now, String(actor));
        if (rules != null) this.db.prepare("UPDATE screen_cards SET rules_json=? WHERE id=?").run(rules, id);
      }
      this.db.prepare("DELETE FROM asset_references WHERE owner_type='screen_card' AND owner_id=?").run(id);
      const ref = this.db.prepare("INSERT OR IGNORE INTO asset_references(asset_id,owner_type,owner_id,role,created_at) VALUES(?,'screen_card',?,'file',?)");
      for (const assetId of Object.values(files)) ref.run(assetId, id, now);
      return asCard(this.db.prepare("SELECT * FROM screen_cards WHERE id=?").get(id));
    });
    this.audit(actor, "screen.card.put", { id, rev: card.rev });
    // 提醒变了：马上替每台手机对一遍，不等手机来同步
    if (rules != null)
      for (const { device } of this.db.prepare("SELECT DISTINCT device FROM screen_widgets").all()) this.ensureCardRules(device);
    return card;
  },

  getScreenCard(id, withHtml = true) {
    const r = this.db.prepare("SELECT * FROM screen_cards WHERE id=?").get(String(id));
    if (!r) throw fail("card not found", 404);
    return asCard(r, withHtml);
  },

  listScreenCards({ includeArchived = false, limit = 50 } = {}) {
    const rows = this.db
      .prepare(
        "SELECT * FROM screen_cards WHERE (?=1 OR status='ACTIVE') ORDER BY updated_at DESC LIMIT ?",
      )
      .all(includeArchived ? 1 : 0, Math.max(1, Math.min(200, Number(limit) || 50)));
    return rows.map((r) => asCard(r));
  },

  /** What the phone should show now, best first, plus when that may change next. */
  currentScreenCards(device = null) {
    const now = this.clock();
    if (device) this.ensureCardRules(String(device));
    this.tickScreenRules(now);
    const rows = this.db
      .prepare(
        "SELECT * FROM screen_cards WHERE status='ACTIVE' AND (show_from IS NULL OR show_from<=?) AND (show_until IS NULL OR show_until>?) ORDER BY priority DESC, updated_at DESC",
      )
      .all(now, now);
    // 前 20 张，加上指定给小组件的、小组件正在显示的（不然卡一多，它们会被挤出名单，小组件退回第一张）
    const keep = new Set();
    if (device) {
      for (const a of this.db.prepare("SELECT card_id FROM screen_widget_assign WHERE device=?").all(String(device))) keep.add(a.card_id);
      for (const w of this.db.prepare("SELECT card_id FROM screen_widgets WHERE device=? AND card_id IS NOT NULL").all(String(device))) keep.add(w.card_id);
    }
    const cards = rows.filter((r, i) => i < 20 || keep.has(r.id)).map((r) => asCard(r));
    const next = this.db
      .prepare(
        "SELECT MIN(t) AS t FROM (SELECT show_from AS t FROM screen_cards WHERE status='ACTIVE' AND show_from>? UNION ALL SELECT show_until AS t FROM screen_cards WHERE status='ACTIVE' AND show_until>?)",
      )
      .get(now, now);
    const assignments = {};
    const assignmentsAt = {};
    const dataAt = {};
    if (device) {
      for (const a of this.db.prepare("SELECT slot,card_id,updated_at FROM screen_widget_assign WHERE device=?").all(String(device))) {
        assignments[a.slot] = a.card_id;
        assignmentsAt[a.slot] = a.updated_at;
      }
      for (const d of this.db.prepare("SELECT card_id,updated_at FROM screen_card_data WHERE device=?").all(String(device)))
        dataAt[d.card_id] = d.updated_at;
    }
    let nextChangeAt = next?.t ?? null;
    let rules = [], reminders = [];
    if (device) {
      const r = this.nextRuleAt(String(device), now);
      if (r != null && (nextChangeAt == null || r < nextChangeAt)) nextChangeAt = r;
      rules = this.listScreenRules(String(device)).map((x) => ({ id: x.id, slot: x.slot, kind: x.kind, enabled: x.enabled, time: x.time, check: x.check, text: x.text, toUser: x.toUser, toAgent: x.toAgent, cardId: x.cardId ?? null }));
      reminders = this.pendingReminders(String(device), now);
    }
    // Separate field: older phones only understand cards that are eligible now.
    const upcoming = this.db.prepare("SELECT * FROM screen_cards WHERE status='ACTIVE' AND show_from>? AND (show_until IS NULL OR show_until>?) ORDER BY show_from,priority DESC,updated_at DESC LIMIT 200").all(now, now).map(r => asCard(r));
    return { now, cards, upcoming, nextChangeAt, assignments, assignmentsAt, dataAt, rules, reminders };
  },

  /** One file of a card: index.html from the row, anything else from its asset. */
  screenCardFile(id, path) {
    const r = this.db.prepare("SELECT * FROM screen_cards WHERE id=?").get(String(id));
    if (!r) throw fail("card not found", 404);
    if (path === "index.html")
      return { rev: r.rev, mimeType: "text/html; charset=utf-8", data: Buffer.from(r.html, "utf8") };
    const page = readJson(r.pages_json, {})[path];
    if (typeof page === "string")
      return { rev: r.rev, mimeType: "text/html; charset=utf-8", data: Buffer.from(page, "utf8") };
    const assetId = readJson(r.files_json, {})[path];
    if (!assetId) throw fail("file not found", 404);
    const x = this.readAsset(assetId);
    return { rev: r.rev, mimeType: x.asset.mimeType, data: x.data };
  },

  archiveScreenCard(id, actor = "agent") {
    const r = this.db.prepare("UPDATE screen_cards SET status='ARCHIVED',updated_at=? WHERE id=?").run(this.clock(), String(id));
    if (!r.changes) throw fail("card not found", 404);
    // 收起来的卡，跟着它的提醒也拿掉
    this.db.prepare("DELETE FROM screen_reminders WHERE acked_at IS NULL AND rule_id IN (SELECT id FROM screen_rules WHERE slot=0 AND card_id=?)").run(String(id));
    this.db.prepare("DELETE FROM screen_rules WHERE slot=0 AND card_id=?").run(String(id));
    this.audit(actor, "screen.card.archive", { id });
    return this.getScreenCard(id, false);
  },

  deleteScreenCard(id, actor = "agent") {
    return this.tx(() => {
      const card = this.getScreenCard(id, false);
      if (card.status !== "ARCHIVED") throw fail("archive the card before deleting it", 409);
      if (this.db.prepare("SELECT 1 FROM screen_widgets WHERE card_id=? UNION ALL SELECT 1 FROM screen_widget_assign WHERE card_id=? LIMIT 1").get(id, id))
        throw fail("card is still displayed or assigned; clear it first", 409);
      this.db.prepare("DELETE FROM asset_references WHERE owner_type='screen_card' AND owner_id=?").run(id);
      // User edits and their history survive deleting a template.
      this.db.prepare("DELETE FROM screen_cards WHERE id=?").run(id);
      this.audit(actor, "screen.card.delete", { id });
      return { deleted: true, id, dataRetained: true };
    });
  },

  /** Taps reported by phones. Idempotent per eventKey. */
  recordScreenEvents(input = {}) {
    if (!Array.isArray(input.events)) throw fail("events must be an array");
    if (input.events.length > 300) throw fail("too many events (max 300); split into batches", 413);
    const events = input.events;
    const device = String(input.device || "").slice(0, 80) || null;
    const now = this.clock();
    const insert = this.db.prepare(
      "INSERT OR IGNORE INTO screen_card_events(event_id,event_key,card_id,rev,action,state,device,at,received_at) VALUES(?,?,?,?,?,?,?,?,?)",
    );
    let accepted = 0;
    const acknowledgedEventKeys = [];
    const studies = [];
    this.tx(() => {
      for (const e of events) {
        if (!e || typeof e.eventKey !== "string" || typeof e.cardId !== "string" || typeof e.action !== "string") continue;
        const r = insert.run(
          randomUUID(),
          e.eventKey.slice(0, 120),
          e.cardId.slice(0, 64),
          Number.isInteger(e.rev) ? e.rev : null,
          e.action.slice(0, 80),
          typeof e.state === "string" ? e.state.slice(0, 80) : null,
          device,
          Number.isFinite(e.at) ? Math.floor(e.at) : now,
          now,
        );
        accepted += r.changes;
        acknowledgedEventKeys.push(e.eventKey);
        // 学习卡：action = study:<学习卡 id>:<1-4>，新收到的才记复习
        const m = /^study:([0-9a-f-]{36}):([1-4])$/.exec(e.action);
        if (m && r.changes && this.dlc?.has("study")) studies.push({ cardId: m[1], rating: Number(m[2]), key: "screen:" + e.eventKey.slice(0, 120) });
      }
    });
    let reviewed = 0;
    for (const s of studies) {
      try {
        this.review(s.cardId, s.rating, "screen", s.key);
        reviewed++;
      } catch (err) {
        this.audit("screen", "screen.study.review_failed", { cardId: s.cardId, error: String(err.message || err).slice(0, 120) });
      }
    }
    return { received: events.length, accepted, reviewed, acknowledgedEventKeys };
  },

  screenCardEvents({ cardId, limit = 50 } = {}) {
    const n = Math.max(1, Math.min(500, Number(limit) || 50));
    const rows = cardId
      ? this.db.prepare("SELECT * FROM screen_card_events WHERE card_id=? ORDER BY at DESC LIMIT ?").all(String(cardId), n)
      : this.db.prepare("SELECT * FROM screen_card_events ORDER BY at DESC LIMIT ?").all(n);
    return rows.map((r) => ({
      cardId: r.card_id,
      rev: r.rev,
      action: r.action,
      state: r.state,
      device: r.device,
      at: r.at,
      receivedAt: r.received_at,
    }));
  },

  /** A 6-digit, single-use, 10-minute code a phone trades for a read-only token. */
  createScreenPairCode(actor = "owner") {
    const now = this.clock();
    this.db.prepare("DELETE FROM screen_pair_codes WHERE expires_at<? OR used_at IS NOT NULL").run(now);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const h = createHash("sha256").update("screen-pair:" + code).digest("hex");
    this.db
      .prepare("INSERT OR REPLACE INTO screen_pair_codes(code_hash,created_at,expires_at,used_at,fails,created_by) VALUES(?,?,?,NULL,0,?)")
      .run(h, now, now + PAIR_TTL_MS, String(actor));
    this.audit(actor, "screen.pair.code", {});
    return { code, expiresAt: now + PAIR_TTL_MS };
  },

  redeemScreenPairCode(input = {}) {
    const now = this.clock();
    const code = String(input.code || "").replace(/\D/g, "");
    const live = this.db
      .prepare("SELECT * FROM screen_pair_codes WHERE used_at IS NULL AND expires_at>? AND fails<?")
      .all(now, PAIR_MAX_FAILS);
    if (!live.length) throw fail("no pairing code is open; ask for a new one", 403);
    const h = createHash("sha256").update("screen-pair:" + code).digest("hex");
    const hit = live.find((r) => r.code_hash === h);
    if (!hit || code.length !== 6) {
      // Every wrong guess counts against every open code.
      this.db.prepare("UPDATE screen_pair_codes SET fails=fails+1 WHERE used_at IS NULL AND expires_at>?").run(now);
      throw fail("wrong pairing code", 403);
    }
    this.db.prepare("UPDATE screen_pair_codes SET used_at=? WHERE code_hash=?").run(now, h);
    const device = String(input.device || "phone").replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 32) || "phone";
    const cred = this.createCredential("screen-" + device + "-" + randomUUID().slice(0, 8), ["read"], "screen-pair");
    this.audit("screen-pair", "screen.pair.redeem", { credential: cred.name });
    return { name: cred.name, token: cred.token, scopes: cred.scopes };
  },

  /** The phone reports its widgets on every sync; the list replaces what it said before. */
  reportScreenWidgets(device, input = {}) {
    const list = Array.isArray(input.widgets) ? input.widgets.slice(0, 20) : [];
    const now = this.clock();
    const str = (v, n) => (v == null || v === "" ? null : String(v).slice(0, n));
    const before = new Map(this.db.prepare("SELECT * FROM screen_widgets WHERE device=?").all(String(device)).map((r) => [r.slot, r]));
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM screen_widgets WHERE device=?").run(String(device));
      if (Array.isArray(input.hidden)) {
        const hidden = [...new Set(input.hidden.map((x) => String(x).slice(0, 120)))].slice(0, 200);
        this.db
          .prepare("INSERT OR REPLACE INTO screen_devices(device,hidden_json,seen_at) VALUES(?,?,?)")
          .run(String(device), JSON.stringify(hidden), now);
      }
      const ins = this.db.prepare(
        "INSERT OR REPLACE INTO screen_widgets(device,slot,w,h,mode,card_id,state,seen_at) VALUES(?,?,?,?,?,?,?,?)",
      );
      for (const x of list) {
        const slot = Math.trunc(Number(x.slot));
        if (!(slot >= 1 && slot <= 99)) continue;
        ins.run(String(device), slot, Math.trunc(Number(x.w)) || null, Math.trunc(Number(x.h)) || null,
          WIDGET_MODES[x.mode] ?? "agent", str(x.cardId, 120), str(x.state, 80), now);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    const after = new Map(this.db.prepare("SELECT * FROM screen_widgets WHERE device=?").all(String(device)).map((r) => [r.slot, r]));
    // Removed widgets and widgets taken over by the user cannot retain latent AI assignments.
    for (const a of this.db.prepare("SELECT slot FROM screen_widget_assign WHERE device=?").all(String(device)))
      if (!after.has(a.slot) || after.get(a.slot).mode === "user") this.db.prepare("DELETE FROM screen_widget_assign WHERE device=? AND slot=?").run(String(device), a.slot);
    this.ensureChangeRules(String(device), [...after.keys()]);
    this.ensureCardRules(String(device));
    this.noteWidgetChanges(String(device), before, after);
    return { ok: true, count: list.length };
  },

  /**
   * Versioned data writes and history. Agent replacements require the version
   * they read; old phone builds retain their timestamp compatibility path.
   */
  putScreenCardData(input = {}, actor = "agent") {
    return screenDataMethods.putScreenCardData.call(this, input, actor);
  },

  getScreenCardData(cardId, device = null) {
    return screenDataMethods.getScreenCardData.call(this, cardId, device);
  },

  screenCardHistory(input) { return screenDataMethods.screenCardHistory.call(this, input); },

  /** Cards the user dropped on each phone (device → ids). */
  hiddenScreenCards() {
    const out = {};
    for (const r of this.db.prepare("SELECT device,hidden_json FROM screen_devices").all()) out[r.device] = readJson(r.hidden_json, []);
    return out;
  },

  /** Every widget the phones have reported, with what it shows and what is assigned to it. */
  listScreenWidgets() {
    return this.db
      .prepare(
        "SELECT w.*, a.card_id AS assigned, c.title AS card_title FROM screen_widgets w LEFT JOIN screen_widget_assign a ON a.device=w.device AND a.slot=w.slot LEFT JOIN screen_cards c ON c.id=w.card_id ORDER BY w.device, w.slot",
      )
      .all()
      .map((r) => ({
        device: r.device,
        slot: r.slot,
        size: r.w && r.h ? `${r.w}x${r.h}` : null,
        mode: r.mode,
        showing: r.card_id,
        showingTitle: r.card_title ?? null,
        state: r.state,
        assigned: r.assigned ?? null,
        seenAt: r.seen_at,
      }));
  },

  /** Put a card on one widget (auto widgets only; a widget the user pinned keeps their choice). cardId null clears. */
  assignScreenWidget(input = {}, actor = "agent") {
    const slot = Math.trunc(Number(input.slot));
    if (!(slot >= 1 && slot <= 99)) throw fail("slot must be 1-99");
    let device = input.device ? String(input.device) : null;
    if (!device) {
      const r = this.db.prepare("SELECT device FROM screen_widgets ORDER BY seen_at DESC LIMIT 1").get();
      if (!r) throw fail("no phone has reported widgets yet", 404);
      device = r.device;
    }
    const cardId = input.cardId == null || input.cardId === "" ? null : String(input.cardId);
    const w = this.db.prepare("SELECT * FROM screen_widgets WHERE device=? AND slot=?").get(device, slot);
    const previous = this.db.prepare("SELECT card_id FROM screen_widget_assign WHERE device=? AND slot=?").get(device, slot)?.card_id ?? null;
    if (cardId && w?.mode === "user") throw fail("the user manages this widget; clear the assignment or ask the user to change its mode", 409);
    if (cardId && (this.hiddenScreenCards()[device] || []).includes(cardId)) throw fail("the user dropped this card on that phone; restore it before assigning", 409);
    if (cardId && w?.mode === "shared" && w.card_id && w.card_id !== cardId && w.card_id !== previous &&
        !(input.confirmReplace === true && input.expectedShowing === w.card_id))
      throw fail("user choice protected: showing " + w.card_id + "; previous assignment " + (previous ?? "none") + "; confirmReplace=true and expectedShowing are required", 409);
    if (cardId == null) {
      this.db.prepare("DELETE FROM screen_widget_assign WHERE device=? AND slot=?").run(device, slot);
    } else {
      const c = this.db.prepare("SELECT status FROM screen_cards WHERE id=?").get(cardId);
      if (!c) throw fail("card not found", 404);
      if (c.status !== "ACTIVE") throw fail("card is archived");
      this.db
        .prepare("INSERT OR REPLACE INTO screen_widget_assign(device,slot,card_id,updated_at,updated_by) VALUES(?,?,?,?,?)")
        .run(device, slot, cardId, this.clock(), String(actor));
    }
    this.audit(actor, "screen.widget.assign", { device, slot, cardId, previous, showing: w?.card_id ?? null });
    return {
      device,
      slot,
      cardId,
      previous,
      showing: w?.card_id ?? null,
      note: !w
        ? "this widget has not been reported yet"
        : w.mode === "user"
          ? "the user manages this widget; it keeps the user's choice"
          : w.mode === "shared"
            ? "shared widget: whoever changed it last wins; takes effect at the phone's next sync"
            : "takes effect at the phone's next sync",
    };
  },
};
