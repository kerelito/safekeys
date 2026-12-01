const test = require('node:test');
const assert = require('node:assert/strict');
const { statistics, exportData } = require('../server/services/researchService');

test('statistics include only valid timings but count every attempt', () => {
  const trials = [
    { kind: 'timing', metricId: 'rfid_auth', status: 'valid', durationMs: 100 },
    { kind: 'timing', metricId: 'rfid_auth', status: 'valid', durationMs: 200 },
    { kind: 'timing', metricId: 'rfid_auth', status: 'failed', durationMs: 9999 },
    { kind: 'timing', metricId: 'rfid_auth', status: 'invalid' }
  ];
  const r = statistics(trials).find(x => x.id === 'rfid_auth');
  assert.equal(r.total, 4);
  assert.equal(r.valid, 2);
  assert.equal(r.average, 150);
  assert.equal(r.median, 150);
  assert.equal(r.minimum, 100);
  assert.equal(r.maximum, 200);
  assert.equal(r.standardDeviation, 50);
  assert.equal(r.failed, 1);
  assert.equal(r.invalid, 1);
});

test('CSV and Markdown report use the same statistics and raw trial identity', () => {
  const trials = [
    { trialId: 'trial-1', correlationId: 'correlation-1', sessionId: 'session-1', source: 'physical', kind: 'timing', metricId: 'code_auth', status: 'valid', durationMs: 42, clockBasis: 'device-monotonic', startedAt: new Date('2026-01-01T10:00:00Z'), endedAt: new Date('2026-01-01T10:00:01Z'), raw: { sample: { startMs: 1, endMs: 43 } } },
    { trialId: 'trial-2', correlationId: 'correlation-2', sessionId: 'session-1', source: 'physical', kind: 'timing', metricId: 'code_auth', status: 'failed', reason: 'timeout', startedAt: new Date('2026-01-01T10:01:00Z'), endedAt: new Date('2026-01-01T10:01:01Z'), raw: {} }
  ];
  const data = { session: { sessionId: 'session-1', source: 'physical', status: 'completed', startedAt: new Date('2026-01-01T10:00:00Z'), endedAt: new Date('2026-01-01T11:00:00Z'), deviceSnapshot: {}, firmwareVersion: '1.2', serverVersion: '1.0' }, trials, statistics: statistics(trials) };
  const raw = exportData(data, 'raw.csv').body;
  const stats = exportData(data, 'statistics.csv').body;
  const report = exportData(data, 'report.md').body;
  assert.match(raw, /trial-1/);
  assert.match(raw, /correlation-1/);
  assert.match(raw, /startMs/);
  assert.match(raw, /trial-2/);
  assert.match(stats, /"code_auth","Autoryzacja kodem","10","2","0","1","1"/);
  assert.match(report, /\| Autoryzacja kodem \| 2 \| 0 \| 1 \| 1 \| 0 \| 0 \| 42/);
  assert.match(report, /trial-1/);
  assert.match(report, /Firmware: 1.2/);
});
