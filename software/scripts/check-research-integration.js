const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { performance } = require('node:perf_hooks');
const { existsSync } = require('node:fs');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { chromium } = require('playwright-core');
const mongoose = require('mongoose');
const { RfidItem, ReturnSession } = require('../server/models');

const chromePath = process.env.CHROME_PATH || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
].find(existsSync);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function ready(base, child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode != null) throw new Error(`Serwer zakończył pracę: ${child.exitCode}`);
    try { if ((await fetch(`${base}/auth/session`)).ok) return; } catch {}
    await sleep(250);
  }
  throw new Error('Serwer nie uruchomił się w czasie testu.');
}
async function json(base, path, method = 'GET', body, key) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(key ? { 'x-device-key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function main() {
  if (!chromePath) throw new Error('Nie znaleziono Chrome; ustaw CHROME_PATH.');
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('safekeys_research'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const deviceKey = 'integration-device-key';
  const deviceId = 'esp32-integration';
  const bootId = 'integration-boot-1';
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), MONGODB_URI: mongo.getUri('safekeys_research'),
    SESSION_SECRET: 'integration-session-secret-long', DEVICE_API_KEY: deviceKey, DEVICE_ID: deviceId,
    ADMIN_1_USERNAME: 'researchadmin', ADMIN_1_PASSWORD: 'integration-password-123',
    ADMIN_1_DISPLAY_NAME: 'Research Admin', ADMIN_2_USERNAME: '', ADMIN_3_USERNAME: '',
    DISCORD_BOT_TOKEN: '', DISCORD_CLIENT_ID: '', NODE_ENV: 'test' };
  let child;
  let browser;
  let logs = '';
  const start = () => {
    child = spawn(process.execPath, ['server/index.js'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { logs += chunk.toString(); });
    child.stderr.on('data', chunk => { logs += chunk.toString(); });
  };
  try {
    start();
    await ready(base, child);
    assert.equal((await fetch(`${base}/research/sessions`)).status, 401);
    assert.equal((await fetch(`${base}/device/research/measurement`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    await json(base, '/device/heartbeat', 'POST', { deviceId, bootId, firmware: 'integration-fw', wifiRssi: -48,
      freeHeap: 150000, masterReaderPresent: true, uptimeMs: 2000 }, deviceKey);
    browser = await chromium.launch({ executablePath: chromePath, headless: true });
    const page = await browser.newPage();
    await page.goto(base);
    await page.locator('#loginUsername').fill('researchadmin');
    await page.locator('#loginPassword').fill('integration-password-123');
    await page.locator('#loginForm button[type=submit]').click();
    await page.locator('#researchSessionSelect').waitFor({ state: 'attached' });
    await page.locator('button[data-page="diagnostics"]').first().click();
    await page.locator('#researchConditions').fill('Izolowany test integracyjny; dane urządzenia symulowane.');
    await page.locator('#researchStart').click();
    await page.waitForFunction(() => typeof researchState !== 'undefined' && researchState.detail?.session?.sessionId);
    const sessionId = await page.evaluate(() => researchState.detail.session.sessionId);
    const scenarioDetail = await page.request.get(`${base}/research/sessions/${sessionId}`).then(r => r.json());
    assert.equal(scenarioDetail.scenarios.length, 16);
    assert.equal(await page.locator('#researchScenarios .research-scenario').count(), 16);
    for (const scenario of scenarioDetail.scenarios) {
      const created = await page.request.post(`${base}/research/sessions/${sessionId}/trials`, {
        data: { kind: 'functional', scenarioId: scenario.id }
      });
      assert.equal(created.status(), 201, `${scenario.id}: create`);
      const trial = await created.json();
      const url = `${base}/research/sessions/${sessionId}/trials/${trial.trialId}`;
      const withoutObservation = await page.request.patch(url, {
        data: { status: 'passed', observation: '', physicalConfirmed: true }
      });
      assert.equal(withoutObservation.status(), 400, `${scenario.id}: observation required`);
      if (scenario.physical) {
        const withoutConfirmation = await page.request.patch(url, {
          data: { status: 'passed', observation: 'Integration: simulated observation', physicalConfirmed: false }
        });
        assert.equal(withoutConfirmation.status(), 400, `${scenario.id}: physical confirmation required`);
      }
      const saved = await page.request.patch(url, {
        data: { status: 'passed', observation: 'Integration: simulated observation', physicalConfirmed: scenario.physical }
      });
      assert.equal(saved.status(), 200, `${scenario.id}: save`);
      assert.equal((await saved.json()).status, 'passed');
    }
    await page.evaluate(() => loadResearch(researchId()));
    assert.match(await page.locator('#researchSummary').innerText(), /zaliczone 16\/16/);
    for (let i = 0; i < 10; i++) {
      await json(base, '/device/research/measurement', 'POST', { deviceId, bootId, metricId: 'rfid_auth',
        correlationId: `integration-rfid-${i}`, startEvent: 'rfid_read', endEvent: 'selection_ready',
        startMs: 1000 + i * 200, endMs: 1100 + i * 200 }, deviceKey);
      await json(base, '/device/research/measurement', 'POST', { deviceId, bootId, metricId: 'code_auth',
        correlationId: `integration-code-${i}`, startEvent: 'code_submitted', endEvent: 'relay_energized',
        startMs: 1000 + i * 200, endMs: 1120 + i * 200 }, deviceKey);
      await json(base, '/device/research/measurement', 'POST', { deviceId, bootId, metricId: 'return_start',
        correlationId: `integration-return-${i}`, startEvent: 'return_tag_read', endEvent: 'relay_energized',
        startMs: 1000 + i * 200, endMs: 1140 + i * 200 }, deviceKey);
    }
    await json(base, '/device/research/measurement', 'POST', { deviceId, bootId, metricId: 'code_auth',
      correlationId: 'integration-code-failed', startEvent: 'code_submitted', endEvent: 'relay_energized',
      startMs: 3000, outcome: 'failed', reason: 'integration timeout' }, deviceKey);
    const correlationId = 'integration-panel-1';
    const eventAtMs = performance.now();
    const sentAtMs = performance.now();
    const marker = await json(base, '/device/research/marker', 'POST', { deviceId, bootId, metricId: 'panel_update',
      correlationId, event: 'locker_changed', key: '1:10', eventAtMs, sentAtMs }, deviceKey);
    assert.equal(marker.accepted, true);
    await json(base, '/device/research/clock', 'POST', { deviceId, bootId, correlationId,
      receivedAtMs: performance.now() }, deviceKey);
    await json(base, '/device/sync', 'POST', { deviceId, messages: [{ type: 'state.batch', deviceId, bootId,
      messageId: 'integration-state-10', seq: 10, payload: { full: false, lockers: [{ locker: 1,
        hasTag: true, tagId: 'A1B2C3D4', doorClosed: true, lockClosed: true, version: 10 }] } }] }, deviceKey);
    for (let i = 0; i < 60; i++) {
      const detail = await page.request.get(`${base}/research/sessions/${sessionId}`).then(r => r.json());
      if (detail.trials.find(t => t.correlationId === correlationId)?.status !== 'pending') break;
      await sleep(250);
    }
    let detail = await page.request.get(`${base}/research/sessions/${sessionId}`).then(r => r.json());
    const panel = detail.trials.find(t => t.correlationId === correlationId);
    assert.equal(panel.status, 'valid', `Panel timing: ${JSON.stringify(panel)}\n${logs.slice(-1000)}`);
    assert.ok(panel.uncertaintyMs >= 0);
    async function cross(metricId, key, index) {
      const correlationId = `integration-${metricId}-${index}`;
      if (metricId === 'sync') key = correlationId;
      const eventAtMs = performance.now();
      const sentAtMs = performance.now();
      await json(base, '/device/research/marker', 'POST', { deviceId, bootId, metricId, correlationId,
        event: { panel_update: 'locker_changed', return_finish: 'return_conditions_met', sync: 'wifi_recovered' }[metricId],
        key, eventAtMs, sentAtMs }, deviceKey);
      await json(base, '/device/research/clock', 'POST', { deviceId, bootId, correlationId,
        receivedAtMs: performance.now() }, deviceKey);
      if (metricId === 'panel_update') {
        await json(base, '/device/sync', 'POST', { deviceId, messages: [{ type: 'state.batch', deviceId, bootId,
          messageId: `integration-panel-state-${index}`, seq: 20 + index, payload: { full: false, lockers: [{ locker: 1,
            hasTag: index % 2 !== 0, tagId: index % 2 !== 0 ? 'A1B2C3D4' : '', doorClosed: true,
            lockClosed: true, version: 11 + index }] } }] }, deviceKey);
      } else if (metricId === 'sync') {
        await json(base, '/device/sync', 'POST', { deviceId, messages: [{ type: 'state.batch', deviceId, bootId,
          messageId: `integration-sync-state-${index}`, seq: 40 + index, payload: { full: true,
            researchSyncCorrelation: correlationId, lockers: [{ locker: 1, hasTag: false, tagId: '',
              doorClosed: true, lockClosed: true, version: 100 + index }] } }] }, deviceKey);
      } else if (metricId === 'return_finish') {
        const uid = `A1B2C3${index.toString(16).padStart(2, '0').toUpperCase()}`;
        const item = await RfidItem.create({ name: `Integration key ${index}`, tagId: uid,
          itemType: 'brelok', assignedLocker: 1, status: 'RETURN_IN_PROGRESS', active: true });
        await ReturnSession.create({ sessionId: key, itemId: item._id, itemName: item.name,
          tagUid: uid, assignedLocker: 1, status: 'IN_PROGRESS', expiresAt: new Date(Date.now() + 120000),
          doorClosed: false, deviceId });
        await json(base, '/device/return-progress', 'POST', { deviceId, sessionId: key, event: 'completed',
          locker: 1, uid, doorClosed: true }, deviceKey);
      }
      for (let i = 0; i < 60; i++) {
        const current = await page.request.get(`${base}/research/sessions/${sessionId}`).then(r => r.json());
        const trial = current.trials.find(t => t.correlationId === correlationId);
        if (trial?.status !== 'pending') { assert.equal(trial?.status, 'valid', JSON.stringify(trial)); return; }
        await sleep(100);
      }
      const current = await page.request.get(`${base}/research/sessions/${sessionId}`).then(r => r.json());
      throw new Error(`Timeout pomiaru ${metricId} ${index}: ${JSON.stringify(current.trials.find(t => t.correlationId === correlationId))}\n${logs.slice(-1500)}`);
    }
    for (let i = 0; i < 9; i++) await cross('panel_update', `1:${11 + i}`, i);
    for (let i = 0; i < 10; i++) await cross('return_finish', `return-session:${i}`, i);
    for (let i = 0; i < 10; i++) await cross('sync', 'sync', i);
    const manualTrialResponse = await page.request.post(`${base}/research/sessions/${sessionId}/trials`, {
      data: { kind: 'timing', metricId: 'sync' }
    });
    assert.equal(manualTrialResponse.status(), 201);
    const manualTrial = await manualTrialResponse.json();
    const manualTrialUrl = `${base}/research/sessions/${sessionId}/trials/${manualTrial.trialId}`;
    assert.equal((await page.request.patch(manualTrialUrl, { data: { status: 'invalid' } })).status(), 400);
    assert.equal((await page.request.patch(manualTrialUrl, {
      data: { status: 'invalid', reason: 'Integration: incomplete marker pair' }
    })).status(), 200);
    detail = await page.request.get(`${base}/research/sessions/${sessionId}`).then(r => r.json());
    for (const metric of detail.statistics) assert.equal(metric.valid, 10, `${metric.id}: ${JSON.stringify(metric)}`);
    await page.evaluate(() => loadResearch(researchId()));
    const displayedRows = page.locator('#researchStats tbody tr');
    assert.equal(await displayedRows.count(), 6);
    for (let i = 0; i < 6; i++) assert.equal(await displayedRows.nth(i).locator('td').nth(3).innerText(), '10');
    assert.equal(detail.statistics.find(s => s.id === 'code_auth').failed, 1);
    const statsCsv = await page.request.get(`${base}/research/sessions/${sessionId}/export/statistics.csv`).then(r => r.text());
    const rawCsv = await page.request.get(`${base}/research/sessions/${sessionId}/export/raw.csv`).then(r => r.text());
    const report = await page.request.get(`${base}/research/sessions/${sessionId}/export/report.md`).then(r => r.text());
    const svg = await page.request.get(`${base}/research/sessions/${sessionId}/export/chart.svg`).then(r => r.text());
    assert.match(statsCsv, /"physical","rfid_auth","Autoryzacja RFID","10","10","0","10"/);
    assert.match(svg, /Źródło: physical/);
    for (const trial of detail.trials) {
      assert.ok(rawCsv.includes(trial.trialId), `Brak próby ${trial.trialId} w raw.csv`);
      assert.ok(report.includes(trial.trialId), `Brak próby ${trial.trialId} w report.md`);
    }
    for (const metric of detail.statistics) {
      assert.ok(statsCsv.includes(`"${metric.id}"`), `Brak ${metric.id} w statistics.csv`);
      assert.ok(report.includes(`| ${metric.title} | ${metric.total} | ${metric.pending} | ${metric.valid} |`),
        `Inne liczby w report.md dla ${metric.id}`);
      assert.ok(svg.includes(metric.title), `Brak ${metric.title} w chart.svg`);
    }
    assert.match(rawCsv, /integration-panel-1/);
    assert.match(rawCsv, /uncertaintyMs/);
    assert.match(report, /Firmware: integration-fw/);
    assert.match(report, /Izolowany test integracyjny/);
    assert.match(report, /Autoryzacja RFID/);
    assert.match(svg, /<svg/);
    await browser.close(); browser = null;
    child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve));
    start(); await ready(base, child);
    const loginResponse = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'researchadmin', password: 'integration-password-123' }) });
    assert.equal(loginResponse.status, 200);
    const cookie = loginResponse.headers.get('set-cookie').split(';')[0];
    const persistedResponse = await fetch(`${base}/research/sessions/${sessionId}`, { headers: { cookie } });
    assert.equal(persistedResponse.status, 200);
    const persisted = await persistedResponse.json();
    assert.ok(persisted.trials.length >= 12);
    console.log('Integration: MongoDB, server, Chrome, 10 valid trials for each of 6 metrics, exports and restart OK');
  } finally {
    if (browser) await browser.close();
    if (child && child.exitCode == null) { child.kill('SIGTERM'); await new Promise(resolve => child.once('exit', resolve)); }
    await mongoose.disconnect();
    await mongo.stop();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
