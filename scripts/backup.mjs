import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { CoreApp } from "../server/core.mjs";
// Usage:
//   node scripts/backup.mjs [targetPath]        -> database-only snapshot (no asset bytes)
//   node scripts/backup.mjs --full [targetDir]  -> complete backup: SQLite (credentials stripped),
//                                                  original asset bytes and a SHA-256 manifest
const full = process.argv.includes("--full");
const data = resolve(process.env.GLINT_CORE_DATA_DIR || join(".work", "data"));
const app = new CoreApp({ dbPath: join(data, "glint-core.sqlite") });
try {
  if (full) {
    const target = resolve(
      process.argv.filter((a) => !a.startsWith("--"))[2] ||
        join(
          ".work",
          "backups",
          "glint-core-full-" + new Date().toISOString().replace(/[:.]/g, "-"),
        ),
    );
    mkdirSync(resolve(target, ".."), { recursive: true });
    const manifest = app.fullBackupTo(target);
    console.log(target + " (full, " + manifest.files.length + " files)");
  } else {
    const target = resolve(
      process.argv.filter((a) => !a.startsWith("--"))[2] ||
        join(
          ".work",
          "backups",
          "glint-core-database-only-" + new Date().toISOString().replace(/[:.]/g, "-") + ".sqlite",
        ),
    );
    mkdirSync(resolve(target, ".."), { recursive: true });
    console.log(app.backupDatabaseTo(target) + " (database-only: asset bytes are NOT included)");
  }
} finally {
  app.close();
}
