# 🎹 Modo Orquestador — Kiwi

Del "Conductor" (supervisar código línea por línea en el editor) al "Orquestador" (definir especificaciones, descomponer tareas, evaluar resultados y diseñar sistemas de control).

El humano deja de revisar cada línea y pasa a operar en modo Orquestador. Los agentes ejecutan; el humano define el qué, el cómo se verifica y los límites operativos.

---

## 1. Especificación de tarea (template)

Antes de pedirle algo a un agente, definir una especificación breve:

```
## Tarea: <título>
### Objetivo
<Qué se quiere lograr, en una frase.>

### Alcance (qué toca)
- Archivos / paquetes afectados: <lista>
- Qué NO toca: <lista>

### Criterios de aceptación (verificación)
- [ ] Los tests deterministas pasan (`npm test` en api/)
- [ ] Los evals pasan (`node scripts/evals.mjs`, score ≥ 80%)
- [ ] Los guardrails pasan (`node scripts/guardrails.mjs`)
- [ ] `npm run lint` y `npm run type-check` limpios
- [ ] No se rompe el contrato de `packages/ui` (si se toca, mencionar las 3 apps)

### Dominio / skills necesarias
- <skill 1>, <skill 2> (cargar solo estas bajo demanda)

### Límites operativos
- No commitear `.env` ni secretos.
- Un solo schema Prisma (`api/prisma/schema.prisma`).
- No editar `apps/driver/public/sw.js`.
- Nada de hosts muertos (Railway, Supabase, neon.tech).
```

---

## 2. Descomposición de tareas complejas

Una tarea compleja se divide en unidades que un agente pueda completar en una sesión:

```
1. Escribir tests primero (TDD, RED).
2. Implementar lo mínimo para pasar (GREEN).
3. Ejecutar evals + guardrails + lint + type-check.
4. Refactorizar (IMPROVER) manteniendo cobertura ≥ 80%.
5. Commit con conventional commit.
```

Cada unidad tiene su propia especificación y criterios de aceptación. El orquestador revisa el resultado final de cada unidad, no el código línea por línea.

---

## 3. Evaluación de resultados finales

El orquestador evalúa, no ejecuta:

| Qué evalúa                | Cómo                                                   |
| ------------------------- | ------------------------------------------------------ |
| Código determinista       | `npm test` (53 tests de la API) + `scripts/evals.mjs`  |
| Comportamiento del agente | Evals de comportamiento (rúbrica R1–R5, score ≥ 80%)   |
| Seguridad                 | `scripts/guardrails.mjs` (sin secretos en texto plano) |
| Calidad                   | `npm run lint` + `npm run type-check`                  |
| CI                        | Los 4 jobs de `.github/workflows/ci.yml` verdes        |

Si algo falla, el feedback loop (`scripts/feedback-loop.mjs`) genera la traza para que el agente se autocorrija (think → act → observe).

---

## 4. Sistemas de control y límites operativos

- **AGENTS.md**: contexto estático, reglas estrictas, actualizado tras cada error repetitivo.
- **Guardrails** (`.husky/pre-commit` + `scripts/guardrails.mjs`: bloquean secretos, `.env`, `sw.js` manual.
- **Sandbox** (`scripts/sandbox.mjs`): ejecución aislada de comandos del agente.
- **Evals** (`scripts/evals.mjs`): tests deterministas + evals de comportamiento del agente.
- **Feedback loop** (`scripts/feedback-loop.mjs`): traza de fallos para autocorrección.
- **CI** (`.github/workflows/ci.yml`): hygiene, bundle safety, security, test, mobile, migrations, e2e.
- **Context engineering** (`docs/context-engineering.md`): estático vs dinámico, skills bajo demanda.

---

## 5. Checklist del Orquestador (antes de considerar una tarea hecha)

- [ ] Especificación de tarea escrita (objetivo, alcance, criterios de aceptación).
- [ ] Skills del dominio cargadas solo las necesarias.
- [ ] Pruebas deterministas pasan.
- [ ] Evals de comportamiento pasan (score ≥ 80%).
- [ ] Guardrails pasan (sin secretos, sin archivos prohibidos).
- [ ] Lint y type-check limpios.
- [ ] Commit con conventional commit, sin `.env` ni secretos.
- [ ] Si tocó `packages/ui`, mencionó las 3 apps afectadas en el PR.
