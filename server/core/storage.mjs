export const SCHEMA_VERSION = 6;
export const PROFILE_SCHEMA_VERSION = 1;

const schema = [
  "CREATE TABLE IF NOT EXISTS contents(id TEXT PRIMARY KEY,type TEXT NOT NULL,source_type TEXT NOT NULL,source_name TEXT NOT NULL,source_item_id TEXT,dedupe_key TEXT NOT NULL UNIQUE,title TEXT NOT NULL,body TEXT NOT NULL,url TEXT,media_url TEXT,agent_note TEXT,created_at INTEGER NOT NULL,display_at INTEGER,expires_at INTEGER,created_by TEXT NOT NULL,target TEXT NOT NULL,schema_version INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('QUEUED','DELIVERED','DISPLAYED','CONSUMED','EXPIRED','FAILED')),consumed_at INTEGER,consumed_by TEXT,consumed_event_key TEXT,placement TEXT NOT NULL DEFAULT 'normal',presentation_json TEXT NOT NULL DEFAULT '{}',voice_json TEXT NOT NULL DEFAULT '{}')",
  "CREATE INDEX IF NOT EXISTS queue_idx ON contents(status,display_at,created_at)",
  "CREATE TABLE IF NOT EXISTS content_events(event_id TEXT PRIMARY KEY,event_key TEXT NOT NULL UNIQUE,content_id TEXT NOT NULL REFERENCES contents(id),kind TEXT NOT NULL,client_id TEXT,agent_id TEXT,at INTEGER NOT NULL,metadata TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS content_events_idx ON content_events(content_id,at)",
  "CREATE TABLE IF NOT EXISTS decks(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1)",
  "CREATE TABLE IF NOT EXISTS study_cards(id TEXT PRIMARY KEY,deck_id TEXT NOT NULL REFERENCES decks(id),front TEXT NOT NULL,back TEXT NOT NULL,card_type TEXT NOT NULL,language TEXT NOT NULL,created_at INTEGER NOT NULL,created_by TEXT NOT NULL,archived_at INTEGER,voice_json TEXT NOT NULL DEFAULT '{}')",
  "CREATE TABLE IF NOT EXISTS schedules(card_id TEXT PRIMARY KEY REFERENCES study_cards(id),due_at INTEGER NOT NULL,stability REAL NOT NULL,difficulty REAL NOT NULL,retrievability REAL NOT NULL,review_count INTEGER NOT NULL,lapse_count INTEGER NOT NULL,last_review_at INTEGER NOT NULL,algorithm TEXT NOT NULL,algorithm_enabled INTEGER NOT NULL DEFAULT 1,frozen_at INTEGER,frozen_remaining_ms INTEGER)",
  "CREATE INDEX IF NOT EXISTS schedules_idx ON schedules(due_at,frozen_at)",
  "CREATE TABLE IF NOT EXISTS review_events(event_id TEXT PRIMARY KEY,event_key TEXT NOT NULL UNIQUE,card_id TEXT NOT NULL REFERENCES study_cards(id),rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 4),reviewed_at INTEGER NOT NULL,prior_schedule TEXT NOT NULL,next_schedule TEXT NOT NULL,agent_id TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS daily_goals(date TEXT PRIMARY KEY,target_count INTEGER NOT NULL,completed_count INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS streak(id INTEGER PRIMARY KEY CHECK(id=1),current_streak INTEGER NOT NULL,longest_streak INTEGER NOT NULL,last_check_in_date TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,token_hash TEXT NOT NULL UNIQUE,scopes TEXT NOT NULL,created_at INTEGER NOT NULL,revoked_at INTEGER)",
  "CREATE TABLE IF NOT EXISTS audit_events(event_id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,at INTEGER NOT NULL,metadata TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY CHECK(id NOT LIKE '%/%' AND id NOT LIKE '%\\%'),name TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,width INTEGER,height INTEGER,sha256 TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,created_by TEXT NOT NULL,metadata TEXT NOT NULL DEFAULT '{}')",
  "CREATE TABLE IF NOT EXISTS display_profiles(id TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,profile_json TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,created_by TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,is_default INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1)",
  "CREATE TABLE IF NOT EXISTS presentation_cards(id TEXT PRIMARY KEY,content_id TEXT REFERENCES contents(id),display_id TEXT REFERENCES displays(display_id),scope TEXT NOT NULL DEFAULT 'content' CHECK(scope IN ('content','global')),profile_key TEXT NOT NULL,starts_at INTEGER NOT NULL,expires_at INTEGER,restore_policy TEXT NOT NULL CHECK(restore_policy IN ('previous','default','none')),created_at INTEGER NOT NULL,created_by TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','REVOKED','CONSUMED','EXPIRED')))",
  "CREATE INDEX IF NOT EXISTS presentation_cards_idx ON presentation_cards(scope,status,starts_at,expires_at)",
  "CREATE INDEX IF NOT EXISTS presentation_content_idx ON presentation_cards(content_id,status,starts_at)",
  "CREATE TABLE IF NOT EXISTS asset_references(asset_id TEXT NOT NULL REFERENCES assets(id),owner_type TEXT NOT NULL CHECK(owner_type IN ('display_profile','content','display','presentation','study_card')),owner_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('font','background','frame','audio')),created_at INTEGER NOT NULL,PRIMARY KEY(asset_id,owner_type,owner_id,role))",
  "CREATE INDEX IF NOT EXISTS asset_references_idx ON asset_references(owner_type,owner_id)",
  "CREATE TABLE IF NOT EXISTS installations(install_id TEXT PRIMARY KEY,client_version TEXT NOT NULL DEFAULT '',version_code INTEGER,android_version TEXT NOT NULL DEFAULT '',protocol_version TEXT NOT NULL DEFAULT '',capabilities_json TEXT NOT NULL DEFAULT '{}',tts_json TEXT NOT NULL DEFAULT '{}',last_seen_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1)",
  "CREATE TABLE IF NOT EXISTS displays(display_id TEXT PRIMARY KEY,install_id TEXT NOT NULL REFERENCES installations(install_id),name TEXT NOT NULL,client_version TEXT NOT NULL DEFAULT '',version_code INTEGER,android_version TEXT NOT NULL DEFAULT '',width_dp INTEGER,height_dp INTEGER,capabilities_json TEXT NOT NULL DEFAULT '{}',profile_key TEXT NOT NULL DEFAULT 'default',overrides_json TEXT NOT NULL DEFAULT '{}',agent_control TEXT NOT NULL DEFAULT 'ENABLED' CHECK(agent_control IN ('ENABLED','PAUSED','DISABLED')),revision INTEGER NOT NULL DEFAULT 1,last_seen_at INTEGER NOT NULL,last_applied_revision INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,deleted_at INTEGER)",
  "CREATE INDEX IF NOT EXISTS displays_install_idx ON displays(install_id,deleted_at)",
  "CREATE TABLE IF NOT EXISTS display_errors(id TEXT PRIMARY KEY,display_id TEXT NOT NULL REFERENCES displays(display_id),category TEXT NOT NULL,message TEXT NOT NULL,at INTEGER NOT NULL,resolved_at INTEGER)",
  "CREATE INDEX IF NOT EXISTS display_errors_idx ON display_errors(display_id,at)",
  "CREATE TABLE IF NOT EXISTS interaction_states(id TEXT PRIMARY KEY,state_key TEXT NOT NULL UNIQUE,content_id TEXT NOT NULL REFERENCES contents(id),display_id TEXT,step_id TEXT NOT NULL DEFAULT 'start',option_id TEXT NOT NULL,result_json TEXT NOT NULL,event_key TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS interaction_content_idx ON interaction_states(content_id,display_id)",
  "CREATE TABLE IF NOT EXISTS tts_secrets(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,secret TEXT NOT NULL,created_at INTEGER NOT NULL,created_by TEXT NOT NULL)",
  "PRAGMA user_version=6",
].join(";");

