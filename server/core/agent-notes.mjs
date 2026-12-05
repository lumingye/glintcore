// 给 AI 的信箱、绑定小组件的提醒规则、学习记忆库的查重和薄弱点。
//
// 信箱：用户在手机上改了小组件、改了卡里的东西，或者到点的提醒有话要告诉 AI，就记一条。
// Core 不叫醒 AI，AI 下次本来就要回复用户时顺手读（比如一个 UserPromptSubmit 钩子），不多花一次调用。
//
// 规则（screen_rules）属于某台手机，绑在一个小组件编号上（slot>0），或者绑在一张卡上（slot=0，跟着卡走，
// 不管它放在几号、在不在桌面）。卡片可以自带默认规则（screen_cards.rules_json），每台手机第一次见到时生成一份。每条都能单独开关：
//   change：这个小组件被用户改了（换卡、换管法、改了卡里的数据）→ 进信箱
//   timer ：每天到点检查一次。check = none（直接提醒）/ study（今天学没学）/ mistakes（这周的错题）
//           to_user → 手机通知栏提醒用户；to_agent → 进信箱
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const CHECKS = new Set(["none", "study", "mistakes"]);
const REMINDER_TTL = 12 * 60 * 60 * 1000;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const readJson = (s, d) => {
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};

export const defaultTz = () => process.env.GLINT_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** 某个时刻在某个时区里是哪天、几点几分。 */
export function localParts(ms, tz) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}

/** 那个时区里某天几点几分对应的时间戳（夏令时切换那一小时不精确，够用）。 */
function localToMs(date, hm, tz, near) {
  const n = localParts(near, tz);
  const offset = Date.UTC(n.y, n.mo - 1, n.d, n.h, n.mi) - Math.floor(near / 60000) * 60000;
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = hm.split(":").map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - offset;
}

const norm = (s) => String(s || "").toLowerCase().normalize("NFKC").replace(/[\s\p{P}\p{S}]+/gu, "");
function similar(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s) => {
    const g = new Set();
    for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2));
    if (s.length === 1) g.add(s);
    return g;
  };
  const x = grams(a), y = grams(b);
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  return both / (x.size + y.size - both || 1);
}

export function ensureAgentTables(db) {
  db.exec(
    [
      "CREATE TABLE IF NOT EXISTS agent_inbox(id INTEGER PRIMARY KEY AUTOINCREMENT,device TEXT,slot INTEGER,card_id TEXT,kind TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL,read_at INTEGER)",
      "CREATE INDEX IF NOT EXISTS agent_inbox_unread ON agent_inbox(read_at,at)",
      "CREATE TABLE IF NOT EXISTS screen_rules(id TEXT PRIMARY KEY,device TEXT NOT NULL,slot INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('change','timer')),enabled INTEGER NOT NULL DEFAULT 1,at_time TEXT,tz TEXT,check_kind TEXT NOT NULL DEFAULT 'none',text TEXT NOT NULL DEFAULT '',to_user INTEGER NOT NULL DEFAULT 0,to_agent INTEGER NOT NULL DEFAULT 1,card_id TEXT,last_day TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS screen_reminders(id INTEGER PRIMARY KEY AUTOINCREMENT,device TEXT NOT NULL,slot INTEGER,rule_id TEXT,text TEXT NOT NULL,at INTEGER NOT NULL,acked_at INTEGER)",
    ].join(";"),
  );
  // 规则按「手机＋规则名」区分（issue #8 第 7 条：原来只按规则名，两台手机的同号规则互相覆盖）
  const pk = db.prepare("PRAGMA table_info(screen_rules)").all().filter((c) => c.pk > 0).map((c) => c.name);
  if (pk.length === 1) {
    db.exec(
      "BEGIN IMMEDIATE; ALTER TABLE screen_rules RENAME TO screen_rules_before_pk; " +
        "CREATE TABLE screen_rules(id TEXT NOT NULL,device TEXT NOT NULL,slot INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('change','timer')),enabled INTEGER NOT NULL DEFAULT 1,at_time TEXT,tz TEXT,check_kind TEXT NOT NULL DEFAULT 'none',text TEXT NOT NULL DEFAULT '',to_user INTEGER NOT NULL DEFAULT 0,to_agent INTEGER NOT NULL DEFAULT 1,card_id TEXT,last_day TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(device,id)); " +
        "INSERT INTO screen_rules SELECT * FROM screen_rules_before_pk; DROP TABLE screen_rules_before_pk; COMMIT;",
    );
  }
}

const asRule = (r) => ({
  id: r.id, device: r.device, slot: r.slot, kind: r.kind, enabled: !!r.enabled,
  time: r.at_time, tz: r.tz, check: r.check_kind, text: r.text, toUser: !!r.to_user, toAgent: !!r.to_agent,
  cardId: r.card_id, lastDay: r.last_day,
});

