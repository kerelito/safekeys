const researchState = { sessions: [], detail: null };
const researchBrowserInstanceId = globalThis.crypto?.randomUUID?.()
  || `browser-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const researchMarkers = new Map();
const researchRenders = new Map();
const researchMarkerKey = (metric, key) => `${metric}:${key}`;

async function researchPostClock(path, payload) {
  const response = await fetch(path, { method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const receivedAtMs = performance.now();
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Błąd zapisu znacznika czasu.");
  return { data, receivedAtMs };
}

async function researchSubmitRender(marker, render) {
  if (marker.submitted || render.sent || document.visibilityState === "hidden") return;
  marker.submitted = true;
  render.sent = true;
  try {
    const sentAtMs = performance.now();
    const { receivedAtMs } = await researchPostClock("/research/browser-marker", {
      correlationId: marker.correlationId, browserInstanceId: researchBrowserInstanceId,
      event: { panel_update: "locker_rendered", return_finish: "return_rendered", sync: "states_rendered" }[marker.metricId],
      key: marker.key, renderedAtMs: render.atMs, sentAtMs
    });
    await researchPostClock("/research/browser-clock", {
      correlationId: marker.correlationId, browserInstanceId: researchBrowserInstanceId, receivedAtMs
    });
    if (researchId() === marker.sessionId) loadResearch(marker.sessionId);
  } catch (error) {
    marker.submitted = false;
    console.warn("Nie udało się potwierdzić pomiaru panelu:", error);
  }
}

function researchReceiveMarker(marker) {
  if (!marker?.accepted || marker.sessionId !== researchId() || !researchActive()
      || researchState.detail.session.source !== "physical" || !canOperateLockers()) return;
  const key = researchMarkerKey(marker.metricId, marker.key);
  researchMarkers.set(key, marker);
  const render = researchRenders.get(key);
  if (render && performance.now() - render.atMs < 120000) researchSubmitRender(marker, render);
}

function researchObserveRender(metric, key, atMs) {
  if (!researchActive() || researchState.detail.session.source !== "physical" || !canOperateLockers()
      || document.visibilityState === "hidden") return;
  const correlationKey = researchMarkerKey(metric, key);
  const render = { atMs, sent: false };
  researchRenders.set(correlationKey, render);
  const marker = researchMarkers.get(correlationKey);
  if (marker) researchSubmitRender(marker, render);
  for (const [storedKey, stored] of researchRenders) {
    if (atMs - stored.atMs > 120000) { researchRenders.delete(storedKey); researchMarkers.delete(storedKey); }
  }
}

function researchObserveAfterPaint(metric, key) {
  requestAnimationFrame(() => requestAnimationFrame(() => researchObserveRender(metric, key, performance.now())));
}
const researchEsc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const researchRequest = (path, method, body) => apiFetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const researchId = () => researchState.detail?.session?.sessionId;
const researchActive = () => researchState.detail?.session?.status === "active";
const researchSourceLabel = source => ({ physical: "prototyp fizyczny", simulation: "symulacja", automated: "test automatyczny" })[source] || source;
const researchStatusLabel = status => ({ pending: "w toku", passed: "zaliczony", failed: "niezaliczony / nieudana", inconclusive: "nierozstrzygnięty", not_run: "niewykonany", valid: "ważna", interrupted: "przerwana", invalid: "nieważna" })[status] || status;

async function loadResearch(preferredId) {
  try {
    researchState.sessions = await apiFetch("/research/sessions");
    const select = document.getElementById("researchSessionSelect");
    const selected = preferredId !== undefined ? preferredId : (select.value || researchState.sessions.find(s => s.status === "active")?.sessionId || researchState.sessions[0]?.sessionId || "");
    select.innerHTML = '<option value="">Nowa sesja</option>' + researchState.sessions.map(s => `<option value="${researchEsc(s.sessionId)}">${researchEsc(s.startedAt?.slice(0, 19).replace("T", " "))} · ${researchEsc(researchSourceLabel(s.source))} · ${s.status === "active" ? "w toku" : "zakończona"}</option>`).join("");
    select.value = selected;
    researchState.detail = selected ? await apiFetch(`/research/sessions/${selected}`) : null;
    renderResearch();
    for (const trial of researchState.detail?.trials || []) {
      if (trial.status === "pending" && trial.raw?.startMarker && !trial.raw?.endMarker) researchReceiveMarker({ accepted: true,
        sessionId: selected, metricId: trial.metricId, correlationId: trial.correlationId,
        key: trial.raw.startMarker.key });
    }
  } catch (error) { showToast(error.message, true); }
}

function renderResearch() {
  const data = researchState.detail;
  const session = data?.session;
  const active = researchActive();
  document.getElementById("researchSessionMeta").textContent = session ? `${researchSourceLabel(session.source)} · ${session.status === "active" ? "w toku" : "zakończona"} · ${session.sessionId}` : "Wybierz lub utwórz sesję.";
  document.getElementById("researchFinish").disabled = !active || !canOperateLockers();
  document.getElementById("researchSource").disabled = Boolean(session);
  document.getElementById("researchConditions").disabled = Boolean(session);
  document.getElementById("researchFirmware").disabled = Boolean(session);
  document.getElementById("researchStart").disabled = Boolean(session) || !canOperateLockers();
  document.getElementById("researchTimingStart").disabled = !active || !canOperateLockers();
  document.getElementById("researchElectricalSave").disabled = !active || !canOperateLockers();
  if (!data) {
    document.getElementById("researchScenarios").innerHTML = "";
    document.getElementById("researchMetric").innerHTML = "";
    document.getElementById("researchSummary").textContent = "Brak wybranej sesji.";
    document.getElementById("researchStats").innerHTML = "";
    document.getElementById("researchDiagnostics").innerHTML = "";
    document.getElementById("researchChart").innerHTML = "";
    document.getElementById("researchTrials").innerHTML = "";
    return;
  }
  document.getElementById("researchSource").value = session.source;
  document.getElementById("researchConditions").value = session.conditions || "";
  document.getElementById("researchFirmware").value = session.firmwareVersion || "";
  const metricSelect = document.getElementById("researchMetric");
  const metricValue = metricSelect.value;
  metricSelect.innerHTML = data.metrics.map(m => `<option value="${m.id}">${researchEsc(m.title)} · ${data.statistics.find(s => s.id === m.id)?.valid || 0}/10 ważnych (${data.statistics.find(s => s.id === m.id)?.total || 0} wszystkich)</option>`).join("");
  metricSelect.value = metricValue || data.metrics[0].id;
  const trials = data.trials;
  const latestScenarioStatuses = data.scenarios.map(s => trials.filter(t => t.kind === "functional" && t.scenarioId === s.id).at(-1)?.status || "not_run");
  const passed = latestScenarioStatuses.filter(status => status === "passed").length;
  const failed = latestScenarioStatuses.filter(status => status === "failed").length;
  const inconclusive = latestScenarioStatuses.filter(status => status === "inconclusive").length;
  const notRun = latestScenarioStatuses.filter(status => status === "not_run").length;
  document.getElementById("researchSummary").textContent = `Scenariusze: zaliczone ${passed}/${data.scenarios.length} · niezaliczone ${failed} · nierozstrzygnięte ${inconclusive} · niewykonane ${notRun}. Wszystkie próby: ${trials.length}. ESP32 przy starcie: ${session.deviceSnapshot?.connected ? "połączony" : "niepołączony"}, RSSI ${session.deviceSnapshot?.wifiRssi ?? "brak"} dBm, firmware ${session.firmwareVersion || "brak"}, serwer ${session.serverVersion || "brak"}.`;
  const d = session.deviceSnapshot || {};
  const masterHealth = d.masterReaderHasCard == null ? "brak danych o sprawności" : d.masterReaderPresent ? "sprawny" : "niesprawny";
  const masterCard = d.masterReaderHasCard == null ? d.masterReaderPresent : d.masterReaderHasCard;
  document.getElementById("researchDiagnostics").innerHTML = `<p>Diagnostyka przy starcie: czas ostatniego heartbeat ${researchEsc(d.pingMs ?? "brak")} ms · wolna pamięć ${researchEsc(d.freeHeap ?? "brak")} B · minimalna wolna pamięć ${researchEsc(d.minFreeHeap ?? "brak")} B · czytnik master ${masterHealth} · znacznik przy czytniku ${masterCard == null ? "brak danych" : masterCard ? "obecny" : "nieobecny"} · błędy sieci ${researchEsc(d.networkFailureCount ?? "brak")}. Skonfigurowany impuls przekaźnika: ${researchEsc(session.programmedPulseMs ?? "brak")} ms (wartość programowa, nie pomiar). Zdarzenia, potwierdzenia poleceń i monotoniczne czasy obsługi żądań znajdują się w surowym eksporcie.</p>`;
  document.getElementById("researchScenarios").innerHTML = data.scenarios.map(s => {
    const attempts = trials.filter(t => t.scenarioId === s.id);
    const open = attempts.findLast(t => t.status === "not_run" && !t.endedAt);
    return `<details class="research-scenario"><summary><strong>${s.id}</strong> ${researchEsc(s.title)} <small>(${attempts.length} prób; ${researchStatusLabel(attempts.at(-1)?.status || "not_run")})</small></summary>
      <p><b>Instrukcja:</b> ${researchEsc(s.instruction)}</p><p><b>Oczekiwany wynik:</b> ${researchEsc(s.expected)}</p>
      ${attempts.filter(t => t.endedAt).map(t => `<p><b>${researchStatusLabel(t.status)} · ${researchEsc(t.startedAt?.slice(0, 19).replace("T", " "))}:</b> ${researchEsc(t.observation || t.reason || "brak obserwacji")}${t.physicalConfirmed ? " · potwierdzono fizycznie" : ""}</p>`).join("")}
      <button type="button" data-research-start="${s.id}" ${!active || !canOperateLockers() || open ? "disabled" : ""}>Rozpocznij próbę</button>
      ${open ? `<div class="research-trial-form" data-trial="${open.trialId}"><p>Próba: ${open.trialId}</p><label>Rzeczywista obserwacja <textarea class="research-observation" rows="2"></textarea></label><label>Wynik <select class="research-functional-status"><option value="passed">Zaliczony</option><option value="failed">Niezaliczony</option><option value="inconclusive">Nierozstrzygnięty</option><option value="not_run">Niewykonany</option></select></label>${s.physical && session.source === "physical" ? '<label><input class="research-physical" type="checkbox"> Potwierdzam obserwację fizyczną</label>' : ""}<button type="button" data-research-save="${open.trialId}">Zapisz wynik</button></div>` : ""}</details>`;
  }).join("");
  const pendingTiming = trials.findLast(t => t.kind === "timing" && t.status === "pending");
  document.getElementById("researchTimingPending").textContent = pendingTiming ? `Oczekuje: ${pendingTiming.metricId}, próba ${pendingTiming.trialId}, korelacja ${pendingTiming.correlationId}` : "Brak oczekującej próby.";
  document.getElementById("researchTimingClose").disabled = !pendingTiming || !canOperateLockers();
  const fmt = n => n == null ? "—" : Number(n).toFixed(2);
  const fmtUncertainty = n => n == null ? "—" : Number(n).toFixed(3);
  document.getElementById("researchStats").innerHTML = `<table><thead><tr><th>Operacja</th><th>Wszystkie / cel</th><th>W toku</th><th>Ważne</th><th>Nieudane</th><th>Przerwane</th><th>Nieważne</th><th>Średnia</th><th>Mediana</th><th>Min</th><th>Max</th><th>Odch. stand.</th><th>Śr. ±</th><th>Max ±</th></tr></thead><tbody>${data.statistics.map(s => `<tr><td>${researchEsc(s.title)}</td><td>${s.total} / ${s.target}</td><td>${s.pending}</td><td>${s.valid}</td><td>${s.failed}</td><td>${s.interrupted}</td><td>${s.invalid}</td><td>${fmt(s.average)}</td><td>${fmt(s.median)}</td><td>${fmt(s.minimum)}</td><td>${fmt(s.maximum)}</td><td>${fmt(s.standardDeviation)}</td><td>${fmtUncertainty(s.meanUncertaintyMs)}</td><td>${fmtUncertainty(s.maxUncertaintyMs)}</td></tr>`).join("")}</tbody></table>`;
  const max = Math.max(1, ...data.statistics.map(s => s.average || 0));
  document.getElementById("researchChart").innerHTML = data.statistics.map(s => `<div><span>${researchEsc(s.title)}</span><div class="research-bar-track"><div class="research-bar" style="width:${s.average == null ? 0 : s.average / max * 100}%"></div></div><b>${fmt(s.average)} ms</b></div>`).join("");
  document.getElementById("researchTrials").innerHTML = `<table><thead><tr><th>Próba</th><th>Data</th><th>Rodzaj</th><th>ID</th><th>Status</th><th>Czas [ms]</th><th>± [ms]</th><th>Podstawa</th><th>Przyczyna / obserwacja</th><th>Źródło</th></tr></thead><tbody>${trials.map(t => `<tr><td title="${t.trialId}">${t.trialId.slice(0, 8)}</td><td>${researchEsc(t.startedAt?.slice(0, 19).replace("T", " "))}</td><td>${researchEsc(t.kind)}</td><td>${researchEsc(t.scenarioId || t.metricId || "—")}</td><td>${researchStatusLabel(t.status)}</td><td>${t.durationMs == null ? "—" : fmt(t.durationMs)}</td><td>${t.uncertaintyMs == null ? "—" : fmtUncertainty(t.uncertaintyMs)}</td><td>${researchEsc(t.clockBasis || "—")}</td><td>${researchEsc([t.reason, t.observation].filter(Boolean).join(" · "))}</td><td>${researchEsc(researchSourceLabel(t.source))}</td></tr>`).join("")}</tbody></table>`;
}

async function researchAction(work) { try { await work(); await loadResearch(researchId()); } catch (error) { showToast(error.message, true); } }
document.getElementById("researchRefresh").addEventListener("click", () => loadResearch());
document.getElementById("researchSessionSelect").addEventListener("change", event => loadResearch(event.target.value));
document.getElementById("researchStart").addEventListener("click", () => researchAction(async () => {
  const created = await researchRequest("/research/sessions", "POST", { source: document.getElementById("researchSource").value, conditions: document.getElementById("researchConditions").value, firmwareVersion: document.getElementById("researchFirmware").value });
  await loadResearch(created.sessionId);
}));
document.getElementById("researchFinish").addEventListener("click", () => researchAction(async () => {
  if (!await confirmAction({ title: "Zakończyć sesję badawczą?", message: "Zapisane wyniki pozostaną dostępne do eksportu.", confirmLabel: "Zakończ", danger: false })) return;
  await researchRequest(`/research/sessions/${researchId()}/finish`, "POST", {});
}));
document.getElementById("researchScenarios").addEventListener("click", event => {
  const start = event.target.closest("[data-research-start]");
  const save = event.target.closest("[data-research-save]");
  if (start) researchAction(() => researchRequest(`/research/sessions/${researchId()}/trials`, "POST", { kind: "functional", scenarioId: start.dataset.researchStart }));
  if (save) researchAction(() => {
    const form = save.closest(".research-trial-form");
    return researchRequest(`/research/sessions/${researchId()}/trials/${save.dataset.researchSave}`, "PATCH", { status: form.querySelector(".research-functional-status").value, observation: form.querySelector(".research-observation").value, physicalConfirmed: form.querySelector(".research-physical")?.checked || false });
  });
});
document.getElementById("researchTimingStart").addEventListener("click", () => researchAction(() => researchRequest(`/research/sessions/${researchId()}/trials`, "POST", { kind: "timing", metricId: document.getElementById("researchMetric").value })));
document.getElementById("researchTimingClose").addEventListener("click", () => researchAction(() => {
  const trial = researchState.detail.trials.findLast(t => t.kind === "timing" && t.status === "pending");
  return researchRequest(`/research/sessions/${researchId()}/trials/${trial.trialId}`, "PATCH", { status: document.getElementById("researchTimingStatus").value, reason: document.getElementById("researchTimingReason").value });
}));
document.getElementById("researchElectricalSave").addEventListener("click", () => researchAction(async () => {
  const trial = await researchRequest(`/research/sessions/${researchId()}/trials`, "POST", { kind: "electrical" });
  await researchRequest(`/research/sessions/${researchId()}/trials/${trial.trialId}`, "PATCH", { status: "valid", voltageV: document.getElementById("researchVoltage").value, currentA: document.getElementById("researchCurrent").value, instrument: document.getElementById("researchInstrument").value });
}));
document.querySelectorAll("[data-research-export]").forEach(button => button.addEventListener("click", () => {
  if (!researchId()) return showToast("Wybierz sesję.", true);
  const anchor = document.createElement("a"); anchor.href = `/research/sessions/${researchId()}/export/${button.dataset.researchExport}`; anchor.click();
}));
document.getElementById("researchExportToggle").addEventListener("click", event => {
  const options = document.getElementById("researchExportOptions");
  options.hidden = !options.hidden;
  event.currentTarget.setAttribute("aria-expanded", String(!options.hidden));
});
setInterval(() => {
  if (typeof isAuthenticated !== "undefined" && isAuthenticated && currentPage === "diagnostics" && researchId()
      && !document.activeElement?.closest("#researchPanel")) loadResearch(researchId());
}, 10000);
