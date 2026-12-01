const { randomUUID } = require("node:crypto");
const { ResearchSession, ResearchTrial } = require("../models");

const SCENARIOS = [
  ["W01", "Sterowanie zamkami i sekwencyjne wysterowanie przekaźników", "1. Potwierdź dopuszczalny impuls zamka 2728. 2. Wybierz skrytkę w zwykłym panelu i wydaj pojedyncze polecenie. 3. Obserwuj przekaźnik i fizyczne otwarcie. 4. Powtórz osobno dla kolejnych skrytek; zanotuj kolejność.", "Właściwa skrytka otwiera się; kolejność przekaźników jest zgodna z poleceniami.", true],
  ["W02", "Autoryzacja RFID", "1. Zapisz identyfikator testowego operatora bez UID w raporcie. 2. Zbliż uprawniony znacznik i sprawdź gotowość wyboru skrytki. 3. Zakończ wybór. 4. Zbliż nieuprawniony znacznik i sprawdź odmowę.", "Tylko uprawniony znacznik pozwala wybrać dozwoloną skrytkę.", true],
  ["W03", "Wykrywanie obecności i usunięcia kluczy", "1. Zanotuj stan początkowy skrytki. 2. Wyjmij oznaczony klucz i poczekaj na stabilizację czytnika. 3. Porównaj stan panelu. 4. Włóż klucz i porównaj stan ponownie.", "Panel pokazuje obie zmiany zgodnie ze stanem fizycznym.", true],
  ["W04", "Obsługa ważności i jednorazowości kodów", "1. Wygeneruj ważny kod zwykłą ścieżką. 2. Użyj go raz na klawiaturze. 3. Spróbuj ponownie tego samego kodu. 4. Sprawdź osobny kod po wygaśnięciu. Nie zapisuj kodów w obserwacji.", "Ważny kod działa raz; pozostałe są odrzucane.", true],
  ["W05", "Wykrywanie otwarcia i zamknięcia drzwi", "1. Sprawdź stan początkowy. 2. Otwórz drzwi i porównaj panel ze stanem fizycznym. 3. Zamknij drzwi i sprawdź drugą zmianę oraz zapis w logu.", "Oba stany są poprawnie zarejestrowane.", true],
  ["W06", "Poprawność sygnalizacji LED", "1. Zanotuj stan spoczynkowy. 2. Wywołaj kolejno stan dostępny, zajęty i błędny przez zwykłe operacje. 3. Dla każdego zapisz kolor, segment i wzór świecenia widoczny na urządzeniu.", "Kolory i wzory odpowiadają stanom z dokumentacji urządzenia.", true],
  ["W07", "Komunikacja ESP32 z serwerem", "1. Sprawdź heartbeat, RSSI i status WebSocket. 2. Wykonaj bezpieczną zmianę stanu. 3. Sprawdź jej zapis na serwerze. 4. Przy dozwolonej próbie polecenia sprawdź doręczenie i ACK.", "Komunikaty i potwierdzenia docierają do serwera.", false],
  ["W08", "Respektowanie uprawnień operatorów", "1. Zaloguj kolejno konto operatora, administratora i podglądu. 2. Dla każdej roli wykonaj działanie dozwolone. 3. Spróbuj działania zabronionego również przez API. 4. Zapisz kody odpowiedzi bez danych uwierzytelniających.", "Serwer zezwala tylko na działania przypisane roli.", false],
  ["W09", "Rejestracja zdarzeń", "1. Zanotuj czas i ID próby. 2. Wykonaj jedną operację. 3. Odszukaj odpowiadający jej wpis dziennika. 4. Porównaj typ, wynik i kolejność zdarzeń.", "Dziennik zawiera zdarzenie, czas i wynik.", false],
  ["W10", "Synchronizacja po odzyskaniu łączności", "1. Zanotuj stany skrytek. 2. Odłącz Wi‑Fi ESP32 i poczekaj na utratę połączenia. 3. Wykonaj bezpieczną zmianę stanu fizycznego. 4. Przywróć sieć. 5. Poczekaj na pełny batch stanu i porównaj panel z urządzeniem.", "Zaległe stany są przekazane, a panel pokazuje stan aktualny.", true],
  ["Z01", "Rozpoczęcie zwrotu klucza", "1. Upewnij się, że klucz ma przypisaną skrytkę i jest wydany. 2. Zbliż znacznik do czytnika master. 3. Sprawdź powstanie sesji zwrotu i fizyczne wysterowanie właściwego zamka.", "Powstaje sesja zwrotu i polecenie otwarcia właściwej skrytki.", true],
  ["Z02", "Niepełne spełnienie warunków zwrotu", "1. Rozpocznij zwrot. 2. Włóż poprawny klucz przy otwartych drzwiach i sprawdź status. 3. W osobnej próbie zamknij drzwi bez klucza. 4. Nie doprowadzaj do obu warunków jednocześnie.", "Zwrot pozostaje w toku.", true],
  ["Z03", "Prawidłowe zakończenie zwrotu", "1. Rozpocznij zwrot. 2. Otwórz drzwi, włóż właściwy klucz i sprawdź wykrycie UID. 3. Zamknij drzwi. 4. Sprawdź potwierdzenie w panelu oraz stan skrytki.", "Sesja zwrotu kończy się powodzeniem.", true],
  ["Z04", "Obsługa niezgodności przedmiotu", "1. Rozpocznij zwrot klucza A. 2. Włóż oznaczony przedmiot B do wskazanej skrytki. 3. Sprawdź komunikat błędu i brak zaliczenia. 4. Usuń B po próbie.", "System wykrywa niezgodność i nie zalicza zwrotu.", true],
  ["Z05", "Ponowienie zwrotu po wygaśnięciu sesji", "1. Rozpocznij zwrot i zanotuj ID. 2. Pozwól sesji wygasnąć bez włożenia klucza. 3. Ponownie zbliż tag. 4. Porównaj ID i dokończ nową sesję.", "Nowa sesja ma nowy identyfikator i działa prawidłowo.", true],
  ["Z06", "Ponowienie zwrotu po anulowaniu sesji", "1. Rozpocznij zwrot i zanotuj ID. 2. Anuluj go standardową funkcją panelu. 3. Ponownie zbliż tag. 4. Porównaj ID i dokończ nową sesję.", "Nowa sesja działa bez pozostałości poprzedniej.", true]
].map(([id, title, instruction, expected, physical]) => ({ id, title, instruction, expected, physical }));

