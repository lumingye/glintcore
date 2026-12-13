// 音乐（可选扩展，GLINT_DLC=music 才开）：AI 建歌单、手机整单放。
//
// 这一层不认识任何音乐平台。歌从哪来由一个「来源」决定（见 music-netease.mjs），
// 来源可以整块拿掉：拿掉以后这里照样能跑，只是没有歌。手机只认「一首歌的 id」和「一个能放的地址」。
//
// 歌单本身建在来源里（比如用户自己的网易云账号），这里只记三样：
//   1. 哪些歌单是 AI 经这里建的（只有这些能改，别的歌单一律不碰）
//   2. 每次改动记一笔（谁、什么时候、加了/删了哪几首），能撤销
//   3. 重复加的歌直接跳过
//
// 做法参考（只借思路，没有复制代码）：
// - 「每次写都记账、能撤销、重复操作不加第二遍、默认只动自己建的」参考了
//   Rainlxyl/netease-music-mcp-safe（MIT，Copyright (c) 2026 Vael-KY contributors
//   and Rain safe deployment edition contributors）的 DECISIONS.md。
// - 「凭证和取地址都留在服务器、手机只拿一个短期能放的地址；会员歌拿不到就直说，不放试听」
//   参考了 gobly2333/Freq（MIT，Copyright (c) 2026 Cici and Sunnymilk）。
// 完整的许可证原文见仓库根目录 THIRD_PARTY_NOTICES.md。

const now = (app) => app.clock();
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

