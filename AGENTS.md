# AGENTS.md — Petao

Guía operativa, arquitectura y convenciones de código para asistentes de IA y desarrolladores en **Petao**.

> [!NOTE]
> **Configuración local opcional (`AGENTS.local.md`)**: si existe un fichero `AGENTS.local.md` en la raíz del checkout principal (ignorado por Git), es obligatorio leerlo antes de ejecutar operaciones remotas de Git o despliegues, ya que sus reglas locales prevalecen sobre la sección de flujo Git de este documento. En clones o *forks* estándar donde `AGENTS.local.md` no existe, aplica directamente las reglas generales de este fichero.

---

## 1. Visión General

- **Petao** es una aplicación PWA *offline-first* autoalojada dedicada al entrenamiento (fuerza, escalada indoor y rutas cardio/GPS), composición corporal, salud biométrica opcional (`Google Health / webhooks / manual`) y análisis fisiológico (`Motor Analítico 2.0 + Coach IA` con LLM local), acompañada de una app nativa opcional para **Wear OS** (`wear/`).
- **Stack**:
  - **Backend (`src/server/`)**: TypeScript + **Node 22 LTS (ESM)** + **Hono** + **SQLite (`better-sqlite3` en modo WAL + Drizzle ORM)** + `node-cron` + Zod.
  - **Frontend (`src/client/`)**: **React 19 + Vite + Tailwind CSS v4** PWA, TanStack Query, Recharts e internacionalización propia (`ES` / `EN`).
  - **Contratos compartidos (`src/shared/`)**: DTOs, esquemas Zod, taxonomía muscular, fórmulas antropométricas y estado de sesión en vivo.
  - **Reloj (`wear/`)**: Kotlin + Jetpack Compose for Wear OS + Tiles + Ongoing Activity (`app.petao.wear`).
- **Mapa del sistema (arquitectura e impacto de cambios)**: consultar siempre [`docs/CONTEXT.md`](docs/CONTEXT.md) antes de modificar dominios, esquema SQLite, jobs o integraciones externas. Mantenerlo actualizado cuando se añadan módulos, rutas o tablas.
- **Documentación de comportamiento interno**: cuando un cambio altere umbrales, fórmulas, reglas de decisión, filtros o qué datos ve el Coach IA en sus herramientas/prompts, actualizar en la misma PR las secciones afectadas de [`docs/COMO_FUNCIONA_PETAO.md`](docs/COMO_FUNCIONA_PETAO.md) (manteniendo lenguaje natural y ejemplos claros para el usuario).

---

## 2. Comandos de Verificación y Compilación

Ejecutar siempre antes de dar por cerrada cualquier tarea:

```bash
npm run typecheck   # comprobación estricta de tipos TypeScript (cliente + servidor)
npm test            # suite completa de tests unitarios e integración (Vitest)
npm run build       # build de producción (cliente Vite + servidor TypeScript)
```

Comandos adicionales según el área modificada:

```bash
npm run test:e2e        # suite E2E Playwright en móvil 360×800 sobre build real dist/
npm run sim:time-machine # simulación longitudinal fisiológica Monte Carlo
npm run i18n:export     # exporta claves ES/EN a CSV para revisión
npm run i18n:import     # importa traducciones desde CSV
npm run coach:bench     # benchmark del Coach IA contra un servidor OpenAI /v1 local
```

*(Si se modifica `wear/` y hay JDK 17 + Android SDK disponibles localmente: `cd wear && ./gradlew testDebugUnitTest`.)*

---

## 3. Flujo de Trabajo Git, Releases e Higiene del Repositorio

- **Ramas por tarea**: trabajar en ramas descriptivas (`feat/<slug>`, `fix/<slug>`, `refactor/<slug>`, `docs/<slug>`) o *worktrees* aislados en lugar de commitear a ciegas sobre `main` sin pasar antes `typecheck`, `test` y `build`.
- **Commits atómicos**: usar *Conventional Commits* claros y concisos.
- **Higiene Git**: no versionar nunca secretos ni artefactos locales (`.env`, `.env.*`, `AGENTS.local.md`, `docker-compose.override.yml`, bases de datos SQLite `*.db*`, `data/`, `dist/`, `node_modules/`, `wear/local.properties`, `*.apk`, `*.aab`, `*.jks`, `*.keystore`).

### Formato obligatorio de notas de versión (GitHub Releases)

Toda nota de versión publicada en GitHub Releases debe estructurarse siempre en **dos niveles** (primero impacto real para el usuario, después ingeniería interna):

1. **Bloque principal para cualquier usuario (`## Qué cambia para ti en Petao vX.Y.Z`)**:
   - Siempre al inicio, agrupado por áreas de uso real (p. ej. *Entrenamiento, rutinas y reloj (Wear OS)*, *Coach IA e informes diarios*, *Cuerpo y salud*).
   - Escrito en **lenguaje claro y cotidiano**, centrándose en qué cambia, qué problema corrige o cómo mejora la experiencia al usar la aplicación.
   - **Sin jerga interna**: no incluir en este bloque nombres de ficheros, funciones, tablas, esquemas (`*Schema`), identificadores internos ni siglas estadísticas/técnicas (`SSE`, `WAL`, `FDR`, `AR(1)`, `CSP`, etc.). Los cambios puramente internos (refactors, tests o CI) no se listan aquí.
2. **Bloque técnico plegable al final (`<details>`)**:
   - Separado con `---` y envuelto en un desplegable `<details><summary><strong>Detalles técnicos, arquitectura y CI (para desarrolladores y self-hosters)</strong></summary> ... </details>`.
   - Reúne el detalle técnico riguroso: algoritmos y modelos estadísticos, contratos TypeScript/Kotlin, migraciones SQLite, rendimiento/bundling, nuevas suites de tests y cambios en Docker o CI/CD.

