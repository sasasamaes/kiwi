# 🥝 Kiwi — AGENTS.md (contexto estático para la IA)

Este archivo es la fuente de verdad para cualquier agente de IA que trabaje en este repositorio. Define arquitectura, pila, convenciones, límites operativos y reglas estrictas que no debe romper.

Actualízalo cada vez que el agente cometa un error repetitivo para evitar que vuelva a ocurrir.

---

## 1. Qué es Kiwi

Plataforma de repartos que conecta comercios locales con repartidores. Pedidos desde menú QR, pagos múltiples y operación offline-first para repartidores. Para la visión de sistema ver `ARCHITECTURE.md`; para setup local y comandos ver `CONTRIBUTING.md`.

---

## 2. Pila tecnológica

- **Monorepo:** npm workspaces + Turborepo
- **Node.js ≥ 20**, npm 10 (packageManager fijado en `package.json` — no usar yarn/pnpm)
- **Frontends:** 3 apps Next.js (App Router) — `apps/web` (dashboard comerciantes, puerto 3000), `apps/client` (menú QR clientes, puerto 3002), `apps/driver` (PWA repartidor offline-first, puerto 3001)
- **Backend:** `api/` NestJS + Prisma + PostgreSQL (dev en puerto 4000)
- **Paquetes compartidos:** `packages/ui`, `packages/i18n`, `packages/types`, `packages/config`, `packages/eslint-plugin-kiwi`, `packages/mobile-core`, `packages/mobile-ui`
- **Base de datos:** PostgreSQL 14+, schema único en `api/prisma/schema.prisma`
- **Producción:** API en Render, frontends en Vercel

---

## 3. Estructura del repositorio

```
kiwi/
├── apps/          web, client, driver (+ variantes mobile)
├── api/           Backend NestJS + Prisma
├── packages/      ui, i18n, types, config, eslint-plugin-kiwi, mobile-core, mobile-ui
├── scripts/       check-*, deploy-*, e2e-prod-flow.mjs
├── .github/       CI workflows + setup-deps action
├── CONTRIBUTING.md
├── ARCHITECTURE.md
└── AGENTS.md      ← este archivo
```

---

## 4. Puertos de desarrollo

| Servicio                     | Puerto                             |
| ---------------------------- | ---------------------------------- |
| apps/web (dashboard)         | 3000                               |
| apps/driver (repartidor PWA) | 3001                               |
| apps/client (menú QR)        | 3002                               |
| api (NestJS)                 | 4000 (evita colisión con apps/web) |

---

## 5. Convenciones de estilo

- **Commits:** conventional commits en inglés (`feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`, `perf:`, `ci:`). Sujeto corto en inglés.
- **Formato:** Prettier (husky + lint-staged lo aplica en pre-commit). No pelear con el formato.
- **TypeScript:** `npm run type-check` antes de pushear.
- **Lint:** `npm run lint` antes de pushear (no corre durante `next build`).
- **Imports:** declarar en el `package.json` de cada paquete todo lo que importa (no confiar en el hoisting de npm — rompe builds en Vercel).
- **Variables de entorno cliente:** solo `process.env.NEXT_PUBLIC_*` y `process.env.NODE_ENV`, acceso plano (sin optional chaining `process.env?.X`). Nunca `process.env` de variables no públicas en código cliente.

---

## 6. Reglas estrictas que la IA no debe romper

1. **No commitear `.env`, llaves ni secretos.** Los ejemplos van en `*.env.example`.
2. **Un único schema Prisma:** `api/prisma/schema.prisma`. Nunca crear copias del schema en otros paquetes.
3. **No editar `apps/driver/public/sw.js`** — es un artefacto regenerado por next-pwa.
4. **Nada de hosts muertos** (Railway, Supabase, neon.tech, kiwi.app como dominio) en código, docs o `.env.example`. CI lo bloquea (`check:dead-hosts`).
5. **No usar `process.env?.X` en código cliente** — CI lo bloquea (`check:client-bundle`). Usar `process.env.NEXT_PUBLIC_*` plano.
6. **No usar `useSearchParams()` sin un límite `<Suspense>`** en Next App Router.
7. **Nada de `process`/`import.meta.env` crudo en bundles de cliente.**
8. **Un PR = un cambio lógico.** Si tocas `packages/ui`, menciona qué apps se ven afectadas (las tres lo consumen).
9. **Validar toda entrada de usuario en los límites del sistema.** Sanitización de inputs, rate limiting, security headers (ver módulo `security` de la API).
10. **El gateway de sockets es null-safe** — puede invocarse desde flujos REST sin clientes conectados. No agregar suposiciones de conexión.

---

## 7. Comandos clave (desde la raíz)

```bash
npm install              # dependencias del monorepo
npm run dev              # todas las apps vía turbo
npm run dev:api          # solo API
npm run build            # todo el monorepo
npm run lint             # eslint en todos los paquetes
npm run type-check       # tsc --noEmit en todos
npm run test             # cd api && npm test (53 tests de la API)
npm run check:dead-hosts
npm run check:client-bundle
npm run check:prisma-schema
# Para pasar CI a la primera:
npm run lint && npm run type-check && npm run check:dead-hosts \
  && npm run check:client-bundle:build && cd api && npm test
```

---

## 8. Actualización de este archivo

Cuando el agente cometa un error repetitivo, agrega una entrada aquí con la regla que lo evite:

```
## Regla aprendida <YYYY-MM-DD>
<Descripción del error y por qué ocurre>. Evitar: <qué no hacer>. Hacer: <qué hacer sí>.
```

Mantén este archivo corto. Si cambia la arquitectura, actualízalo aquí antes que en ningún otro sitio.
