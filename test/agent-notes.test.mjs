process.env.GLINT_DLC ??= "study"; // 这些测试也覆盖学习扩展
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreApp } from "../server/core.mjs";

// 2026-12-05 09:00 UTC
const T0 = Date.UTC(2026, 11, 5, 9, 0);
function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "agent-notes-"));
  let now = T0;
  const app = new CoreApp({ dbPath: join(dir, "core.sqlite"), clock: () => now });
  return { app, set: (t) => (now = t), done: () => (app.close(), rmSync(dir, { recursive: true, force: true })) };
}
const W = (slot, mode, cardId) => ({ slot, w: 100, h: 100, mode, cardId, state: "main" });

test("widget changes by the user go to the inbox; agent assignments and off switches do not", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "a", title: "甲", html: "<p>a</p>" }, "ag");
    t.app.putScreenCard({ id: "b", title: "乙", html: "<p>b</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "user", "a"), W(2, "shared", "a")] });
    assert.equal(t.app.listScreenRules("screen-p").filter((r) => r.kind === "change" && r.slot > 0 && r.enabled).length, 2);
    // 每张卡也各有一条「改了告诉 AI」，跟着卡走
    assert.deepEqual(t.app.listScreenRules("screen-p").filter((r) => r.slot === 0).map((r) => r.id).sort(), ["change-card-a", "change-card-b"]);
    t.set(T0 + 1000);
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "user", "b"), W(2, "shared", "a")] });
    let box = t.app.agentInbox();
    assert.equal(box.length, 1);
    assert.match(box[0].text, /1 号.*甲 → 乙/);
    // AI 指定的不算
    t.set(T0 + 2000);
    t.app.assignScreenWidget({ device: "screen-p", slot: 2, cardId: "b", confirmReplace: true, expectedShowing: "a" }, "ag");
    t.set(T0 + 3000);
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "user", "b"), W(2, "shared", "b")] });
    assert.equal(t.app.agentInbox().length, 1);
    // 关掉 1 号的改动提醒
    t.app.toggleScreenRule({ device: "screen-p", id: "change-1", enabled: false });
    t.set(T0 + 4000);
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "a"), W(2, "shared", "b")] });
    assert.equal(t.app.agentInbox().length, 1);
    // 用户改卡里的数据
    t.app.putScreenCardData({ device: "screen-p", cardId: "b", data: { items: [{ t: "买牛奶" }] }, at: T0 + 5000 }, "screen-p");
    box = t.app.agentInbox({ markRead: true });
    assert.equal(box.length, 2);
    assert.match(box[1].text, /乙[\s\S]*新加「买牛奶」/);
    assert.equal(t.app.agentInbox().length, 0);
  } finally {
    t.done();
  }
});

test("fridge edits say who put each thing, and moving things around merges into one unread note", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "fridge", title: "冰箱", html: "<p>f</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(4, "shared", "fridge")] });
    const base = { magnets: [{ e: "🍓", x: 0.8, y: 0.4, by: "agent" }], notes: [{ t: "冰箱开张啦", x: 0.8, y: 0.7, by: "agent" }] };
    // AI 写进去的不进信箱
    t.app.putScreenCardData({ device: "screen-p", cardId: "fridge", data: base, at: T0 + 1000 }, "ag");
    assert.equal(t.app.agentInbox().length, 0);
    // 用户挪了 AI 的草莓，贴了一张自己的纸条
    const d1 = { ...base, magnets: [{ e: "🍓", x: 0.5, y: 0.4, by: "agent" }], notes: [...base.notes, { t: "你怎么这么好呀", x: 0.2, y: 0.4, by: "user" }] };
    t.app.putScreenCardData({ device: "screen-p", cardId: "fridge", data: d1, at: T0 + 2000 }, "screen-p");
    // 再挪两下草莓：不新开信
    for (const [i, x] of [0.3, 0.6].entries()) {
      t.app.putScreenCardData({ device: "screen-p", cardId: "fridge", data: { ...d1, magnets: [{ e: "🍓", x, y: 0.4, by: "agent" }] }, at: T0 + 3000 + i }, "screen-p");
    }
    const box = t.app.agentInbox();
    assert.equal(box.length, 1);
    const text = box[0].text;
    assert.match(text, /新加「你怎么这么好呀」（用户放的）/);
    assert.match(text, /挪了「🍓」（AI 放的，by=agent）/);
    assert.doesNotMatch(text, /冰箱开张啦/); // 没动的不提
    assert.equal(text.match(/挪了/g).length, 1);
    // 一样的数据再传一次：没有变化，不写信
    t.app.agentInbox({ markRead: true });
    t.app.putScreenCardData({ device: "screen-p", cardId: "fridge", data: { ...d1, magnets: [{ e: "🍓", x: 0.6, y: 0.4, by: "agent" }] }, at: T0 + 9000 }, "screen-p");
    assert.equal(t.app.agentInbox().length, 0);
  } finally {
    t.done();
  }
});

