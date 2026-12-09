---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin), con segunda opinión independiente
revisit-if: la web y el worker en reposo superan 400 MB de RSS en la máquina mínima, o Next.js 16 deja de tener soporte (LTS) sin migración planificada
---
# 0002. TypeScript en Node 26 LTS, Next.js 16 para el servidor y el panel, Preact para el widget

## Contexto
Un solo desarrollador con agentes de IA, que conoce TypeScript, Next.js, React, Postgres, pnpm, Vitest y Oxlint. El Vercel AI SDK y su cliente MCP están decididos en el PRD. El panel es sobre todo formularios y tablas. El widget se carga en webs de terceros, también en móviles con red móvil, así que su peso importa.

## Opciones
* Next.js 16 (App Router) para servidor y panel.
* Hono con una SPA de Vite para el panel.
* Hono con JSX en servidor o HTMX.

## Decisión
- **Lenguaje:** TypeScript en todas las capas.
- **Runtime:** Node.js 26 LTS ("Lithium", 26.14.0 publicada el 2026-11-30; https://nodejs.org/dist/index.json, leído el 2026-12-08).
- **Servidor y panel:** Next.js 16, salida `standalone`, que es la versión principal más reciente y está en LTS activa (https://nextjs.org/support-policy, leído el 2026-12-08; última versión 16.5.1). Es la opción que el dueño ya conoce, y los server components y las server actions ahorran el código de formularios y tablas.
- **Widget:** Preact con Vite, compilado a un único IIFE servido como fichero estático.
- **Acceso a datos:** Drizzle ORM y drizzle-kit para el esquema y las migraciones. Zod para validar.
- **IA:** `ai` 7, `@openrouter/ai-sdk-provider` y `@ai-sdk/mcp` (cliente). `@modelcontextprotocol/sdk` para el servidor MCP del admin.
- **Herramientas de desarrollo:** pnpm, Vitest y Oxlint.

**Gasto en novedad (innovation tokens):** Drizzle, Better Auth ([0006](0006-identidad-better-auth.md)) y pg-boss ([0005](0005-trabajos-pg-boss.md)). Son tres piezas nuevas para el equipo, y cada una sustituye una parte de Supabase que desaparece (cliente y migraciones, Auth, y la ausencia de trabajos en segundo plano).

**Versiones al empezar** (las últimas estables, comprobadas en npm, nodejs.org y postgresql.org el 2026-12-08; se fijan en el lockfile y se vuelven a comprobar al instalar):
- Node.js 26.14.0 LTS; pnpm 12.28.0.
- next 16.5.1, react y react-dom 19.3.1, preact 11.3.0, vite 8.4.2. El JSX de Preact se configura en Vite, sin `@preact/preset-vite` (evita arrastrar Babel).
- **TypeScript 7.0.2** (compilador nativo) para el typecheck. Next 16.3+ usa el `tsc` local. TypeScript 7 aún no ofrece API programática estable (llega en la 7.1, en beta), así que los guardianes usan **`@typescript/typescript6` 6.0.2** como API del compilador, solo en tests. Fuentes: anuncio de TypeScript 7.0 y documentación de TypeScript de Next.js.
- drizzle-orm 0.45.4 y drizzle-kit 0.31.11 (la 1.0 sigue en beta; Better Auth admite `^0.45.2`), postgres 4.2.0, better-auth 1.7.30, pg-boss 12.41.0, ai 7.1.3 (antes 7.1.2; se sube en la etapa 3 para compartir `@ai-sdk/provider-utils` 5.0.90 con `@ai-sdk/mcp`), @openrouter/ai-sdk-provider 3.1.0 (peer `ai ^7`), zod 4.6.7, @fontsource-variable/* 5.3.1.
- vitest 5.1.2, oxlint 1.97.0, happy-dom 21.0.4, @types/node 26.
- Etapa 3: @ai-sdk/mcp 2.0.112 (aprobada el 2026-12-09, P-E3.1).
- Más adelante: @modelcontextprotocol/sdk 1.32.2, unpdf 3.0.0, mammoth 1.13.1.

**Salud de las dependencias** (npm, leído el 2026-12-08): todas activas y sin marcar como obsoletas. Next 16.5.1 (MIT), React 19.3.1, Preact 11.3.0, Vite 8.4.2, drizzle-orm 0.45.4 (0.x: fijar versiones), better-auth 1.7.30, pg-boss 12.41.0, ai 7.1.1, @ai-sdk/mcp 2.0.110, @openrouter/ai-sdk-provider 3.1.0, @modelcontextprotocol/sdk 1.32.2, zod 4.6.7, unpdf 3.0.0 y mammoth 1.13.1 (extracción de PDF y DOCX), postgres 4.2.0. No se han revisado ni los avisos de seguridad ni el OpenSSF Scorecard: queda pendiente para el esqueleto.

**Descartado:** Hono 5 (su versión principal salió el mismo 2026-12-08 y obligaba a montar router, datos y guards a mano); Lucia y Arctic (marcados como obsoletos).

### Consecuencias
* Bien: stack conocido, con un solo lenguaje.
* Mal: hay que tener presentes las convenciones de Next (`proxy.ts`, CSP con nonce, `instrumentation.ts`, copiar `public` y `.next/static` al standalone) y su consumo de memoria. Se mide en el primer incremento.
