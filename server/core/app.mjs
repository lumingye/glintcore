import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrate, SCHEMA_VERSION } from "./storage.mjs";
import { json } from "./helpers.mjs";
import { studyMethods } from "./study.mjs";
import { authAuditMethods } from "./auth-audit.mjs";
import { assetMethods } from "./assets.mjs";
import { backupMethods } from "./backup.mjs";
import { voiceMethods } from "./voice.mjs";
import { ensureScreenCardTables, screenCardMethods } from "./screen-cards.mjs";
import { ensureAgentTables, agentMethods } from "./agent-notes.mjs";
import { ensureMusicTables, musicMethods } from "./music.mjs";
export class CoreApp {
  // dlc：可选的扩展，默认都不开。GLINT_DLC=study 打开学习（单词卡、遗忘曲线、学没学的提醒）
  constructor({ dbPath, clock = () => Date.now(), id = () => randomUUID(), dlc = process.env.GLINT_DLC || "" } = {}) {
    if (!dbPath) throw new Error("dbPath is required");
    this.dbPath = resolve(dbPath);
    this.dataDir = dirname(this.dbPath);
    mkdirSync(dirname(this.dbPath), { recursive: true });
    this.clock = clock;
    this.id = id;
    this.dlc = new Set((Array.isArray(dlc) ? dlc : String(dlc).split(",")).map((x) => x.trim()).filter(Boolean));
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    this.migrate();
    // GLINT_DLC=music 打开音乐。来源是单独的文件（music-netease.mjs），拿掉它音乐就没有歌，别的照常。
    if (this.dlc.has("music") && process.env.GLINT_MUSIC_SOURCE !== "none")
      import("./music-netease.mjs")
        .then((m) => (this.musicSource ??= m.createNeteaseSource()))
        .catch(() => {});
  }
  migrate() {
    migrate(this.db);
    ensureScreenCardTables(this.db);
    ensureAgentTables(this.db);
    ensureMusicTables(this.db);
  }
  close() {
    this.db.close();
  }
  tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const v = fn();
      this.db.exec("COMMIT");
      return v;
    } catch (e) {
      try {
        this.db.exec("ROLLBACK");
      } catch {}
      throw e;
    }
  }
  audit(actor, action, meta = {}) {
    const info =
      actor && typeof actor === "object"
        ? { actorType: actor.type || "AGENT", credentialId: actor.id || null }
        : {};
    const actorName =
      actor && typeof actor === "object" ? actor.name || actor.id || "agent" : actor;
    this.db
      .prepare("INSERT INTO audit_events VALUES(?,?,?,?,?)")
      .run(
        this.id(),
        String(actorName || "system"),
        action,
        this.clock(),
        json({ ...info, ...meta }),
      );
  }

  health() {
    return {
      ok: true,
      version: "0.4.0",
      schemaVersion: SCHEMA_VERSION,
      modules: ["app", "storage", "auth-audit", "assets", "screen-cards", "screen-data", "agent-inbox", "rules", "http", "mcp", ...(this.dlc.has("study") ? ["study", "fsrs", "card-voice"] : []), ...(this.dlc.has("music") ? ["music"] : [])],
      dlc: [...this.dlc],
      now: this.clock(),
    };
  }

}
Object.assign(
  CoreApp.prototype,
  studyMethods,
  authAuditMethods,
  assetMethods,
  backupMethods,
  voiceMethods,
  screenCardMethods,
  agentMethods,
  musicMethods,
);