test("daily study check reminds the user or tells the agent what they learned; mistakes summary", () => {
  const t = fresh();
  try {
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "agent", null)] });
    const r = t.app.setScreenRule({ device: "screen-p", slot: 1, kind: "timer", time: "22:00", tz: "Asia/Shanghai", check: "study", toUser: true, toAgent: true });
    assert.equal(r.lastDay, null); // 17:00 北京建的，22 点还没到
    t.set(Date.UTC(2026, 11, 5, 13, 0)); // 21:00 北京
    t.app.tickScreenRules();
    assert.equal(t.app.pendingReminders("screen-p").length, 0);
    const next = t.app.currentScreenCards("screen-p").nextChangeAt;
    assert.equal(next, Date.UTC(2026, 11, 5, 14, 0));
    t.set(Date.UTC(2026, 11, 5, 14, 0, 30));
    t.app.tickScreenRules();
    const rem = t.app.currentScreenCards("screen-p").reminders;
    assert.equal(rem.length, 1);
    assert.equal(rem[0].text, "今天还没学习哦");
    assert.match(t.app.agentInbox()[0].text, /还没学习/);
    t.app.ackReminders("screen-p", [rem[0].id]);
    assert.equal(t.app.pendingReminders("screen-p").length, 0);
    t.app.tickScreenRules();
    assert.equal(t.app.agentInbox().length, 1);

    // 第二天学了
    const d = t.app.createDeck("English");
    const c1 = t.app.createCard({ deckId: d.id, front: "Good morning", back: "早上好" }).id;
    const c2 = t.app.createCard({ deckId: d.id, front: "Thank you", back: "谢谢" }).id;
    t.set(Date.UTC(2026, 11, 6, 3, 0));
    t.app.review(c1, 3, "pwa", "r1");
    t.app.review(c2, 1, "pwa", "r2");
    t.set(Date.UTC(2026, 11, 6, 14, 1));
    t.app.tickScreenRules();
    const last = t.app.agentInbox().at(-1).text;
    assert.match(last, /学了 2 次.*忘了的：Thank you/);
    assert.equal(t.app.pendingReminders("screen-p").length, 0);

    const m = t.app.studyMistakes({ days: 7 });
    assert.equal(m.items[0].front, "Thank you");
    assert.equal(t.app.studyWeak().cards[0].front, "Thank you");
    // 查重
    assert.equal(t.app.studyFind({ text: "good morning!" })[0].score, 1);
    assert.equal(t.app.studyFind({ text: "See you later" }).length, 0);
  } finally {
    t.done();
  }
});

