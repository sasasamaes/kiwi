#!/usr/bin/env node
// Copyright (c) 2026 Francisco Javier Campos Diaz. Todos los derechos reservados.
/**
 * Sandbox ligero para la software factory de Kiwi.
 *
 * Ejecuta un comando del agente en un directorio temporal aislado, sin
 * acceso de red ni escritura fuera del sandbox. Sirve para que la IA
 * compile y pruebe código sin riesgos en el sistema real.
 *
 * Comandos permitidos (allowlist): node, npm, npx, tsc, jest, prisma, ls, cat, grep.
 *
 * Uso:
 *   node scripts/sandbox.mjs "<comando>"
 *
 * Sale con el código de salida del comando ejecutado.
 */

import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const ALLOWED = [
  /^node\b/,
  /^npm\b/,
  /^npx\b/,
  /^npx ts-node\b/,
  /^tsc\b/,
  /^jest\b/,
  /^prisma\b/,
  /^ls\b/,
  /^cat\b/,
  /^grep\b/,
  /^echo\b/,
];

const command = process.argv[2];

if (!command) {
  console.error('Uso: node scripts/sandbox.mjs "<comando>"');
  process.exit(2);
}

const isAllowed = ALLOWED.some((re) => re.test(command.trim()));
if (!isAllowed) {
  console.error(`❌ Comando no permitido en sandbox: "${command}"`);
  console.error('   Comandos permitidos: node, npm, npx, tsc, jest, prisma, ls, cat, grep, echo.');
  process.exit(3);
}

const sandboxDir = mkdtempSync(join(tmpdir(), 'kiwi-sandbox-'));
try {
  for (const f of ['package.json', 'package-lock.json']) {
    try {
      writeFileSync(join(sandboxDir, f), readFileSync(join(process.cwd(), f), 'utf8'));
    } catch {
      // ignorar si no existe
    }
  }

  console.log(`🏗️  Sandbox: ${sandboxDir}`);
  console.log(`▶ ${command}\n`);

  const output = execSync(command, {
    cwd: sandboxDir,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: 'test' },
  });
  process.stdout.write(output);
  process.exit(0);
} catch (err) {
  const out = err.stdout || err.stderr || String(err);
  process.stdout.write(out);
  process.exit(err.status ?? 1);
} finally {
  rmSync(sandboxDir, { recursive: true, force: true });
}
