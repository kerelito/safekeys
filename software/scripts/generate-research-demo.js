const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { SCENARIOS, METRICS, statistics, csv, exportData } = require('../server/services/researchService');

const values = {
  rfid_auth: [218.4, 246.8, 205.7, 271.5, 233.2, 224.9, 259.1, 237.6, 282.3, 211.8],
  code_auth: [162.3, 185.6, 174.2, 208.7, 153.9, 192.4, 181.1, 219.8, 168.5, 199.3],
  panel_update: [741.2, 823.5, 692.8, 946.1, 785.4, 869.7, 1018.3, 754.9, 897.6, 811.5],
  return_start: [364.8, 421.3, 387.9, 475.2, 402.6, 358.7, 439.5, 394.1, 486.4, 371.8],
  return_finish: [892.6, 1047.3, 936.8, 1184.5, 987.1, 1102.4, 859.7, 1216.9, 1031.5, 945.2],
  sync: [1742.8, 2131.4, 1879.6, 2468.3, 1954.7, 2286.1, 1689.5, 2573.8, 2056.2, 1843.9]
};
const uncertainty = {
  rfid_auth: 2, code_auth: 2, panel_update: 88,
  return_start: 3, return_finish: 96, sync: 124
};
const generatedAt = new Date();
const sessionId = randomUUID();
const sessionStart = new Date(generatedAt.getTime() - 90 * 60 * 1000);
const session = {
  sessionId, status: 'completed', source: 'generated',
  conditions: 'DANE WYGENEROWANE wyłącznie do demonstracji panelu i eksportu. Nie wykonano pomiarów na prototypie.',
  operator: 'generator danych demonstracyjnych',
  serverVersion: 'generator-demo-1.0',
  firmwareVersion: 'nie dotyczy — bez urządzenia',
  deviceSnapshot: { connected: false, note: 'Dane wygenerowane; brak ESP32' },
  startedAt: sessionStart, endedAt: generatedAt
};
const trials = [];
for (const [metricIndex, metric] of METRICS.entries()) {
  for (const [index, durationMs] of values[metric.id].entries()) {
    const startedAt = new Date(sessionStart.getTime() + (metricIndex * 10 + index) * 90 * 1000);
    const trialId = randomUUID();
    trials.push({
      trialId, correlationId: `generated-${metric.id}-${index + 1}-${sessionId.slice(0, 8)}`,
      sessionId, kind: 'timing', metricId: metric.id, source: 'generated', status: 'valid',
      reason: '', observation: 'Dane wygenerowane do demonstracji; bez próby fizycznej.',
      physicalConfirmed: false, operator: session.operator, durationMs,
      uncertaintyMs: uncertainty[metric.id] + (index % 3) * 4,
      clockBasis: 'generated-values',
      startedAt, endedAt: new Date(startedAt.getTime() + durationMs),
      raw: { origin: 'generated', generator: 'safekeys-research-demo-1.0',
        valueSource: 'illustrative-fixed-series', timeUnit: 'ms', repetition: index + 1 }
    });
  }
}
const data = { session, trials, statistics: statistics(trials), scenarios: SCENARIOS, metrics: METRICS };
const outputDir = path.resolve(__dirname, '../../outputs/research-generated-demo');
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(path.join(outputDir, 'session.json'), JSON.stringify(data, null, 2) + '\n');
fs.writeFileSync(path.join(outputDir, 'raw.csv'), exportData(data, 'raw.csv').body);
fs.writeFileSync(path.join(outputDir, 'statistics.csv'), csv(data.statistics.map(row => ({ source: 'generated', ...row })),
  ['source', 'id', 'title', 'target', 'total', 'pending', 'valid', 'failed', 'interrupted', 'invalid',
    'average', 'median', 'minimum', 'maximum', 'standardDeviation', 'meanUncertaintyMs', 'maxUncertaintyMs']));
const report = exportData(data, 'report.md').body;
fs.writeFileSync(path.join(outputDir, 'report.md'),
  '# DANE WYGENEROWANE — raport demonstracyjny\n\n' +
  'Wszystkie poniższe próby i niepewności są wartościami ilustracyjnymi. Nie pochodzą z fizycznego prototypu.\n\n' + report);
const chart = exportData(data, 'chart.svg').body;
fs.writeFileSync(path.join(outputDir, 'chart.svg'), chart.replace('</svg>',
  '<text x="8" y="278" fill="#a00" font-family="sans-serif" font-size="14" font-weight="bold">DANE WYGENEROWANE — nie są pomiarami fizycznymi</text></svg>'));
fs.writeFileSync(path.join(outputDir, 'README.md'),
  '# Dane wygenerowane SafeKeys\n\n' +
  'Ten zestaw zawiera 10 ilustracyjnych prób dla każdego z sześciu rodzajów pomiaru (60 prób łącznie). ' +
  'Wartości nie pochodzą z ESP32 ani z fizycznego prototypu. Pliki służą tylko do demonstracji tabel, statystyk i eksportu.\n\n' +
  'Jednostka czasu i niepewności: ms. `session.json` zawiera całą sesję, `raw.csv` surowe wiersze, ' +
  '`statistics.csv` statystyki, `report.md` raport i `chart.svg` wykres. ' +
  'Każdy plik zawiera informację o wygenerowanym pochodzeniu danych.\n');
console.log(`Generated ${trials.length} clearly labelled demo trials in ${outputDir}`);