const METRICS = [
  ["rfid_auth", "Autoryzacja RFID", "od odczytu znacznika do gotowości wyboru skrytki"],
  ["code_auth", "Autoryzacja kodem", "od zatwierdzenia kodu do wysterowania zamka"],
  ["panel_update", "Aktualizacja panelu", "od wykrycia zmiany przez ESP32 do aktualizacji widoku WWW"],
  ["return_start", "Rozpoczęcie zwrotu", "od rozpoznania znacznika klucza do wysterowania zamka"],
  ["return_finish", "Zakończenie zwrotu", "od rejestracji obu warunków do potwierdzenia w panelu"],
  ["sync", "Synchronizacja", "od odzyskania połączenia do aktualnych stanów w panelu"]
].map(([id, title, definition]) => ({ id, title, definition, target: 10 }));
const metricIds = new Set(METRICS.map(x => x.id));
const scenarioIds = new Set(SCENARIOS.map(x => x.id));
const sources = new Set(["physical", "simulation", "automated"]);
const functionalStatuses = new Set(["passed", "failed", "inconclusive", "not_run"]);
const timingStatuses = new Set(["valid", "failed", "interrupted", "invalid"]);
const bad = (status, error) => Object.assign(new Error(error), { status });
const str = (v, max = 1000) => String(v ?? "").trim().slice(0, max);

function statistics(trials) {
  return METRICS.map(metric => {
    const all = trials.filter(t => t.kind === "timing" && t.metricId === metric.id);
    const validTrials = all.filter(t => t.status === "valid" && Number.isFinite(t.durationMs));
    const values = validTrials.map(t => t.durationMs).sort((a, b) => a - b);
    const uncertainties = validTrials.map(t => t.uncertaintyMs).filter(Number.isFinite);
    const count = values.length;
    const average = count ? values.reduce((a, b) => a + b, 0) / count : null;
    return { ...metric, total: all.length, pending: all.filter(t => t.status === "pending").length,
      valid: count, failed: all.filter(t => t.status === "failed").length,
      interrupted: all.filter(t => t.status === "interrupted").length, invalid: all.filter(t => t.status === "invalid").length,
      average, median: count ? (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2 : null,
      minimum: count ? values[0] : null, maximum: count ? values[count - 1] : null,
      meanUncertaintyMs: uncertainties.length ? uncertainties.reduce((a, b) => a + b, 0) / uncertainties.length : null,
      maxUncertaintyMs: uncertainties.length ? Math.max(...uncertainties) : null,
      standardDeviation: count ? Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / count) : null };
  });
}

