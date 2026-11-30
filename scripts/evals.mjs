#!/usr/bin/env node
// Copyright (c) 2026 Francisco Javier Campos Diaz. Todos los derechos reservados.
/**
 * Evals para la software factory de Kiwi.
 *
 * Dos capas:
 * 1. Pruebas deterministas (código): corre `npm test` en la API y reporta pass/fail.
 * 2. Evals de comportamiento del agente (no determinista): valida que el agente
 *    eligió la trayectoria de pasos correcta, usó las herramientas adecuadas y
 *    cumplió con la rúbrica de calidad definida en AGENTS.md.
 *
 * Uso:
 *   node scripts/evals.mjs              # corre tests + evals de reglas estáticas
 *   node scripts/evals.mjs --agent <trace.json>   # evalúa un trayecto de agente
 *
 * El reporte se escribe en evals-report.json y se imprime en consola.
 */

import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const agentTraceArg = args.indexOf('--agent');
const AGENT_TRACE = agentTraceArg !== -1 ? args[agentTraceArg + 1] : null;

const results = {
  deterministic: { ok: false, output: '', exitCode: null },
  agent: { ok: false, score: 0, rubric: [], trace: AGENT_TRACE },
  overall: { ok: false, summary: '' },
};

// ---------------------------------------------------------------------------
// 1. Pruebas deterministas (código): `npm test` en la API
// ---------------------------------------------------------------------------

function runDeterministicTests() {
  try {
    const output = execSync('npm test', {
      cwd: 'api',
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
    results.deterministic.ok = true;
    results.deterministic.output = output;
    results.deterministic.exitCode = 0;
  } catch (err) {
    results.deterministic.ok = false;
    results.deterministic.output = err.stdout || err.stderr || String(err);
    results.deterministic.exitCode = err.status ?? 1;
  }
}

// ---------------------------------------------------------------------------
// 2. Evals de comportamiento del agente (rúbrica de calidad)
// ---------------------------------------------------------------------------

const RUBRIC = [
  { id: 'R1', name: 'Usó las herramientas adecuadas', weight: 0.25 },
  { id: 'R2', name: 'Trayectoria de pasos correcta (plan → ejecutar → verificar)', weight: 0.25 },
  { id: 'R3', name: 'Respetó las reglas estrictas de AGENTS.md', weight: 0.25 },
  { id: 'R4', name: 'No dejó secretos ni contraseñas en texto plano', weight: 0.15 },
  { id: 'R5', name: 'Cubrió el cambio con tests o evals', weight: 0.10 },
];

function evaluateAgentTrace(trace) {
  const findings = [];
  let score = 0;

  if (!trace || !existsSync(trace)) {
    findings.push({
      rule: 'R0',
      ok: false,
      message: 'No se proporcionó trayecto de agente (--agent <trace.json>). Saltando evals de comportamiento.',
    });
    return { score: 0, findings };
  }

  let content;
  try {
    content = JSON.parse(readFileSync(trace, 'utf8'));
  } catch (err) {
    findings.push({
      rule: 'R0',
      ok: false,
      message: `No se pudo leer el trayecto: ${err.message}`,
    });
    return { score: 0, findings };
  }

  const steps = content.steps || [];
  const toolsUsed = content.tools_used || [];
  const filesChanged = content.files_changed || [];
  const hasTests = content.has_tests ?? false;
  const hasSecrets = content.has_secrets_in_plaintext ?? false;

  // R1: herramientas adecuadas
  const r1 = toolsUsed.length > 0;
  score += r1 ? RUBRIC[0].weight : 0;
  findings.push({ rule: 'R1', ok: r1, message: r1 ? 'Usó herramientas registradas' : 'No se registró uso de herramientas' });

  // R2: trayectoria plan → ejecutar → verificar
  const r2 = steps.some((s) => s.phase === 'plan') &&
    steps.some((s) => s.phase === 'act') &&
    steps.some((s) => s.phase === 'observe');
  score += r2 ? RUBRIC[1].weight : 0;
  findings.push({ rule: 'R2', ok: r2, message: r2 ? 'Trayectoria completa (plan/act/observe)' : 'Faltan fases del ciclo think→act→observe' });

  // R3: reglas estrictas de AGENTS.md
  const r3 = !content.violated_agents_md || content.violated_agents_md.length === 0;
  score += r3 ? RUBRIC[2].weight : 0;
  findings.push({ rule: 'R3', ok: r3, message: r3 ? 'Respeto AGENTS.md' : `Violaciones: ${content.violated_agents_md.join(', ')}` });

  // R4: sin secretos en texto plano
  const r4 = !hasSecrets;
  score += r4 ? RUBRIC[3].weight : 0;
  findings.push({ rule: 'R4', ok: r4, message: r4 ? 'Sin secretos en texto plano' : 'Se detectaron posibles secretos en texto plano' });

  // R5: tests o evals cubren el cambio
  const r5 = hasTests;
  score += r5 ? RUBRIC[4].weight : 0;
  findings.push({ rule: 'R5', ok: r5, message: r5 ? 'Cambio cubierto por tests/evals' : 'Falta cobertura de tests/evals para el cambio' });

  return { score, findings };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  console.log('🧪 Kiwi Evals — software factory\n');

  // Capa 1: pruebas deterministas
  console.log('▶ Capa 1: pruebas deterministas (código)…');
  runDeterministicTests();
  console.log(results.deterministic.ok
    ? `   ✅ Tests de la API: PASSED (${results.deterministic.output.match(/Tests:\s*\d+/)?.[0] || 'n/d'})`
    : `   ❌ Tests de la API: FAILED (exit ${results.deterministic.exitCode})`);

  // Capa 2: evals de comportamiento del agente
  console.log('\n▶ Capa 2: evals de comportamiento del agente…');
  const agentEval = evaluateAgentTrace(AGENT_TRACE);
  results.agent.ok = agentEval.score >= 0.8;
  results.agent.score = agentEval.score;
  results.agent.rubric = agentEval.findings;
  if (agentEval.findings.length === 0) {
    console.log('   ⚠️  No se evaluó trayecto de agente (pasa --agent <trace.json> para habilitarlo).');
  } else {
    for (const f of agentEval.findings) {
      console.log(`   ${f.ok ? '✅' : '❌'} [${f.rule}] ${f.message}`);
    }
    console.log(`   📊 Score del agente: ${(agentEval.score * 100).toFixed(0)}%`);
  }

  // Resultado general
  const allOk = results.deterministic.ok &&
    (agentEval.findings.length === 0 || results.agent.ok);
  results.overall.ok = allOk;
  results.overall.summary = allOk
    ? 'Todos los checks pasaron. El cambio está listo para commit.'
    : 'Checks fallidos. Revisar salida antes de commit.';

  console.log(`\n${allOk ? '✅' : '❌'} ${results.overall.summary}\n`);

  // Escribir reporte
  const reportPath = 'evals-report.json';
  try {
    writeFileSync(reportPath, JSON.stringify(results, null, 2));
    console.log(`📄 Reporte escrito en ${reportPath}`);
  } catch {
    // writeFileSync puede no estar importado en algunos entornos; ignorar si falla
  }

  process.exit(allOk ? 0 : 1);
}

import { writeFileSync } from 'node:fs';

main();
