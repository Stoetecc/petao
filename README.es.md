# Petao

[![CI](https://github.com/Stoetecc/petao/actions/workflows/ci.yml/badge.svg)](https://github.com/Stoetecc/petao/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Stoetecc/petao?color=10b981)](https://github.com/Stoetecc/petao/releases/latest)
[![Licencia: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node 22](https://img.shields.io/badge/Node.js-22_LTS-339933?logo=node.js&logoColor=white)](Dockerfile)
[![Docker](https://img.shields.io/badge/Docker-amd64_%7C_arm64-2496ED?logo=docker&logoColor=white)](docker-compose.yml)

PWA *offline-first* autoalojada (con app nativa opcional para **Wear OS**) dedicada al registro de **fuerza**, **escalada indoor** y **cardio/rutas GPS**, composición corporal, telemetría biométrica de salud y **Coach fisiológico con LLM local**.

> **Idiomas:** Interfaz completa en **español e inglés (`ES` / `EN`)** con formato regional independiente de fecha y hora. · [Read in English](README.md) · [Guía de usuario completa](docs/GUIA_USUARIO.md) · [Changelog](CHANGELOG.md)

> **Caso de estudio de Ingeniería de IA y Agentes:** Petao es un sistema de producción de **~182.000 líneas de código** (TypeScript, PWA React 19, SQLite WAL, app nativa Wear OS en Kotlin y **Coach fisiológico agéntico con 12 herramientas sobre LLM local**) diseñado, especificado, verificado y desplegado por una sola persona (**Stoetecc**) **al 100 % mediante agentes de IA orquestados** (`254` PRs en `main` hasta `#319` en 23 días, cero código fuente escrito a mano).
> - **[Caso de estudio (EN): Cómo se construyó Petao con agentes de IA](docs/BUILDING_WITH_AGENTS.md)** — flujo dual de worktrees/PRs, ingeniería de contexto (`AGENTS.md` / `CONTEXT.md`) y 5 modos reales de fallo cerrados con *gates* deterministas en CI.
> - **[Evaluaciones LLM y Benchmarks Monte Carlo (EN)](docs/EVALS_AND_BENCHMARKS.md)** — benchmarks sin datos personales sobre GPU local de `12 GB VRAM` (`129/129` en `numberCheck`, traza real de reparación quirúrgica, ablación `digest` vs `full` y calibración FDR `0/30`).

![Petao — Panel de Entrenar](docs/guia/02-entrenar-desktop.png)

| Rutas y Telemetría GPS (`/routes`) | Readiness Biométrico (`/health`) | Coach IA Local (`/coach`) |
|---|---|---|
| ![Rutas y Cardio](docs/guia/06-rutas-cardio.png) | ![Salud y Recuperación](docs/guia/08-salud.png) | ![Coach IA](docs/guia/09-coach.png) |

---

## Módulos Principales

1. **Entrenar (`/` — `emerald`)**:
   - Sesión activa en vivo de **fuerza** (`series × reps × kg × RIR`, etiquetas de calentamiento/dropset/fallo, modos de carga asistida/corporal/personalizada y temporizador de descanso con *Screen Wake Lock*) y **escalada indoor** (escala por colores + grados franceses/Fontainebleau + plan pre-entreno de bloques).
   - Cola offline persistente, marcas previas por ejercicio y equipamiento, detección automática de PRs (`e1RM`), sincronización opcional en borrador privado a **Hevy**, banda sonora de sesión y debrief post-entreno con IA.
2. **Planificación y Estudio de Rutinas (`/routines` — `orange`)**:
   - Secuencias fijas o cíclicas de rutinas, biblioteca curada de ~67 ejercicios sobre **14 grupos musculares y 31 subgrupos anatómicos**, auditoría de cobertura MEV/MAV, detección de antagonistas de escalada y parches en un clic (procedurales o con Arquitecto IA).
3. **Rutas y Cardio (`/routes` — `teal`, opcional)**:
   - Mapas GPS interactivos (CARTO + radar offline), importación/exportación GPX y TCX, parciales por kilómetro, zonas de FC, deriva cardíaca, *Best Efforts* `O(N)` (`400m` a Media Maratón) y tendencia de eficiencia aeróbica (`m/latido`).
4. **Cuerpo y Composición (`/body` — `cyan`)**:
   - Peso (con detector descartable de meseta EMA ≥ 14 días), % grasa, masa muscular, perímetros con recordatorios `ntfy` configurables, FFMI, masa magra, TMB y ratios de fuerza relativa.
5. **Salud y Wearables (`/health` — `sky`, opcional — desactivado por defecto)**:
   - Compatible con **Google Health API v4** (OAuth 2.0 + sync horario/al despertar), **Webhook directo** (`POST /api/webhooks/health`) o registro manual para pasos, fases de sueño, SpO₂, frecuencia respiratoria, desviación térmica nocturna, FC en reposo y HRV, además de micro check-ins diarios (energía, estrés, etiquetas propias y molestias articulares/musculares).
6. **Motor Analítico 2.0 y Coach IA (`/coach` — `violet`, opcional — desactivado por defecto)**:
   - **Rigor estadístico**: readiness autonómico unificado (mediana 30d ± MAD), ACWR desacoplado, correlaciones ajustadas por autocorrelación AR(1), tests de permutación/Mann-Whitney, control FDR Benjamini-Hochberg, bootstrap y tendencias Theil-Sen.
   - **Agente LLM local**: cliente `/v1` compatible con OpenAI (diseñado para **LM Studio** en red local + embeddings Nomic), bucle investigador con herramientas, verificación numérica determinista (`numberCheck`) con reparación quirúrgica, validación *walk-forward* de hipótesis (*Playbook*), chat SSE y avisos `ntfy` matinales/nocturnos.
7. **Petao Wrapped Anual (`/wrapped/:year`)**:
   - Resumen interactivo tipo *Stories*, carta RPG y póster descargable con tus récords, volumen, rutas GPS, biometría y música del año.
8. **App Wear OS (`wear/`) y API Externa (`/api/v1/*`)**:
   - App nativa en Kotlin + Jetpack Compose (`app.petao.wear`) con vinculación por PIN de 6 dígitos, sincronización bidireccional en vivo (merge por `uid`), Tile de acceso rápido y notificación persistente de descanso, apoyada sobre la API autenticada `/api/v1/*`.

---

## Arquitectura

```mermaid
flowchart LR
  PWA["PWA React 19 (Vite + Tailwind v4)"] <-->|"HTTP / SSE + Offline SWR"| API["Servidor Hono (:4010)"]
  Wear["App Wear OS (Kotlin / Compose)"] <-->|"Live Sync /api/v1"| API
  API <-->|"Drizzle ORM + better-sqlite3"| DB[("SQLite WAL (petao.db)")]
  Cron["Planificador node-cron"] -->|"Horario / Despertar / Backup 04:00"| API
  API <-->|"OAuth 2.0 / Webhook / GPX"| GHealth["Google Health / Wearables"]
  API <-->|"OpenAI /v1 + Embeddings"| LLM["LLM Local (LM Studio en LAN)"]
  API -->|"Push JSON"| Ntfy["Servidor ntfy"]
```

### Decisiones Técnicas Destacadas
- **Contenedor único sin dependencias cloud**: Node.js 22 LTS + Hono + `better-sqlite3` (WAL) sirviendo API REST/SSE y SPA React 19 en el puerto `4010` con límite de `512 MB` de RAM (`linux/amd64` y `linux/arm64`).
- **Migraciones SQLite manuales e idempotentes**: nunca se ejecuta `drizzle-kit push` en producción; cada cambio de esquema lleva SQL idempotente (`IF NOT EXISTS` / `PRAGMA table_info`) en [`src/server/db/migrate.ts`](src/server/db/migrate.ts), junto con backups diarios en caliente mediante `sqlite.backup()`.
- **Cortes de día conscientes de zona horaria**: sueño, check-ins y entrenamientos respetan siempre `TZ` (`Europe/Madrid` por defecto) vía [`src/server/utils/time.ts`](src/server/utils/time.ts), sin cortes UTC crudos.
- **Fiabilidad Offline-First en gimnasio**: manifiesto de precache generado desde Vite, caché *Stale-While-Revalidate* en [`public/sw.js`](public/sw.js) y cola persistente atómica de sesiones sin cobertura ([`src/client/lib/offline-workout-queue.ts`](src/client/lib/offline-workout-queue.ts)).
- **Banco de pruebas del Coach**: `npm run coach:bench` evalúa estrategias de coaching sobre rangos históricos midiendo exactitud numérica, latencia y consumo de tokens.

---

## Ingeniería de IA y Pipeline de Verificación

En lugar de volcar JSON crudo a un LLM en la nube y fiarse de su aritmética, Petao ejecuta un **pipeline agéntico verificado** ajustado a hardware doméstico de **12 GB de VRAM**:

```mermaid
flowchart LR
  DB["SQLite WAL<br/>(Mapa 90 días)"] --> Inv["1. Bucle Investigador<br/>(12 herramientas tipadas)"]
  Inv --> San["2. Sanitizador<br/>(limpia &lt;think&gt; y JSON)"]
  San --> Synth["3. Síntesis Estructurada<br/>(JSON Schema)"]
  Synth --> Ver["4. Verificador Determinista<br/>(numberCheck + evidenceRefs<br/>+ detector 5-gramas)"]
  Ver -->|"ok"| Out["Informe Verificado<br/>(SSE + Caché)"]
  Ver -->|"fallos"| Rep["5. Reparación Quirúrgica<br/>(feedback focalizado)"]
  Rep --> Ver
```

| Métrica de Evaluación (Arnés sintético sin datos personales) | Resultado | Referencia |
|---|---:|---|
| **Exactitud numérica `numberCheck`** (`gemma-4-12b-qat`, 4 arquetipos / 6 runs totales) | **83/83** (**129/129** total, `100 %`) | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Fidelidad de citas** (`verifiedRefs` / inválidas en salida final) | **35 / 0** (51 / 0 total) | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Ablación de contexto** (`digest` + herramientas vs `full`, caso `2026-09-11`) | **-25,5 % latencia**, **+67 % citas** | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Calibración Monte Carlo nula** (`MC1` tags / `MC2` días con meseta por agua) | **0/30** (`0,0 %`) / **0/1.725 días** (`0,0 %`) | [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md) |
| **Gates CI y contratos cruzados** (Vitest · Kotlin · vectores · AST i18n) | **681** TS · **18** KT · **35** vectores · **2.457** claves | [`docs/BUILDING_WITH_AGENTS.md`](docs/BUILDING_WITH_AGENTS.md) |

> Las limitaciones abiertas detectadas por el mismo arnés (incluyendo `MC3_volume_curve_flat_fpr` en `2/20` y el límite de VRAM de modelos MoE en `12 GB`) están documentadas con total transparencia en [`docs/EVALS_AND_BENCHMARKS.md`](docs/EVALS_AND_BENCHMARKS.md).

---

## Instalación y Autoalojamiento (Self-Hosting)

### Opción 1: Docker Compose (recomendada)

```bash
cp .env.example .env
# Opcional: editar .env (ajustar TZ, PETAO_USERNAME o dejar PETAO_PASSWORD vacío para crearla en la web)
docker compose up -d --build
```

Por defecto, `docker-compose.yml` escucha en **`127.0.0.1:4010`** y persiste los datos en `./data` (`petao.db` y `backups/`).

#### HTTPS sin abrir puertos usando Tailscale (recomendado en hardware personal)
Los navegadores móviles exigen **contexto seguro (`https://`)** para habilitar **instalación PWA, modo offline (Service Worker) y pantalla encendida (*Wake Lock*)** entrenando. Como Petao ya escucha en `127.0.0.1:4010`, si usas **Tailscale** puedes publicarlo en tu red privada con certificado TLS válido con **un solo comando**, sin abrir puertos en el router ni configurar Caddy/Nginx:

```bash
tailscale serve --bg 4010
```

Abre la URL `https://<tu-maquina>.<tu-tailnet>.ts.net` desde el móvil o reloj, crea tu contraseña en el primer arranque e instala la PWA.  
*(Si prefieres usar tu propio reverse proxy como Caddy, Nginx o Cloudflare Tunnel, apúntalo a `http://127.0.0.1:4010`. Si el contenedor necesita `extra_hosts` hacia servicios del mismo host, copia `docker-compose.override.example.yml` a `docker-compose.override.yml`.)*

### Opción 2: Desarrollo Local

```bash
npm install
cp .env.example .env
npm run dev
```

- **Cliente Vite**: `http://localhost:5173` (proxy `/api` → `http://127.0.0.1:4010`)
- **API Hono**: `http://localhost:4010`

### Variables y Configuración

| Variable / Ajuste | Dónde | Descripción |
|---|---|---|
| `PORT` | `.env` | Puerto HTTP del servidor (por defecto `4010`) |
| `DATA_DIR` | `.env` | Directorio de la base SQLite y backups (por defecto `./data`) |
| `TZ` | `.env` | Zona horaria IANA para cortes de día, sueño y entrenos (por defecto `Europe/Madrid`) |
| `PETAO_USERNAME` | `.env` | Nombre del usuario único (por defecto `admin`) |
| `PETAO_PASSWORD` | `.env` | Contraseña inicial opcional (si se deja vacía, la UI pide crearla en el primer arranque) |
| `LLM_BASE_URL` / `LLM_MODEL` | `.env` o `/settings` | Semilla opcional para servidor `/v1` compatible con OpenAI (por defecto `http://localhost:1234/v1`) |
| Idioma (`ES`/`EN`), Módulo Salud, Google Health OAuth, Coach IA, `ntfy`, Hevy, CARTO, tokens API y PIN Wear OS | `/settings` | Todas las integraciones opcionales arrancan desactivadas en instalaciones limpias y se configuran desde la interfaz |

---

## Forks y Cómo Añadir Nuevos Deportes con un Agente de IA

El repositorio está documentado para que cualquier desarrollador y su **agente de IA** (Claude Code, Codex, Cursor, Antigravity, etc.) puedan personalizar la app o añadir deportes nuevos en un *fork* sin romper migraciones ni tests:

- **[`AGENTS.md`](AGENTS.md)** — Reglas del repositorio, invariantes de migraciones SQLite, paridad i18n (`ES`/`EN`) y la sección **Guía para Forks: Cómo Añadir o Adaptar Deportes**, que detalla las dos arquitecturas deportivas de Petao:
  1. **Deportes de resistencia, cardio o GPS** *(natación, ciclismo, remo, trail, etc.)*: ampliar `CardioActivitySubtype` en [`src/shared/types/fitness.ts`](src/shared/types/fitness.ts), los clasificadores en `cardio-overview.ts` / `workout-filter.ts` y las etiquetas en `es.json` + `en.json`.
  2. **Deportes con registro interactivo en vivo** *(sets de pádel/tenis, asaltos de boxeo, WODs de CrossFit — análogos a Fuerza o Escalada)*: añadir tabla hija en [`src/server/db/schema.ts`](src/server/db/schema.ts) + SQL idempotente en [`src/server/db/migrate.ts`](src/server/db/migrate.ts), extender el borrador activo y la cola offline, crear su panel de sesión en `src/client/components/fitness/sessions/` y opcionalmente añadir su herramienta de consulta en el Coach IA.
- **[`docs/CONTEXT.md`](docs/CONTEXT.md)** — Mapa L1 del sistema y **Matriz de impacto (*Hits / Does not hit*)** para localizar al instante todos los archivos afectados por un cambio.

### Comandos de Verificación

```bash
npm run typecheck   # Comprobación estricta de tipos TypeScript (cliente + servidor + shared)
npm test            # Suite Vitest (dominio, API, UI, soak, contratos e integridad 1:1 ES/EN)
npm run build       # Build de producción (Vite + servidor)
npm run test:e2e    # Suite E2E Playwright (PWA offline, Service Worker y CSP sobre dist/)
```

---

## Licencia

[MIT](LICENSE) © 2026–2027 Stoetecc (@Stoetecc)
