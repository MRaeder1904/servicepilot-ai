import { EvaluationService } from '../evaluation/evaluation.service.js';
import { createCliContext, runCli } from './context.js';

/**
 * npm run eval            -> DEMO mode (simulation, no external calls)
 * npm run eval:live       -> REAL mode (AI_PROVIDER, requires its API key and indexed documents)
 * Options: --split DEV|TEST|ALL (default TEST = held-out cases)
 */
const args = process.argv.slice(2);
const live = args.includes('--live');
const splitArg = args[args.indexOf('--split') + 1];
const split = (args.includes('--split') && ['DEV', 'TEST', 'ALL'].includes(splitArg ?? '') ? splitArg : 'TEST') as 'DEV' | 'TEST' | 'ALL';

const pct = (v: unknown) => (typeof v === 'number' ? `${(v * 100).toFixed(1)} %` : 'nicht verfügbar');

await runCli(async () => {
  const app = await createCliContext({ AI_MODE: live ? 'real' : 'demo' });
  try {
    const evaluation = app.get(EvaluationService);
    const run = await evaluation.start(split, null);
    console.log(`Evaluation gestartet: ${run.mode} | ${run.provider}/${run.model} | Prompt ${run.promptVersion} | Datensatz ${run.datasetVersion} | ${split} (${run.totalCases} Fälle)`);
    await evaluation.wait(run.id);
    const result = await evaluation.get(run.id);
    const m = (result.metrics ?? {}) as Record<string, any>;
    console.log(`\nStatus: ${result.status}`);
    console.log(`Kategoriegenauigkeit:          ${pct(m.categoryAccuracy)}`);
    console.log(`Antwortbarkeit (Übereinstimmung): ${pct(m.answerabilityAgreement)}`);
    console.log(`Gefundene erwartete Quellen:    ${pct(m.sourceRecall)}`);
    console.log(`Zitierte erwartete Quellen:     ${pct(m.citedSourceRecall)}`);
    console.log(`Formal gültige Quellenangaben:  ${pct(m.citationValidity)} (${m.claimsValid}/${m.claimsTotal})`);
    console.log(`Schlüsselbegriffe (Heuristik):  ${pct(m.pointCoverage)}`);
    console.log(`Antwortdauer Ø / p95:           ${m.latency?.avgMs ?? '–'} ms / ${m.latency?.p95Ms ?? '–'} ms`);
    console.log(`Token:                          ${m.tokens ? `${m.tokens.total} gesamt` : 'nicht verfügbar'}`);
    console.log(`Kosten:                         ${m.estimatedCostUsd !== null && m.estimatedCostUsd !== undefined ? `${m.estimatedCostUsd.toFixed(4)} USD` : m.costNote}`);
    const failures = result.results.filter((r) => r.status === 'FAILED' || r.categoryCorrect === false || r.answerabilityCorrect === false);
    if (failures.length) {
      console.log(`\nAbweichungen (${failures.length}):`);
      for (const f of failures) {
        console.log(`  ${f.case.caseKey} [${f.case.split}] ${f.status === 'FAILED' ? `FEHLER ${f.errorCode}` : `Kategorie ${f.predictedCategory} (erw. ${f.case.expectedCategory}), Antwortbarkeit ${f.predictedAnswerability} (erw. ${f.case.expectedAnswerability})`}`);
      }
    }
    if (run.mode === 'DEMO') console.log('\nHinweis: DEMO-Ergebnisse stammen aus der regelbasierten Simulation und sagen nichts über die Qualität eines Sprachmodells aus.');
  } finally {
    await app.close();
  }
});