test("a study card checks only its own deck, and refuses a deck that does not exist", () => {
  const t = fresh();
  try {
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "agent", null)] });
    const en = t.app.createDeck("english"), jp = t.app.createDeck("japanese");
    const meta = (id) => `<meta name="glint-study-deck" content="${id}"><p>vocab</p>`;
    assert.throws(() => t.app.putScreenCard({ id: "x", title: "x", html: meta("no-such-deck") }, "ag"), /study deck not found/);
    const rules = [{ kind: "timer", time: "22:00", tz: "Asia/Shanghai", key: "check", check: "study", toUser: true, toAgent: true }];
    const card = t.app.putScreenCard({ id: "english", title: "单词", html: meta(en.id), rules }, "ag");
    assert.equal(card.studyDeck, en.id);
    // 今天只学了日语：英语卡照样提醒「没学」
    const ja = t.app.createCard({ deckId: jp.id, front: "ありがとう", back: "谢谢" }).id;
    t.set(Date.UTC(2026, 11, 5, 10, 0));
    t.app.review(ja, 3, "phone", "j1");
    t.set(Date.UTC(2026, 11, 5, 14, 0, 30));
    t.app.tickScreenRules();
    assert.equal(t.app.pendingReminders("screen-p").length, 1);
    assert.match(t.app.agentInbox().at(-1).text, /还没学「english」/);
    // 第二天学了英语
    const e1 = t.app.createCard({ deckId: en.id, front: "apple", back: "苹果" }).id;
    t.set(Date.UTC(2026, 11, 6, 10, 0));
    t.app.review(e1, 1, "phone", "e1");
    t.set(Date.UTC(2026, 11, 6, 14, 0, 30));
    t.app.tickScreenRules();
    assert.match(t.app.agentInbox().at(-1).text, /今天「english」学了 1 次.*忘了的：apple/);
    // 错题也只看这个卡组
    assert.deepEqual(t.app.studyMistakes({ days: 7, deckId: en.id }).items.map((x) => x.front), ["apple"]);
    // 冻结（暂停）以后不再提醒，解冻后照常
    t.app.freezeDeck(en.id, "ag", "f1");
    const before = t.app.agentInbox().length;
    t.set(Date.UTC(2026, 11, 7, 14, 0, 30));
    t.app.tickScreenRules();
    assert.equal(t.app.agentInbox().length, before);
    t.app.unfreezeDeck(en.id, "ag", "u1");
    t.set(Date.UTC(2026, 11, 8, 14, 0, 30));
    t.app.tickScreenRules();
    assert.match(t.app.agentInbox().at(-1).text, /还没学「english」/);
  } finally {
    t.done();
  }
});

test("study_memory: decks first, then recent / mistakes with recent accuracy / schedule", () => {
  const t = fresh();
  try {
    const en = t.app.createDeck("english"), jp = t.app.createDeck("japanese");
    const a = t.app.createCard({ deckId: en.id, front: "apple", back: "苹果" }).id;
    const b = t.app.createCard({ deckId: en.id, front: "banana", back: "香蕉" }).id;
    t.app.createCard({ deckId: jp.id, front: "ねこ", back: "猫" });
    const day = (n, h = 10) => Date.UTC(2026, 11, 1 + n, h, 0);
    let k = 0;
    const rev = (id, r, at) => (t.set(at), t.app.review(id, r, "phone", "k" + k++));
    rev(a, 1, day(0)); rev(a, 1, day(1)); rev(b, 3, day(1)); rev(a, 3, day(4)); rev(a, 3, day(5, 9)); rev(b, 1, day(5, 10));
    t.set(day(5, 12));
    const list = t.app.studyMemory();
    assert.deepEqual(list.decks.map((d) => d.name), ["english", "japanese"]);
    assert.equal(list.decks[0].cards, 2);
    assert.deepEqual(t.app.studyMemory({ deckId: "english", view: "recent" }).cards.map((c) => c.front), ["banana", "apple"]);
    const m = t.app.studyMemory({ deckId: en.id, view: "mistakes", days: 7, recentDays: 2 });
    assert.equal(m.cards[0].front, "apple");
    assert.equal(m.cards[0].forgot, 2);
    assert.deepEqual(m.cards[0].recent, { reviews: 2, accuracy: 1 }); // 后来学会了
    assert.deepEqual(m.cards[1].recent, { reviews: 1, accuracy: 0 });
    // 时间窗口可以调：只看最近 3 天，apple 那两次错都在窗口外
    assert.deepEqual(t.app.studyMemory({ deckId: en.id, view: "mistakes", days: 3 }).cards.map((c) => c.front), ["banana"]);
    const sch = t.app.studyMemory({ deckId: en.id, view: "schedule", days: 30, tz: "UTC" });
    assert.equal(sch.overdue + sch.perDay.reduce((n, d) => n + d.due, 0), 2);
    assert.throws(() => t.app.studyMemory({ deckId: en.id, view: "all" }), /view must be/);
  } finally {
    t.done();
  }
});