const DEFAULT_PROFILE_JSON = JSON.stringify({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  template: "standard-card",
  fontScale: 1,
  animation: "none",
  refreshMinutes: 15,
  buttons: ["show-answer", "again", "good", "refresh", "open-app"],
});
const seedDefaultProfile = (db) => {
  const now = Date.now();
  db.prepare(
    "INSERT OR IGNORE INTO display_profiles(id,key,name,profile_json,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?)",
  ).run("profile-default", "default", "Default", DEFAULT_PROFILE_JSON, now, now, "system");
};

const readJson = (text) => {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
};
// Rebuild structured asset references from stored profile/content JSON.
function backfillAssetReferences(db) {
  const now = Date.now(),
    insert = db.prepare(
      "INSERT OR IGNORE INTO asset_references(asset_id,owner_type,owner_id,role,created_at) VALUES(?,?,?,?,?)",
    ),
    known = new Set(
      db
        .prepare("SELECT id FROM assets")
        .all()
        .map((r) => r.id),
    );
  for (const row of db.prepare("SELECT key,profile_json FROM display_profiles").all()) {
    const p = readJson(row.profile_json);
    for (const [field, role] of [
      ["fontAssetId", "font"],
      ["backgroundAssetId", "background"],
      ["frameAssetId", "frame"],
      ["audioAssetId", "audio"],
    ])
      if (typeof p[field] === "string" && known.has(p[field]))
        insert.run(p[field], "display_profile", row.key, role, now);
  }
  for (const row of db.prepare("SELECT id,presentation_json FROM contents").all()) {
    const p = readJson(row.presentation_json);
    for (const [field, role] of [
      ["fontAssetId", "font"],
      ["backgroundAssetId", "background"],
      ["frameAssetId", "frame"],
      ["audioAssetId", "audio"],
    ])
      if (typeof p[field] === "string" && known.has(p[field]))
        insert.run(p[field], "content", row.id, role, now);
  }
}

