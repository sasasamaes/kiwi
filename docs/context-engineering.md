# 🧠 Context Engineering — Kiwi

Separa el **contexto estático** (reglas globales, siempre cargado) del **contexto dinámico** (skills especializadas cargadas bajo demanda según la tarea). Esto evita desperdicio de tokens y sobrecalentamiento del contexto.

---

## Contexto estático (siempre cargado)

**`AGENTS.md`** en la raíz del repositorio.

Contiene:

- Qué es Kiwi y pila tecnológica
- Estructura del repositorio y puertos de desarrollo
- Convenciones de estilo (commits, Prettier, TypeScript, imports)
- Reglas estrictas que la IA no debe romper (10 reglas)
- Comandos clave y cómo pasar CI

Este archivo es la fuente de verdad. El agente lo lee al inicio de cada sesión y no debe necesitar releerlo salvo que cambie.

---

## Contexto dinámico (cargado bajo demanda)

Las **Agent Skills** viven en `.opencode/skills/` (proporcionadas por el harness ECC) y se cargan solo cuando la tarea lo requiere. No cargar todas de entrada.

### Mapa de skills por dominio

| Dominio                     | Cuándo cargar                            | Qué resuelve                                          |
| --------------------------- | ---------------------------------------- | ----------------------------------------------------- |
| Arquitectura / sistema      | Diseñar módulos, decidir capas           | `architect`, `planner`                                |
| Pruebas / TDD               | Escribir tests antes del código          | `tdd-guide`, `python-reviewer`, `typescript-reviewer` |
| Revisión de código          | Después de escribir/modificar            | `code-reviewer`                                       |
| Seguridad                   | Entradas de usuario, endpoints, secretos | `security-reviewer`                                   |
| Build / errores de TS       | Build falló o tipos rotos                | `build-error-resolver`                                |
| E2E / flujos críticos       | Flujos de usuario end-to-end             | `e2e-runner`                                          |
| Limpieza de código muerto   | Mantenimiento, eliminar duplicados       | `refactor-cleaner`                                    |
| Documentación / codemaps    | Actualizar docs, ARCHITECTURE.md         | `doc-updater`                                         |
| Base de datos               | Schema, migraciones, consultas           | `database-reviewer`                                   |
| Bucle de ejecución autónomo | Loops think→act→observe                  | `loop-operator`                                       |
| Harness / configuración     | Fiabilidad, costo, throughput del agente | `harness-optimizer`                                   |

### Regla de carga

- **Por defecto:** solo `AGENTS.md` (estático).
- **Cuando la tarea lo requiera:** cargar la(s) skill(es) del dominio correspondiente.
- **Nunca:** cargar el catálogo completo de skills de entrada.

---

## Flujo de trabajo del agente (modo Orquestador)

1. Leer `AGENTS.md` (estático).
2. Definir la especificación de la tarea (qué, por qué, cómo se verifica).
3. Cargar solo las skills del dominio necesario (dinámico).
4. Ejecutar en sandbox (`scripts/sandbox.mjs`) si implica comandos.
5. Verificar con `scripts/evals.mjs` + `scripts/feedback-loop.mjs`.
6. Si falla, el feedback loop genera la traza para autocorrección (think → act → observe).
7. Commit solo si `scripts/guardrails.mjs` pasa y evals están verdes.