export function ensureMusicTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS music_lists(
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      remote_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      removed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS music_ledger(
      id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      actor TEXT NOT NULL,
      list_id TEXT NOT NULL,
      op TEXT NOT NULL,
      tracks TEXT NOT NULL DEFAULT '[]',
      detail TEXT NOT NULL DEFAULT '{}',
      undone_at INTEGER,
      undo_of TEXT
    );
    CREATE INDEX IF NOT EXISTS music_ledger_at ON music_ledger(at);
    -- 用户在 Glint 里放过的歌（手机放完/跳过一首就记一笔）。只存歌名这类，不存别的
    CREATE TABLE IF NOT EXISTS music_plays(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pid TEXT NOT NULL UNIQUE,
      at INTEGER NOT NULL,
      device TEXT NOT NULL,
      track TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL DEFAULT '',
      list_id TEXT,
      played_ms INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      outcome TEXT NOT NULL,
      picked_by TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS music_plays_at ON music_plays(at);
    -- 「下一首放这个」：AI 塞给正在放歌的手机的歌。手机放歌时每 30 秒来取一次，插到当前这首后面
    CREATE TABLE IF NOT EXISTS music_next(
      id TEXT PRIMARY KEY,
      at INTEGER NOT NULL,
      actor TEXT NOT NULL,
      track TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      delivered_at INTEGER,
      delivered_to TEXT
    );
    -- 用户对「AI 能拿用户的音乐做什么」的开关，一项一行，由 Core 执行
    CREATE TABLE IF NOT EXISTS music_prefs(
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );
  `);
}

const PREF_DEFAULTS = {
  recordPlays: true,
  agentSeesPlays: true,
  tell: false,
  agentCanQueue: true,
  agentCanEditLists: true,
};

/** "netease:123" → { source: "netease", key: "123" } */
function splitTrack(id) {
  const m = /^([a-z][a-z0-9-]{0,19}):([A-Za-z0-9_-]{1,64})$/.exec(String(id || ""));
  if (!m) throw bad("invalid track id: " + String(id).slice(0, 80));
  return { source: m[1], key: m[2] };
}

function trackList(v, field) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw bad(field + " must be an array of track ids");
  if (v.length > 500) throw bad(field + ": at most 500 tracks at a time");
  const out = [];
  for (const x of v) {
    const id = typeof x === "object" && x ? x.id : x;
    splitTrack(id);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export const musicMethods = {
  musicEnabled() {
    return this.dlc.has("music");
  },

  /** The source, or an error that says how to switch it on. Tests may set app.musicSource directly. */
  musicSourceOrThrow() {
    if (!this.musicEnabled())
      throw bad("not found (music is an optional DLC: start the server with GLINT_DLC=music)", 404);
    if (!this.musicSource) throw bad("no music source is configured on this server", 503);
    return this.musicSource;
  },

  musicRow(id) {
    const row = this.db.prepare("SELECT * FROM music_lists WHERE id=?").get(String(id || ""));
    if (!row || row.removed_at)
      throw bad(
        "playlist not found (only playlists created through Glint can be read or changed here)",
        404,
      );
    return row;
  },

  musicRecord(actor, listId, op, tracks = [], detail = {}, undoOf = null) {
    const id = this.id();
    this.db
      .prepare(
        "INSERT INTO music_ledger(id,at,actor,list_id,op,tracks,detail,undo_of) VALUES(?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        now(this),
        String(actor || "agent"),
        listId,
        op,
        JSON.stringify(tracks),
        JSON.stringify(detail),
        undoOf,
      );
    this.audit(actor, "music." + op, { listId, count: tracks.length });
    return id;
  },

  musicLists() {
    this.musicSourceOrThrow();
    return {
      lists: this.db
        .prepare(
          "SELECT id,name,source,created_by AS createdBy,created_at AS createdAt,updated_at AS updatedAt FROM music_lists WHERE removed_at IS NULL ORDER BY updated_at DESC",
        )
        .all(),
    };
  },

  async musicList(id) {
    const src = this.musicSourceOrThrow(),
      row = this.musicRow(id);
    const keys = await src.listTracks(row.remote_id);
    const tracks = await src.tracks(keys);
    return { id: row.id, name: row.name, source: row.source, updatedAt: row.updated_at, tracks };
  },

  async musicCreateList({ name, tracks } = {}, actor) {
    const src = this.musicSourceOrThrow();
    name = String(name || "").trim();
    if (!name || name.length > 40) throw bad("name is required (at most 40 characters)");
    const want = trackList(tracks, "tracks");
    for (const t of want)
      if (splitTrack(t).source !== src.id)
        throw bad("track " + t + " is not from this server's music source (" + src.id + ")");
    const remote = String(await src.createList(name));
    const id = this.id(),
      t = now(this);
    this.db
      .prepare("INSERT INTO music_lists VALUES(?,?,?,?,?,?,?,NULL)")
      .run(id, src.id, remote, name, String(actor || "agent"), t, t);
    this.musicRecord(actor, id, "create", [], { name });
    const added = want.length ? (await this.musicEditList(id, { add: want }, actor)).added : [];
    return { id, name, added };
  },

  /** add / remove / rename one of our playlists. Tracks already there are skipped, missing ones are ignored. */
  async musicEditList(id, { add, remove, name } = {}, actor) {
    const src = this.musicSourceOrThrow(),
      row = this.musicRow(id);
    const toAdd = trackList(add, "add"),
      toRemove = trackList(remove, "remove");
    for (const t of [...toAdd, ...toRemove])
      if (splitTrack(t).source !== src.id)
        throw bad("track " + t + " is not from this playlist's source (" + src.id + ")");
    // check everything we can check locally before the first remote write
    let newName;
    if (name !== undefined) {
      newName = String(name).trim();
      if (!newName || newName.length > 40) throw bad("name must be 1 to 40 characters");
    }
    const have = new Set((await src.listTracks(row.remote_id)).map(String));
    const keyOf = (t) => splitTrack(t).key;
    const added = toAdd.filter((t) => !have.has(keyOf(t)));
    const removed = toRemove.filter((t) => have.has(keyOf(t)));
    const skipped = toAdd.filter((t) => have.has(keyOf(t)));
    const doneOps = [];
    try {
      if (added.length) {
        await src.addTracks(row.remote_id, added.map(keyOf));
        doneOps.push("add");
        this.musicRecord(actor, id, "add", added);
      }
      if (removed.length) {
        await src.removeTracks(row.remote_id, removed.map(keyOf));
        doneOps.push("remove");
        this.musicRecord(actor, id, "remove", removed);
      }
      if (newName !== undefined && newName !== row.name) {
        await src.renameList(row.remote_id, newName);
        doneOps.push("rename");
        this.db.prepare("UPDATE music_lists SET name=? WHERE id=?").run(newName, id);
        this.musicRecord(actor, id, "rename", [], { from: row.name, to: newName });
      }
    } catch (e) {
      if (doneOps.length) {
        e.done = doneOps;
        e.message += " (already done: " + doneOps.join(", ") + ")";
        this.db.prepare("UPDATE music_lists SET updated_at=? WHERE id=?").run(now(this), id);
      }
      throw e;
    }
    this.db.prepare("UPDATE music_lists SET updated_at=? WHERE id=?").run(now(this), id);
    return { id, added, removed, skipped };
  },

  /** Deletes the playlist in the source too. It can be undone: the list is created again with the same songs. */
  async musicRemoveList(id, actor) {
    const src = this.musicSourceOrThrow(),
      row = this.musicRow(id);
    const keys = await src.listTracks(row.remote_id);
    await src.deleteList(row.remote_id);
    this.db
      .prepare("UPDATE music_lists SET removed_at=?, updated_at=? WHERE id=?")
      .run(now(this), now(this), id);
    this.musicRecord(
      actor,
      id,
      "delete",
      keys.map((k) => src.id + ":" + k),
      { name: row.name },
    );
    return { id, removed: true };
  },

  musicLedger(limit = 50) {
    const n = Math.max(1, Math.min(500, Number(limit) || 50));
    return {
      entries: this.db
        .prepare(
          "SELECT l.id,l.at,l.actor,l.list_id AS listId,m.name AS listName,l.op,l.tracks,l.detail,l.undone_at AS undoneAt,l.undo_of AS undoOf FROM music_ledger l LEFT JOIN music_lists m ON m.id=l.list_id ORDER BY l.at DESC, l.rowid DESC LIMIT ?",
        )
        .all(n)
        .map((e) => ({ ...e, tracks: JSON.parse(e.tracks), detail: JSON.parse(e.detail) })),
    };
  },

  /** Undo one ledger entry (default: the newest one not yet undone). Undoing is itself recorded. */
  async musicUndo({ entryId } = {}, actor) {
    const src = this.musicSourceOrThrow();
    const e = entryId
      ? this.db.prepare("SELECT * FROM music_ledger WHERE id=?").get(String(entryId))
      : this.db
          .prepare(
            "SELECT * FROM music_ledger WHERE undone_at IS NULL AND undo_of IS NULL ORDER BY at DESC, rowid DESC LIMIT 1",
          )
          .get();
    if (!e) throw bad("nothing to undo", 404);
    if (e.undone_at) throw bad("this change was already undone", 409);
    if (e.undo_of) throw bad("an undo cannot itself be undone; make the change again instead", 409);
    const tracks = JSON.parse(e.tracks),
      detail = JSON.parse(e.detail);
    const row = this.db.prepare("SELECT * FROM music_lists WHERE id=?").get(e.list_id);
    if (!row) throw bad("playlist not found", 404);
    const keys = tracks.map((t) => splitTrack(t).key);
    if (e.op === "delete") {
      if (!row.removed_at) throw bad("playlist is not deleted", 409);
      const remote = String(await src.createList(row.name));
      if (keys.length) await src.addTracks(remote, keys);
      this.db
        .prepare("UPDATE music_lists SET remote_id=?, removed_at=NULL, updated_at=? WHERE id=?")
        .run(remote, now(this), row.id);
    } else {
      if (row.removed_at) throw bad("the playlist was deleted; undo the delete first", 409);
      if (e.op === "create") {
        await src.deleteList(row.remote_id);
        this.db
          .prepare("UPDATE music_lists SET removed_at=?, updated_at=? WHERE id=?")
          .run(now(this), now(this), row.id);
      } else if (e.op === "add") {
        await src.removeTracks(row.remote_id, keys);
      } else if (e.op === "remove") {
        const have = new Set((await src.listTracks(row.remote_id)).map(String));
        const back = keys.filter((k) => !have.has(k));
        if (back.length) await src.addTracks(row.remote_id, back);
      } else if (e.op === "rename") {
        await src.renameList(row.remote_id, detail.from);
        this.db.prepare("UPDATE music_lists SET name=? WHERE id=?").run(detail.from, row.id);
      } else throw bad("cannot undo " + e.op, 409);
    }
    this.db.prepare("UPDATE music_ledger SET undone_at=? WHERE id=?").run(now(this), e.id);
    this.musicRecord(actor, e.list_id, "undo", tracks, { op: e.op }, e.id);
    return { undone: e.id, op: e.op, listId: e.list_id };
  },

  async musicSearch(q, limit = 10) {
    const src = this.musicSourceOrThrow();
    q = String(q || "").trim();
    if (!q || q.length > 100) throw bad("q is required (at most 100 characters)");
    return { tracks: await src.search(q, Math.max(1, Math.min(30, Number(limit) || 10))) };
  },

  /** A short-lived playable address. { url, expiresAt } or an error with a reason: vip / login / unavailable. */
  async musicStream(trackId) {
    const src = this.musicSourceOrThrow(),
      { source, key } = splitTrack(trackId);
    if (source !== src.id) throw bad("unknown source: " + source, 404);
    return src.streamUrl(key);
  },

  /** Queue a song to play right after the current one on the phone. It waits until the phone is playing. */
  async musicQueueNext({ track, note } = {}, actor) {
    const src = this.musicSourceOrThrow(),
      { source, key } = splitTrack(track);
    if (source !== src.id) throw bad("unknown source: " + source, 404);
    note = String(note || "").trim();
    if (note.length > 80) throw bad("note: at most 80 characters");
    const [t] = await src.tracks([key]);
    if (!t) throw bad("no such song", 404);
    const id = this.id();
    this.db
      .prepare("INSERT INTO music_next(id,at,actor,track,note) VALUES(?,?,?,?,?)")
      .run(id, now(this), String(actor || "agent"), JSON.stringify(t), note);
    this.audit(actor, "music.next", { track: t.id });
    return { id, track: t, note };
  },

  /** What is waiting for the phone (oldest first). The phone acknowledges after it has queued them. */
  musicPendingNext() {
    this.musicSourceOrThrow();
    return {
      items: this.db
        .prepare(
          "SELECT id,at,actor,track,note FROM music_next WHERE delivered_at IS NULL ORDER BY at, rowid LIMIT 20",
        )
        .all()
        .map((r) => ({
          id: r.id,
          at: r.at,
          from: r.actor,
          note: r.note,
          track: JSON.parse(r.track),
        })),
    };
  },

  musicAckNext(ids, device) {
    if (!Array.isArray(ids)) throw bad("ids must be an array");
    const st = this.db.prepare(
      "UPDATE music_next SET delivered_at=?, delivered_to=? WHERE id=? AND delivered_at IS NULL",
    );
    let n = 0;
    for (const id of ids.slice(0, 50))
      n += Number(st.run(now(this), String(device || ""), String(id)).changes || 0);
    return { acked: n };
  },

  /** Songs queued for the phone, delivered or not (for the agent to see what happened). */
  musicNextLog(limit = 20) {
    const n = Math.max(1, Math.min(200, Number(limit) || 20));
    return {
      items: this.db
        .prepare(
          "SELECT id,at,actor,track,note,delivered_at AS deliveredAt FROM music_next ORDER BY at DESC, rowid DESC LIMIT ?",
        )
        .all(n)
        .map((r) => ({ ...r, track: JSON.parse(r.track) })),
    };
  },

  /**
   * The phone reports songs it played. Stored for the agent to look at when it wants; only when the
   * owner turned on "tell" does each song also leave a note in the agent's inbox. Retries are harmless.
   */
  musicRecordPlays({ items } = {}, device) {
    this.musicSourceOrThrow();
    if (!Array.isArray(items)) throw bad("items must be an array");
    const prefs = this.musicPrefs();
    const tell = prefs.tell;
    const cut = (v, n) => String(v ?? "").slice(0, n);
    const st = this.db.prepare(
      "INSERT OR IGNORE INTO music_plays(pid,at,device,track,title,artist,list_id,played_ms,duration_ms,outcome,picked_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    );
    let saved = 0;
    const ids = [],
      rejected = [];
    const seen = items.slice(0, 100);
    for (const it of seen) {
      const t = it?.track || {};
      if (!it?.pid) {
        rejected.push({ pid: null, reason: "missing pid" });
        continue;
      }
      if (!/^[a-z0-9]+:[^\s]+$/i.test(String(t.id || ""))) {
        rejected.push({ pid: cut(it.pid, 64), reason: "invalid track id" });
        continue;
      }
      if (!prefs.recordPlays) {
        ids.push(cut(it.pid, 64)); // 不记，但让手机把它清掉
        continue;
      }
      const outcome = ["done", "skip", "stop"].includes(it.outcome) ? it.outcome : "skip";
      const row = {
        at: Number(it.at) || now(this),
        title: cut(t.title, 200),
        artist: cut(t.artist, 200),
        played: Math.max(0, Math.round(Number(it.playedMs) || 0)),
        dur: Math.max(0, Math.round(Number(t.durationMs) || 0)),
        from: cut(t.from, 40),
      };
      const r = st.run(
        cut(it.pid, 64),
        row.at,
        String(device || ""),
        cut(t.id, 80),
        row.title,
        row.artist,
        it.listId ? cut(it.listId, 80) : null,
        row.played,
        row.dur,
        outcome,
        row.from,
      );
      ids.push(cut(it.pid, 64));
      if (!r.changes) continue;
      saved++;
      if (tell && this.noteForAgent) {
        const how = { done: "放完了", skip: "跳过了", stop: "停在这首" }[outcome];
        const picked = row.from ? "（你塞的）" : "";
        this.noteForAgent({
          device: String(device || "") || null,
          kind: "music",
          text: `在听：${row.title} — ${row.artist}${picked}，${how}`,
        });
      }
    }
    const out = { saved, ids, rejected };
    if (items.length > seen.length) out.more = true;
    return out;
  },

  /** The owner's music switches, with defaults filled in. */
  musicPrefs() {
    const out = { ...PREF_DEFAULTS };
    for (const r of this.db.prepare("SELECT key,value FROM music_prefs").all())
      if (r.key in out) out[r.key] = !!r.value;
    return out;
  },

  /** Partial update; every given value must be a boolean and every key a known switch. */
  musicSetPrefs(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("body must be an object");
    const keys = Object.keys(body);
    if (!keys.length) throw bad("no prefs given");
    for (const k of keys) {
      if (!(k in PREF_DEFAULTS)) throw bad("unknown pref: " + k.slice(0, 40));
      if (typeof body[k] !== "boolean") throw bad(k + " must be true or false");
    }
    const st = this.db.prepare("INSERT OR REPLACE INTO music_prefs(key,value) VALUES(?,?)");
    for (const k of keys) st.run(k, body[k] ? 1 : 0);
    return this.musicPrefs();
  },

  musicClearPlays() {
    return { cleared: this.db.prepare("DELETE FROM music_plays").run().changes };
  },

  /** Recent plays, newest first. */
  musicPlays(limit = 50) {
    const n = Math.max(1, Math.min(500, Number(limit) || 50));
    return {
      items: this.db
        .prepare(
          "SELECT at,device,track,title,artist,list_id AS listId,played_ms AS playedMs,duration_ms AS durationMs,outcome,picked_by AS pickedBy FROM music_plays ORDER BY at DESC, id DESC LIMIT ?",
        )
        .all(n),
    };
  },

  /** Take back a queued song before the phone picks it up. */
  musicCancelNext(id) {
    const r = this.db
      .prepare("DELETE FROM music_next WHERE id=? AND delivered_at IS NULL")
      .run(String(id || ""));
    if (!r.changes) throw bad("not found or already on the phone", 404);
    return { cancelled: true };
  },

  async musicLyric(trackId) {
    const src = this.musicSourceOrThrow(),
      { source, key } = splitTrack(trackId);
    if (source !== src.id) throw bad("unknown source: " + source, 404);
    return (src.lyric && (await src.lyric(key))) || { lrc: "", tlrc: "" };
  },
};

/** HTTP for /api/music/*. Returns true when it answered. Phones only read; writing needs content.write. */
export async function musicRoute(req, res, url, ctx) {
  try {
    return await musicRouteInner(req, res, url, ctx);
  } catch (e) {
    // 放不了的歌要告诉手机为什么（vip / login / unavailable），别的错误照常交给外层
    if (e.reason || e.done)
      return (
        ctx.send(res, e.status || 502, {
          error: String(e.message),
          ...(e.reason ? { reason: e.reason } : {}),
          ...(e.done ? { done: e.done } : {}),
        }),
        true
      );
    throw e;
  }
}

async function musicRouteInner(req, res, url, { app, auth, send, parseBody }) {
  const p = url.pathname,
    m = req.method,
    done = (status, body) => (send(res, status, body), true);
  const isScreen = (a) => String(a.name).startsWith("screen-");
  // 用户关掉的开关：AI 的钥匙一律 403 user_off，手机自己的钥匙不受限
  const userOff = (actor, pref) => {
    if (isScreen(actor) || app.musicPrefs()[pref]) return;
    throw Object.assign(new Error("the user turned this off"), { status: 403, reason: "user_off" });
  };
  if (!p.startsWith("/api/music/") && p !== "/api/music") return false;
  if (!app.musicEnabled())
    return done(404, {
      error: "not found (music is an optional DLC: start the server with GLINT_DLC=music)",
    });
  const rest = p.slice("/api/music/".length).split("/").map(decodeURIComponent);
  if (rest[0] === "lists" && rest.length === 1) {
    if (m === "GET") return (auth(req), done(200, app.musicLists()));
    if (m === "POST") {
      const actor = auth(req, "content.write");
      userOff(actor, "agentCanEditLists");
      return done(201, await app.musicCreateList(await parseBody(req), actor.name));
    }
  }
  if (rest[0] === "lists" && rest.length === 2) {
    if (m === "GET") return (auth(req), done(200, await app.musicList(rest[1])));
    if (m === "POST") {
      const actor = auth(req, "content.write");
      userOff(actor, "agentCanEditLists");
      return done(200, await app.musicEditList(rest[1], await parseBody(req), actor.name));
    }
    if (m === "DELETE") {
      const actor = auth(req, "content.write");
      userOff(actor, "agentCanEditLists");
      return done(200, await app.musicRemoveList(rest[1], actor.name));
    }
  }
  if (rest[0] === "ledger" && m === "GET") {
    auth(req, "content.write");
    return done(200, app.musicLedger(url.searchParams.get("limit")));
  }
  if (rest[0] === "undo" && m === "POST") {
    const actor = auth(req, "content.write");
    userOff(actor, "agentCanEditLists");
    return done(200, await app.musicUndo(await parseBody(req), actor.name));
  }
  if (rest[0] === "search" && m === "GET") {
    auth(req);
    return done(
      200,
      await app.musicSearch(url.searchParams.get("q"), url.searchParams.get("limit")),
    );
  }
  if (rest[0] === "stream" && rest.length === 2 && m === "GET") {
    auth(req);
    return done(200, await app.musicStream(rest[1]));
  }
  if (rest[0] === "lyric" && rest.length === 2 && m === "GET") {
    auth(req);
    return done(200, await app.musicLyric(rest[1]));
  }
  // 下一首：AI 塞歌（content.write），手机来取（只认手机自己的钥匙）、取完确认
  if (rest[0] === "next" && rest.length === 1) {
    if (m === "POST") {
      const actor = auth(req, "content.write");
      userOff(actor, "agentCanQueue");
      return done(201, await app.musicQueueNext(await parseBody(req), actor.name));
    }
    if (m === "GET") {
      const actor = auth(req);
      if (actor.name.startsWith("screen-")) return done(200, app.musicPendingNext());
      auth(req, "content.write");
      return done(200, app.musicNextLog(url.searchParams.get("limit")));
    }
  }
  if (rest[0] === "next" && rest[1] === "ack" && m === "POST") {
    const actor = auth(req);
    if (!actor.name.startsWith("screen-")) auth(req, "content.write");
    return done(200, app.musicAckNext((await parseBody(req)).ids, actor.name));
  }
  // 放过的歌：手机报上来（手机自己的钥匙），AI 想看再看（content.write）
  if (rest[0] === "plays" && rest.length === 1) {
    if (m === "POST") {
      const actor = auth(req);
      if (!isScreen(actor)) auth(req, "content.write");
      return done(200, app.musicRecordPlays(await parseBody(req), actor.name));
    }
    if (m === "GET") {
      const actor = auth(req);
      if (!isScreen(actor)) auth(req, "content.write");
      userOff(actor, "agentSeesPlays");
      return done(200, app.musicPlays(url.searchParams.get("limit")));
    }
    if (m === "DELETE") {
      const actor = auth(req);
      if (!isScreen(actor)) return done(403, { error: "only the phone can clear play history" });
      return done(200, app.musicClearPlays());
    }
  }
  // 开关：手机和 AI 都能读（AI 好知道自己被允许做什么），只有手机能改
  if (rest[0] === "prefs" && rest.length === 1) {
    if (m === "GET") {
      const actor = auth(req);
      if (!isScreen(actor)) auth(req, "content.write");
      return done(200, app.musicPrefs());
    }
    if (m === "POST") {
      const actor = auth(req);
      if (!isScreen(actor)) return done(403, { error: "only the phone can change these switches" });
      return done(200, app.musicSetPrefs(await parseBody(req)));
    }
  }
  if (rest[0] === "next" && rest.length === 2 && m === "DELETE") {
    auth(req, "content.write");
    return done(200, app.musicCancelNext(rest[1]));
  }
  return done(404, { error: "not found" });
}
