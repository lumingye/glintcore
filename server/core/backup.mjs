import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_VERSION } from "./storage.mjs";
import { validateAssetBytes } from "./assets.mjs";

// 备份、恢复、清理没人用的素材文件，以及学习卡的 CSV 导入（学习扩展用）
const FULL_BACKUP_FORMAT = "glint-full-backup";
const FULL_BACKUP_VERSION = 1;
const SAFE_ASSET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function validate(p) {
  if (
    !p ||
    p.format !== "glint-core-export" ||
    ![1, 2].includes(p.version) ||
    !Number.isInteger(p.schemaVersion) ||
    p.schemaVersion < 1 ||
    p.schemaVersion > SCHEMA_VERSION
  )
    throw new Error("unsupported import format or schema version");
  for (const k of required.slice(0, 9))
    if (!Array.isArray(p[k])) throw new Error("import field " + k + " must be an array");
  for (const c of p.contents)
    if (!c?.id || !c.title || !c.body || !c.dedupe_key || !c.source_type || !c.source_name)
      throw new Error("invalid content bundle");
  for (const s of p.schedules)
    if (!s?.card_id || !Number.isFinite(Number(s.due_at)))
      throw new Error("invalid schedule bundle");
  const assets = Array.isArray(p.assets) ? p.assets : [];
  for (const a of assets)
    if (!a?.id || !SAFE_ASSET_ID.test(a.id) || a.id.includes(".."))
      throw new Error("invalid asset id in import bundle");
}