function csvCell(value) {
  const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}
function csv(rows, columns) {
  return "\ufeff" + [columns.join(","), ...rows.map(row => columns.map(key => csvCell(row[key])).join(","))].join("\r\n") + "\r\n";
}
function safeId(id) { return /^[0-9a-f-]{36}$/i.test(id || ""); }

async function getSession(id) {
  if (!safeId(id)) throw bad(400, "Niepoprawny identyfikator sesji.");
  const session = await ResearchSession.findOne({ sessionId: id }).lean();
  if (!session) throw bad(404, "Nie znaleziono sesji badawczej.");
  return session;
}
async function detail(id) {
  const session = await getSession(id);
  const trials = await ResearchTrial.find({ sessionId: id }).sort({ createdAt: 1 }).lean();
  return { session, trials, statistics: statistics(trials), scenarios: SCENARIOS, metrics: METRICS };
}
async function startSession(payload, actor, device, serverVersion, deviceConfig) {
  if (!sources.has(payload.source)) throw bad(400, "Wybierz źródło wyników.");
  if (payload.source === "physical" && !device.connected) throw bad(409, "Prototyp nie jest połączony. Wybierz symulację albo połącz ESP32.");
  if (payload.source === "physical" && await ResearchSession.exists({ source: "physical", status: "active" }))
    throw bad(409, "Aktywna sesja fizyczna już istnieje. Wznów ją albo zakończ.");
  const session = await ResearchSession.create({ sessionId: randomUUID(), source: payload.source,
    conditions: str(payload.conditions, 4000), operator: actor, serverVersion,
    firmwareVersion: str(payload.firmwareVersion || device.firmware, 120), deviceSnapshot: device,
    programmedPulseMs: deviceConfig?.config?.lockPulseMs, deviceConfigVersion: deviceConfig?.configVersion });
  return session.toObject();
}
async function finishSession(id) {
  await getSession(id);
  const completed = await ResearchSession.findOneAndUpdate({ sessionId: id, status: "active" },
    { $set: { status: "completed", endedAt: new Date() } }, { returnDocument: "after" }).lean();
  if (completed) {
    await ResearchTrial.updateMany({ sessionId: id, kind: "timing", status: "pending" },
      { $set: { status: "interrupted", reason: "Sesja zakończona przed uzyskaniem wyniku.", endedAt: completed.endedAt } });
    await ResearchTrial.updateMany({ sessionId: id, kind: "functional", status: "not_run", endedAt: { $exists: false } },
      { $set: { reason: "Sesja zakończona przed wykonaniem scenariusza.", endedAt: completed.endedAt } });
  }
  return completed || getSession(id);
}
async function createTrial(id, payload, actor) {
  const session = await getSession(id);
  if (session.status !== "active") throw bad(409, "Sesja jest zakończona.");
  const kind = payload.kind;
  if (kind === "functional" && !scenarioIds.has(payload.scenarioId)) throw bad(400, "Nieznany scenariusz.");
  if (kind === "timing" && !metricIds.has(payload.metricId)) throw bad(400, "Nieznany rodzaj pomiaru.");
  if (!["functional", "timing", "electrical", "diagnostic"].includes(kind)) throw bad(400, "Nieznany rodzaj próby.");
  const trial = await ResearchTrial.create({ trialId: randomUUID(), correlationId: randomUUID(), sessionId: id,
    source: session.source, kind, scenarioId: kind === "functional" ? payload.scenarioId : undefined,
    metricId: kind === "timing" ? payload.metricId : undefined, status: kind === "functional" ? "not_run" : "pending",
    operator: actor, startedAt: new Date(), raw: { start: { serverReceivedAt: new Date().toISOString(), deviceSnapshot: payload.deviceSnapshot || null } } });
  return trial.toObject();
}
async function updateTrial(id, trialId, payload, actor) {
  const session = await getSession(id);
  if (session.status !== "active") throw bad(409, "Sesja jest zakończona.");
  const trial = await ResearchTrial.findOne({ sessionId: id, trialId });
  if (!trial) throw bad(404, "Nie znaleziono próby.");
  if (trial.endedAt) throw bad(409, "Ta próba jest już zamknięta. Rozpocznij nową próbę.");
  if (trial.kind === "functional") {
    if (!functionalStatuses.has(payload.status)) throw bad(400, "Niepoprawny status badania.");
    const scenario = SCENARIOS.find(x => x.id === trial.scenarioId);
    if (["passed", "failed"].includes(payload.status) && !str(payload.observation, 4000))
      throw bad(400, "Zapisz rzeczywistą obserwację.");
    if (payload.status === "passed" && scenario.physical && session.source === "physical" && payload.physicalConfirmed !== true)
      throw bad(400, "Wymagane potwierdzenie obserwacji fizycznej.");
    trial.physicalConfirmed = payload.physicalConfirmed === true;
  } else if (trial.kind === "timing") {
    if (!timingStatuses.has(payload.status)) throw bad(400, "Niepoprawny status pomiaru.");
    if (payload.status === "valid") {
      throw bad(403, "Ważny pomiar musi przesłać uwierzytelnione urządzenie z parą znaczników monotonicznych.");
    }
    if (!str(payload.reason, 1000)) throw bad(400, "Podaj przyczynę nieudanej, przerwanej lub nieważnej próby.");
    trial.durationMs = undefined;
    trial.clockBasis = undefined;
  } else if (trial.kind === "electrical") {
    if (!timingStatuses.has(payload.status)) throw bad(400, "Niepoprawny status pomiaru.");
    const voltageV = Number(payload.voltageV), currentA = Number(payload.currentA);
    if (payload.status === "valid" && (payload.voltageV == null || payload.currentA == null || payload.voltageV === "" || payload.currentA === "" || !Number.isFinite(voltageV) || !Number.isFinite(currentA) || voltageV < 0 || currentA < 0))
      throw bad(400, "Podaj zmierzone napięcie i prąd.");
    trial.raw = { ...trial.raw, electrical: { voltageV, currentA, instrument: str(payload.instrument, 200) } };
  } else if (!timingStatuses.has(payload.status)) throw bad(400, "Niepoprawny status.");
  trial.status = payload.status;
  trial.reason = str(payload.reason, 1000);
  trial.observation = str(payload.observation, 4000);
  trial.operator = actor;
  trial.endedAt = new Date();
  await trial.save();
  return trial.toObject();
}