test("rules can travel with a card: defaults per phone, survive toggles, follow the card between slots", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({
      id: "vocab", title: "单词", html: "<p>v</p>",
      rules: [{ kind: "timer", time: "22:00", tz: "Asia/Shanghai", check: "study", toUser: true, text: "今天还没学习哦" }, { kind: "change" }],
    }, "ag");
    // 两台手机各自一份，规则名一样也不互相覆盖
    t.app.reportScreenWidgets("screen-a", { widgets: [W(2, "shared", "vocab")] });
    t.app.reportScreenWidgets("screen-b", { widgets: [W(1, "shared", null)] });
    const a = t.app.listScreenRules("screen-a").filter((r) => r.cardId === "vocab" && r.slot === 0);
    const b = t.app.listScreenRules("screen-b").filter((r) => r.cardId === "vocab" && r.slot === 0);
    assert.deepEqual(a.map((r) => r.id).sort(), ["card-vocab-2200-study", "change-card-vocab"]);
    assert.equal(b.length, 2);
    // 用户关掉 a 的学习检查；卡片重新放上来也不会被打开
    t.app.toggleScreenRule({ device: "screen-a", id: "card-vocab-2200-study", enabled: false });
    t.app.putScreenCard({ id: "vocab", title: "单词", html: "<p>v2</p>" }, "ag");
    t.app.currentScreenCards("screen-a");
    assert.equal(t.app.listScreenRules("screen-a").find((r) => r.id === "card-vocab-2200-study").enabled, false);
    assert.equal(t.app.listScreenRules("screen-b").find((r) => r.id === "card-vocab-2200-study").enabled, true);
    assert.equal(t.app.getScreenCard("vocab").rules.length, 2); // 不传 rules 就保留原来的

    // 卡上的「改了告诉 AI」管这张卡的数据改动，不管它在几号
    t.app.toggleScreenRule({ device: "screen-a", id: "change-2", enabled: false });
    t.app.putScreenCardData({ device: "screen-a", cardId: "vocab", data: { n: 1 }, at: T0 + 10 }, "screen-a");
    assert.equal(t.app.agentInbox({ kinds: "change" }).length, 1);
    t.app.agentInbox({ markRead: true });
    t.app.toggleScreenRule({ device: "screen-a", id: "change-card-vocab", enabled: false });
    t.app.toggleScreenRule({ device: "screen-a", id: "change-2", enabled: true });
    t.app.putScreenCardData({ device: "screen-a", cardId: "vocab", data: { n: 2 }, at: T0 + 20 }, "screen-a");
    assert.equal(t.app.agentInbox().length, 0);

    // 绑卡的定时规则：b 那台手机桌面上没放这张卡，照样到点检查、提醒
    t.set(Date.UTC(2026, 11, 5, 14, 0, 30)); // 北京 22:00
    t.app.tickScreenRules();
    assert.equal(t.app.pendingReminders("screen-b").length, 1);
    assert.equal(t.app.pendingReminders("screen-a").length, 0); // a 关了
    // 卡归档后不再响
    t.app.archiveScreenCard("vocab", "ag");
    t.set(Date.UTC(2026, 11, 6, 14, 0, 30));
    assert.equal(t.app.tickScreenRules().fired, 0);
    // 只给 cardId、不给 slot 也能直接建
    t.app.putScreenCard({ id: "todo", title: "待办", html: "<p>t</p>" }, "ag");
    const r = t.app.setScreenRule({ device: "screen-a", cardId: "todo", kind: "timer", time: "09:00", text: "看看待办", toUser: true });
    assert.equal(r.slot, 0);
    assert.equal(r.id, "timer-card-todo-0900");
    assert.throws(() => t.app.setScreenRule({ device: "screen-a", kind: "timer", time: "09:00" }), /slot.*cardId/);
  } finally {
    t.done();
  }
});

