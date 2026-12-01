const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { ResearchSession, ResearchTrial } = require('../models');
const { calibrate, combine } = require('./researchClock');

const SERVER_BOOT_ID = randomUUID();
const LOCAL_EVENTS = {
  rfid_auth: ['rfid_read', 'selection_ready'],
  code_auth: ['code_submitted', 'relay_energized'],
  return_start: ['return_tag_read', 'relay_energized']
};
const CROSS_EVENTS = {
  panel_update: ['locker_changed', 'locker_rendered'],
  return_finish: ['return_conditions_met', 'return_rendered'],
  sync: ['wifi_recovered', 'states_rendered']
};
const error = (status, message) => Object.assign(new Error(message), { status });
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const id = value => typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(value);
const serial = value => String(value || '').slice(0, 120);

async function activeSession(deviceId) {
  const session = await ResearchSession.findOne({ source: 'physical', status: 'active', 'deviceSnapshot.deviceId': deviceId }).lean();
  return session;
}

async function reserveTrial(session, metricId, correlationId, bootId) {
  let trial = await ResearchTrial.findOne({ sessionId: session.sessionId, correlationId });
  if (trial) return trial;
  trial = await ResearchTrial.findOneAndUpdate({ sessionId: session.sessionId, kind: 'timing', metricId,
    status: 'pending', 'raw.telemetry': { $exists: false } },
  { $set: { correlationId, 'raw.telemetry': { deviceBootId: bootId, serverBootId: SERVER_BOOT_ID } } },
  { sort: { createdAt: 1 }, returnDocument: 'after' });
  if (trial) return trial;
  return ResearchTrial.create({ trialId: randomUUID(), sessionId: session.sessionId, correlationId,
    kind: 'timing', metricId, source: 'physical', status: 'pending', operator: 'ESP32', startedAt: new Date(),
    raw: { telemetry: { deviceBootId: bootId, serverBootId: SERVER_BOOT_ID } } });
}

function checkDevice(payload, deviceId, currentBootId) {
  if (!id(deviceId) || !id(payload.correlationId) || !id(payload.bootId) || payload.bootId !== currentBootId)
    throw error(400, 'Nieprawidłowy identyfikator urządzenia, korelacji lub boot ID.');
}

async function deviceMeasurement(payload, deviceId, currentBootId) {
  checkDevice(payload, deviceId, currentBootId);
  const pair = LOCAL_EVENTS[payload.metricId];
  if (!pair || payload.startEvent !== pair[0] || payload.endEvent !== pair[1])
    throw error(400, 'Niepoprawna definicja pomiaru lokalnego.');
  const session = await activeSession(deviceId);
  if (!session) return { accepted: false, reason: 'no_active_physical_session' };
  const trial = await reserveTrial(session, payload.metricId, payload.correlationId, payload.bootId);
  if (trial.status !== 'pending') return { accepted: true, trialId: trial.trialId, duplicate: true };
  const start = payload.startMs, end = payload.endMs;
  const valid = finite(start) && finite(end) && end >= start && end - start <= 3600000;
  const failed = payload.outcome === 'failed';
  trial.status = failed ? 'failed' : valid ? 'valid' : 'invalid';
  trial.reason = failed ? serial(payload.reason || 'Operacja zakończona niepowodzeniem.') : valid ? '' : 'Brak prawidłowej pary znaczników monotonicznych.';
  trial.durationMs = valid && !failed ? end - start : undefined;
  trial.uncertaintyMs = valid && !failed ? 0.001 : undefined;
  trial.clockBasis = valid && !failed ? 'esp32-monotonic' : undefined;
  trial.endedAt = new Date();
  trial.raw = { ...trial.raw, telemetry: { deviceBootId: payload.bootId, serverBootId: SERVER_BOOT_ID },
    sample: { ...payload, receivedAt: new Date().toISOString(), timeUnit: 'ms', clock: 'esp_timer_get_time' } };
  await trial.save();
  return { accepted: true, trialId: trial.trialId, status: trial.status };
}