export const agentMethods = {
  // ---------- 信箱 ----------

  noteForAgent({ device = null, slot = null, cardId = null, kind = "note", text }) {
    this.db
      .prepare("INSERT INTO agent_inbox(device,slot,card_id,kind,text,at,read_at) VALUES(?,?,?,?,?,?,NULL)")
      .run(device, slot, cardId, String(kind).slice(0, 24), String(text).slice(0, 2000), this.clock());
  },

  /**
   * 读信箱。可以只要某些信（kinds/cards/slots），或者排除某些（notKinds/notCards/notSlots），
   * 这样一个专门学习的对话只拿学习的信，聊天的对话拿剩下的，谁都没拿的留着。
   * 种类：change（用户改了小组件或卡里的东西）、study（学习检查）、mistakes（这周错题）、remind（定时提醒）、error。
   */
  agentInbox({ unread = true, limit = 30, markRead = false, kinds, cards, slots, notKinds, notCards, notSlots } = {}) {
    const where = [], args = [];
    if (unread) where.push("read_at IS NULL");
    const list = (v) => (v == null || v === "" ? [] : (Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()).filter(Boolean));
    const nums = (v) => list(v).map(Number).filter(Number.isFinite);
    const inList = (col, vals, neg) => {
      if (!vals.length) return;
      where.push(neg ? `(${col} IS NULL OR ${col} NOT IN (${vals.map(() => "?").join(",")}))` : `${col} IN (${vals.map(() => "?").join(",")})`);
      args.push(...vals);
    };
    inList("kind", list(kinds), false);
    inList("card_id", list(cards), false);
    inList("slot", nums(slots), false);
    inList("kind", list(notKinds), true);
    inList("card_id", list(notCards), true);
    inList("slot", nums(notSlots), true);
    const rows = this.db
      .prepare(`SELECT * FROM agent_inbox ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY at DESC LIMIT ?`)
      .all(...args, Math.max(1, Math.min(200, Number(limit) || 30)))
      .reverse();
    if (markRead && rows.length) {
      const now = this.clock();
      const up = this.db.prepare("UPDATE agent_inbox SET read_at=? WHERE id=? AND read_at IS NULL");
      for (const r of rows) up.run(now, r.id);
    }
    return rows.map((r) => ({ id: r.id, slot: r.slot, cardId: r.card_id, kind: r.kind, text: r.text, at: r.at, read: r.read_at != null || markRead }));
  },

  markAgentInboxRead({ ids = null, all = false } = {}) {
    const now = this.clock();
    if (all) return { marked: Number(this.db.prepare("UPDATE agent_inbox SET read_at=? WHERE read_at IS NULL").run(now).changes) };
    let n = 0;
    for (const id of Array.isArray(ids) ? ids : []) n += Number(this.db.prepare("UPDATE agent_inbox SET read_at=? WHERE id=? AND read_at IS NULL").run(now, Math.trunc(Number(id))).changes);
    return { marked: n };
  },

  // ---------- 规则 ----------

  listScreenRules(device = null) {
    const rows = device
      ? this.db.prepare("SELECT * FROM screen_rules WHERE device=? ORDER BY slot,kind,id").all(String(device))
      : this.db.prepare("SELECT * FROM screen_rules ORDER BY device,slot,kind,id").all();
    return rows.map(asRule);
  },

  /**
   * 新建或改一条规则。给 slot 就绑在那个小组件上；不给 slot、给 cardId 就绑在卡上（slot=0，跟着卡走）。
   * change 规则每个小组件一条（id change-<编号>），每张卡一条（id change-card-<卡>）。
   */
  setScreenRule(input = {}, actor = "agent") {
    const kind = input.kind ?? "timer";
    if (kind !== "change" && kind !== "timer") throw fail("kind must be change or timer");
    const onCard = input.slot == null || input.slot === "" || Number(input.slot) === 0;
    const slot = onCard ? 0 : Math.trunc(Number(input.slot));
    if (onCard) {
      if (!input.cardId) throw fail("give slot (1-99) to bind to a widget, or cardId to bind to a card");
      if (!this.db.prepare("SELECT 1 FROM screen_cards WHERE id=?").get(String(input.cardId))) throw fail("card not found", 404);
    } else if (!(slot >= 1 && slot <= 99)) throw fail("slot must be 1-99");
    let device = input.device ? String(input.device) : null;
    if (!device) {
      const r = this.db.prepare("SELECT device FROM screen_widgets ORDER BY seen_at DESC LIMIT 1").get();
      if (!r) throw fail("no phone has reported yet", 404);
      device = r.device;
    }
    const where = onCard ? `card-${input.cardId}` : String(slot);
    const id = kind === "change" ? `change-${where}` : String(input.id ?? `timer-${where}-${String(input.time || "").replace(":", "")}`);
    if (!ID_RE.test(id)) throw fail("invalid id");
    const old = this.db.prepare("SELECT * FROM screen_rules WHERE id=? AND device=?").get(id, device);
    const pick = (k, col, d) => (input[k] !== undefined ? input[k] : old ? old[col] : d);
    const time = pick("time", "at_time", null);
    if (kind === "timer" && !HM_RE.test(String(time))) throw fail("time must be HH:MM");
    const check = pick("check", "check_kind", "none");
    if (!CHECKS.has(check)) throw fail("check must be none, study or mistakes");
    if (check !== "none" && !this.dlc?.has("study")) throw fail("check study and mistakes need the study DLC (start the server with GLINT_DLC=study)");
    const tz = pick("tz", "tz", defaultTz());
    const now = this.clock();
    // 新建时已经过了今天的点，就从明天算，免得一建就响
    let lastDay = old ? old.last_day : null;
    if (!old && kind === "timer") {
      const p = localParts(now, tz);
      if (p.hm >= time) lastDay = p.date;
    }
    this.db
      .prepare(
        "INSERT OR REPLACE INTO screen_rules(id,device,slot,kind,enabled,at_time,tz,check_kind,text,to_user,to_agent,card_id,last_day,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id, device, slot, kind, pick("enabled", "enabled", 1) ? 1 : 0, kind === "timer" ? time : null, tz, check,
        String(pick("text", "text", "")).slice(0, 300), pick("toUser", "to_user", 0) ? 1 : 0, pick("toAgent", "to_agent", 1) ? 1 : 0,
        onCard ? String(input.cardId) : pick("cardId", "card_id", null), lastDay, old ? old.created_at : now, now,
      );
    this.audit(actor, "screen.rule.set", { id, device, slot, kind, cardId: onCard ? String(input.cardId) : undefined });
    return asRule(this.db.prepare("SELECT * FROM screen_rules WHERE id=? AND device=?").get(id, device));
  },

  toggleScreenRule({ device, id, enabled }, actor = "agent") {
    const r = this.db.prepare("SELECT * FROM screen_rules WHERE id=? AND device=?").get(String(id), String(device));
    if (!r) throw fail("rule not found", 404);
    this.db.prepare("UPDATE screen_rules SET enabled=?,updated_at=? WHERE id=? AND device=?").run(enabled ? 1 : 0, this.clock(), r.id, r.device);
    this.audit(actor, "screen.rule.toggle", { id: r.id, enabled: !!enabled });
    return asRule(this.db.prepare("SELECT * FROM screen_rules WHERE id=? AND device=?").get(r.id, r.device));
  },

  deleteScreenRule({ device, id }, actor = "agent") {
    const n = Number(this.db.prepare("DELETE FROM screen_rules WHERE id=? AND device=?").run(String(id), String(device)).changes);
    // 已经到点、手机还没取走的那条也撤掉
    this.db.prepare("DELETE FROM screen_reminders WHERE device=? AND rule_id=? AND acked_at IS NULL").run(String(device), String(id));
    this.audit(actor, "screen.rule.delete", { id });
    return { deleted: n };
  },

  /** 每个小组件默认有一条「改动告诉 AI」，开着。 */
  ensureChangeRules(device, slots) {
    for (const slot of slots) {
      if (!this.db.prepare("SELECT 1 FROM screen_rules WHERE device=? AND id=?").get(device, `change-${slot}`))
        this.setScreenRule({ device, slot, kind: "change", enabled: true }, "core");
    }
  },

  /**
   * 卡片自带的默认规则，每台手机一份。卡出了新版：时间、文字、检查方式跟着新版走，删掉的那几条也删掉；
   * 只有开关以用户的为准，不覆盖。
   */
  ensureCardRules(device) {
    // 卡已经收起来或删掉了，它带的提醒也不留
    this.db.prepare("DELETE FROM screen_rules WHERE device=? AND slot=0 AND card_id IS NOT NULL AND card_id NOT IN (SELECT id FROM screen_cards WHERE status='ACTIVE')").run(device);
    const rows = this.db.prepare("SELECT id,rules_json FROM screen_cards WHERE status='ACTIVE'").all();
    for (const c of rows) {
      let rules;
      try {
        rules = JSON.parse(c.rules_json || "[]");
      } catch {
        continue;
      }
      if (!Array.isArray(rules)) continue;
      const keep = new Set();
      // 上一版按排第几编号（card-<卡>-0、-1…）留下的开关，按「时间＋检查」认回自己那条，不按位置
      const legacy = this.db.prepare("SELECT id,at_time,check_kind,enabled FROM screen_rules WHERE device=? AND card_id=? AND slot=0").all(device, c.id)
        .filter((x) => /^\d+$/.test(x.id.slice(`card-${c.id}-`.length)) && x.id.startsWith(`card-${c.id}-`));
      rules.forEach((r, i) => {
        const id = r.kind === "change" ? `change-card-${c.id}` : `card-${c.id}-${r.key ?? i}`;
        if (id.length > 64) return;
        keep.add(id);
        const old = this.db.prepare("SELECT * FROM screen_rules WHERE device=? AND id=?").get(device, id);
        if (!old) {
          // 上一版按排第几编号（card-<卡>-0）。换成按 key 编号时，把那一条的开关接过来
          const k = r.kind === "timer" ? legacy.findIndex((x) => x.id !== id && x.at_time === r.time && x.check_kind === (r.check || "none")) : -1;
          const was = k >= 0 ? legacy.splice(k, 1)[0] : null;
          return void this.setScreenRule({ ...r, id, device, cardId: c.id, slot: 0, ...(was ? { enabled: !!was.enabled } : {}) }, "core");
        }
        if (r.kind === "change") return;
        const want = { time: r.time, tz: r.tz || old.tz || defaultTz(), check: r.check || "none", text: r.text || "", toUser: !!r.toUser, toAgent: r.toAgent !== false };
        const same = old.at_time === want.time && old.tz === want.tz && old.check_kind === want.check && old.text === want.text.slice(0, 300) && !!old.to_user === want.toUser && !!old.to_agent === want.toAgent;
        if (same) return;
        this.setScreenRule({ kind: "timer", ...want, id, device, cardId: c.id, slot: 0, enabled: !!old.enabled }, "core");
        // 换了时间：今天已经过了新时间就从明天算，没过就今天还响
        if (old.at_time !== want.time) {
          const p = localParts(this.clock(), want.tz);
          this.db.prepare("UPDATE screen_rules SET last_day=? WHERE device=? AND id=?").run(p.hm >= want.time ? p.date : null, device, id);
        }
      });
      // 卡的新版里没有了的那几条定时提醒，从这台手机上拿掉
      for (const r of this.db.prepare("SELECT id FROM screen_rules WHERE device=? AND card_id=? AND slot=0").all(device, c.id))
        if (r.id.startsWith(`card-${c.id}-`) && !keep.has(r.id)) {
          this.db.prepare("DELETE FROM screen_rules WHERE device=? AND id=?").run(device, r.id);
          this.db.prepare("DELETE FROM screen_reminders WHERE device=? AND rule_id=? AND acked_at IS NULL").run(device, r.id);
        }
    }
    // 「改了卡里的东西告诉 AI」跟着卡走：每张卡都有一条。第一次生成时照它现在所在小组件的旧开关，不在桌面上就默认开
    const cards = this.db.prepare("SELECT id FROM screen_cards WHERE status='ACTIVE'").all();
    for (const { id: cardId } of cards) {
      const id = `change-card-${cardId}`;
      if (id.length > 64 || this.db.prepare("SELECT 1 FROM screen_rules WHERE device=? AND id=?").get(device, id)) continue;
      const slots = this.db.prepare("SELECT slot FROM screen_widgets WHERE device=? AND card_id=?").all(device, cardId).map((r) => r.slot);
      const enabled = slots.length ? slots.some((s) => this.changeRuleOn(device, s)) : true;
      this.setScreenRule({ kind: "change", id, device, cardId, slot: 0, enabled }, "core");
    }
  },

  changeRuleOn(device, slot) {
    const r = this.db.prepare("SELECT enabled FROM screen_rules WHERE device=? AND id=?").get(device, `change-${slot}`);
    return !!(r && r.enabled);
  },

  /** 手机报上来的小组件和上一次比，用户自己改了什么。AI 那边造成的（指定、到点换）不算。 */
  noteWidgetChanges(device, before, after) {
    const cardTitle = (id) => (id ? this.db.prepare("SELECT title FROM screen_cards WHERE id=?").get(id)?.title || id : "（无）");
    const modeName = { agent: "AI 管", user: "用户管", shared: "一起管" };
    for (const [slot, n] of after) {
      const o = before.get(slot);
      if (!o || !this.changeRuleOn(device, slot)) continue;
      const bits = [];
      if (o.mode !== n.mode) bits.push(`管法 ${modeName[o.mode] || o.mode} → ${modeName[n.mode] || n.mode}`);
      if (o.card_id !== n.card_id && n.mode !== "agent") {
        const a = this.db.prepare("SELECT card_id,updated_at FROM screen_widget_assign WHERE device=? AND slot=?").get(device, slot);
        const byAgent = a && a.card_id === n.card_id && a.updated_at > o.seen_at;
        if (!byAgent) bits.push(`换了卡：${cardTitle(o.card_id)} → ${cardTitle(n.card_id)}`);
      }
      if (bits.length) this.noteForAgent({ device, slot, cardId: n.card_id, kind: "change", text: `${slot} 号小组件被用户改了：${bits.join("；")}` });
    }
  },

  /**
   * 手机上改了卡片数据：只写「这次变了什么」，每一样标上是谁放的（issue：冰箱上 AI 贴的纸条被另一个窗口当成用户写的）。
   * 同一张卡还没读的那封信会合并进去，挪来挪去不会攒一堆。
   */
  noteDataChange(device, cardId, data, prev = null) {
    const slots = this.db.prepare("SELECT slot FROM screen_widgets WHERE device=? AND card_id=?").all(device, cardId).map((r) => r.slot);
    // 卡上有自己的「改了告诉 AI」就听卡的；没有才看它所在小组件的
    const cardRule = this.db.prepare("SELECT enabled FROM screen_rules WHERE device=? AND id=?").get(device, `change-card-${cardId}`);
    const on = cardRule ? (cardRule.enabled ? slots : null) : slots.filter((s) => this.changeRuleOn(device, s));
    if (!on || (!cardRule && !on.length)) return;
    const lines = describeDataChange(prev, data);
    if (!lines.length) return;
    const title = this.db.prepare("SELECT title FROM screen_cards WHERE id=?").get(cardId)?.title || cardId;
    const head = `用户在「${title}」上${on.length ? `（${on.join("、")} 号小组件）` : ""}：`;
    const open = this.db
      .prepare("SELECT id,text FROM agent_inbox WHERE read_at IS NULL AND kind='change' AND device IS ? AND card_id=? ORDER BY id DESC LIMIT 1")
      .get(device, cardId);
    if (open && open.text.startsWith(head)) {
      const had = open.text.slice(head.length).split("\n").filter(Boolean);
      const merged = [...had.filter((l) => !l.startsWith("（更早的")), ...lines.filter((l) => !had.includes(l))];
      // 放不下就从最早的丢，最新的改动一定留着
      let dropped = Number((had.find((l) => l.startsWith("（更早的")) || "").match(/\d+/)?.[0] || 0);
      const fits = () => (head + "\n" + (dropped ? `（更早的 ${dropped} 条改动省略了）\n` : "") + merged.join("\n")).length <= 2000;
      while (merged.length > 1 && !fits()) { merged.shift(); dropped++; }
      const text = (head + "\n" + (dropped ? `（更早的 ${dropped} 条改动省略了）\n` : "") + merged.join("\n")).slice(0, 2000);
      // 合并成一封新的（新编号），不在原信上改：AI 先读了旧的那封、后来再按旧编号标已读，新加的内容不会跟着被标掉
      this.db.prepare("DELETE FROM agent_inbox WHERE id=? AND read_at IS NULL").run(open.id);
      this.noteForAgent({ device, slot: on[0] ?? null, cardId, kind: "change", text });
      return;
    }
    this.noteForAgent({ device, slot: on[0] ?? null, cardId, kind: "change", text: head + "\n" + lines.join("\n") });
  },

  // ---------- 到点的提醒 ----------

  /** 检查到点的规则。手机每次来取卡、以及服务器每分钟都会调一次，所以手机按点来取时提醒已经在了。 */
  tickScreenRules(now = this.clock()) {
    const rules = this.db.prepare("SELECT * FROM screen_rules WHERE kind='timer' AND enabled=1").all();
    let fired = 0;
    for (const r of rules) {
      // 绑在卡上的：卡归档了就不响
      if (r.slot === 0 && r.card_id && !this.db.prepare("SELECT 1 FROM screen_cards WHERE id=? AND status='ACTIVE'").get(r.card_id)) continue;
      const p = localParts(now, r.tz || defaultTz());
      if (p.hm < r.at_time || r.last_day === p.date) continue;
      this.db.prepare("UPDATE screen_rules SET last_day=? WHERE id=? AND device=?").run(p.date, r.id, r.device);
      try {
        this.fireScreenRule(r, now, p);
        fired++;
      } catch (e) {
        this.noteForAgent({ device: r.device, slot: r.slot, kind: "error", text: `提醒规则 ${r.id} 出错：${e.message}` });
      }
    }
    return { fired };
  },

  fireScreenRule(r, now, p) {
    const toUser = (text) => {
      if (r.to_user && text) this.db.prepare("INSERT INTO screen_reminders(device,slot,rule_id,text,at,acked_at) VALUES(?,?,?,?,?,NULL)").run(r.device, r.slot, r.id, text, now);
    };
    const agent = (kind, text) => {
      if (r.to_agent) this.noteForAgent({ device: r.device, slot: r.slot, cardId: r.card_id, kind, text });
    };
    // 卡片自己声明了卡组（glint-study-deck），就只看这个卡组
    let deckId = null, deckName = "";
    if (r.card_id && r.check_kind !== "none") {
      try { deckId = this.getScreenCard(r.card_id, true).studyDeck; } catch { deckId = null; }
      if (deckId) deckName = `「${this.db.prepare("SELECT name FROM decks WHERE id=?").get(deckId)?.name ?? deckId}」`;
    }
    // 卡组冻结着（暂停学）就不查、不提醒
    if (deckId && r.check_kind !== "none") {
      const f = this.deckFreeze(deckId);
      if (f?.total && f.frozen === f.total) return;
    }
    if (r.check_kind === "study") {
      const t = this.studyToday(r.tz, now, deckId);
      if (!t.reviews) {
        toUser(r.text || "今天还没学习哦");
        agent("study", `${r.at_time} 检查：用户今天还没学${deckName || "习"}${r.to_user ? "（已在手机上提醒）" : ""}。`);
      } else {
        const forgot = t.forgot.length ? `；忘了的：${t.forgot.join("、")}` : "；全都记得";
        agent("study", `${r.at_time} 检查：用户今天${deckName}学了 ${t.reviews} 次、${t.cards.length} 张：${t.cards.slice(0, 12).join("、")}${forgot}。可以夸夸。`);
      }
      return;
    }
    if (r.check_kind === "mistakes") {
      const m = this.studyMistakes({ days: 7, deckId });
      if (r.card_id) {
        const top = m.items.slice(0, 12).map((x) => ({ front: x.front, back: x.back, times: x.forgot }));
        this.putScreenCardData({ device: r.device, cardId: r.card_id, data: { ...(this.getScreenCardData(r.card_id, r.device).data || {}), mistakes: top, mistakesAt: now }, at: now }, "core");
      }
      agent("mistakes", m.items.length
        ? `这周${deckName}的错题（${m.items.length} 张）：${m.items.slice(0, 12).map((x) => `${x.front}（忘了 ${x.forgot} 次）`).join("、")}。最弱的卡组：${m.decks.map((d) => `${d.name} ${d.forgot} 次`).join("、")}`
        : `这周${deckName}没有错题。`);
      if (r.text) toUser(r.text);
      return;
    }
    toUser(r.text);
    agent("remind", `${r.at_time} 的提醒到了：${r.text || "（没写内容）"}`);
  },

  /** 下一次有规则要响的时间（给手机定闹钟）。 */
  nextRuleAt(device, now = this.clock()) {
    let best = null;
    for (const r of this.db.prepare("SELECT * FROM screen_rules WHERE device=? AND kind='timer' AND enabled=1").all(device)) {
      const tz = r.tz || defaultTz();
      const p = localParts(now, tz);
      let t = localToMs(p.date, r.at_time, tz, now);
      if (t <= now || r.last_day === p.date) t = localToMs(localParts(now + 86400000, tz).date, r.at_time, tz, now + 86400000);
      if (best == null || t < best) best = t;
    }
    return best;
  },

  pendingReminders(device, now = this.clock()) {
    return this.db
      .prepare("SELECT id,slot,text,at FROM screen_reminders WHERE device=? AND acked_at IS NULL AND at>? ORDER BY at")
      .all(device, now - REMINDER_TTL);
  },

  ackReminders(device, ids) {
    const now = this.clock();
    let n = 0;
    for (const id of Array.isArray(ids) ? ids.slice(0, 50) : [])
      n += Number(this.db.prepare("UPDATE screen_reminders SET acked_at=? WHERE id=? AND device=? AND acked_at IS NULL").run(now, Math.trunc(Number(id)), device).changes);
    return { acked: n };
  },

  // ---------- 学习记忆库：查重、薄弱点、错题 ----------

  /**
   * 学习记录：先挑卡组，再按需要查一块，不一口气全读。
   *   不给 deckId → 只列卡组（多少张、今天到期几张、最近学过没有、冻没冻）。
   *   view=recent   最近学过的 limit 张（同一张只算一次，默认 20）
   *   view=mistakes 最近 days 天错得最多的 limit 张（默认 7 天、10 张），每张再附上最近 recentDays 天的正确率（默认 3 天），看后来学会没有
   *   view=schedule 接下来 days 天每天到期几张（默认 7 天），加上已经过期没复习的
   * 「错」＝按了「忘了」；正确率＝最近几天没按「忘了」的比例。
   */
  studyMemory({ deckId = null, view = null, days = null, limit = null, recentDays = null, tz = defaultTz() } = {}) {
    const now = this.clock(), DAY = 86400000;
    const num = (v, d, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) && v !== null ? Math.floor(Number(v)) : d));
    if (!deckId) {
      const decks = this.db
        .prepare(
          `SELECT d.id,d.name,COUNT(c.id) AS cards,
             SUM(CASE WHEN s.frozen_at IS NULL AND s.due_at<=? THEN 1 ELSE 0 END) AS due,
             SUM(CASE WHEN s.frozen_at IS NOT NULL THEN 1 ELSE 0 END) AS frozen,
             MAX(s.last_review_at) AS lastStudied
           FROM decks d LEFT JOIN study_cards c ON c.deck_id=d.id AND c.archived_at IS NULL LEFT JOIN schedules s ON s.card_id=c.id
           GROUP BY d.id ORDER BY lastStudied DESC NULLS LAST, d.created_at`,
        )
        .all(now)
        .map((d) => ({ id: d.id, name: d.name, cards: d.cards, due: d.due || 0, frozen: d.cards > 0 && d.frozen === d.cards, lastStudied: d.lastStudied || null }));
      return { decks, next: "Pick a deck, then call again with deckId and view = recent | mistakes | schedule." };
    }
    const deck = this.db.prepare("SELECT id,name FROM decks WHERE id=? OR name=?").get(deckId, deckId);
    if (!deck) throw fail("deck not found", 404);
    if (view === "recent") {
      const n = num(limit, 20, 1, 100);
      const rows = this.db
        .prepare(
          `SELECT c.front,c.back,e.rating,e.reviewed_at AS at FROM review_events e JOIN study_cards c ON c.id=e.card_id
           WHERE c.deck_id=? AND e.reviewed_at=(SELECT MAX(e2.reviewed_at) FROM review_events e2 WHERE e2.card_id=e.card_id)
           GROUP BY c.id ORDER BY at DESC, MAX(e.rowid) DESC LIMIT ?`,
        )
        .all(deck.id, n);
      return { deck: deck.name, view, cards: rows.map((r) => ({ front: r.front, back: r.back, lastRating: r.rating, at: r.at })) };
    }
    if (view === "mistakes") {
      const d = num(days, 7, 1, 365), n = num(limit, 10, 1, 50), rd = num(recentDays, 3, 1, 365);
      const since = now - d * DAY, recentSince = now - rd * DAY;
      const rows = this.db
        .prepare(
          `SELECT c.id,c.front,c.back,SUM(e.rating=1) AS forgot,COUNT(*) AS reviews FROM review_events e JOIN study_cards c ON c.id=e.card_id
           WHERE c.deck_id=? AND e.reviewed_at>? GROUP BY c.id HAVING forgot>0 ORDER BY forgot DESC, MAX(e.reviewed_at) DESC LIMIT ?`,
        )
        .all(deck.id, since, n);
      const recent = this.db.prepare("SELECT COUNT(*) AS n,SUM(rating>1) AS ok FROM review_events WHERE card_id=? AND reviewed_at>?");
      return {
        deck: deck.name, view, days: d, recentDays: rd,
        cards: rows.map((r) => {
          const x = recent.get(r.id, recentSince);
          return { front: r.front, back: r.back, forgot: r.forgot, reviews: r.reviews, recent: x.n ? { reviews: x.n, accuracy: Math.round((x.ok / x.n) * 100) / 100 } : null };
        }),
      };
    }
    if (view === "schedule") {
      const d = num(days, 7, 1, 60);
      const start = localToMs(localParts(now, tz).date, "00:00", tz, now);
      const rows = this.db
        .prepare("SELECT s.due_at FROM schedules s JOIN study_cards c ON c.id=s.card_id WHERE c.deck_id=? AND c.archived_at IS NULL AND s.frozen_at IS NULL AND s.due_at<?")
        .all(deck.id, start + d * DAY);
      const byDay = {};
      let overdue = 0;
      for (const r of rows) {
        if (r.due_at < start) { overdue++; continue; }
        const k = localParts(r.due_at, tz).date;
        byDay[k] = (byDay[k] || 0) + 1;
      }
      return { deck: deck.name, view, days: d, overdue, perDay: Object.entries(byDay).sort().map(([date, due]) => ({ date, due })) };
    }
    throw fail("view must be recent, mistakes or schedule");
  },

  /** 找跟这句话一样或很像的卡（正面或背面）。AI 写新卡之前先查。 */
  studyFind({ text, deckId = null, limit = 5 } = {}) {
    const q = norm(text);
    if (!q) throw fail("text is required");
    const rows = this.db
      .prepare(`SELECT c.id,c.deck_id,c.front,c.back,d.name AS deck FROM study_cards c JOIN decks d ON d.id=c.deck_id WHERE c.archived_at IS NULL ${deckId ? "AND c.deck_id=?" : ""}`)
      .all(...(deckId ? [deckId] : []));
    return rows
      .map((r) => ({ id: r.id, deckId: r.deck_id, deck: r.deck, front: r.front, back: r.back, score: Math.max(similar(q, norm(r.front)), similar(q, norm(r.back))) }))
      .filter((r) => r.score >= 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, Math.min(20, Number(limit) || 5)))
      .map((r) => ({ ...r, score: Math.round(r.score * 100) / 100 }));
  },

  /** 哪些卡最常忘、哪个卡组最弱。 */
  studyWeak({ deckId = null, limit = 15 } = {}) {
    const since = this.clock() - 30 * 86400000;
    const cards = this.db
      .prepare(
        `SELECT c.id,c.front,c.back,d.name AS deck,s.lapse_count,s.review_count,s.stability FROM study_cards c JOIN decks d ON d.id=c.deck_id JOIN schedules s ON s.card_id=c.id
         WHERE c.archived_at IS NULL AND s.review_count>0 ${deckId ? "AND c.deck_id=?" : ""} ORDER BY s.lapse_count DESC, s.stability ASC LIMIT ?`,
      )
      .all(...(deckId ? [deckId] : []), Math.max(1, Math.min(100, Number(limit) || 15)));
    const decks = this.db
      .prepare(
        `SELECT d.id,d.name,COUNT(*) AS reviews,SUM(e.rating=1) AS forgot FROM review_events e JOIN study_cards c ON c.id=e.card_id JOIN decks d ON d.id=c.deck_id
         WHERE e.reviewed_at>? GROUP BY d.id ORDER BY 1.0*SUM(e.rating=1)/COUNT(*) DESC`,
      )
      .all(since)
      .map((d) => ({ id: d.id, name: d.name, reviews: d.reviews, forgot: d.forgot, keptRate: d.reviews ? Math.round((1 - d.forgot / d.reviews) * 100) : null }));
    return {
      cards: cards.map((c) => ({ id: c.id, deck: c.deck, front: c.front, back: c.back, lapses: c.lapse_count, reviews: c.review_count, stability: Math.round(c.stability * 10) / 10 })),
      decks,
    };
  },

  /** 最近几天评了「忘了」的卡，按次数排。 */
  studyMistakes({ days = 7, deckId = null } = {}) {
    const since = this.clock() - Math.max(1, Math.min(90, Number(days) || 7)) * 86400000;
    const items = this.db
      .prepare(
        `SELECT c.id,c.front,c.back,d.name AS deck,COUNT(*) AS forgot,MAX(e.reviewed_at) AS last FROM review_events e JOIN study_cards c ON c.id=e.card_id JOIN decks d ON d.id=c.deck_id
         WHERE e.rating=1 AND e.reviewed_at>? ${deckId ? "AND c.deck_id=?" : ""} GROUP BY c.id ORDER BY forgot DESC, last DESC`,
      )
      .all(since, ...(deckId ? [deckId] : []));
    const decks = {};
    for (const x of items) decks[x.deck] = (decks[x.deck] || 0) + x.forgot;
    return {
      days: Number(days) || 7,
      items: items.map((x) => ({ id: x.id, deck: x.deck, front: x.front, back: x.back, forgot: x.forgot, last: x.last })),
      decks: Object.entries(decks).sort((a, b) => b[1] - a[1]).map(([name, forgot]) => ({ name, forgot })),
    };
  },

  /** 今天（按时区）复习了什么。 */
  studyToday(tz = defaultTz(), now = this.clock(), deckId = null) {
    const start = localToMs(localParts(now, tz).date, "00:00", tz, now);
    const rows = this.db
      .prepare(`SELECT e.rating,c.front FROM review_events e JOIN study_cards c ON c.id=e.card_id WHERE e.reviewed_at>=? ${deckId ? "AND c.deck_id=?" : ""} ORDER BY e.reviewed_at`)
      .all(start, ...(deckId ? [deckId] : []));
    return {
      reviews: rows.length,
      cards: [...new Set(rows.map((r) => r.front))],
      forgot: [...new Set(rows.filter((r) => r.rating === 1).map((r) => r.front))],
    };
  },
};

