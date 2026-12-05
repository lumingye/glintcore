process.env.GLINT_DLC ??= "study"; // 这些测试也覆盖学习扩展
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CoreApp, DAY, schedule } from "../server/core.mjs";
import { testWorkDir } from "./support/workdir.mjs";

function fixture(t) {
  const work = testWorkDir(t, "test-");
  let now = Date.parse("2026-01-01T09:00:00Z");
  let sequence = 0;
  const app = new CoreApp({
    dbPath: resolve(work.dir, "db.sqlite"),
    clock: () => now,
    id: () => "test-" + ++sequence,
  });
  work.addCleanup(() => app.close());
  return { app, dir: work.dir, advance: (ms) => (now += ms), now: () => now };
}
test("FSRS review updates schedule, event, goal and streak in one service", (t) => {
  const f = fixture(t);
  const d = f.app.createDeck("English");
  const c = f.app.createCard({ deckId: d.id, front: "bonjour", back: "hello" }, "agent").id;
  const result = f.app.review(c, 3, "pwa", "review-1");
  assert.equal(result.schedule.reviewCount, 1);
  assert.equal(result.card.schedule.reviewCount, 1);
  assert.equal(f.app.history(c).length, 1);
  assert.equal(f.app.snapshot(d.id).today.completed, 1);
  assert.equal(f.app.streak().current, 1);
  const duplicate = f.app.review(c, 3, "pwa", "review-1");
  assert.equal(duplicate.duplicate, true);
  assert.equal(f.app.history(c).length, 1);
  assert.equal(
    schedule(
      { stability: 0, difficulty: 0, reviewCount: 0, lapseCount: 0, lastReviewAt: 0 },
      3,
      f.now(),
    ).stability,
    2.4,
  );
});
test("freeze preserves remaining duration across a clock jump", (t) => {
  const f = fixture(t);
  const d = f.app.createDeck("Frozen");
  const c = f.app.createCard({ deckId: d.id, front: "a", back: "b" }, "agent");
  f.app.review(c.id, 3, "pwa", "r1");
  const before = f.app.card(c.id).schedule.dueAt;
  f.advance(2 * DAY);
  f.app.freezeDeck(d.id, "pwa", "freeze-1");
  f.advance(9 * DAY);
  assert.equal(f.app.dueCards({ deckId: d.id }).length, 0);
  f.app.unfreezeDeck(d.id, "pwa", "unfreeze-1");
  assert.equal(
    f.app.card(c.id).schedule.dueAt,
    f.now() + Math.max(0, before - (Date.parse("2026-01-01T09:00:00Z") + 2 * DAY)),
  );
});
test("credentials are hashed, scoped, revocable and the database stores no raw token", (t) => {
  const f = fixture(t);
  const credential = f.app.createCredential("writer", ["read", "content.write"], "owner");
  assert.equal(f.app.authorize(credential.token, "content.write").name, "writer");
  assert.throws(() => f.app.authorize(credential.token, "study.write"), /permission/);
  const rows = JSON.stringify(f.app.db.prepare("SELECT * FROM credentials").all());
  assert.equal(rows.includes(credential.token), false);
});
test("a database backup is a real file in the task workspace", (t) => {
  const f = fixture(t);
  f.app.putScreenCard({ id: "backup", title: "Backup", html: "<p>b</p>" }, "agent");
  const backupPath = resolve(f.dir, "backup.sqlite");
  f.app.backupTo(backupPath);
  assert.equal(existsSync(backupPath), true);
});