function migrateToV3(db) {
  const columns = db
    .prepare("PRAGMA table_info(presentation_cards)")
    .all()
    .map((r) => r.name);
  if (!columns.includes("scope")) {
    const rows = db.prepare("SELECT * FROM presentation_cards").all(),
      now = Date.now(),
      policies = new Set(["previous", "default", "none"]);
    db.exec(
      "DROP TABLE IF EXISTS presentation_cards_v3;CREATE TABLE presentation_cards_v3(id TEXT PRIMARY KEY,content_id TEXT REFERENCES contents(id),display_id TEXT,scope TEXT NOT NULL DEFAULT 'content' CHECK(scope IN ('content','global')),profile_key TEXT NOT NULL,starts_at INTEGER NOT NULL,expires_at INTEGER,restore_policy TEXT NOT NULL CHECK(restore_policy IN ('previous','default','none')),created_at INTEGER NOT NULL,created_by TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','REVOKED','CONSUMED','EXPIRED')))",
    );
    const insert = db.prepare(
      "INSERT INTO presentation_cards_v3(id,content_id,display_id,scope,profile_key,starts_at,expires_at,restore_policy,created_at,created_by,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    );
    for (const r of rows) {
      const scope = r.content_id ? "content" : "global";
      let status = ["ACTIVE", "REVOKED", "CONSUMED", "EXPIRED"].includes(r.status)
        ? r.status
        : "REVOKED";
      // A legacy implicit global theme without an explicit expiry must not live forever.
      if (scope === "global" && status === "ACTIVE" && r.expires_at == null) status = "REVOKED";
      insert.run(
        r.id,
        r.content_id || null,
        null,
        scope,
        r.profile_key,
        r.starts_at,
        r.expires_at ?? null,
        policies.has(r.restore_policy) ? r.restore_policy : "previous",
        r.created_at ?? now,
        r.created_by || "system",
        status,
      );
    }
    db.exec(
      "DROP TABLE presentation_cards;ALTER TABLE presentation_cards_v3 RENAME TO presentation_cards;CREATE INDEX IF NOT EXISTS presentation_cards_idx ON presentation_cards(scope,status,starts_at,expires_at);CREATE INDEX IF NOT EXISTS presentation_content_idx ON presentation_cards(content_id,status,starts_at)",
    );
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS asset_references(asset_id TEXT NOT NULL REFERENCES assets(id),owner_type TEXT NOT NULL CHECK(owner_type IN ('display_profile','content','display','presentation')),owner_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('font','background','frame','audio')),created_at INTEGER NOT NULL,PRIMARY KEY(asset_id,owner_type,owner_id,role));CREATE INDEX IF NOT EXISTS asset_references_idx ON asset_references(owner_type,owner_id)",
  );
  backfillAssetReferences(db);
  db.exec("PRAGMA user_version=3");
}

