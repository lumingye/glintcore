import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const dist = resolve(process.env.GLINT_UI_BUNDLE ?? 'dist');
const out = resolve(process.env.GLINT_UI_EVIDENCE ?? 'build/acceptance');
await mkdir(out, { recursive: true });
const mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = createServer(async (request, response) => {
  try {
    const path = resolve(dist, '.' + (request.url === '/' ? '/index.html' : request.url));
    if (!path.startsWith(dist + sep)) throw Error('Not in bundle');
    const bytes = await readFile(path);
    response.writeHead(200, { 'content-type': mime[extname(path)] ?? 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.GLINT_BROWSER_EXE,
  headless: true,
  env: { ...process.env, TEMP: tmpdir(), TMP: tmpdir() },
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'zh-CN' });
const errors = [], requests = [], checks = [];
await context.tracing.start({ screenshots: true, snapshots: true });
await context.addInitScript(() => {
  const initial = {
    theme: 'light', mode: 'unpaired', serverUrl: 'https://fixture.example', paired: false, pairing: false,
    error: null, agentName: '露露', renderedCacheKb: 824, chimeOnPush: true, notifyBar: false,
    quietHours: true, exactAlarms: false, scaleX: 1, scaleY: 1,
    diagnostics: [['CLIENT', 'fixture'], ['上次同步', '12-05 10:28']],
    logs: [{ time: '10:28:14', level: 'SYNC', message: 'Browser fixture connected' }],
    widgets: [{ id: '27', number: 2, size: '310×192 dp', manager: 'agent', cardId: 'fixture-a',
      lastUpdated: '10:28', rules: [{ id: 'rule-a', label: '08:00 · 学习检查', enabled: false }],
      cardRules: [{ id: 'rule-b', label: '20:00 · 卡片提醒', enabled: true }] }],
    cards: [
      { id: 'fixture-a', name: '橘子汽水', sizeKb: 128, updatedAt: '10:28', discarded: false, revision: 'r2' },
      { id: 'fixture-b', name: '书摘卡', sizeKb: 72, updatedAt: '10:30', discarded: false, revision: 'r8' },
      { id: 'future', name: '明天的卡', sizeKb: 32, updatedAt: '10:32', discarded: false, revision: 'r1', selectable: false },
    ],
  };
  window.glintTest = {
    state: initial, calls: [],
    update(patch) {
      Object.assign(this.state, patch);
      window.glintPhoneUpdate(JSON.stringify(this.state));
    },
  };
  window.GlintPhone = { send(raw) {
    const a = JSON.parse(raw);
    const t = window.glintTest;
    t.calls.push(a);
    const now = t.state;
    switch (a.type) {
      case 'ready': t.update({}); break;
      case 'pair':
        t.update({ pairing: true });
        setTimeout(() => t.update({ serverUrl: a.url, pairing: false, paired: true, mode: 'connected' }), 650);
        break;
      case 'widget':
        t.update({ widgets: now.widgets.map((w) => w.id === a.id ? { ...w, manager: a.manager ?? w.manager, cardId: a.cardId ?? w.cardId } : w) });
        break;
      case 'card':
        t.update({ cards: now.cards.map((c) => c.id === a.id ? { ...c, discarded: a.discarded } : c) });
        break;
      case 'rule':
        t.update({ widgets: now.widgets.map((w) => ({ ...w, rules: w.rules.map((rule) =>
          rule.id === a.id ? { ...rule, enabled: a.enabled } : rule) })) });
        break;
      case 'setting': t.update({ [a.name]: a.value }); break;
      case 'agentName': t.update({ agentName: a.value }); break;
      case 'clearCache': t.update({ renderedCacheKb: 0 }); break;
      case 'sync':
        t.update({ mode: 'syncing', error: null });
        setTimeout(() => t.update({ mode: 'connected' }), 1400);
        break;
      case 'unpair': t.update({ mode: 'unpaired', paired: false }); break;
    }
  }};
});
const page = await context.newPage();
page.on('pageerror', (error) => errors.push(error.message));
page.on('response', (response) => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
page.on('request', (r) => requests.push(r.url()));
const button = (name) => page.getByRole('button', { name, exact: true });
const snapshot = (name) => page.screenshot({ path: resolve(out, name + '.png') });
const waitCall = (type) => page.waitForFunction((name) => window.glintTest.calls.some((a) => a.type === name), type);
const latest = (type) => page.evaluate((name) => window.glintTest.calls.findLast((a) => a.type === name), type);

try {
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.getByLabel('配对码', { exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const glints = page.locator('svg[shape-rendering="crispEdges"] rect');
  assert.ok(await glints.count() >= 8);
  const opacity = () => glints.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).opacity).join(','));
  const first = await opacity();
  await page.waitForTimeout(360);
  assert.notEqual(await opacity(), first, 'pixel glint must change over time');
  assert.ok(await page.evaluate(() => document.fonts.check('28px "Pinyon Script"', 'GlintCore')));
  await snapshot('01-pairing-light');
  checks.push('local font and animated pixel wordmark');

  await page.getByLabel('服务器地址', { exact: true }).fill('https://paired.example');
  await page.getByLabel('配对码', { exact: true }).fill('123-456');
  await button('配对并连接服务器').click();
  await waitCall('pair');
  assert.deepEqual(await latest('pair'), { type: 'pair', url: 'https://paired.example', code: '123456' });
  await page.getByText('橘子汽水', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('h1 span')?.textContent === '小组件');
  await snapshot('02-widgets-light');
  checks.push('pair form dispatches normalized input and waits for paired state');

  await page.getByRole('button', { name: /橘子汽水/ }).click();
  await page.getByText('跟着当前卡片走的提醒').waitFor();
  const rule = page.getByRole('switch', { name: '08:00 · 学习检查' });
  await rule.click();
  assert.equal(await rule.getAttribute('aria-checked'), 'true');
  await page.getByRole('button', { name: /^我管 固定显示所选卡$/ }).click();
  assert.equal(await latest('widget'), undefined);
  assert.equal(await page.getByRole('button', { name: /明天的卡/ }).count(), 0);
  await page.getByRole('button', { name: /书摘卡/ }).click();
  await page.waitForTimeout(400);
  await snapshot('03-widget-sheet');
  await button('确定').click();
  await waitCall('widget');
  assert.deepEqual(await latest('widget'), { type: 'widget', id: '27', manager: 'user', cardId: 'fixture-b' });
  checks.push('widget selection, draft confirmation, future card eligibility and both rule groups');

  await button('卡片存储').click();
  await page.getByText('清理画好的图', { exact: true }).waitFor();
  const title = page.locator('h1 span[aria-label="卡片和存储"]');
  await page.waitForFunction(() => document.querySelector('h1 span')?.textContent === '卡片和存储');
  assert.equal(await title.textContent(), '卡片和存储');
  await page.getByRole('button', { name: /清理画好的图/ }).click();
  await page.locator('[data-motion="cache-dissolve"]').waitFor();
  const dissolve = page.locator('[data-motion="cache-dissolve"]');
  const before = await dissolve.textContent();
  await page.waitForTimeout(350);
  assert.notEqual(await dissolve.textContent(), before, 'cache ASCII glyphs must change over time');
  await snapshot('04-storage-dissolve');
  await waitCall('clearCache');
  assert.equal(await page.evaluate(() => window.glintTest.state.renderedCacheKb), 0);
  await button('不要这张').first().click();
  await page.getByRole('button', { name: '不要的 (1)' }).click();
  await button('恢复').click();
  assert.equal((await latest('card')).discarded, false);
  checks.push('tab title decodes, cache glyphs dissolve, discard and restore dispatch');

  await button('设置').click();
  await button('调试').click();
  const notification = page.getByRole('switch', { name: '通知栏也提醒一下' });
  await notification.click();
  assert.equal(await notification.getAttribute('aria-checked'), 'true');
  await button('复制诊断').click();
  await button('定时卡按时出现 去设置').click();
  await page.getByLabel('宽度系数').fill('1.1');
  await button('保存并重画').click();
  assert.deepEqual(await latest('calibrate'), { type: 'calibrate', x: 1.1, y: 1 });
  await button('马上同步').click();
  const syncBar = page.locator('[data-motion="ascii-sync"]');
  await syncBar.waitFor();
  const syncFirst = await syncBar.textContent();
  await page.waitForTimeout(260);
  assert.notEqual(await syncBar.textContent(), syncFirst, 'ASCII activity must advance while native sync is pending');
  await snapshot('05-sync');
  await syncBar.waitFor({ state: 'detached' });
  checks.push('notification, diagnostics, calibration and animated sync controls');

  await page.evaluate(() => window.glintTest.update({ theme: 'dark', mode: 'offline', error: '回环验收：服务器暂不可用' }));
  await page.getByText('连不上服务器', { exact: true }).waitFor();
  await snapshot('06-offline-dark');
  await button('重试连接').click();
  await syncBar.waitFor({ state: 'detached' });
  await page.evaluate(() => window.glintTest.update({ mode: 'empty_widgets', widgets: [] }));
  await button('小组件').click();
  await page.getByText('桌面上还没有小组件', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('h1 span')?.textContent === '小组件');
  await snapshot('07-empty-dark');
  checks.push('dark theme, cached offline state, retry, empty launcher');

  await page.setViewportSize({ width: 320, height: 680 });
  await button('设置').click();
  await page.getByText('服务器地址与配对', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('h1 span')?.textContent === '设置');
  await page.waitForTimeout(350);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const nav = await page.getByRole('navigation', { name: '主导航' }).boundingBox();
  assert.ok(nav && nav.x >= 0 && nav.x + nav.width <= 320, 'narrow navigation must stay inside the viewport');
  await snapshot('08-settings-dark-320');
  checks.push('navigation stays inside a 320px viewport after switching tabs');
  assert.deepEqual(errors, []);
  assert.ok(requests.every((url) => url.startsWith(origin + '/')), 'the UI must render without any remote resource requests');
  await writeFile(resolve(out, 'result.json'), JSON.stringify({ checks, errors, externalRequests: 0 }, null, 2));
  console.log(checks.join('\n'));
} finally {
  await context.tracing.stop({ path: resolve(out, 'interactions.zip') });
  await browser.close();
  server.close();
}
