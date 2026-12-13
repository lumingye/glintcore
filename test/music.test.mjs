process.env.GLINT_MUSIC_SOURCE = "none"; // 不连网易云，用下面的假来源
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreApp } from "../server/core.mjs";

function fakeSource() {
  const lists = new Map();
  let next = 100;
  const calls = [];
  return {
    calls,
    lists,
    id: "netease",
    async search(q) {
      return [{ id: "netease:1", title: q }];
    },
    async tracks(keys) {
      return keys.map((k) => ({ id: "netease:" + k, title: "song " + k }));
    },
    async streamUrl(key) {
      if (key === "9") throw Object.assign(new Error("needs membership"), { status: 409, reason: "vip" });
      return { url: "https://example.invalid/" + key + ".mp3", expiresAt: 1 };
    },
    async lyric() {
      return { lrc: "[00:01.00]hi", tlrc: "" };
    },
    async listTracks(id) {
      if (!lists.has(id)) throw new Error("no such remote list");
      return [...lists.get(id).tracks];
    },
    async createList(name) {
      const id = String(next++);
      lists.set(id, { name, tracks: [] });
      calls.push(["create", id]);
      return id;
    },
    async addTracks(id, keys) {
      calls.push(["add", id, keys]);
      lists.get(id).tracks.push(...keys);
    },
    async removeTracks(id, keys) {
      calls.push(["remove", id, keys]);
      const l = lists.get(id);
      l.tracks = l.tracks.filter((k) => !keys.includes(k));
    },
    async renameList(id, name) {
      lists.get(id).name = name;
    },
    async deleteList(id) {
      calls.push(["delete", id]);
      lists.delete(id);
    },
  };
}

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "music-"));
  let now = 1_000;
  const app = new CoreApp({ dbPath: join(dir, "core.sqlite"), clock: () => (now += 10), dlc: "music" });
  app.musicSource = fakeSource();
  return { app, src: app.musicSource, done: () => (app.close(), rmSync(dir, { recursive: true, force: true })) };
}