async function deviceMarker(payload, deviceId, currentBootId) {
  const t1 = performance.now();
  checkDevice(payload, deviceId, currentBootId);
  const pair = CROSS_EVENTS[payload.metricId];
  if (!pair || payload.event !== pair[0] || !finite(payload.eventAtMs) || !finite(payload.sentAtMs)
      || payload.sentAtMs < payload.eventAtMs || payload.sentAtMs - payload.eventAtMs > 120000)
    throw error(400, 'Niepoprawny znacznik początku pomiaru.');
  const session = await activeSession(deviceId);
  if (!session) return { accepted: false, reason: 'no_active_physical_session' };
  const trial = await reserveTrial(session, payload.metricId, payload.correlationId, payload.bootId);
  if (trial.status !== 'pending') return { accepted: true, duplicate: true, trialId: trial.trialId };
  if (trial.raw?.startMarker?.serverBootId !== undefined && trial.raw.startMarker.serverBootId !== SERVER_BOOT_ID)
    throw error(409, 'Serwer uruchomił się ponownie w trakcie tej próby.');
  if (trial.raw?.startMarker) return { accepted: true, duplicate: true, trialId: trial.trialId,
    sessionId: session.sessionId, correlationId: trial.correlationId, metricId: trial.metricId,
    key: trial.raw.startMarker.key, t1: trial.raw.startMarker.t1, t2: trial.raw.startMarker.t2,
    serverBootId: SERVER_BOOT_ID };
  const key = serial(payload.key);
  if (!key) throw error(400, 'Brak klucza korelacyjnego zdarzenia.');
  const t2 = performance.now();
  trial.raw = { ...trial.raw, startMarker: { event: payload.event, key, eventAtMs: payload.eventAtMs,
    t0: payload.sentAtMs, t1, t2, deviceBootId: payload.bootId, serverBootId: SERVER_BOOT_ID,
    receivedAt: new Date().toISOString() } };
  await trial.save();
  return { accepted: true, trialId: trial.trialId, sessionId: session.sessionId,
    correlationId: trial.correlationId, metricId: trial.metricId, key, t1, t2, serverBootId: SERVER_BOOT_ID };
}

async function tryFinish(trialId) {
  const trial = await ResearchTrial.findById(trialId).lean();
  if (!trial || trial.status !== 'pending' || trial.raw?.startMarker?.serverBootId !== SERVER_BOOT_ID
      || trial.raw?.endMarker?.serverBootId !== SERVER_BOOT_ID) return;
  const start = trial.raw?.startMarker?.calibration;
  const end = trial.raw?.endMarker?.calibration;
  if (!start || !end) return;
  const result = combine(start, end);
  const reason = result.valid ? '' : result.durationMs < 0 || result.durationMs > 3600000
    ? `Czas ${result.durationMs.toFixed(2)} ms jest poza zakresem 0–3600000 ms.`
    : `Niepewność ±${result.uncertaintyMs.toFixed(2)} ms przekracza limit ±500 ms (RTT ESP32 ${start.roundTripMs.toFixed(2)} ms, RTT przeglądarki ${end.roundTripMs.toFixed(2)} ms).`;
  await ResearchTrial.updateOne({ _id: trialId, status: 'pending' }, { $set: {
    durationMs: Number.isFinite(result.durationMs) ? result.durationMs : null,
    uncertaintyMs: Number.isFinite(result.uncertaintyMs) ? result.uncertaintyMs : null,
    clockBasis: 'server-monotonic-calibrated', status: result.valid ? 'valid' : 'invalid',
    reason, endedAt: new Date()
  } });
}

async function deviceClock(payload, deviceId) {
  const trial = await ResearchTrial.findOne({ correlationId: payload.correlationId, kind: 'timing', status: 'pending' });
  if (!trial || !CROSS_EVENTS[trial.metricId]) throw error(404, 'Brak oczekującej próby.');
  const session = await activeSession(deviceId);
  if (!session || session.sessionId !== trial.sessionId) throw error(403, 'Inne urządzenie lub sesja.');
  const marker = trial.raw?.startMarker;
  if (!marker || marker.deviceBootId !== payload.bootId || marker.serverBootId !== SERVER_BOOT_ID)
    throw error(400, 'Znacznik pochodzi z innego uruchomienia.');
  try {
    const calibration = calibrate({ t0: marker.t0, t1: marker.t1, t2: marker.t2,
      t3: payload.receivedAtMs, eventAt: marker.eventAtMs, resolutionMs: 0.001 });
    await ResearchTrial.updateOne({ _id: trial._id, status: 'pending' },
      { $set: { 'raw.startMarker.calibration': calibration, 'raw.startMarker.t3': payload.receivedAtMs } });
    await tryFinish(trial._id);
  } catch (cause) {
    await ResearchTrial.updateOne({ _id: trial._id, status: 'pending' },
      { $set: { status: 'invalid', reason: cause.message, endedAt: new Date() } });
  }
  return { accepted: true, trialId: trial.trialId, status: (await ResearchTrial.findById(trial._id).lean()).status };
}