function migrateToV4(db) {
  const addColumn = (table, name, definition) => {
    const columns = db
      .prepare("PRAGMA table_info(" + table + ")")
      .all()
      .map((r) => r.name);
    if (!columns.includes(name))
      db.exec("ALTER TABLE " + table + " ADD COLUMN " + name + " " + definition);
  };
  addColumn("study_cards", "archived_at", "INTEGER");
  addColumn("display_profiles", "revision", "INTEGER NOT NULL DEFAULT 1");
  addColumn("presentation_cards", "display_id", "TEXT");
  db.exec(
    "CREATE TABLE IF NOT EXISTS installations(install_id TEXT PRIMARY KEY,client_version TEXT NOT NULL DEFAULT '',version_code INTEGER,android_version TEXT NOT NULL DEFAULT '',protocol_version TEXT NOT NULL DEFAULT '',capabilities_json TEXT NOT NULL DEFAULT '{}',tts_json TEXT NOT NULL DEFAULT '{}',last_seen_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1);CREATE TABLE IF NOT EXISTS displays(display_id TEXT PRIMARY KEY,install_id TEXT NOT NULL REFERENCES installations(install_id),name TEXT NOT NULL,client_version TEXT NOT NULL DEFAULT '',version_code INTEGER,android_version TEXT NOT NULL DEFAULT '',width_dp INTEGER,height_dp INTEGER,capabilities_json TEXT NOT NULL DEFAULT '{}',profile_key TEXT NOT NULL DEFAULT 'default',overrides_json TEXT NOT NULL DEFAULT '{}',agent_control TEXT NOT NULL DEFAULT 'ENABLED',revision INTEGER NOT NULL DEFAULT 1,last_seen_at INTEGER NOT NULL,last_applied_revision INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,deleted_at INTEGER);CREATE INDEX IF NOT EXISTS displays_install_idx ON displays(install_id,deleted_at);CREATE TABLE IF NOT EXISTS display_errors(id TEXT PRIMARY KEY,display_id TEXT NOT NULL REFERENCES displays(display_id),category TEXT NOT NULL,message TEXT NOT NULL,at INTEGER NOT NULL,resolved_at INTEGER);CREATE INDEX IF NOT EXISTS display_errors_idx ON display_errors(display_id,at)",
  );
  db.exec(
    "ALTER TABLE asset_references RENAME TO asset_references_v3;CREATE TABLE asset_references(asset_id TEXT NOT NULL REFERENCES assets(id),owner_type TEXT NOT NULL CHECK(owner_type IN ('display_profile','content','display','presentation')),owner_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('font','background','frame','audio')),created_at INTEGER NOT NULL,PRIMARY KEY(asset_id,owner_type,owner_id,role));INSERT OR IGNORE INTO asset_references SELECT asset_id,owner_type,owner_id,role,created_at FROM asset_references_v3;DROP TABLE asset_references_v3;CREATE INDEX IF NOT EXISTS asset_references_idx ON asset_references(owner_type,owner_id)",
  );
  backfillAssetReferences(db);
  db.exec("PRAGMA user_version=4");
}

function migrateToV5(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS interaction_states(id TEXT PRIMARY KEY,state_key TEXT NOT NULL UNIQUE,content_id TEXT NOT NULL REFERENCES contents(id),display_id TEXT,option_id TEXT NOT NULL,result_json TEXT NOT NULL,event_key TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS interaction_content_idx ON interaction_states(content_id,display_id);CREATE TABLE IF NOT EXISTS tts_secrets(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,secret TEXT NOT NULL,created_at INTEGER NOT NULL,created_by TEXT NOT NULL);PRAGMA user_version=5",
  );
}