function listFiles(dir, base = "") {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + "/" + entry.name : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

export const backupMethods = {
  backupDatabaseTo(path) {
    const p = resolve(path);
    mkdirSync(dirname(p), { recursive: true });
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    copyFileSync(this.dbPath, p);
    return p;
  },
  backupTo(path) {
    // Legacy alias: explicitly a database-only snapshot.
    return this.backupDatabaseTo(path);
  },
  // Complete, credential-free backup: checkpointed SQLite (minus credentials),
  // original asset bytes, per-file SHA-256 manifest, format version, timestamp.
  fullBackupTo(dir) {
    const target = resolve(dir);
    mkdirSync(target, { recursive: true });
    mkdirSync(join(target, "assets"), { recursive: true });
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const stagedDb = join(target, "glint-core.sqlite.staged");
    copyFileSync(this.dbPath, stagedDb);
    // Strip credentials from the copy: no owner tokens travel with a backup.
    const sanitized = new DatabaseSync(stagedDb);
    try {
      sanitized.exec("PRAGMA foreign_keys=OFF");
      sanitized.exec("DELETE FROM credentials");
      sanitized.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      sanitized.close();
    } catch (e) {
      try {
        sanitized.close();
      } catch {}
      rmSync(stagedDb, { force: true });
      throw e;
    }
    renameSync(stagedDb, join(target, "glint-core.sqlite"));
    const files = [{ path: "glint-core.sqlite" }];
    for (const row of this.db.prepare("SELECT id FROM assets ORDER BY created_at").all()) {
      const source = join(this.dataDir, "assets", "originals", row.id + ".bin");
      if (!existsSync(source)) {
        rmSync(target, { recursive: true, force: true });
        throw new Error("asset file is missing for " + row.id + "; backup aborted");
      }
      copyFileSync(source, join(target, "assets", row.id + ".bin"));
      files.push({ path: "assets/" + row.id + ".bin" });
    }
    const manifest = {
      format: FULL_BACKUP_FORMAT,
      version: FULL_BACKUP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      createdAt: this.clock(),
      files: files.map((f) => {
        const bytes = readFileSync(join(target, f.path));
        return { path: f.path, sizeBytes: bytes.length, sha256: sha256(bytes) };
      }),
    };
    writeFileSync(join(target, "manifest.json"), JSON.stringify(manifest, null, 2));
    this.audit("system", "data.backup.full", { dir: target, files: files.length });
    return manifest;
  },
  // Validate a full backup completely, then swap the live database and assets.
  // Any failure before the final swap leaves the current data untouched.
  restoreFullFrom(dir) {
    const source = resolve(dir);
    const manifestPath = join(source, "manifest.json");
    if (!existsSync(manifestPath)) throw new Error("backup manifest is missing");
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      throw new Error("backup manifest is unreadable");
    }
    if (
      manifest.format !== FULL_BACKUP_FORMAT ||
      manifest.version !== FULL_BACKUP_VERSION ||
      manifest.schemaVersion > SCHEMA_VERSION
    )
      throw new Error("unsupported backup format or version");
    const listed = new Set(manifest.files.map((f) => f.path));
    if (listed.has("manifest.json")) throw new Error("manifest must not list itself");
    // Missing, extra and tampered files are all rejected before touching live data.
    for (const f of manifest.files) {
      const p = join(source, f.path);
      if (!existsSync(p)) throw new Error("backup file is missing: " + f.path);
      const bytes = readFileSync(p);
      if (bytes.length !== f.sizeBytes || sha256(bytes) !== f.sha256)
        throw new Error("backup file hash mismatch: " + f.path);
    }
    const present = listFiles(source).filter((f) => f !== "manifest.json");
    for (const f of present)
      if (!listed.has(f)) throw new Error("unexpected extra file in backup: " + f);
    // Verify the database copy and re-validate every asset byte.
    const verifyDb = new DatabaseSync(join(source, "glint-core.sqlite"));
    let assetRows = [];
    try {
      assetRows = verifyDb.prepare("SELECT id,mime_type,sha256,size_bytes FROM assets").all();
      const profileRefs = verifyDb
        .prepare("SELECT key,profile_json FROM display_profiles")
        .all()
        .flatMap((r) => {
          let p = {};
          try {
            p = JSON.parse(r.profile_json || "{}");
          } catch {}
          return ["fontAssetId", "backgroundAssetId", "frameAssetId", "audioAssetId"]
            .filter((f) => typeof p[f] === "string" && p[f])
            .map((f) => ({ owner: r.key, id: p[f] }));
        });
      const displayRefs = verifyDb
        .prepare("SELECT display_id,overrides_json FROM displays")
        .all()
        .flatMap((r) => {
          let p = {};
          try {
            p = JSON.parse(r.overrides_json || "{}");
          } catch {}
          return ["fontAssetId", "backgroundAssetId", "frameAssetId", "audioAssetId"]
            .filter((f) => typeof p[f] === "string" && p[f])
            .map((f) => ({ owner: r.display_id, id: p[f] }));
        });
      const contentRefs = verifyDb
        .prepare("SELECT id,presentation_json FROM contents")
        .all()
        .flatMap((r) => {
          let p = {};
          try {
            p = JSON.parse(r.presentation_json || "{}");
          } catch {}
          return ["fontAssetId", "backgroundAssetId", "frameAssetId", "audioAssetId"]
            .filter((f) => typeof p[f] === "string" && p[f])
            .map((f) => ({ owner: r.id, id: p[f] }));
        });
      const refs = [...profileRefs, ...displayRefs, ...contentRefs];
      const known = new Set(assetRows.map((a) => a.id));
      for (const ref of refs)
        if (!known.has(ref.id))
          throw new Error("backup profile " + ref.owner + " references a missing asset");
      const assetFiles = manifest.files.filter((f) => f.path.startsWith("assets/"));
      if (assetFiles.length !== assetRows.length)
        throw new Error("backup asset files and database rows disagree");
    } finally {
      verifyDb.close();
    }
    for (const row of assetRows) {
      const bytes = readFileSync(join(source, "assets", row.id + ".bin"));
      if (sha256(bytes) !== row.sha256 || bytes.length !== row.size_bytes)
        throw new Error("backup asset hash mismatch: " + row.id);
      validateAssetBytes(bytes, row.mime_type);
    }
    // Build the replacement in staging next to the live data, then swap.
    const staging = mkdtempSync(join(this.dataDir, "restore-staging-"));
    const swapped = { db: false, assets: false };
    const oldPaths = {
      db: this.dbPath + ".pre-restore",
      assets: join(this.dataDir, "assets.pre-restore"),
    };
    const liveAssets = join(this.dataDir, "assets");
    try {
      copyFileSync(join(source, "glint-core.sqlite"), join(staging, "glint-core.sqlite"));
      mkdirSync(join(staging, "assets", "originals"), { recursive: true });
      for (const row of assetRows)
        copyFileSync(
          join(source, "assets", row.id + ".bin"),
          join(staging, "assets", "originals", row.id + ".bin"),
        );
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      // Windows cannot rename a file the SQLite handle still holds: close,
      // swap, then reopen. On any failure the original is restored first.
      this.db.close();
      renameSync(this.dbPath, oldPaths.db);
      swapped.db = true;
      if (existsSync(liveAssets)) {
        renameSync(liveAssets, oldPaths.assets);
        swapped.assets = true;
      }
      renameSync(join(staging, "glint-core.sqlite"), this.dbPath);
      renameSync(join(staging, "assets"), liveAssets);
      rmSync(staging, { recursive: true, force: true });
      rmSync(oldPaths.db, { force: true });
      rmSync(oldPaths.assets, { recursive: true, force: true });
      this.db = new DatabaseSync(this.dbPath);
      this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
      this.audit("system", "data.restore.full", { dir: source, assets: assetRows.length });
      return { restored: true, assets: assetRows.length };
    } catch (e) {
      // Roll the live data back to exactly what was there before.
      rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
      if (swapped.assets && existsSync(oldPaths.assets)) {
        rmSync(liveAssets, { recursive: true, force: true, maxRetries: 3 });
        renameSync(oldPaths.assets, liveAssets);
      }
      if (swapped.db && existsSync(oldPaths.db)) {
        rmSync(this.dbPath, { force: true, maxRetries: 3 });
        renameSync(oldPaths.db, this.dbPath);
      }
      this.db = new DatabaseSync(this.dbPath);
      this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
      throw e;
    }
  },
  sweepOrphanAssetFiles() {
    const root = join(this.dataDir, "assets", "originals");
    if (!existsSync(root)) return;
    const known = new Set(
      this.db
        .prepare("SELECT id FROM assets")
        .all()
        .map((r) => r.id),
    );
    for (const f of readdirSync(root))
      if (f.endsWith(".bin") && !known.has(f.slice(0, -4))) {
        try {
          unlinkSync(join(root, f));
        } catch {}
      }
  },
  importCardsCsv(csv, deckId, actor = "agent") {
    if (typeof csv !== "string") throw new Error("CSV text is required");
    const rows = [];
    let field = "",
      row = [],
      quoted = false;
    for (let i = 0; i <= csv.length; i++) {
      const ch = csv[i] || "\n";
      if (ch === '"' && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = !quoted;
      else if (ch === "," && !quoted) {
        row.push(field);
        field = "";
      } else if ((ch === "\n" || ch === "\r") && !quoted) {
        if (field || row.length) {
          row.push(field);
          if (rows.length || row.join("").trim() !== "") rows.push(row);
        }
        field = "";
        row = [];
        if (ch === "\r" && csv[i + 1] === "\n") i++;
      } else field += ch;
    }
    if (!rows.length) throw new Error("CSV is empty");
    const header = rows.shift().map((x) => String(x).trim().toLowerCase()),
      fi = header.indexOf("front"),
      bi = header.indexOf("back");
    if (fi < 0 || bi < 0) throw new Error("CSV must contain front and back columns");
    const errors = [],
      cards = [];
    rows.forEach((r, i) => {
      try {
        cards.push(
          this.createCard(
            {
              deckId,
              front: r[fi],
              back: r[bi],
              language: r[header.indexOf("language")] || "en-US",
            },
            actor,
          ),
        );
      } catch (e) {
        errors.push({ row: i + 2, error: e.message });
      }
    });
    this.audit(actor, "study.cards.import", {
      deckId,
      imported: cards.length,
      errors: errors.length,
    });
    return { imported: cards.length, errors };
  },
};