test("inbox filters let one conversation take study mail and another take the rest", () => {
  const t = fresh();
  try {
    t.app.noteForAgent({ slot: 2, cardId: "vocab", kind: "study", text: "学了" });
    t.app.noteForAgent({ slot: 4, cardId: "fridge", kind: "change", text: "冰箱" });
    t.app.noteForAgent({ slot: 2, cardId: "vocab", kind: "mistakes", text: "错题" });
    t.app.noteForAgent({ kind: "error", text: "出错" });
    const study = t.app.agentInbox({ kinds: "study,mistakes", markRead: true });
    assert.deepEqual(study.map((x) => x.text), ["学了", "错题"]);
    const rest = t.app.agentInbox({ notKinds: "study,mistakes" });
    assert.deepEqual(rest.map((x) => x.text), ["冰箱", "出错"]); // 没有 slot 的信不会被「排除」条件漏掉
    assert.deepEqual(t.app.agentInbox({ cards: "fridge" }).map((x) => x.text), ["冰箱"]);
    assert.deepEqual(t.app.agentInbox({ notSlots: "4" }).map((x) => x.text), ["出错"]);
  } finally {
    t.done();
  }
});

test("a card's edit switch follows the card to another widget, and starts from the old widget switch", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "todo", title: "待办", html: "<p>t</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", null)] });
    t.app.toggleScreenRule({ device: "screen-p", id: "change-1", enabled: false });
    // 卡第一次上桌之前规则就生成了，默认开着
    assert.equal(t.app.listScreenRules("screen-p").find((r) => r.id === "change-card-todo").enabled, true);
    t.app.toggleScreenRule({ device: "screen-p", id: "change-card-todo", enabled: false });
    // 挪到开着改动提醒的 2 号：卡自己关着，就不报
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", null), W(2, "shared", "todo")] });
    t.set(T0 + 1000);
    t.app.putScreenCardData({ device: "screen-p", cardId: "todo", data: { items: [{ t: "a" }] }, at: T0 + 1000 }, "screen-p");
    assert.equal(t.app.agentInbox({ kinds: "change" }).filter((i) => i.cardId === "todo" || /待办/.test(i.text)).length, 0);
    // 卡打开以后，挪到哪个小组件都报
    t.app.toggleScreenRule({ device: "screen-p", id: "change-card-todo", enabled: true });
    t.set(T0 + 2000);
    t.app.putScreenCardData({ device: "screen-p", cardId: "todo", data: { items: [{ t: "a" }, { t: "b" }] }, at: T0 + 2000 }, "screen-p");
    assert.match(t.app.agentInbox().at(-1).text, /待办[\s\S]*新加「b」/);
  } finally {
    t.done();
  }
});

test("phone rule list carries the card id, so card-bound switches show up under the card", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "todo", title: "待办", html: "<p>t</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "todo")] });
    const rules = t.app.currentScreenCards("screen-p").rules;
    assert.equal(rules.find((r) => r.id === "change-card-todo").cardId, "todo");
    assert.equal(rules.find((r) => r.id === "change-1").cardId, null);
  } finally {
    t.done();
  }
});

