process.env.GLINT_DLC ??= "study"; // 这些测试也覆盖学习扩展
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreApp } from "../server/core.mjs";

const PNG_1x1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function fresh(start = 1_000_000) {
  const dir = mkdtempSync(join(tmpdir(), "screen-cards-"));
  let now = start;
  const app = new CoreApp({ dbPath: join(dir, "core.sqlite"), clock: () => now });
  return { app, dir, set: (t) => (now = t), done: () => (app.close(), rmSync(dir, { recursive: true, force: true })) };
}

test("screen card put, replace bumps rev, current orders by priority", () => {
  const t = fresh();
  try {
    const a = t.app.putScreenCard({ id: "letter", title: "信", html: "<p>hi</p>" }, "agent");
    assert.equal(a.rev, 1);
    assert.deepEqual(a.files, ["index.html"]);
    const a2 = t.app.putScreenCard({ id: "letter", html: "<p>hi again</p>" }, "agent");
    assert.equal(a2.rev, 2);
    t.app.putScreenCard({ id: "news", html: "<p>n</p>", priority: 5 }, "agent");
    const cur = t.app.currentScreenCards();
    assert.deepEqual(cur.cards.map((c) => c.id), ["news", "letter"]);
    assert.equal(t.app.screenCardFile("letter", "index.html").data.toString(), "<p>hi again</p>");
    t.app.putScreenCard({ id: "old-one", html: "<p>o</p>", priority: -5 }, "agent");
    t.app.assignScreenWidget({ device: "ph", slot: 1, cardId: "old-one" }, "agent");
    for (let k = 0; k < 22; k++) t.app.putScreenCard({ id: "many" + k, html: "<p>m</p>" }, "agent");
    assert.ok(!t.app.currentScreenCards().cards.some((c) => c.id === "old-one"));
    assert.ok(t.app.currentScreenCards("ph").cards.some((c) => c.id === "old-one"));
    const e = t.app.putScreenCard({ id: "todo", html: "<p>t</p>", pages: { "edit.html": "<p>edit</p>" } }, "agent");
    assert.deepEqual(e.files, ["index.html", "edit.html"]);
    assert.equal(e.silent, false);
    assert.equal(t.app.putScreenCard({ id: "quiet", html: "<p>q</p>", silent: true }, "agent").silent, true);
    assert.equal(t.app.screenCardFile("todo", "edit.html").data.toString(), "<p>edit</p>");
    assert.throws(() => t.app.putScreenCard({ id: "x", html: "<p/>", pages: { "a.js": "1" } }), /invalid page/);
  } finally {
    t.done();
  }
});

test("screen card show window and nextChangeAt", () => {
  const t = fresh(1000);
  try {
    t.app.putScreenCard({ id: "surprise", html: "x", showFrom: 5000, showUntil: 9000 }, "a");
    let cur = t.app.currentScreenCards();
    assert.equal(cur.cards.length, 0);
    assert.equal(cur.nextChangeAt, 5000);
    t.set(6000);
    cur = t.app.currentScreenCards();
    assert.deepEqual(cur.cards.map((c) => c.id), ["surprise"]);
    assert.equal(cur.nextChangeAt, 9000);
    t.set(9000);
    assert.equal(t.app.currentScreenCards().cards.length, 0);
    assert.throws(() => t.app.putScreenCard({ html: "x", showFrom: 10, showUntil: 5 }, "a"), /showUntil/);
  } finally {
    t.done();
  }
});

test("screen card files map to assets and reject bad paths", () => {
  const t = fresh();
  try {
    const up = t.app.uploadAsset({ name: "bg.png", mimeType: "image/png", dataBase64: PNG_1x1 }, "a");
    const c = t.app.putScreenCard({ id: "c", html: "<img src='bg.png'>", files: { "img/bg.png": up.asset.id } }, "a");
    assert.deepEqual(c.files, ["index.html", "img/bg.png"]);
    const f = t.app.screenCardFile("c", "img/bg.png");
    assert.equal(f.mimeType, "image/png");
    assert.ok(f.data.length > 0);
    assert.throws(() => t.app.screenCardFile("c", "nope.png"), /not found/);
    assert.throws(() => t.app.putScreenCard({ html: "x", files: { "../x": up.asset.id } }, "a"), /invalid file path/);
    assert.throws(() => t.app.putScreenCard({ html: "x", files: { "a.png": "missing" } }, "a"), /asset not found/);
    assert.throws(() => t.app.putScreenCard({ id: "bad/id", html: "x" }, "a"), /invalid id/);
  } finally {
    t.done();
  }
});

test("archive hides a card; events are idempotent", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "c", html: "x" }, "a");
    t.app.archiveScreenCard("c", "a");
    assert.equal(t.app.currentScreenCards().cards.length, 0);
    assert.equal(t.app.listScreenCards({ includeArchived: true }).length, 1);
    const ev = { eventKey: "k1", cardId: "c", rev: 1, action: "flip", state: "front", at: 5 };
    assert.deepEqual(t.app.recordScreenEvents({ device: "p", events: [ev, ev, { bad: 1 }] }), { received: 3, accepted: 1, reviewed: 0, acknowledgedEventKeys: ["k1", "k1"] });
    const list = t.app.screenCardEvents({ cardId: "c" });
    assert.equal(list.length, 1);
    assert.equal(list[0].action, "flip");
  } finally {
    t.done();
  }
});