async function recordEvidence(type, value) {
  const sessions = await ResearchSession.find({ status: "active", source: "physical" }).select("sessionId").lean();
  if (!sessions.length) return;
  const redact = object => {
    if (Array.isArray(object)) return object.map(redact);
    if (object && typeof object === "object") return Object.fromEntries(Object.entries(object).map(([key, val]) => [key, /^(code|tagId|recipientEmail|physicalUid)$/i.test(key) ? "[redacted]" : redact(val)]));
    return object;
  };
  const evidence = { type, receivedAt: new Date().toISOString(), value: redact(JSON.parse(JSON.stringify(value))) };
  await ResearchTrial.updateMany({ sessionId: { $in: sessions.map(s => s.sessionId) },
    $or: [{ status: "pending" }, { kind: "functional", status: "not_run", endedAt: { $exists: false } }] },
  { $push: { "raw.events": evidence } });
}

async function deviceSample(id, trialId, payload, deviceId) {
  const session = await getSession(id);
  if (session.status !== "active" || session.source !== "physical") throw bad(409, "Brak aktywnej sesji fizycznej.");
  const trial = await ResearchTrial.findOne({ sessionId: id, trialId, kind: "timing", status: "pending", correlationId: payload.correlationId });
  if (!trial) throw bad(404, "Nie znaleziono oczekującej próby z tym identyfikatorem korelacyjnym.");
  if (!["rfid_auth", "code_auth", "return_start"].includes(trial.metricId))
    throw bad(400, "Ten czas obejmuje serwer lub panel WWW i wymaga wspólnej podstawy czasu dla wszystkich punktów pomiaru.");
  const expectedEvents = { rfid_auth: ["rfid_read", "selection_ready"], code_auth: ["code_submitted", "relay_energized"],
    return_start: ["return_tag_read", "relay_energized"] };
  if (payload.startEvent !== expectedEvents[trial.metricId][0] || payload.endEvent !== expectedEvents[trial.metricId][1])
    throw bad(400, "Znaczniki nie odpowiadają definicji wybranego pomiaru.");
  if (str(deviceId, 120) !== str(session.deviceSnapshot?.deviceId, 120)) throw bad(403, "Inne urządzenie.");
  const start = Number(payload.startMs), end = Number(payload.endMs);
  if (!str(payload.bootId, 120) || payload.bootId !== trial.raw?.start?.deviceSnapshot?.bootId ||
      typeof payload.startMs !== "number" || typeof payload.endMs !== "number" ||
      !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || end - start > 3600000)
    throw bad(400, "Znaczniki muszą pochodzić z tego samego uruchomienia ESP32 i zegara monotonicznego.");
  trial.durationMs = end - start;
  trial.clockBasis = "device-monotonic";
  trial.status = "valid";
  trial.endedAt = new Date();
  trial.raw = { ...trial.raw, sample: { clock: "device-monotonic", bootId: payload.bootId, startMs: start, endMs: end,
    startEvent: str(payload.startEvent, 120), endEvent: str(payload.endEvent, 120), receivedAt: new Date().toISOString() } };
  await trial.save();
  return trial.toObject();
}