test("music is off unless the DLC is on", async () => {
  const dir = mkdtempSync(join(tmpdir(), "music-off-"));
  const app = new CoreApp({ dbPath: join(dir, "core.sqlite"), dlc: "" });
  try {
    assert.throws(() => app.musicLists(), (e) => e.status === 404);
  } finally {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("create, add skips duplicates, ledger and undo", async () => {
  const t = fresh();
  try {
    const made = await t.app.musicCreateList({ name: "给你的", tracks: ["netease:1", "netease:2", "netease:2"] }, "agent");
    assert.deepEqual(made.added, ["netease:1", "netease:2"]);
    const remote = [...t.src.lists.keys()][0];
    assert.deepEqual(t.src.lists.get(remote).tracks, ["1", "2"]);

    const again = await t.app.musicEditList(made.id, { add: ["netease:2", "netease:3"] }, "agent");
    assert.deepEqual(again.added, ["netease:3"]);
    assert.deepEqual(again.skipped, ["netease:2"]);

    const gone = await t.app.musicEditList(made.id, { remove: ["netease:1", "netease:404"] }, "agent");
    assert.deepEqual(gone.removed, ["netease:1"]);

    const list = await t.app.musicList(made.id);
    assert.deepEqual(list.tracks.map((x) => x.id), ["netease:2", "netease:3"]);

    // undo the remove → song 1 comes back
    const u1 = await t.app.musicUndo({}, "agent");
    assert.equal(u1.op, "remove");
    assert.ok(t.src.lists.get(remote).tracks.includes("1"));
    // next undo: the add of 3
    const u2 = await t.app.musicUndo({}, "agent");
    assert.equal(u2.op, "add");
    assert.ok(!t.src.lists.get(remote).tracks.includes("3"));
    // an undone entry cannot be undone twice
    await assert.rejects(t.app.musicUndo({ entryId: u2.undone }, "agent"), (e) => e.status === 409);

    const ledger = t.app.musicLedger().entries;
    assert.ok(ledger.some((e) => e.op === "undo" && e.undoOf === u1.undone));
  } finally {
    t.done();
  }
});

test("only our own playlists can be touched", async () => {
  const t = fresh();
  try {
    t.src.lists.set("555", { name: "hers", tracks: ["7"] });
    await assert.rejects(t.app.musicEditList("555", { add: ["netease:1"] }, "agent"), (e) => e.status === 404);
    await assert.rejects(t.app.musicRemoveList("555", "agent"), (e) => e.status === 404);
    assert.deepEqual(t.src.lists.get("555").tracks, ["7"]);
    assert.ok(!t.src.calls.some((c) => c[1] === "555"));
  } finally {
    t.done();
  }
});

test("delete and undo the delete brings the songs back", async () => {
  const t = fresh();
  try {
    const made = await t.app.musicCreateList({ name: "a", tracks: ["netease:1", "netease:2"] }, "agent");
    await t.app.musicRemoveList(made.id, "agent");
    assert.equal(t.app.musicLists().lists.length, 0);
    await t.app.musicUndo({}, "agent");
    const list = await t.app.musicList(made.id);
    assert.deepEqual(list.tracks.map((x) => x.id), ["netease:1", "netease:2"]);
  } finally {
    t.done();
  }
});

test("stream and bad ids", async () => {
  const t = fresh();
  try {
    assert.match((await t.app.musicStream("netease:5")).url, /5\.mp3$/);
    await assert.rejects(t.app.musicStream("netease:9"), (e) => e.reason === "vip");
    await assert.rejects(t.app.musicStream("spotify:1"), (e) => e.status === 404);
    await assert.rejects(t.app.musicStream("../etc"), (e) => e.status === 400);
    await assert.rejects(t.app.musicCreateList({ name: "x", tracks: ["qq:1"] }, "agent"), (e) => e.status === 400);
    assert.ok(!t.src.calls.some((c) => c[0] === "create"), "nothing is created when a track is from another source");
  } finally {
    t.done();
  }
});

test("http: a song that cannot be played says why", async () => {
  const { musicRoute } = await import("../server/core/music.mjs");
  const t = fresh();
  try {
    let sent;
    const res = {};
    const ctx = { app: t.app, auth: () => ({ name: "screen-x" }), send: (_r, status, body) => (sent = { status, body }), parseBody: async () => ({}) };
    const url = new URL("http://x/api/music/stream/netease:9");
    assert.equal(await musicRoute({ method: "GET" }, res, url, ctx), true);
    assert.deepEqual(sent, { status: 409, body: { error: "needs membership", reason: "vip" } });
    assert.equal(await musicRoute({ method: "GET" }, res, new URL("http://x/api/screen/current"), ctx), false);
  } finally {
    t.done();
  }
});

test("queue next: wait for the phone, ack once, cancel before pickup", async () => {
  const t = fresh();
  try {
    const a = await t.app.musicQueueNext({ track: "netease:7", note: "下雪了" }, "agent");
    const b = await t.app.musicQueueNext({ track: "netease:8" }, "agent");
    assert.equal(a.track.id, "netease:7");
    assert.deepEqual(t.app.musicPendingNext().items.map((x) => x.track.id), ["netease:7", "netease:8"]);
    assert.equal(t.app.musicPendingNext().items[0].note, "下雪了");
    t.app.musicCancelNext(b.id);
    assert.equal(t.app.musicAckNext([a.id], "screen-p").acked, 1);
    assert.equal(t.app.musicAckNext([a.id], "screen-p").acked, 0);
    assert.equal(t.app.musicPendingNext().items.length, 0);
    assert.throws(() => t.app.musicCancelNext(a.id), (e) => e.status === 404);
    await assert.rejects(t.app.musicQueueNext({ track: "netease:1", note: "x".repeat(81) }, "j"), (e) => e.status === 400);
  } finally {
    t.done();
  }
});

test("plays: stored once, readable, inbox note only when told", async () => {
  const t = fresh();
  try {
    const one = { pid: "p1", at: 1000, track: { id: "netease:7", title: "Snowman", artist: "Sia", durationMs: 160000 }, playedMs: 160000, outcome: "done" };
    assert.equal(t.app.musicRecordPlays({ items: [one] }, "screen-p").saved, 1);
    assert.equal(t.app.musicRecordPlays({ items: [one] }, "screen-p").saved, 0);
    assert.equal(t.app.musicRecordPlays({ items: [{ pid: "bad", track: { id: "no spaces allowed here" } }] }, "screen-p").saved, 0);
    const music = () => t.app.agentInbox({ limit: 200, kinds: ["music"] }).filter((x) => x.kind === "music").length;
    const before = music();
    t.app.musicRecordPlays({ items: [{ ...one, pid: "p2", at: 2000, outcome: "skip", playedMs: 9000, track: { ...one.track, from: "agent" } }] }, "screen-p");
    assert.equal(music(), before);
    t.app.musicRecordPlays({ items: [{ ...one, pid: "px", at: 2500 }], tell: true }, "screen-p"); // body flag is ignored
    assert.equal(music(), before);
    t.app.musicSetPrefs({ tell: true });
    t.app.musicRecordPlays({ items: [{ ...one, pid: "p3", at: 3000 }] }, "screen-p");
    assert.equal(music(), before + 1);
    assert.ok(JSON.stringify(t.app.agentInbox({ limit: 200 })).includes("在听：Snowman"));
    const list = t.app.musicPlays(10).items;
    assert.deepEqual(list.map((x) => x.outcome), ["done", "done", "skip", "done"]);
    assert.equal(list[2].pickedBy, "agent");
  } finally {
    t.done();
  }
});

test("plays: 101 items, the 101st is not stored and not in ids, resend stores it", async () => {
  const t = fresh();
  try {
    const mk = (i) => ({ pid: "b" + i, at: 1000 + i, track: { id: "netease:" + i, title: "t" + i, artist: "a" }, playedMs: 1, outcome: "done" });
    const items = Array.from({ length: 101 }, (_, i) => mk(i));
    const r = t.app.musicRecordPlays({ items }, "screen-p");
    assert.equal(r.saved, 100);
    assert.equal(r.ids.length, 100);
    assert.ok(!r.ids.includes("b100"));
    assert.equal(r.more, true);
    assert.deepEqual(r.rejected, []);
    const r2 = t.app.musicRecordPlays({ items: [items[100]] }, "screen-p");
    assert.equal(r2.saved, 1);
    assert.deepEqual(r2.ids, ["b100"]);
    assert.equal(r2.more, undefined);
    assert.equal(t.app.musicPlays(500).items.length, 101);
  } finally {
    t.done();
  }
});

test("plays: an already stored pid is in ids with saved 0; invalid items are rejected by name", async () => {
  const t = fresh();
  try {
    const one = { pid: "p1", at: 1000, track: { id: "netease:7", title: "S", artist: "A" }, outcome: "done" };
    t.app.musicRecordPlays({ items: [one] }, "screen-p");
    const r = t.app.musicRecordPlays(
      { items: [one, { pid: "bad", track: { id: "no spaces here" } }, { track: { id: "netease:1" } }] },
      "screen-p",
    );
    assert.equal(r.saved, 0);
    assert.deepEqual(r.ids, ["p1"]);
    assert.equal(r.rejected.length, 2);
    assert.equal(r.rejected[0].pid, "bad");
    assert.ok(r.rejected[0].reason);
    assert.equal(r.more, undefined);
  } finally {
    t.done();
  }
});

test("edit list: a bad name with add or remove changes nothing, locally or remotely", async () => {
  const t = fresh();
  try {
    const made = await t.app.musicCreateList({ name: "keep", tracks: ["netease:1", "netease:2"] }, "agent");
    const snap = () => ({
      list: t.app.db.prepare("SELECT * FROM music_lists WHERE id=?").get(made.id),
      ledger: t.app.db.prepare("SELECT COUNT(*) n FROM music_ledger").get().n,
      remote: JSON.stringify([...t.src.lists.entries()]),
      calls: t.src.calls.length,
    });
    const before = snap();
    await assert.rejects(t.app.musicEditList(made.id, { add: ["netease:3"], name: "   " }, "agent"), (e) => e.status === 400);
    await assert.rejects(
      t.app.musicEditList(made.id, { remove: ["netease:1"], name: "x".repeat(41) }, "agent"),
      (e) => e.status === 400,
    );
    assert.deepEqual(snap(), before);
  } finally {
    t.done();
  }
});

test("edit list: a remote failure midway says which steps already happened", async () => {
  const t = fresh();
  try {
    const made = await t.app.musicCreateList({ name: "keep", tracks: ["netease:1"] }, "agent");
    t.src.removeTracks = async () => {
      throw Object.assign(new Error("remote down"), { status: 502 });
    };
    await assert.rejects(
      t.app.musicEditList(made.id, { add: ["netease:5"], remove: ["netease:1"] }, "agent"),
      (e) => e.status === 502 && JSON.stringify(e.done) === '["add"]',
    );
  } finally {
    t.done();
  }
});

// ---- 用户开关：由 Core 执行 ----
import { musicRoute } from "../server/core/music.mjs";

async function call(t, method, path, key, body) {
  let out;
  const ctx = {
    app: t.app,
    auth: (req, scope) => {
      if (scope && key === "viewer") throw Object.assign(new Error("forbidden"), { status: 403 });
      return { name: key };
    },
    send: (res, status, b) => (out = { status, body: b }),
    parseBody: async () => body,
  };
  const url = new URL("http://x" + path);
  await musicRoute({ method }, {}, url, ctx);
  return out;
}
const play = (pid) => ({ pid, at: 1, track: { id: "netease:7", title: "S", artist: "A" }, playedMs: 1, outcome: "done" });

test("prefs: defaults, partial update, validation, agent cannot write", async () => {
  const t = fresh();
  try {
    const want = { recordPlays: true, agentSeesPlays: true, tell: false, agentCanQueue: true, agentCanEditLists: true };
    assert.deepEqual((await call(t, "GET", "/api/music/prefs", "screen-p")).body, want);
    assert.deepEqual((await call(t, "GET", "/api/music/prefs", "agent")).body, want);
    assert.deepEqual((await call(t, "POST", "/api/music/prefs", "screen-p", { tell: true })).body, { ...want, tell: true });
    assert.equal((await call(t, "POST", "/api/music/prefs", "agent", { tell: false })).status, 403);
    assert.equal((await call(t, "GET", "/api/music/prefs", "screen-p")).body.tell, true);
    await assert.rejects(call(t, "POST", "/api/music/prefs", "screen-p", { tell: "yes" }), (e) => e.status === 400);
    await assert.rejects(call(t, "POST", "/api/music/prefs", "screen-p", { nope: true }), (e) => e.status === 400);
  } finally {
    t.done();
  }
});

test("prefs: each switch blocks the agent and never the phone", async () => {
  const t = fresh();
  try {
    await call(t, "POST", "/api/music/prefs", "screen-p", { agentSeesPlays: false, agentCanQueue: false, agentCanEditLists: false });
    const made = await t.app.musicCreateList({ name: "x", tracks: ["netease:1"] }, "screen-p");
    for (const [who, expect] of [["agent", 403], ["screen-p", null]]) {
      const r = await call(t, "GET", "/api/music/plays", who);
      assert.equal(r.status, expect ?? 200);
      if (expect) assert.equal(r.body.reason, "user_off");
      const q = await call(t, "POST", "/api/music/next", who, { track: "netease:2" });
      assert.equal(q.status, expect ?? 201);
      if (expect) assert.equal(q.body.reason, "user_off");
      const c = await call(t, "POST", "/api/music/lists", who, { name: "n", tracks: ["netease:1"] });
      assert.equal(c.status, expect ?? 201);
      if (expect) assert.equal(c.body.reason, "user_off");
      const e = await call(t, "POST", "/api/music/lists/" + made.id, who, { add: ["netease:3"] });
      assert.equal(e.status, expect ?? 200);
      if (expect) assert.equal(e.body.reason, "user_off");
    }
    assert.equal((await call(t, "DELETE", "/api/music/lists/" + made.id, "agent")).body.reason, "user_off");
    assert.equal((await call(t, "GET", "/api/music/next", "screen-p")).status, 200);
    // switching back on lets the agent through again
    await call(t, "POST", "/api/music/prefs", "screen-p", { agentSeesPlays: true });
    assert.equal((await call(t, "GET", "/api/music/plays", "agent")).status, 200);
  } finally {
    t.done();
  }
});

test("prefs: recordPlays off discards but still returns ids; delete clears; agent cannot delete", async () => {
  const t = fresh();
  try {
    await call(t, "POST", "/api/music/prefs", "screen-p", { recordPlays: false });
    const r = await call(t, "POST", "/api/music/plays", "screen-p", { items: [play("a"), play("b"), { pid: "c", track: { id: "bad id" } }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.saved, 0);
    assert.deepEqual(r.body.ids, ["a", "b"]);
    assert.equal(r.body.rejected.length, 1);
    assert.equal(t.app.musicPlays(10).items.length, 0);
    await call(t, "POST", "/api/music/prefs", "screen-p", { recordPlays: true });
    await call(t, "POST", "/api/music/plays", "screen-p", { items: [play("a"), play("b")] });
    assert.equal(t.app.musicPlays(10).items.length, 2);
    assert.equal((await call(t, "DELETE", "/api/music/plays", "agent")).status, 403);
    assert.equal(t.app.musicPlays(10).items.length, 2);
    assert.equal((await call(t, "DELETE", "/api/music/plays", "screen-p")).body.cleared, 2);
    assert.equal(t.app.musicPlays(10).items.length, 0);
  } finally {
    t.done();
  }
});