---

## 4. Contrato de Contenedor Docker

- **Imagen multietapa**: `Dockerfile` sobre `node:22-bookworm-slim`, compatible tanto con `linux/amd64` (mini-PC, NAS, VPS) como con `linux/arm64` (Raspberry Pi, Apple Silicon).
- **Exposición segura por defecto**: `docker-compose.yml` publica en loopback (`127.0.0.1:4010:4010`), con `mem_limit: 512m` y persistencia en bind mount relativo (`./data:/app/data`), pensado para exponerse mediante **Tailscale Serve** (`tailscale serve --bg 4010`) o un reverse proxy HTTPS (Caddy, Nginx, Cloudflare Tunnel).
- **Healthcheck**: `GET /api/health` devuelve `{ status: "ok", app: "petao" }` y es verificado por el `HEALTHCHECK` del contenedor.

---

## 5. Convenciones de Código, Dominio e Internacionalización

- **Migraciones SQLite manuales e idempotentes**: **prohibido** usar `drizzle-kit push` o `drizzle-kit migrate` en tiempo de ejecución. Todo cambio en `src/server/db/schema.ts` exige una migración SQL manual e idempotente (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS` o comprobación con `PRAGMA table_info`) en `src/server/db/migrate.ts`, preservando intactos los datos existentes en `petao.db`.
- **Zona horaria y fechas (`date_iso`)**: nunca usar `new Date().toISOString().slice(0, 10)` en UTC crudo; utilizar siempre los helpers de `src/server/utils/time.ts` respetando `config.timeZone` (`TZ`, por defecto `Europe/Madrid`) para cortes de día, ventanas de sueño y sesiones.
- **Internacionalización (`ES` / `EN`)**: toda cadena nueva visible en la interfaz de React debe registrarse tanto en `src/client/i18n/locales/es.json` como en `src/client/i18n/locales/en.json` (y en `glossary.{es,en}.json` si añade términos técnicos). `tests/i18n-parity.test.ts` falla si ambos idiomas pierden paridad 1:1 de claves.
- **UI / PWA**: mantener el tema grafito oscuro con el color acento de cada módulo definido en [`docs/CONTEXT.md`](docs/CONTEXT.md) (`emerald`, `orange`, `teal`, `cyan`, `sky`, `violet`, `zinc`) y diseño *mobile-first* operable con una mano durante el entrenamiento. Notar que funciones web como *Service Worker offline*, instalación PWA y *Screen Wake Lock* requieren contexto seguro (`https://` o `localhost`).
- **Coach IA / LLM local**: las integraciones con LLM (`/v1` compatible con OpenAI / LM Studio) son opcionales. Si el endpoint no está configurado o no responde, devolver error controlado sin inventar textos heurísticos silenciosos que simulen ser del modelo.
- **Modularidad**: evitar ficheros por encima de **~800 líneas** (dividir en submódulos cohesivos antes de seguir creciendo) y reutilizar helpers puros de `src/shared/` (`src/shared/math.ts`, etc.).

---

## 6. Guía para Forks: Cómo Añadir o Adaptar Deportes con un Agente de IA

En Petao las actividades deportivas siguen **dos patrones arquitectónicos distintos**. Antes de implementar un deporte nuevo en un *fork*, identifica en cuál encaja:

1. **Deportes de resistencia, cardio o GPS** *(p. ej. natación, ciclismo indoor/outdoor, remo, trail running, esquí de fondo)*:
   - Se almacenan directamente sobre `fitness_workouts` + telemetría opcional en `fitness_workout_telemetry` (importables por GPX/TCX, sincronización wearable, webhook o registro manual).
   - **Puntos a tocar**: ampliar `CardioActivitySubtype` en `src/shared/types/fitness.ts`, el clasificador de actividades en `src/server/services/fitness/cardio-overview.ts` y `src/server/utils/workout-filter.ts`, las etiquetas de dominio en `src/client/i18n/domain-labels.ts` + `locales/{es,en}.json`, y los tests en `tests/cardio-routes-and-coach.test.ts`.
2. **Deportes con registro interactivo en vivo bloque a bloque** *(p. ej. partidos/sets de pádel o tenis, asaltos de boxeo/artes marciales, WODs/EMOM de CrossFit — análogos a Fuerza con `fitness_workout_sets` o Escalada con `fitness_climbing_routes`)*:
   - **Esquema y persistencia**: definir la tabla hija vinculada a `fitness_workouts.id` (`ON DELETE CASCADE`) en `src/server/db/schema.ts` + migración idempotente en `src/server/db/migrate.ts` + lectura/escritura transaccional en `src/server/services/fitness/`.
   - **Contratos y estado en vivo**: ampliar `WorkoutActivityKind`, ` schemas.ts` y el borrador persistente (`src/shared/live-workout.ts` + `src/client/lib/active-workout-store.ts` + cola offline `offline-workout-queue.ts`).
   - **Interfaz**: añadir lanzador en `SessionsPage.tsx` / `useWorkoutLauncher.ts` y su panel activo dedicado en `src/client/components/fitness/sessions/`, manteniendo paridad en `es.json` y `en.json`.
   - **Analítica y Coach IA (opcional)**: exponer carga/resumen en `src/server/services/analytics/` y una herramienta de inspección en `src/server/services/health-coach/tools.ts` para que el Coach IA pueda consultar sesiones del nuevo deporte con datos verificables.