test("an edit merged after the AI read the note is not marked read by the old receipt", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "todo", title: "待办", html: "<p>t</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "todo")] });
    t.set(T0 + 1000);
    t.app.putScreenCardData({ device: "screen-p", cardId: "todo", data: { items: [{ t: "a" }] }, at: T0 + 1000 }, "screen-p");
    const seen = t.app.agentInbox({ markRead: false });
    assert.equal(seen.length, 1);
    // AI 读完还没确认，用户又改了一次
    t.set(T0 + 2000);
    t.app.putScreenCardData({ device: "screen-p", cardId: "todo", data: { items: [{ t: "a" }, { t: "b" }] }, at: T0 + 2000 }, "screen-p");
    t.app.markAgentInboxRead({ ids: seen.map((i) => i.id) });
    const left = t.app.agentInbox({ markRead: false });
    assert.equal(left.length, 1);
    assert.match(left[0].text, /新加「a」[\s\S]*新加「b」/);
  } finally {
    t.done();
  }
});

test("card default reminders follow the card's new version by key, and switches do not shift", () => {
  const t = fresh();
  try {
    // 晨读关、复习开；删掉晨读以后复习还得是开的
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d</p>", rules: [{ kind: "timer", time: "08:00", key: "morning", tz: "Asia/Shanghai" }, { kind: "timer", time: "22:00", key: "review", check: "study", tz: "Asia/Shanghai" }] }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "de")] });
    t.app.toggleScreenRule({ device: "screen-p", id: "card-de-morning", enabled: false });
    // 新版：删掉晨读；复习改到 21:00、换了文字（有 key，所以还是同一条，开关保留）
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d2</p>", rules: [{ kind: "timer", time: "21:00", key: "review", check: "study", text: "该学啦", tz: "Asia/Shanghai" }] }, "ag");
    const rules = t.app.listScreenRules("screen-p").filter((r) => r.cardId === "de");
    const review = rules.find((r) => r.id === "card-de-review");
    assert.equal(review.time, "21:00");
    assert.equal(review.text, "该学啦");
    assert.equal(review.enabled, true);
    assert.equal(rules.some((r) => r.id === "card-de-morning"), false);
    // 关掉的开关在新版里保留
    t.app.toggleScreenRule({ device: "screen-p", id: "card-de-review", enabled: false });
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d3</p>", rules: [{ kind: "timer", time: "21:15", key: "review", check: "study", tz: "Asia/Shanghai" }] }, "ag");
    assert.equal(t.app.listScreenRules("screen-p").find((r) => r.id === "card-de-review").enabled, false);
    // 同一时间同一检查又没给 key：拒绝，免得两条认成一条
    assert.throws(() => t.app.putScreenCard({ id: "de2", title: "x", html: "<p>x</p>", rules: [{ kind: "timer", time: "09:00" }, { kind: "timer", time: "09:00" }] }, "ag"), /share a key/);
  } finally {
    t.done();
  }
});

test("a switch set under the old position-based id carries over to the key-based id", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d</p>", rules: [{ kind: "timer", time: "08:00", key: "morning", tz: "Asia/Shanghai" }] }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "de")] });
    // 模拟上一版留下的：编号按位置、用户关掉了
    t.app.db.prepare("UPDATE screen_rules SET id='card-de-0', enabled=0 WHERE device='screen-p' AND id='card-de-morning'").run();
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d</p>", rules: [{ kind: "timer", time: "08:00", key: "morning", tz: "Asia/Shanghai" }] }, "ag");
    const rules = t.app.listScreenRules("screen-p").filter((r) => r.cardId === "de");
    assert.deepEqual(rules.filter((r) => r.kind === "timer").map((r) => [r.id, r.enabled]), [["card-de-morning", false]]);
  } finally {
    t.done();
  }
});

