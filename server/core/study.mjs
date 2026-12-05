const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const ratings = new Set([1, 2, 3, 4]);
import { DAY, schedule } from "./fsrs.mjs";
import { clean, json } from "./helpers.mjs";
import { parseVoice } from "./voice.mjs";
export const studyMethods = {
  createDeck(name, actor = "owner") {
    return this.tx(() => {
      const id = this.id();
      this.db
        .prepare("INSERT INTO decks VALUES(?,?,?,1)")
        .run(id, clean(name, "deck name", 200), this.clock());
      this.audit(actor, "study.deck.create", { deckId: id });
      return this.deck(id);
    });
  },
  deck(id) {
    const r = this.db.prepare("SELECT * FROM decks WHERE id=?").get(id);
    return r && { id: r.id, name: r.name, active: Boolean(r.active), createdAt: r.created_at };
  },
  listDecks() {
    return this.db
      .prepare("SELECT * FROM decks ORDER BY created_at")
      .all()
      .map((r) => ({ id: r.id, name: r.name, active: Boolean(r.active), createdAt: r.created_at }));
  },
  deckCards(
    deckId,
    { limit = 50, cursor = 0, q = "", includeFrozen = true, includeArchived = true } = {},
  ) {
    if (!this.deck(deckId)) throw new Error("deck not found");
    const size = Math.min(200, Math.max(1, Number(limit) || 50));
    const offset = Math.max(0, Number(cursor) || 0);
    const term = String(q || "").trim();
    const where = ["c.deck_id=?"],
      args = [deckId];
    if (!includeFrozen) where.push("s.frozen_at IS NULL");
    if (!includeArchived) where.push("c.archived_at IS NULL");
    if (term) {
      where.push("(LOWER(c.front) LIKE ? OR LOWER(c.back) LIKE ?)");
      const needle = "%" + term.toLowerCase() + "%";
      args.push(needle, needle);
    }
    const rows = this.db
      .prepare(
        "SELECT c.id FROM study_cards c JOIN schedules s ON s.card_id=c.id WHERE " +
          where.join(" AND ") +
          " ORDER BY c.created_at,c.id LIMIT ? OFFSET ?",
      )
      .all(...args, size + 1, offset);
    const hasMore = rows.length > size;
    return {
      deck: this.deck(deckId),
      items: rows.slice(0, size).map((r) => this.card(r.id)),
      nextCursor: hasMore ? String(offset + size) : null,
    };
  },
  card(id) {
    const r = this.db
      .prepare("SELECT c.*,s.* FROM study_cards c JOIN schedules s ON s.card_id=c.id WHERE c.id=?")
      .get(id);
    if (!r) return null;
    return {
      id: r.id,
      deckId: r.deck_id,
      front: r.front,
      back: r.back,
      cardType: r.card_type,
      language: r.language,
      createdAt: r.created_at,
      createdBy: r.created_by,
      archivedAt: r.archived_at ?? null,
      voice: parseVoice(r.voice_json),
      schedule: {
        dueAt: r.due_at,
        stability: r.stability,
        difficulty: r.difficulty,
        retrievability: r.retrievability,
        reviewCount: r.review_count,
        lapseCount: r.lapse_count,
        lastReviewAt: r.last_review_at,
        algorithm: r.algorithm,
        algorithmEnabled: Boolean(r.algorithm_enabled),
        frozenAt: r.frozen_at,
        frozenRemainingMs: r.frozen_remaining_ms,
      },
    };
  },
  createCard(input, actor = "agent") {
    if (!this.deck(input.deckId)) throw new Error("deck not found");
    return this.tx(() => {
      const id = input.id || this.id(),
        now = this.clock(),
        voice = this.assertVoiceAsset(input.voice);
      this.db
        .prepare(
          "INSERT INTO study_cards(id,deck_id,front,back,card_type,language,created_at,created_by,archived_at,voice_json) VALUES(?,?,?,?,?,?,?,?,NULL,?)",
        )
        .run(
          id,
          input.deckId,
          clean(input.front, "front"),
          clean(input.back, "back"),
          input.cardType || "flashcard",
          input.language || "en-US",
          now,
          actor,
          JSON.stringify(voice),
        );
      this.refreshAssetReferences("study_card", id, { audioAssetId: voice.audioAssetId });
      this.db
        .prepare("INSERT INTO schedules VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(id, now, 0, 0, 1, 0, 0, 0, input.algorithm || "fsrs-v4", 1, null, null);
      this.audit(actor, "study.card.create", { cardId: id, deckId: input.deckId });
      return this.card(id);
    });
  },
  updateCard(id, input = {}, actor = "owner") {
    return this.tx(() => {
      const old = this.card(id);
      if (!old) throw new Error("card not found");
      const deckId = input.deckId == null ? old.deckId : input.deckId;
      if (!this.deck(deckId)) throw new Error("deck not found");
      const front = input.front == null ? old.front : clean(input.front, "front");
      const back = input.back == null ? old.back : clean(input.back, "back");
      const language =
        input.language == null ? old.language : clean(input.language, "language", 40);
      const cardType =
        input.cardType == null ? old.cardType : clean(input.cardType, "cardType", 40);
      const voice =
        input.voice === undefined ? old.voice : this.assertVoiceAsset(input.voice);
      this.db
        .prepare(
          "UPDATE study_cards SET deck_id=?,front=?,back=?,language=?,card_type=?,voice_json=? WHERE id=?",
        )
        .run(deckId, front, back, language, cardType, JSON.stringify(voice), id);
      if (input.voice !== undefined)
        this.refreshAssetReferences("study_card", id, { audioAssetId: voice.audioAssetId });
      this.audit(actor, "study.card.update", { cardId: id, deckId });
      return this.card(id);
    });
  },
  copyCard(id, input = {}, actor = "owner") {
    const old = this.card(id);
    if (!old) throw new Error("card not found");
    return this.createCard(
      {
        deckId: input.deckId || old.deckId,
        front: input.front || old.front,
        back: input.back || old.back,
        language: input.language || old.language,
        cardType: input.cardType || old.cardType,
        voice: old.voice,
      },
      actor,
    );
  },
  archiveCard(id, archived = true, actor = "owner") {
    return this.tx(() => {
      if (!this.card(id)) throw new Error("card not found");
      this.db
        .prepare("UPDATE study_cards SET archived_at=? WHERE id=?")
        .run(archived ? this.clock() : null, id);
      this.audit(actor, archived ? "study.card.archive" : "study.card.restore", { cardId: id });
      return this.card(id);
    });
  },
  dueCards({ deckId = null, now = this.clock(), limit = 50 } = {}) {
    const args = [now],
      where = ["s.due_at<=?", "s.frozen_at IS NULL"];
    if (deckId) {
      where.push("c.deck_id=?");
      args.push(deckId);
    }
    args.push(Math.min(200, Math.max(1, Number(limit))));
    return this.db
      .prepare(
        "SELECT c.id FROM study_cards c JOIN schedules s ON s.card_id=c.id WHERE " +
          where.join(" AND ") +
          " ORDER BY s.due_at,c.created_at LIMIT ?",
      )
      .all(...args)
      .map((r) => this.card(r.id));
  },
  streak() {
    const r = this.db.prepare("SELECT * FROM streak WHERE id=1").get();
    return r
      ? {
          current: r.current_streak,
          longest: r.longest_streak,
          lastCheckInDate: r.last_check_in_date,
        }
      : { current: 0, longest: 0, lastCheckInDate: null };
  },
  touchStreak(now) {
    const today = day(now),
      old = this.streak();
    if (old.lastCheckInDate === today) return old;
    const next = old.lastCheckInDate === day(now - DAY) ? old.current + 1 : 1;
    this.db
      .prepare(
        "INSERT INTO streak VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET current_streak=excluded.current_streak,longest_streak=excluded.longest_streak,last_check_in_date=excluded.last_check_in_date",
      )
      .run(next, Math.max(next, old.longest), today);
    return this.streak();
  },
  snapshot(deckId = null, now = this.clock()) {
    const args = deckId ? [deckId, now] : [now],
      where = deckId ? "c.deck_id=? AND s.frozen_at IS NULL" : "s.frozen_at IS NULL";
    const due = this.db
      .prepare(
        "SELECT COUNT(*) n FROM study_cards c JOIN schedules s ON s.card_id=c.id WHERE " +
          where +
          " AND s.due_at<=?",
      )
      .get(...args).n;
    const fresh = this.db
      .prepare(
        "SELECT COUNT(*) n FROM study_cards c JOIN schedules s ON s.card_id=c.id WHERE " +
          where +
          " AND s.review_count=0",
      )
      .get(...(deckId ? [deckId] : [])).n;
    const d = day(now),
      g = this.db.prepare("SELECT * FROM daily_goals WHERE date=?").get(d),
      reviewed = this.db
        .prepare("SELECT COUNT(*) n FROM review_events WHERE reviewed_at>=? AND reviewed_at<?")
        .get(Date.parse(d + "T00:00:00Z"), Date.parse(d + "T00:00:00Z") + DAY).n;
    return {
      now,
      deckId,
      dueCount: Number(due),
      newCount: Number(fresh),
      today: {
        date: d,
        target: g?.target_count ?? 20,
        completed: g?.completed_count ?? Number(reviewed),
      },
      streak: this.streak(),
    };
  },
  review(cardId, rating, actor = "pwa", key = "review:" + cardId + ":" + this.clock()) {
    const n = Number(rating);
    if (!ratings.has(n)) throw new Error("rating must be 1, 2, 3, or 4");
    return this.tx(() => {
      const c = this.card(cardId);
      if (!c) throw new Error("card not found");
      const old = this.db
        .prepare("SELECT next_schedule FROM review_events WHERE event_key=?")
        .get(key);
      if (old)
        return {
          duplicate: true,
          card: this.card(cardId),
          schedule: JSON.parse(old.next_schedule),
          streak: this.streak(),
        };
      const now = this.clock(),
        next = schedule(c.schedule, n, now);
      this.db
        .prepare(
          "UPDATE schedules SET due_at=?,stability=?,difficulty=?,retrievability=?,review_count=?,lapse_count=?,last_review_at=? WHERE card_id=?",
        )
        .run(
          next.dueAt,
          next.stability,
          next.difficulty,
          next.retrievability,
          next.reviewCount,
          next.lapseCount,
          now,
          cardId,
        );
      this.db
        .prepare("INSERT INTO review_events VALUES(?,?,?,?,?,?,?,?)")
        .run(this.id(), key, cardId, n, now, json(c.schedule), json(next), actor);
      const d = day(now);
      this.db
        .prepare(
          "INSERT INTO daily_goals VALUES(?,?,1) ON CONFLICT(date) DO UPDATE SET completed_count=completed_count+1",
        )
        .run(d, 20);
      const streak = this.touchStreak(now);
      this.audit(actor, "study.review", { cardId, rating: n, eventKey: key });
      return { duplicate: false, card: this.card(cardId), schedule: next, streak };
    });
  },
  history(cardId = null, limit = 100) {
    const rows = cardId
      ? this.db
          .prepare("SELECT * FROM review_events WHERE card_id=? ORDER BY reviewed_at DESC LIMIT ?")
          .all(cardId, Math.min(500, Number(limit)))
      : this.db
          .prepare("SELECT * FROM review_events ORDER BY reviewed_at DESC LIMIT ?")
          .all(Math.min(500, Number(limit)));
    return rows.map((r) => ({
      eventId: r.event_id,
      eventKey: r.event_key,
      cardId: r.card_id,
      rating: r.rating,
      reviewedAt: r.reviewed_at,
      priorSchedule: JSON.parse(r.prior_schedule),
      nextSchedule: JSON.parse(r.next_schedule),
      agentId: r.agent_id,
    }));
  },
  freezeDeck(id, actor = "pwa", key = "freeze:" + id + ":" + this.clock()) {
    return this.tx(() => {
      if (!this.deck(id)) throw new Error("deck not found");
      const now = this.clock(),
        rows = this.db
          .prepare(
            "SELECT s.card_id,s.due_at FROM schedules s JOIN study_cards c ON c.id=s.card_id WHERE c.deck_id=? AND s.frozen_at IS NULL",
          )
          .all(id);
      for (const r of rows)
        this.db
          .prepare("UPDATE schedules SET frozen_at=?,frozen_remaining_ms=? WHERE card_id=?")
          .run(now, Math.max(0, r.due_at - now), r.card_id);
      this.audit(actor, "study.deck.freeze", { deckId: id, eventKey: key });
      return this.deckFreeze(id);
    });
  },
  unfreezeDeck(id, actor = "pwa", key = "unfreeze:" + id + ":" + this.clock()) {
    return this.tx(() => {
      if (!this.deck(id)) throw new Error("deck not found");
      const now = this.clock(),
        rows = this.db
          .prepare(
            "SELECT card_id,frozen_remaining_ms FROM schedules WHERE card_id IN (SELECT id FROM study_cards WHERE deck_id=?) AND frozen_at IS NOT NULL",
          )
          .all(id);
      for (const r of rows)
        this.db
          .prepare(
            "UPDATE schedules SET due_at=?,frozen_at=NULL,frozen_remaining_ms=NULL WHERE card_id=?",
          )
          .run(now + Math.max(0, r.frozen_remaining_ms || 0), r.card_id);
      this.audit(actor, "study.deck.unfreeze", { deckId: id, eventKey: key });
      return this.deckFreeze(id);
    });
  },
  deckFreeze(id) {
    return this.db
      .prepare(
        "SELECT COUNT(*) total,SUM(CASE WHEN frozen_at IS NOT NULL THEN 1 ELSE 0 END) frozen FROM schedules WHERE card_id IN (SELECT id FROM study_cards WHERE deck_id=?)",
      )
      .get(id);
  },
  setGoal(target, date = day(this.clock()), actor = "owner") {
    const n = Math.floor(Number(target));
    if (!Number.isFinite(n) || n < 0) throw new Error("invalid goal");
    this.db
      .prepare(
        "INSERT INTO daily_goals VALUES(?,?,COALESCE((SELECT COUNT(*) FROM review_events WHERE reviewed_at>=? AND reviewed_at<?),0)) ON CONFLICT(date) DO UPDATE SET target_count=excluded.target_count",
      )
      .run(date, n, Date.parse(date + "T00:00:00Z"), Date.parse(date + "T00:00:00Z") + DAY);
    this.audit(actor, "study.goal.set", { date, target: n });
    return this.db
      .prepare(
        "SELECT date,target_count target,completed_count completed FROM daily_goals WHERE date=?",
      )
      .get(date);
  },
};
