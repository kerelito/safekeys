const test = require('node:test');
const assert = require('node:assert/strict');
const { calibrate, combine } = require('../server/services/researchClock');

test('four timestamp calibration maps independent clocks with bounded uncertainty', () => {
  // Client clock is 100 ms behind server; symmetric 10 ms paths, 2 ms server work.
  const start = calibrate({ t0: 1000, t1: 1110, t2: 1112, t3: 1022, eventAt: 995 });
  const end = calibrate({ t0: 1500, t1: 1610, t2: 1612, t3: 1522, eventAt: 1495 });
  assert.equal(start.offsetMs, 100);
  assert.equal(start.roundTripMs, 20);
  assert.ok(start.uncertaintyMs >= 10);
  const result = combine(start, end);
  assert.equal(result.durationMs, 500);
  assert.equal(result.valid, true);
});

test('invalid chronology or excessive network delay cannot produce a valid result', () => {
  assert.throws(() => calibrate({ t0: 10, t1: 20, t2: 21, t3: 5, eventAt: 9 }));
  assert.equal(combine({ serverEventMs: 200, uncertaintyMs: 1 }, { serverEventMs: 100, uncertaintyMs: 1 }).valid, false);
  assert.equal(combine({ serverEventMs: 100, uncertaintyMs: 300 }, { serverEventMs: 200, uncertaintyMs: 300 }).valid, false);
});