function migrateToV6(db) {
  const addColumn = (table, name, definition) => {
    const columns = db
      .prepare("PRAGMA table_info(" + table + ")")
      .all()
      .map((r) => r.name);
    if (!columns.includes(name)) db.exec("ALTER TABLE " + table + " ADD COLUMN " + name + " " + definition);
  };
  addColumn("study_cards", "voice_json", "TEXT NOT NULL DEFAULT '{}'");
  addColumn("contents", "voice_json", "TEXT NOT NULL DEFAULT '{}'");
  addColumn("interaction_states", "step_id", "TEXT NOT NULL DEFAULT 'start'");
  db.exec(
    "ALTER TABLE asset_references RENAME TO asset_references_v5;CREATE TABLE asset_references(asset_id TEXT NOT NULL REFERENCES assets(id),owner_type TEXT NOT NULL CHECK(owner_type IN ('display_profile','content','display','presentation','study_card')),owner_id TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('font','background','frame','audio')),created_at INTEGER NOT NULL,PRIMARY KEY(asset_id,owner_type,owner_id,role));INSERT OR IGNORE INTO asset_references SELECT asset_id,owner_type,owner_id,role,created_at FROM asset_references_v5;DROP TABLE asset_references_v5;CREATE INDEX IF NOT EXISTS asset_references_idx ON asset_references(owner_type,owner_id);PRAGMA user_version=6",
  );
}

export function migrate(db) {
  const v = db.prepare("PRAGMA user_version").get().user_version;
  if (v > SCHEMA_VERSION) throw new Error("unsupported database schema " + v);
  if (v === 0) {
    db.exec(schema);
    seedDefaultProfile(db);
    return;
  }
  if (v === 1) {
    const columns = db
      .prepare("PRAGMA table_info(contents)")
      .all()
      .map((r) => r.name);
    if (!columns.includes("placement"))
      db.exec("ALTER TABLE contents ADD COLUMN placement TEXT NOT NULL DEFAULT 'normal'");
    if (!columns.includes("presentation_json"))
      db.exec("ALTER TABLE contents ADD COLUMN presentation_json TEXT NOT NULL DEFAULT '{}'");
    db.exec(
      "CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,name TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes INTEGER NOT NULL,width INTEGER,height INTEGER,sha256 TEXT NOT NULL UNIQUE,created_at INTEGER NOT NULL,created_by TEXT NOT NULL,metadata TEXT NOT NULL DEFAULT '{}');CREATE TABLE IF NOT EXISTS display_profiles(id TEXT PRIMARY KEY,key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,profile_json TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,created_by TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,is_default INTEGER NOT NULL DEFAULT 0);CREATE TABLE IF NOT EXISTS presentation_cards(id TEXT PRIMARY KEY,content_id TEXT REFERENCES contents(id),profile_key TEXT NOT NULL,starts_at INTEGER NOT NULL,expires_at INTEGER,restore_policy TEXT NOT NULL,prior_profile_key TEXT,created_at INTEGER NOT NULL,created_by TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'ACTIVE');CREATE INDEX IF NOT EXISTS presentation_cards_idx ON presentation_cards(starts_at,expires_at,status);PRAGMA user_version=2",
    );
    const profileColumns = db
      .prepare("PRAGMA table_info(display_profiles)")
      .all()
      .map((r) => r.name);
    if (!profileColumns.includes("is_default"))
      db.exec("ALTER TABLE display_profiles ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0");
    seedDefaultProfile(db);
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 2) migrateToV3(db);
  if (db.prepare("PRAGMA user_version").get().user_version === 3) migrateToV4(db);
  if (db.prepare("PRAGMA user_version").get().user_version === 4) migrateToV5(db);
  if (db.prepare("PRAGMA user_version").get().user_version === 5) migrateToV6(db);
}
export { DEFAULT_PROFILE_JSON };
