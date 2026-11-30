#!/usr/bin/env node
// Copyright (c) 2026 Francisco Javier Campos Diaz. Todos los derechos reservados.
/**
 * Bucle de retroalimentación automatizado (feedback loop) para la software factory.
 *
 * Lee el reporte de evals (evals-report.json) y genera un comentario estructurado
 * con los fallos, la traza de ejecución y los pasos de autocorrección para que el
 * agente pueda reintentar en un ciclo think → act → observe sin intervención humana.
 *
 * Uso:
 *   node scripts/feedback-loop.mjs                    # imprime el comentario para el agente
 *   node scripts/feedback-loop.mjs --out feedback.md  # escribe el comentario en un archivo
 *
 * Sale con código 1 si hay fallos que requieren autocorrección.
 */

import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const outArg = args.indexOf('--out');
const OUT = outArg !== -1 ? args[outArg + 1] : null;

const REPORT_PATH = 'evals-report.json';

function loadReport() {
  if (!existsSync(REPORT_PATH)) return null;
  try {
    return JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function buildComment(report) {
  const lines = [];
  lines.push('## 🔁 Feedback loop — autocorrección del agente');
  lines.push('');
  lines.push('El ciclo `think → act → observe` detectó fallos. A continuación la traza y los pasos de corrección:');
  lines.push('');

  const det = report?.deterministic;
  if (det && !det.ok) {
    lines.push('### ❌ Pruebas deterministas (código) — FALLÓ');
    lines.push('```');
    lines.push(det.output || '(sin salida)');
    lines.push('```');
    lines.push('');
    lines.push('**Acción:** corregir el código que falla en la API y volver a ejecutar `npm test` en `api/`.');
    lines.push('');
  }

  const ag = report?.agent;
  if (ag && ag.rubric && ag.rubric.length) {
    lines.push('### 🤖 Evals de comportamiento del agente');
    lines.push(`Score: ${(ag.score * 100).toFixed(0)}%`);
    lines.push('');
    for (const r of ag.rubric) {
      const mark = r.ok ? '✅' : '❌';
      lines.push(`- ${mark} [${r.rule}] ${r.message}`);
    }
    lines.push('');
    if (!ag.ok) {
      lines.push('**Acción:** revisar las reglas de AGENTS.md marcadas con ❌ y reintentar el trayecto respetando la rúbrica de calidad.');
      lines.push('');
    }
  }

  const overall = report?.overall;
  if (overall) {
    lines.push('### Resultado general');
    lines.push(overall.ok ? '✅ Todos los checks pasaron.' : '❌ Hay checks fallidos. Revisar antes de commitear.');
    lines.push('');
    lines.push(`> Resumen: ${overall.summary}`);
  }

  return lines.join('\n');
}

function main() {
  const report = loadReport();
  if (!report) {
    console.error(`❌ No se encontró ${REPORT_PATH}. Ejecutar primero: node scripts/evals.mjs`);
    process.exit(2);
  }

  const comment = buildComment(report);

  if (OUT) {
    writeFileSync(OUT, comment);
    console.log(`📄 Comentario de feedback escrito en ${OUT}`);
  } else {
    process.stdout.write(comment);
  }

  const hasFailures = !(report.deterministic?.ok) ||
    (report.agent?.rubric?.some((r) => !r.ok)) ||
    !(report.overall?.ok);
  process.exit(hasFailures ? 1 : 0);
}

main();