async function activeDeviceTrials(deviceId) {
  const session = await ResearchSession.findOne({ source: "physical", status: "active", "deviceSnapshot.deviceId": str(deviceId, 120) }).lean();
  if (!session) return [];
  const trials = await ResearchTrial.find({ sessionId: session.sessionId, kind: "timing", status: "pending",
    metricId: { $in: ["rfid_auth", "code_auth", "return_start"] } }).sort({ createdAt: 1 }).lean();
  return trials.map(t => ({ sessionId: t.sessionId, trialId: t.trialId, correlationId: t.correlationId,
    metricId: t.metricId, bootId: t.raw?.start?.deviceSnapshot?.bootId, startedAt: t.startedAt }));
}

function exportData(data, format) {
  const { session, trials } = data;
  const stats = data.statistics;
  if (format === "raw.csv") return { type: "text/csv", body: csv(trials.map(t => ({
    trialId: t.trialId, correlationId: t.correlationId, sessionId: t.sessionId, source: t.source, kind: t.kind,
    scenarioId: t.scenarioId, metricId: t.metricId, status: t.status, reason: t.reason, observation: t.observation,
    physicalConfirmed: t.physicalConfirmed, durationMs: t.durationMs, uncertaintyMs: t.uncertaintyMs, clockBasis: t.clockBasis,
    startedAt: t.startedAt?.toISOString?.(), endedAt: t.endedAt?.toISOString?.(), operator: t.operator, raw: t.raw
  })), ["trialId", "correlationId", "sessionId", "source", "kind", "scenarioId", "metricId", "status", "reason", "observation", "physicalConfirmed", "durationMs", "uncertaintyMs", "clockBasis", "startedAt", "endedAt", "operator", "raw"]) };
  if (format === "statistics.csv") return { type: "text/csv", body: csv(stats.map(row => ({ source: session.source, ...row })), ["source", "id", "title", "target", "total", "pending", "valid", "failed", "interrupted", "invalid", "average", "median", "minimum", "maximum", "standardDeviation", "meanUncertaintyMs", "maxUncertaintyMs"]) };
  if (format === "chart.svg") {
    const bars = stats.map((s, i) => `<text x="8" y="${30 + i * 44}" fill="#222">${s.title}</text><rect x="240" y="${12 + i * 44}" width="${s.average == null ? 0 : Math.min(700, s.average / Math.max(1, ...stats.map(x => x.average || 0)) * 700)}" height="24" fill="#0a84ff"/><text x="${250 + (s.average == null ? 0 : Math.min(700, s.average / Math.max(1, ...stats.map(x => x.average || 0)) * 700))}" y="${30 + i * 44}" fill="#222">${s.average == null ? "brak" : s.average.toFixed(2) + " ms"}</text>`).join("");
    const height = stats.length * 44 + 20;
    return { type: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="${height}" viewBox="0 0 1100 ${height}"><rect width="100%" height="100%" fill="white"/>${bars}<text x="8" y="${height - 4}" fill="#555">Źródło: ${session.source}</text></svg>` };
  }
  if (format === "report.md") {
    const lines = [`# SafeKeys — raport badań prototypu`, "", `Sesja: ${session.sessionId}`, `Źródło: ${session.source}`, `Status: ${session.status}`, `Początek: ${session.startedAt.toISOString()}`, `Koniec: ${session.endedAt?.toISOString?.() || "w toku"}`, `Operator: ${session.operator || "—"}`, `Firmware: ${session.firmwareVersion || "brak danych"}`, `Serwer: ${session.serverVersion || "brak danych"}`, `Warunki: ${session.conditions || "nie podano"}`, `Skonfigurowany impuls przekaźnika: ${session.programmedPulseMs ?? "brak danych"} ms (wersja konfiguracji ${session.deviceConfigVersion ?? "brak"}; nie jest to pomiar fizyczny)`, `ESP32 przy starcie: ${JSON.stringify(session.deviceSnapshot)}`, "", "## Testy funkcjonalne", "", "| ID | Badanie | Instrukcja | Oczekiwany wynik | Wynik | Potwierdzenie fizyczne | Obserwacja |", "|---|---|---|---|---|---|---|"];
    lines.splice(lines.indexOf("## Testy funkcjonalne"), 0,
      "## Metodyka czasu", "", "Jednostka: ms. RFID, kod i rozpoczęcie zwrotu: dwa znaczniki z esp_timer_get_time() tego samego boot ID; lokalna rozdzielczość znacznika 0,001 ms. Aktualizacja panelu, zakończenie zwrotu i synchronizacja: znaczniki ESP32 oraz performance.now() przeglądarki mapowane na monotoniczny zegar procesu serwera metodą czterech znaczników t0–t3. W surowych danych zapisano RTT, offset i oszacowaną niepewność każdej kalibracji. Przedział wyniku ma postać czas ± niepewność; ważność wymaga sumy niepewności ≤ 500 ms. Przyjęty limit dryftu 1000 ppm wymaga sprawdzenia na użytym prototypie. Restart serwera lub brak kalibracji unieważnia próbę między urządzeniami.", "");
    for (const s of SCENARIOS) { const rows = trials.filter(t => t.scenarioId === s.id); lines.push(`| ${s.id} | ${s.title} | ${s.instruction.replaceAll("|", "\\|")} | ${s.expected.replaceAll("|", "\\|")} | ${rows.map(t => t.status).join(", ") || "niewykonany"} | ${rows.map(t => t.physicalConfirmed ? "tak" : "nie").join(", ") || "—"} | ${rows.map(t => t.observation || "—").join("; ").replaceAll("|", "\\|").replaceAll("\n", " ")} |`); }
    lines.push("", "## Czasy reakcji [ms]", "", "Statystyki obejmują wyłącznie ważne pomiary. Odchylenie standardowe populacyjne. Niepewność jest podana osobno od rozrzutu prób.", "", "| Operacja | Wszystkie | W toku | Ważne | Błędne | Przerwane | Nieważne | Średnia | Mediana | Min | Max | Odch. stand. | Śr. niepewność ± | Max niepewność ± |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (const s of stats) lines.push(`| ${s.title} | ${s.total} | ${s.pending} | ${s.valid} | ${s.failed} | ${s.interrupted} | ${s.invalid} | ${s.average ?? "—"} | ${s.median ?? "—"} | ${s.minimum ?? "—"} | ${s.maximum ?? "—"} | ${s.standardDeviation ?? "—"} | ${s.meanUncertaintyMs ?? "—"} | ${s.maxUncertaintyMs ?? "—"} |`);
    lines.push("", "## Surowe próby", "", "| ID próby | Rodzaj | Scenariusz / pomiar | Status | Czas [ms] | Niepewność [±ms] | Podstawa czasu | Przyczyna | Obserwacja | Surowe dane |", "|---|---|---|---|---:|---:|---|---|---|---|");
    for (const t of trials) lines.push(`| ${t.trialId} | ${t.kind} | ${t.scenarioId || t.metricId || "—"} | ${t.status} | ${t.durationMs ?? "—"} | ${t.uncertaintyMs ?? "—"} | ${t.clockBasis || "—"} | ${(t.reason || "—").replaceAll("|", "\\|").replaceAll("\n", " ")} | ${(t.observation || "—").replaceAll("|", "\\|").replaceAll("\n", " ")} | ${JSON.stringify(t.raw).replaceAll("|", "\\|")} |`);
    lines.push("", "Wysterowanie programowe i potwierdzenie polecenia nie dowodzą fizycznego otwarcia zamka. Wyniki symulacji i testów automatycznych są oznaczone odrębnym źródłem.");
    return { type: "text/markdown", body: lines.join("\n") + "\n" };
  }
  throw bad(400, "Nieznany format eksportu.");
}

module.exports = { SCENARIOS, METRICS, statistics, csv, detail, startSession, finishSession, createTrial, updateTrial, exportData, getSession, recordEvidence, deviceSample, activeDeviceTrials };
