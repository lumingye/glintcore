import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import net from 'node:net';
import http from 'node:http';

const freePort = () => new Promise((ok, bad) => {
  const s = net.createServer(); s.once('error', bad);
  s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => ok(port)); });
});
async function server(t) {
  mkdirSync(resolve('.work'), { recursive: true });
  const dir = mkdtempSync(resolve('.work', 'http-integrity-'));
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, GLINT_CORE_DATA_DIR: dir, GLINT_CORE_PORT: String(port) }, stdio: 'ignore' });
  t.after(async () => { child.kill(); await new Promise(r => child.once('exit', r)); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  for (let n = 0; n < 100; n++) {
    try { if ((await fetch(base + '/api/health')).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 30));
  }
  const owner = readFileSync(resolve(dir, 'owner-token.txt'), 'utf8').trim();
  const call = async (path, body, token = owner) => {
    const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const mcp = async (name, args = {}, token = owner) => (await call('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)).body;
  return { call, mcp, base, owner, port };
}

test('MCP starter tools, advanced discovery, object compatibility, no-results and scope errors', async t => {
  const { call, mcp } = await server(t);
  const list = await call('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.body.result.tools.length, 8);
  assert.equal(list.body.result.tools[0].name, 'screen_card_put');
  assert.equal(list.body.result.tools.at(-1).name, 'advanced');
  // advanced 是查询式：先列名字和一句话（加上这把钥匙能做什么），要哪个再 describe
  const listing = (await mcp('advanced')).result.structuredContent;
  assert.ok(listing.tools.some(t => t.name === 'screen_rules'));
  assert.ok(listing.you.scopes.includes('admin'));
  assert.ok(JSON.stringify(listing).length < 8000);
  assert.equal((await mcp('advanced', { describe: 'screen_rules' })).result.structuredContent.name, 'screen_rules');
  // 学习是可选扩展，默认不开：工具里没有，接口 404
  assert.equal(listing.tools.some(t => t.name.startsWith('study_')), false);
  assert.equal((await call('/api/decks')).status, 404);
  const studyRule = await mcp('screen_card_put', { id: 'needs-study', title: 'x', html: '<p>x</p>', rules: [{ kind: 'timer', time: '22:00', check: 'study' }] });
  assert.match(studyRule.result.content[0].text, /study DLC/);
  // 空列表就是空列表，不说 not found
  assert.deepEqual(JSON.parse((await mcp('asset_list', { limit: 0 })).result.content[0].text), []);
  const read = (await call('/api/credentials', { name: 'reader', scopes: ['read'] })).body.token;
  const denied = await mcp('advanced', { tool: 'screen_rule_set', arguments: { slot: 1, kind: 'change' } }, read);
  assert.equal(denied.result.isError, true); assert.match(denied.result.content[0].text, /content.write/);
  const device = (await call('/api/credentials', { name: 'screen-test', scopes: ['read'] })).body.token;
  assert.equal((await call('/api/agent/inbox', undefined, device)).status, 403);
  // 手机身份整个进不了 MCP（比工具里报错更早拦住）
  assert.equal((await call('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_inbox', arguments: {} } }, device)).status, 403);
  await call('/api/screen/widgets', { widgets: [{ slot: 3, mode: 'shared', cardId: 'todo' }] }, device);
  const write = await mcp('screen_card_data_set', { cardId: 'todo', device: 'screen-test', data: '{"items":[{"t":"第一条"}]}', expectedVersion: 0 });
  assert.equal(write.result.structuredContent.version, 1);
  assert.equal((await mcp('screen_card_data_set', { cardId: 'todo', device: 'screen-test', data: '[]', expectedVersion: 1 })).error.code, -32602);
  const phone = await call('/api/screen/data', { cardId: 'todo', data: { items: [{ t: '用户改的', done: true }] }, expectedVersion: 1, mutationId: 'phone-write' }, device);
  assert.equal(phone.status, 200);
  const retry = await call('/api/screen/data', { cardId: 'todo', data: { items: [{ t: '用户改的', done: true }] }, expectedVersion: 1, mutationId: 'phone-write' }, device);
  assert.equal(retry.body.duplicate, true);
  const conflict = await mcp('screen_card_data_set', { cardId: 'todo', device: 'screen-test', data: { items: [] }, expectedVersion: 1 });
  assert.equal(conflict.result.isError, true); assert.match(conflict.result.content[0].text, /conflict/);
  const inbox = await call('/api/agent/inbox');
  assert.equal(inbox.body.items.length, 1); assert.match(inbox.body.items[0].text, /用户改的/);
  await call('/api/agent/inbox/read', { ids: inbox.body.items.map(i => i.id) });
  assert.equal((await call('/api/agent/inbox')).body.items.length, 0);
  const history = await mcp('screen_card_history', { cardId: 'todo', device: 'screen-test' });
  assert.equal(history.result.structuredContent.items.length, 2);
});

test('HTTP preserves UTF-8 characters and emoji deliberately split across request chunks', async t => {
  const { base, owner, mcp } = await server(t);
  const html = '<p>' + '你好🌊'.repeat(12000) + '</p>';
  const bytes = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'screen_card_put', arguments: { id: 'long-cn', title: '长中文', html } } }));
  const boundary = bytes.indexOf(Buffer.from('你')) + 1;
  const response = await new Promise((ok, bad) => {
    const req = http.request(base + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + owner, 'content-type': 'application/json' } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => ok(JSON.parse(Buffer.concat(chunks))));
    });
    req.on('error', bad); req.write(bytes.subarray(0, boundary));
    setTimeout(() => req.end(bytes.subarray(boundary)), 30);
  });
  assert.ok(!response.result.isError);
  const read = await mcp('screen_card_get', { id: 'long-cn' });
  assert.equal(read.result.structuredContent.html, html);
  assert.ok(!read.result.structuredContent.html.includes('\ufffd'));
});