test("old switches follow their own reminder even if the first new version reorders them, per phone", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d</p>", rules: [{ kind: "timer", time: "08:00", tz: "UTC" }, { kind: "timer", time: "22:00", check: "study", tz: "UTC" }] }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "de")] });
    t.app.reportScreenWidgets("screen-q", { widgets: [W(1, "shared", "de")] });
    // 模拟上一版：按位置编号；p 晨读关复习开，q 反过来
    for (const [d, m, r] of [["screen-p", 0, 1], ["screen-q", 1, 0]]) {
      t.app.db.prepare("UPDATE screen_rules SET id='card-de-0', enabled=? WHERE device=? AND id='card-de-0800'").run(m, d);
      t.app.db.prepare("UPDATE screen_rules SET id='card-de-1', enabled=? WHERE device=? AND id='card-de-2200-study'").run(r, d);
    }
    // 升级后第一次发卡就把顺序换了
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d</p>", rules: [{ kind: "timer", time: "22:00", check: "study", tz: "UTC" }, { kind: "timer", time: "08:00", tz: "UTC" }] }, "ag");
    const on = (d) => Object.fromEntries(t.app.listScreenRules(d).filter((x) => x.kind === "timer").map((x) => [x.id, x.enabled]));
    assert.deepEqual(on("screen-p"), { "card-de-0800": false, "card-de-2200-study": true });
    assert.deepEqual(on("screen-q"), { "card-de-0800": true, "card-de-2200-study": false });
  } finally {
    t.done();
  }
});

test("archiving a card takes its reminders with it, and date-using cards are marked daily", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "letters", title: "信", html: "<script>const d = new Date()</script>", rules: [{ kind: "timer", time: "10:00", tz: "UTC" }] }, "ag");
    t.app.putScreenCard({ id: "plain", title: "x", html: "<p>x</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "letters")] });
    assert.equal(t.app.getScreenCard("letters").daily, true);
    assert.equal(t.app.getScreenCard("plain").daily, false);
    assert.ok(t.app.listScreenRules("screen-p").some((r) => r.cardId === "letters"));
    t.app.archiveScreenCard("letters", "ag");
    assert.equal(t.app.listScreenRules("screen-p").some((r) => r.cardId === "letters"), false);
  } finally {
    t.done();
  }
});

test("a reminder removed while the phone is offline does not fire or wait in the pending list", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d</p>", rules: [{ kind: "timer", time: "09:00", key: "nine", toUser: true, text: "九点了", tz: "UTC" }] }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "de")] });
    // 手机离线；卡出新版把这条删了（服务器上马上对所有手机生效）
    t.app.putScreenCard({ id: "de", title: "英语", html: "<p>d2</p>", rules: [] }, "ag");
    assert.equal(t.app.listScreenRules("screen-p").some((r) => r.id === "card-de-nine"), false);
    // 已经在待发列表里的，删规则时一起撤掉
    t.app.setScreenRule({ device: "screen-p", slot: 1, kind: "timer", time: "09:00", id: "manual-nine", toUser: true, text: "手动九点", tz: "UTC" }, "ag");
    t.app.db.prepare("INSERT INTO screen_reminders(device,slot,rule_id,text,at,acked_at) VALUES('screen-p',1,'manual-nine','手动九点',?,NULL)").run(T0);
    t.app.deleteScreenRule({ device: "screen-p", id: "manual-nine" });
    assert.equal(t.app.db.prepare("SELECT COUNT(*) n FROM screen_reminders WHERE rule_id='manual-nine' AND acked_at IS NULL").get().n, 0);
  } finally {
    t.done();
  }
});

test("a long change summary keeps the newest edit and says how many older ones were dropped", () => {
  const t = fresh();
  try {
    t.app.putScreenCard({ id: "todo", title: "待办", html: "<p>t</p>" }, "ag");
    t.app.reportScreenWidgets("screen-p", { widgets: [W(1, "shared", "todo")] });
    const items = [];
    for (let k = 0; k < 60; k++) {
      items.push({ t: "第" + k + "条" + "很长的待办事项".repeat(4) });
      t.set(T0 + 1000 * (k + 1));
      t.app.putScreenCardData({ device: "screen-p", cardId: "todo", data: { items: [...items] }, at: T0 + 1000 * (k + 1) }, "screen-p");
    }
    const note = t.app.agentInbox({ markRead: false }).at(-1).text;
    assert.ok(note.length <= 2000);
    assert.match(note, /第59条/);
    assert.match(note, /更早的 \d+ 条改动省略了/);
  } finally {
    t.done();
  }
});
