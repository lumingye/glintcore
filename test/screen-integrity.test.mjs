import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoreApp } from '../server/core.mjs';
const fresh = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'glint-integrity-'));
  let now = 100_000;
  const app = new CoreApp({ dbPath: join(dir, 'core.sqlite'), clock: () => now });
  t.after(() => { app.close(); rmSync(dir, { recursive: true, force: true }); });
  return { app, tick: () => ++now };
};

test('card data: parse object strings, reject other JSON values and preserve edits on CAS conflict', t => {
  const { app } = fresh(t);
  const base = { device: 'screen-p', cardId: 'todo' };
  const first = app.putScreenCardData({ ...base, data: '{"items":[{"text":"用户的待办"}]}', expectedVersion: 0 }, 'ai');
  assert.equal(first.version, 1);
  for (const data of ['bad', 'null', 3, null]) assert.throws(() => app.putScreenCardData({ ...base, data, expectedVersion: 1 }, 'ai'), /object/);
  // 旧版卡片存的整份数组也收
  app.putScreenCardData({ ...base, cardId: 'legacy-arr', data: '[1,2]', expectedVersion: 0 }, 'screen-p');
  assert.deepEqual(app.getScreenCardData('legacy-arr', 'screen-p').data, [1, 2]);
  app.putScreenCardData({ ...base, data: { items: [{ text: '用户刚改的', done: true }] }, expectedVersion: 1 }, 'screen-p');
  assert.throws(() => app.putScreenCardData({ ...base, data: { items: [] }, expectedVersion: 1 }, 'ai'), /conflict/);
  assert.throws(() => app.putScreenCardData({ ...base, data: { items: [] } }, 'ai'), /expectedVersion/);
  assert.equal(app.getScreenCardData('todo', 'screen-p').data.items[0].text, '用户刚改的');
  assert.equal(app.getScreenCardData('todo', 'screen-p').version, 2);
  assert.equal(app.screenCardHistory(base).items.length, 2);
});

test('history preserves authors, full snapshots, descriptions and is bounded to 100 versions', t => {
  const { app } = fresh(t);
  const base = { device: 'screen-p', cardId: 'fridge' };
  for (let version = 0; version < 102; version++) app.putScreenCardData({ ...base, expectedVersion: version, data: { foods: [{ name: '蛋糕', description: '不可以偷吃！', by: 'user', at: version }] } }, 'ai');
  const history = app.screenCardHistory({ ...base, limit: 100 });
  assert.equal(history.items.length, 100);
  assert.equal(history.items[0].version, 102);
  assert.match(app.getScreenCardData('fridge', 'screen-p').overview.join('\n'), /不可以偷吃.*用户放的/);
  assert.equal(history.items[0].by, 'ai');
});

test('scheduled cards are prefetched before due and excluded from current until their window', t => {
  const { app, tick } = fresh(t);
  app.putScreenCard({ id: 'now', html: '<p>now</p>' });
  app.putScreenCard({ id: 'later', html: '<p>surprise</p>', showFrom: 100_001, showUntil: 100_002, priority: 10 });
  let r = app.currentScreenCards('screen-p');
  assert.deepEqual(r.cards.map(x => x.id), ['now']);
  assert.deepEqual(r.upcoming.map(x => x.id), ['later']);
  assert.equal(r.nextChangeAt, 100_001);
  tick(); r = app.currentScreenCards('screen-p');
  assert.equal(r.cards[0].id, 'later');
  tick(); assert.ok(!app.currentScreenCards('screen-p').cards.some(x => x.id === 'later'));
});

test('widget assignment rejects hidden/manual choices, returns old assignment, clears latent assignments', t => {
  const { app } = fresh(t);
  for (const id of ['a', 'b', 'hidden']) app.putScreenCard({ id, html: '<p>' + id + '</p>' });
  const report = mode => app.reportScreenWidgets('screen-p', { widgets: [{ slot: 3, mode, cardId: 'a' }], hidden: ['hidden'] });
  report('shared');
  assert.throws(() => app.assignScreenWidget({ device: 'screen-p', slot: 3, cardId: 'b' }), /user choice protected/);
  const changed = app.assignScreenWidget({ device: 'screen-p', slot: 3, cardId: 'b', confirmReplace: true, expectedShowing: 'a' });
  assert.equal(changed.previous, null); assert.equal(changed.showing, 'a');
  assert.throws(() => app.assignScreenWidget({ device: 'screen-p', slot: 3, cardId: 'hidden' }), /dropped/);
  assert.equal(app.currentScreenCards('screen-p').assignments[3], 'b');
  report('user');
  assert.deepEqual(app.currentScreenCards('screen-p').assignments, {});
  assert.throws(() => app.assignScreenWidget({ device: 'screen-p', slot: 3, cardId: 'b' }), /user manages/);
});

test('300 offline taps are acknowledged individually, retry is idempotent, oversize is rejected atomically', t => {
  const { app } = fresh(t);
  const events = Array.from({ length: 300 }, (_, i) => ({ eventKey: 'event-' + i, cardId: 'a', action: 'tap' }));
  const first = app.recordScreenEvents({ device: 'screen-p', events });
  assert.equal(first.accepted, 300); assert.equal(first.acknowledgedEventKeys.length, 300);
  assert.equal(app.recordScreenEvents({ device: 'screen-p', events }).accepted, 0);
  assert.throws(() => app.recordScreenEvents({ events: [...events, { eventKey: 'last', cardId: 'a', action: 'tap' }] }), /max 300/);
  assert.equal(app.screenCardEvents({ limit: 500 }).length, 300);
});

test('screen card files are protected, shared references survive replacement, old cards backfill', t => {
  const { app } = fresh(t);
  const a = app.uploadAsset({ name: 'dot.png', mimeType: 'image/png', dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' });
  const assetId = a.asset.id;
  for (const id of ['a', 'b']) app.putScreenCard({ id, html: '<img src="dot.png">', files: { 'dot.png': assetId } });
  assert.throws(() => app.deleteAsset(assetId), /referenced by screen_card/);
  app.putScreenCard({ id: 'a', html: '<p>new</p>' });
  app.archiveScreenCard('b');
  assert.throws(() => app.deleteAsset(assetId), /referenced/);
  app.db.prepare("DELETE FROM asset_references WHERE owner_type='screen_card'").run();
  app.migrate();
  assert.throws(() => app.deleteAsset(assetId), /referenced/);
  app.deleteScreenCard('b');
  assert.doesNotThrow(() => app.deleteAsset(assetId));
});