// ---------- 卡片数据变化写成人话 ----------

const HUMAN_BY = new Set(["user", "human", "me", "用户"]);
const POS = new Set(["x", "y", "at", "z", "rot"]);

/** 「谁放的」：by 是 user/human 之类就是用户，别的值算 AI（带上原值），没有 by 就不写。 */
function whoLabel(item) {
  if (!item || typeof item !== "object" || item.by == null) return "";
  const by = String(item.by);
  return HUMAN_BY.has(by.toLowerCase()) ? "（用户放的）" : `（AI 放的，by=${by}）`;
}

function short(v) {
  if (typeof v === "string") return /^data:image\//.test(v) ? "[图片]" : v.length > 40 ? v.slice(0, 40) + "…" : v;
  return short(JSON.stringify(v) ?? "null");
}

/** 一个条目叫什么：优先用它的文字、表情、名字。 */
function itemName(item) {
  if (item == null || typeof item !== "object") return short(item);
  const parts = ["e", "emoji", "name", "title", "t", "text", "label", "description", "desc", "detail", "d", "intro"].filter((k) => typeof item[k] === "string" && item[k]).map((k) => short(item[k]));
  if (parts.length) return parts.join(" ");
  if (Object.values(item).some((v) => typeof v === "string" && /^data:image\//.test(v))) return "[图片]";
  return short(item);
}

/** 不算位置的「身份」，用来认出同一样东西挪了位置还是真换了。 */
function identity(item) {
  if (item == null || typeof item !== "object" || Array.isArray(item)) return JSON.stringify(item);
  const o = {};
  for (const k of Object.keys(item).sort()) if (!POS.has(k)) o[k] = item[k];
  return JSON.stringify(o);
}

export function describeDataChange(prev, next) {
  const out = [];
  const walk = (a, b, path) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (Array.isArray(a) || Array.isArray(b)) {
      const A = Array.isArray(a) ? a : [],
        B = Array.isArray(b) ? b : [];
      const left = A.map((x) => ({ x, id: identity(x), used: false }));
      const added = [];
      for (const nb of B) {
        const m = left.find((l) => !l.used && l.id === identity(nb));
        if (m) {
          m.used = true;
          if (JSON.stringify(m.x) !== JSON.stringify(nb)) {
            if (typeof m.x === "object" && m.x && typeof nb === "object" && nb && Object.keys(nb).filter((k) => !POS.has(k)).every((k) => JSON.stringify(m.x[k]) === JSON.stringify(nb[k])))
              out.push(`${path}：挪了「${itemName(nb)}」${whoLabel(nb)}`);
          }
        } else added.push(nb);
      }
      for (const nb of added) {
        // 名字一样、只改了别的字段（比如待办打勾）：说成「改了」
        const m = left.find((l) => !l.used && itemName(l.x) === itemName(nb));
        if (m && m.x && typeof m.x === "object" && nb && typeof nb === "object") {
          m.used = true;
          const what = Object.keys({ ...m.x, ...nb })
            .filter((k) => !POS.has(k) && JSON.stringify(m.x[k]) !== JSON.stringify(nb[k]))
            .map((k) => `${k} ${short(m.x[k] ?? "无")} → ${short(nb[k] ?? "无")}`);
          out.push(`${path}：改了「${itemName(nb)}」${whoLabel(nb)}：${what.join("，")}`);
        } else out.push(`${path}：新加「${itemName(nb)}」${whoLabel(nb)}`);
      }
      for (const l of left) if (!l.used) out.push(`${path}：拿掉了「${itemName(l.x)}」${whoLabel(l.x)}`);
      return;
    }
    if (a && b && typeof a === "object" && typeof b === "object") {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], path ? `${path}.${k}` : k);
      return;
    }
    if (typeof a === "string" && typeof b === "string" && /^data:image\//.test(a) && /^data:image\//.test(b)) {
      out.push(`${path || "内容"}：换了一张新的图片`);
      return;
    }
    out.push(`${path || "内容"}：${a === undefined ? "" : `「${short(a)}」→ `}「${short(b)}」`);
  };
  const blank = next && typeof next === "object" && !Array.isArray(next) ? {} : undefined;
  walk(prev ?? blank, next, "");
  return out.slice(0, 30);
}