async function browserMarker(payload, actor) {
  const t1 = performance.now();
  if (!id(payload.correlationId) || !id(payload.browserInstanceId) || !finite(payload.renderedAtMs)
      || !finite(payload.sentAtMs) || payload.sentAtMs < payload.renderedAtMs
      || payload.sentAtMs - payload.renderedAtMs > 120000)
    throw error(400, 'Niepoprawny znacznik przeglądarki.');
  const trial = await ResearchTrial.findOne({ correlationId: payload.correlationId, kind: 'timing', status: 'pending' });
  if (!trial || !CROSS_EVENTS[trial.metricId]) throw error(404, 'Brak oczekującej próby.');
  const session = await ResearchSession.findOne({ sessionId: trial.sessionId, source: 'physical', status: 'active' }).lean();
  if (!session) throw error(409, 'Sesja fizyczna nie jest aktywna.');
  if (payload.event !== CROSS_EVENTS[trial.metricId][1] || payload.key !== trial.raw?.startMarker?.key)
    throw error(400, 'Widok nie odpowiada zdarzeniu urządzenia.');
  if (trial.raw.startMarker.serverBootId !== SERVER_BOOT_ID)
    throw error(409, 'Serwer uruchomił się ponownie w trakcie próby.');
  if (trial.raw?.endMarker) throw error(409, 'Widok tej próby już potwierdzono.');
  const t2 = performance.now();
  const endMarker = { event: payload.event, key: payload.key, eventAtMs: payload.renderedAtMs,
    t0: payload.sentAtMs, t1, t2, browserInstanceId: payload.browserInstanceId,
    serverBootId: SERVER_BOOT_ID, actor, receivedAt: new Date().toISOString() };
  const updated = await ResearchTrial.updateOne({ _id: trial._id, status: 'pending', 'raw.endMarker': { $exists: false } },
    { $set: { 'raw.endMarker': endMarker } });
  if (!updated.modifiedCount) throw error(409, 'Widok tej próby już potwierdzono.');
  return { trialId: trial.trialId, correlationId: trial.correlationId, t1, t2, serverBootId: SERVER_BOOT_ID };
}

async function browserClock(payload, actor) {
  const trial = await ResearchTrial.findOne({ correlationId: payload.correlationId, kind: 'timing', status: 'pending' });
  if (!trial) throw error(404, 'Brak oczekującej próby.');
  const marker = trial.raw?.endMarker;
  if (!marker || marker.browserInstanceId !== payload.browserInstanceId || marker.actor !== actor
      || marker.serverBootId !== SERVER_BOOT_ID) throw error(403, 'Inna instancja przeglądarki lub serwera.');
  try {
    const calibration = calibrate({ t0: marker.t0, t1: marker.t1, t2: marker.t2,
      t3: payload.receivedAtMs, eventAt: marker.eventAtMs });
    await ResearchTrial.updateOne({ _id: trial._id, status: 'pending' },
      { $set: { 'raw.endMarker.calibration': calibration, 'raw.endMarker.t3': payload.receivedAtMs } });
    await tryFinish(trial._id);
  } catch (cause) {
    await ResearchTrial.updateOne({ _id: trial._id, status: 'pending' },
      { $set: { status: 'invalid', reason: cause.message, endedAt: new Date() } });
  }
  const updated = await ResearchTrial.findById(trial._id).lean();
  return { trialId: trial.trialId, status: updated.status, durationMs: updated.durationMs,
    uncertaintyMs: updated.uncertaintyMs };
}

async function expirePending() {
  await ResearchTrial.updateMany({ kind: 'timing', status: 'pending', createdAt: { $lt: new Date(Date.now() - 180000) } },
    { $set: { status: 'interrupted', reason: 'Nie dotarły wszystkie znaczniki w ciągu 180 s.', endedAt: new Date() } });
}

module.exports = { deviceMeasurement, deviceMarker, deviceClock, browserMarker, browserClock, expirePending,
  SERVER_BOOT_ID, LOCAL_EVENTS, CROSS_EVENTS };
