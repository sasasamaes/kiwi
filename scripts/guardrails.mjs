#!/usr/bin/env node
// Copyright (c) 2026 Francisco Javier Campos Diaz. Todos los derechos reservados.
/**
 * Guardrails de pre-commit para la software factory de Kiwi.
 *
 * Bloquea acciones no permitidas antes de un commit:
 *  - Archivos .env reales (no .env.example) con contenido de secretos.
 *  - Patrones de contraseñas / API keys / tokens en texto plano.
 *  - Edición manual de apps/driver/public/sw.js (artefacto de next-pwa).
 *
 * Uso:
 *   node scripts/guardrails.mjs          # escanea archivos staged (git diff --cached)
 *   node scripts/guardrails.mjs --all    # escanea todos los archivos tracked
 *
 * Sale con código 1 si encuentra alguna violación.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const scanAll = args.includes('--all');

function listFiles() {
  const cmd = scanAll ? 'git ls-files -z' : 'git diff --cached --name-only -z';
  const out = execSync(cmd, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

const SECRET_PATTERNS = [
  { name: 'posible contraseña en texto plano', re: /(password|passwd|pwd|secret|api[_-]?key|token|access[_-]?token)\s*[:=]\s*['"][^'"]{4,}['"]/i },
  { name: 'JWT_SECRET hardcodeado', re: /JWT_SECRET\s*[:=]\s*['"][^'"]+/i },
  { name: 'DATABASE_URL con credenciales embebidas', re: /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@(?!localhost|127\.0\.0\.1|0\.0\.0\.0|::1)/i },
  { name: 'AWS secret access key', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'private key PEM', re: /-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/ },
];

const FORBIDDEN_FILES = [
  /^apps\/driver\/public\/sw\.js$/,
];

const violations = [];

function scanFile(relPath) {
  // Reglas de nombre de archivo
  for (const re of FORBIDDEN_FILES) {
    if (re.test(relPath)) {
      violations.push({ file: relPath, rule: 'archivo prohibido', message: `${relPath} es un artefacto regenerado por next-pwa — no editar a mano.` });
    }
  }

  // No escanear .env.example ni archivos binarios
  if (/\.env\.example$/i.test(relPath)) return;
  if (/\.(png|jpg|jpeg|gif|ico|pdf|zip|tar|gz|woff2?|ttf|eot|map|lock)$/i.test(relPath)) return;

  let content;
  try {
    content = readFileSync(relPath, 'utf8');
  } catch {
    return; // binario o no legible
  }

  for (const { name, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(content)) {
      violations.push({ file: relPath, rule: name, message: `Posible secreto detectado: ${name}. Usa variables de entorno o un gestor de secretos.` });
    }
  }
}

function main() {
  console.log('🛡️  Guardrails de pre-commit\n');
  const files = listFiles();
  console.log(`   ${files.length} archivo(s) a escanear${scanAll ? ' (todo el repo)' : ' (staged)'}`);

  for (const file of files) {
    scanFile(file);
  }

  if (violations.length) {
    console.error(`\n❌ ${violations.length} violación(es) de guardrails:\n`);
    for (const v of violations) {
      console.error(`   ${v.file}  [${v.rule}] ${v.message}`);
    }
    console.error('\nCorrige las violaciones antes de commitear.\n');
    process.exit(1);
  }

  console.log('✅ Sin violaciones de guardrails.\n');
}

main();
