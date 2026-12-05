import { describeDataChange } from './agent-notes.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const parse = (value) => {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { throw fail('data must be a JSON object or array; invalid JSON string'); }
  }
  // 数组也收：旧版卡片存过整份数组，手机上这样的数据传不上来就会一直挂着「待上传」、再也拉不到服务器的
  if (!value || typeof value !== 'object') throw fail('data must be a JSON object or array');
  return value;
};
export function ensureScreenDataTables(db) {
  if (!db.prepare('PRAGMA table_info(screen_card_data)').all().some(c => c.name === 'version'))
    db.exec('ALTER TABLE screen_card_data ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
  db.exec('CREATE TABLE IF NOT EXISTS screen_card_data_history(id INTEGER PRIMARY KEY AUTOINCREMENT,device TEXT NOT NULL,card_id TEXT NOT NULL,version INTEGER NOT NULL,data_json TEXT NOT NULL,previous_json TEXT,at INTEGER NOT NULL,by_actor TEXT NOT NULL); CREATE INDEX IF NOT EXISTS screen_data_history_idx ON screen_card_data_history(device,card_id,id)');
  if (!db.prepare('PRAGMA table_info(screen_card_data_history)').all().some(c => c.name === 'mutation_id'))
    db.exec('ALTER TABLE screen_card_data_history ADD COLUMN mutation_id TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS screen_data_mutation_idx ON screen_card_data_history(device,card_id,mutation_id)');
}

export const screenDataMethods = {
  putScreenCardData(input = {}, actor = 'agent') {
    const cardId = String(input.cardId || '').slice(0, 64);
    if (!cardId) throw fail('cardId is required');
    let device = input.device ? String(input.device) : null;
    if (!device) {
      device = this.db.prepare('SELECT device FROM screen_widgets ORDER BY seen_at DESC LIMIT 1').get()?.device;
      if (!device) throw fail('no phone has reported yet', 404);
    }
    const data = parse(input.data), json = JSON.stringify(data);
    if (Buffer.byteLength(json) > 4 * 1024 * 1024) throw fail('data is larger than 4 MB', 413);
    return this.tx(() => {
      const mutationId = typeof input.mutationId === 'string' && input.mutationId ? input.mutationId.slice(0, 120) : null;
      if (mutationId) {
        const receipt = this.db.prepare('SELECT * FROM screen_card_data_history WHERE device=? AND card_id=? AND mutation_id=?').get(device, cardId, mutationId);
        if (receipt) {
          if (receipt.data_json !== json) throw fail('mutationId already used for different data', 409);
          return { device, cardId, at: receipt.at, version: receipt.version, stale: false, duplicate: true };
        }
      }
      const old = this.db.prepare('SELECT * FROM screen_card_data WHERE device=? AND card_id=?').get(device, cardId);
      const version = old?.version ?? 0;
      const expected = input.expectedVersion;
      if (expected !== undefined && (!Number.isInteger(expected) || expected < 0)) throw fail('expectedVersion must be a non-negative integer');
      if (expected !== undefined && expected !== version)
        throw fail('card data conflict: read screen_card_data_get again; expectedVersion=' + expected + ', currentVersion=' + version, 409);
      if (old && expected === undefined && String(actor) !== device && actor !== 'core')
        throw fail('expectedVersion is required to replace existing data; read screen_card_data_get first', 409);
      let at = Number.isFinite(input.at) ? Math.floor(input.at) : this.clock();
      // Older phone versions use timestamps. Versioned writes also work within one clock tick.
      if (expected === undefined && old && old.updated_at >= at)
        return { device, cardId, at: old.updated_at, version, stale: true };
      at = Math.max(at, (old?.updated_at ?? -1) + 1);
      this.db.prepare('INSERT OR REPLACE INTO screen_card_data(device,card_id,data_json,updated_at,updated_by,version) VALUES(?,?,?,?,?,?)')
        .run(device, cardId, json, at, String(actor), version + 1);
      // Keep an existing value too when upgrading a database that predates history.
      if (old && !this.db.prepare('SELECT 1 FROM screen_card_data_history WHERE device=? AND card_id=? LIMIT 1').get(device, cardId))
        this.db.prepare('INSERT INTO screen_card_data_history(device,card_id,version,data_json,previous_json,at,by_actor) VALUES(?,?,?,?,NULL,?,?)')
          .run(device, cardId, version, old.data_json, old.updated_at, old.updated_by);
      this.db.prepare('INSERT INTO screen_card_data_history(device,card_id,version,data_json,previous_json,at,by_actor,mutation_id) VALUES(?,?,?,?,?,?,?,?)')
        .run(device, cardId, version + 1, json, old?.data_json ?? null, at, String(actor), mutationId);
      this.db.prepare('DELETE FROM screen_card_data_history WHERE device=? AND card_id=? AND id NOT IN (SELECT id FROM screen_card_data_history WHERE device=? AND card_id=? ORDER BY id DESC LIMIT 100)')
        .run(device, cardId, device, cardId);
      if (String(actor) === device) this.noteDataChange(device, cardId, data, old ? JSON.parse(old.data_json) : null);
      return { device, cardId, at, version: version + 1, stale: false };
    });
  },

  getScreenCardData(cardId, device = null) {
    const r = device
      ? this.db.prepare('SELECT * FROM screen_card_data WHERE device=? AND card_id=?').get(String(device), String(cardId))
      : this.db.prepare('SELECT * FROM screen_card_data WHERE card_id=? ORDER BY updated_at DESC LIMIT 1').get(String(cardId));
    if (!r) {
      // 没有这张卡要说清楚，别跟「有卡、还没数据」长一个样
      if (!this.db.prepare('SELECT 1 FROM screen_cards WHERE id=?').get(String(cardId))) throw fail('card not found', 404);
      return { cardId, device, data: null, at: 0, version: 0, overview: [] };
    }
    let data = JSON.parse(r.data_json);
    // Read old double-encoded values without changing the stored bytes on a read.
    if (typeof data === 'string') { try { data = parse(data); } catch {} }
    return { cardId, device: r.device, data, at: r.updated_at, by: r.updated_by, version: r.version, overview: describeDataChange(null, data) };
  },

  screenCardHistory({ cardId, device = null, limit = 20 } = {}) {
    if (!cardId) throw fail('cardId is required');
    device = device || this.getScreenCardData(cardId).device;
    if (!device) return { cardId, device: null, items: [] };
    const rows = this.db.prepare('SELECT * FROM screen_card_data_history WHERE device=? AND card_id=? ORDER BY id DESC LIMIT ?')
      .all(String(device), String(cardId), Math.max(1, Math.min(100, Number(limit) || 20)));
    return { cardId, device, items: rows.map(r => ({ version: r.version, at: r.at, by: r.by_actor, data: JSON.parse(r.data_json), changes: describeDataChange(r.previous_json ? JSON.parse(r.previous_json) : null, JSON.parse(r.data_json)) })) };
  },
};
