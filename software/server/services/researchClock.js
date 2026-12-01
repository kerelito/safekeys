const MAX_CLOCK_RTT_MS = 2000;
const MAX_EVENT_AGE_MS = 120000;
const OSCILLATOR_DRIFT_PPM = 1000;

function calibrate({ t0, t1, t2, t3, eventAt, resolutionMs = 1 }) {
  const values = [t0, t1, t2, t3, eventAt];
  if (!values.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0)
      || !Number.isFinite(resolutionMs) || resolutionMs < 0)
    throw new Error("Niekompletne znaczniki zegara monotonicznego.");
  if (t2 < t1 || t3 < t0 || t0 < eventAt || t0 - eventAt > MAX_EVENT_AGE_MS)
    throw new Error("Nieprawidłowa kolejność znaczników czasu.");
  const roundTripMs = (t3 - t0) - (t2 - t1);
  if (roundTripMs < 0 || roundTripMs > MAX_CLOCK_RTT_MS)
    throw new Error("Opóźnienie kalibracji przekracza dopuszczalny zakres.");
  const offsetMs = ((t1 - t0) + (t2 - t3)) / 2;
  const driftMs = ((t3 - eventAt) * OSCILLATOR_DRIFT_PPM) / 1e6;
  return {
    serverEventMs: eventAt + offsetMs,
    offsetMs,
    roundTripMs,
    uncertaintyMs: roundTripMs / 2 + driftMs + resolutionMs,
    resolutionMs,
    driftBoundPpm: OSCILLATOR_DRIFT_PPM
  };
}

function combine(start, end, maximumUncertaintyMs = 500) {
  const durationMs = end.serverEventMs - start.serverEventMs;
  const uncertaintyMs = start.uncertaintyMs + end.uncertaintyMs;
  return { durationMs, uncertaintyMs,
    valid: Number.isFinite(durationMs) && durationMs >= 0 && durationMs <= 3600000
      && Number.isFinite(uncertaintyMs) && uncertaintyMs <= maximumUncertaintyMs };
}

module.exports = { calibrate, combine, MAX_CLOCK_RTT_MS, MAX_EVENT_AGE_MS, OSCILLATOR_DRIFT_PPM };