test("pair code: single use, read-only token, locks after 5 wrong guesses", () => {
  const t = fresh();
  try {
    const { code } = t.app.createScreenPairCode("owner");
    assert.match(code, /^\d{6}$/);
    const cred = t.app.redeemScreenPairCode({ code, device: "honor phone" });
    assert.deepEqual(cred.scopes, ["read"]);
    assert.ok(t.app.authorize(cred.token, "read"));
    assert.throws(() => t.app.authorize(cred.token, "content.write"), /permission/);
    assert.throws(() => t.app.redeemScreenPairCode({ code }), /no pairing code/);

    const second = t.app.createScreenPairCode("owner").code;
    const wrong = second === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) assert.throws(() => t.app.redeemScreenPairCode({ code: wrong }), /wrong|no pairing/);
    assert.throws(() => t.app.redeemScreenPairCode({ code: second }), /no pairing code/);

    const third = t.app.createScreenPairCode("owner").code;
    t.set(1_000_000 + 11 * 60 * 1000);
    assert.throws(() => t.app.redeemScreenPairCode({ code: third }), /no pairing code/);
  } finally {
    t.done();
  }
});

test("widgets: phone reports, I assign by number, pinned widgets keep the user's choice", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "letter", html: "<p>l</p>" }, "agent");
    t.app.putScreenCard({ id: "game", html: "<p>g</p>" }, "agent");
    assert.throws(() => t.app.assignScreenWidget({ slot: 1, cardId: "game" }), /no phone/);
    t.app.reportScreenWidgets("screen-phone-a", {
      widgets: [
        { slot: 1, w: 304, h: 184, mode: "agent", cardId: "letter", state: "front" },
        { slot: 2, w: 150, h: 150, mode: "user", cardId: "letter", state: "open" },
        { slot: 0, mode: "auto" },
      ],
    });
    const ws = t.app.listScreenWidgets();
    assert.deepEqual(ws.map((w) => [w.slot, w.size, w.mode]), [[1, "304x184", "agent"], [2, "150x150", "user"]]);
    const r = t.app.assignScreenWidget({ slot: 1, cardId: "game" }, "agent");
    assert.equal(r.device, "screen-phone-a");
    assert.throws(() => t.app.assignScreenWidget({ slot: 2, cardId: "game" }), /user manages/);
    assert.equal(t.app.currentScreenCards("screen-phone-a").assignmentsAt[1], 1_000_000);
    assert.deepEqual(t.app.currentScreenCards("screen-phone-a").assignments, { 1: "game" });
    assert.deepEqual(t.app.currentScreenCards("screen-phone-b").assignments, {});
    assert.throws(() => t.app.assignScreenWidget({ slot: 1, cardId: "nope" }), /not found/);
    t.app.assignScreenWidget({ slot: 1, cardId: "" });
    assert.deepEqual(t.app.currentScreenCards("screen-phone-a").assignments, {});
    // a new report replaces the old list
    t.app.reportScreenWidgets("screen-phone-a", { widgets: [{ slot: 3, mode: "pinned" }, { slot: 4, mode: "shared" }], hidden: ["game"] });
    assert.deepEqual(t.app.hiddenScreenCards(), { "screen-phone-a": ["game"] });
    assert.throws(() => t.app.assignScreenWidget({ slot: 4, cardId: "game" }), /dropped/);
    assert.deepEqual(t.app.listScreenWidgets().map((w) => [w.slot, w.mode]), [[3, "user"], [4, "shared"]]);
  } finally {
    t.done();
  }
});

test("screen taps with study:<id>:<rating> record a review once", () => {
  const t = fresh(1_800_000_000_000);
  try {
    const deck = t.app.createDeck("English");
    const c = t.app.createCard({ deckId: deck.id, front: "der Tisch", back: "桌子", cardType: "basic", language: "de" });
    const ev = { eventKey: "k1", cardId: "vocab", rev: 1, action: `study:${c.id}:3`, state: "w1b" };
    const r = t.app.recordScreenEvents({ device: "phone", events: [ev, { ...ev, eventKey: "k2", action: "open" }] });
    assert.equal(r.reviewed, 1);
    assert.equal(t.app.recordScreenEvents({ device: "phone", events: [ev] }).reviewed, 0);
    assert.equal(t.app.history(c.id).length, 1);
  } finally {
    t.done();
  }
});

test("card data: phone and agent both write, newer wins, current lists dataAt", () => {
  const t = fresh(2_000_000);
  try {
    t.app.reportScreenWidgets("screen-phone-a", { widgets: [{ slot: 1, mode: "agent" }] });
    const a = t.app.putScreenCardData({ cardId: "todo", device: "screen-phone-a", data: { items: [{ t: "a" }] }, at: 2_000_100 }, "screen-phone-a");
    assert.equal(a.stale, false);
    const old = t.app.putScreenCardData({ cardId: "todo", device: "screen-phone-a", data: { items: [] }, at: 2_000_050 }, "screen-phone-a");
    assert.equal(old.stale, true);
    assert.deepEqual(t.app.getScreenCardData("todo").data, { items: [{ t: "a" }] });
    t.set(2_000_500);
    const mine = t.app.putScreenCardData({ cardId: "todo", data: { items: [{ t: "a" }, { t: "b" }] }, expectedVersion: t.app.getScreenCardData("todo").version }, "agent");
    assert.equal(mine.device, "screen-phone-a");
    assert.equal(t.app.currentScreenCards("screen-phone-a").dataAt.todo, 2_000_500);
    assert.equal(t.app.getScreenCardData("todo", "screen-phone-a").by, "agent");
  } finally {
    t.done();
  }
});
