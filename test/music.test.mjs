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
    t.app.musicRecordPlays({ items: [{ ...one, pid: "p3", at: 3000 }], tell: true }, "screen-p");
    assert.equal(music(), before + 1);
    assert.ok(JSON.stringify(t.app.agentInbox({ limit: 200 })).includes("在听：Snowman"));
    const list = t.app.musicPlays(10).items;
    assert.deepEqual(list.map((x) => x.outcome), ["done", "skip", "done"]);
    assert.equal(list[1].pickedBy, "agent");
  } finally {
    t.done();
  }
});
