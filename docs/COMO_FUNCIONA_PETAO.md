# Cómo funciona Petao por dentro

Guía de referencia en lenguaje natural sobre **cómo interpretan tus datos los algoritmos y el Coach IA de Petao**: qué cuenta, qué se ignora, por qué una recomendación sube o frena la carga, qué ve exactamente la IA y qué casos borde conviene conocer.

> **¿Buscas botones o pantallas?** Consulta la [Guía de Usuario](./GUIA_USUARIO.md).  
> **¿Eres desarrollador o agente de IA?** El mapa de arquitectura y rutas está en [CONTEXT.md](./CONTEXT.md).

---

## Índice

- [Buscador rápido: «¿Qué pasa si...?»](#buscador-rápido-qué-pasa-si)
- [1. Fuerza: series, tipos, modos de carga y récords](#1-fuerza-series-tipos-modos-de-carga-y-récords)
  - [1.1. Tipos de serie (`C`, normal, `D`, `F`)](#11-tipos-de-serie-c-normal-d-f)
  - [1.2. Modos de carga y equipamiento](#12-modos-de-carga-y-equipamiento)
  - [1.3. Fuerza estimada (e1RM bruto vs ajustado por RIR)](#13-fuerza-estimada-e1rm-bruto-vs-ajustado-por-rir)
  - [1.4. Récords personales (PRs)](#14-récords-personales-prs)
  - [1.5. Tiempos de ciclo en vivo y registro por lotes](#15-tiempos-de-ciclo-en-vivo-y-registro-por-lotes)
  - [1.6. Prefill al abrir una sesión](#16-prefill-al-abrir-una-sesión)
  - [1.7. Ejemplo resuelto: pirámide con aproximación y fallo](#17-ejemplo-resuelto-pirámide-con-aproximación-y-fallo)
- [2. Fatiga intra-serie, carga de sesión y ACWR](#2-fatiga-intra-serie-carga-de-sesión-y-acwr)
  - [2.1. Fatiga dentro de un ejercicio (caída de reps y de RIR)](#21-fatiga-dentro-de-un-ejercicio-caída-de-reps-y-de-rir)
  - [2.2. Carga de cada tipo de sesión](#22-carga-de-cada-tipo-de-sesión)
  - [2.3. ACWR desacoplado (si vas pasado o corto de carga)](#23-acwr-desacoplado-si-vas-pasado-o-corto-de-carga)
  - [2.4. Monotonía](#24-monotonía)
- [3. Frescura muscular, volumen semanal y rutinas](#3-frescura-muscular-volumen-semanal-y-rutinas)
  - [3.1. Cómo cuenta el volumen y cómo se recupera un músculo](#31-cómo-cuenta-el-volumen-y-cómo-se-recupera-un-músculo)
  - [3.2. Taxonomía muscular y clasificación automática](#32-taxonomía-muscular-y-clasificación-automática)
  - [3.3. Auditoría y optimizador de rutinas](#33-auditoría-y-optimizador-de-rutinas)
  - [3.4. Cómo decide qué rutina toca hoy](#34-cómo-decide-qué-rutina-toca-hoy)
- [4. Salud, Readiness, semáforo y check-ins](#4-salud-readiness-semáforo-y-check-ins)
  - [4.1. Puntuación de Readiness (0–100)](#41-puntuación-de-readiness-0100)
  - [4.2. Semáforo de recuperación (verde / ámbar / rojo)](#42-semáforo-de-recuperación-verde--ámbar--rojo)
  - [4.3. Check-ins, etiquetas y molestias](#43-check-ins-etiquetas-y-molestias)
  - [4.4. Señales, alertas y «brotes verdes»](#44-señales-alertas-y-brotes-verdes)
  - [4.5. Qué pasa si no usas el módulo de Salud](#45-qué-pasa-si-no-usas-el-módulo-de-salud)
- [5. Progresión Pre-Workout y tendencias de fuerza](#5-progresión-pre-workout-y-tendencias-de-fuerza)
  - [5.1. Qué te recomienda hacer en cada ejercicio (`new` / `push` / `hold` / `deload`)](#51-qué-te-recomienda-hacer-en-cada-ejercicio-new--push--hold--deload)
  - [5.2. Tendencias de fuerza (`progresando`, `estancado`, `bajón puntual`, `retroceso`)](#52-tendencias-de-fuerza-progresando-estancado-bajón-puntual-retroceso)
- [6. Escalada indoor](#6-escalada-indoor)
- [7. Rutas y Cardio (GPS y telemetría)](#7-rutas-y-cardio-gps-y-telemetría)
- [8. Cuerpo y composición](#8-cuerpo-y-composición)
- [9. Coach IA: qué ve, cómo decide y qué NO ve](#9-coach-ia-qué-ve-cómo-decide-y-qué-no-ve)
  - [9.1. Cuándo se generan los informes y cómo funciona la caché](#91-cuándo-se-generan-los-informes-y-cómo-funciona-la-caché)
  - [9.2. Memoria editorial (por qué no repite siempre lo mismo)](#92-memoria-editorial-por-qué-no-repite-siempre-lo-mismo)
  - [9.3. Laboratorio de hipótesis y Playbook](#93-laboratorio-de-hipótesis-y-playbook)
  - [9.4. Qué ve y qué NO ve la IA en cada flujo y herramienta](#94-qué-ve-y-qué-no-ve-la-ia-en-cada-flujo-y-herramienta)
  - [9.5. Chat, verificador, memoria y fallos sin LLM](#95-chat-verificador-memoria-y-fallos-sin-llm)
- [10. Comportamientos transversales (hora, Hevy, Traza, Wrapped, ntfy)](#10-comportamientos-transversales-hora-hevy-traza-wrapped-ntfy)
  - [10.1. Emparejamiento y duplicados con Google Health](#101-emparejamiento-y-duplicados-con-google-health)
  - [10.2. Modo offline y sincronización con Wear OS](#102-modo-offline-y-sincronización-con-wear-os)
- [11. Más ejemplos resueltos paso a paso](#11-más-ejemplos-resueltos-paso-a-paso)
- [12. Glosario rápido en lenguaje llano](#12-glosario-rápido-en-lenguaje-llano)
- [13. Tabla resumen: casos borde, sorpresas y puntos ciegos](#13-tabla-resumen-casos-borde-sorpresas-y-puntos-ciegos)

---

## Buscador rápido: «¿Qué pasa si...?»

| Pregunta | Respuesta corta | Ver detalle |
|---|---|---|
| ¿Qué pasa si marco una serie como calentamiento (`C`)? | Se ignora en casi todo: volumen efectivo, e1RM, PRs, fatiga, frescura, carga y Coach IA. | [1.1](#11-tipos-de-serie-c-normal-d-f) |
| ¿Qué pasa si dejo una serie de aproximación como `normal`? | Cuenta como serie efectiva y, si tiene un peso distinto (> 5%) al de la última serie, anula el cálculo de caída de repeticiones. | [1.7](#17-ejemplo-resuelto-pirámide-con-aproximación-y-fallo), [2.1](#21-fatiga-dentro-de-un-ejercicio-caída-de-reps-y-de-rir) |
| ¿Qué pasa si dejo el **RIR vacío**? | No entra en la media de RIR, cuenta como **RIR 2** en la carga de sesión (`6.2` pts) y deja pasar el filtro de margen RIR en el Pre-Workout. | [1.3](#13-fuerza-estimada-e1rm-bruto-vs-ajustado-por-rir), [2.2](#22-carga-de-cada-tipo-de-sesión), [5.1](#51-qué-te-recomienda-hacer-en-cada-ejercicio-new--push--hold--deload) |
| ¿Qué pasa si marco **`F` (fallo)** pero dejo el RIR vacío? | Cuenta como RIR 0 en el e1RM ajustado y suma a `failureSetsCount`, pero en la carga ACWR sigue contando como RIR 2 (`6.2` pts) si no pones `0`. | [1.1](#11-tipos-de-serie-c-normal-d-f), [2.2](#22-carga-de-cada-tipo-de-sesión) |
| Si hago `60×10` y luego `60×6`, ¿me baja el récord o el e1RM? | **No.** Siempre se toma tu **mejor serie** del día (`60×10`). La de `60×6` aporta volumen, carga y señal de fatiga. | [1.3](#13-fuerza-estimada-e1rm-bruto-vs-ajustado-por-rir), [1.7](#17-ejemplo-resuelto-pirámide-con-aproximación-y-fallo) |
| ¿Por qué **no me sube el peso** aunque alcancé el techo de reps? | Para subir (`push`) pide semáforo verde, `avgRir >= 1.5`, caída intra-serie `<= 15%`, sin molestia moderada/alta y sin marcar la sesión como *al límite*. | [5.1](#51-qué-te-recomienda-hacer-en-cada-ejercicio-new--push--hold--deload) |
| ¿Cuentan las medias repeticiones (`½`)? | Sí, se redondean en pasos de `0.5`. Si te quedaste en `9.5`, el Pre-Workout te pide consolidar o completar `10` reps limpias. | [1.2](#12-modos-de-carga-y-equipamiento), [5.1](#51-qué-te-recomienda-hacer-en-cada-ejercicio-new--push--hold--deload) |
| ¿Se multiplican por 2 las **mancuernas**? | Sí, en el **volumen (kg)** (`peso × 2 × reps`) y en **Fuerza Relativa** (`/body`, `e1RM / BW`). En el resto de vistas de e1RM y en el peso mostrado no se duplica. | [1.2](#12-modos-de-carga-y-equipamiento) |
| ¿Por qué mi **primera sesión** de un ejercicio o escalada nunca marca PR? | Sirve para fijar tu punto de partida (*baseline*). Los PRs empiezan a contar a partir de la segunda sesión. | [1.4](#14-récords-personales-prs), [6](#6-escalada-indoor) |
| ¿Afecta a la analítica descansar más entre series (`ciclo`)? | **No.** El tiempo de ciclo se muestra en vivo y se guarda el `completed_at`, pero ningún algoritmo ni el Coach lo usa todavía. | [1.5](#15-tiempos-de-ciclo-en-vivo-y-registro-por-lotes) |
| ¿Por qué una **caminata** no suma carga ni ACWR? | Las caminatas siempre tienen carga `0` para el ACWR, aunque sí pueden contar en pasos, rutas/cardio y eficiencia aeróbica. | [2.2](#22-carga-de-cada-tipo-de-sesión), [7](#7-rutas-y-cardio-gps-y-telemetría) |
| ¿Por qué desapareció una caminata de Google Health? | Se filtran las caminatas ligeras (< 30 min o sin suficiente ritmo, zona activa, FC, desnivel o distancia). | [7](#7-rutas-y-cardio-gps-y-telemetría) |
| ¿Por qué el **ACWR** no muestra número? | Necesita al menos `2` sesiones en 28 días y **`3` sesiones en las 3 semanas previas** a la semana actual. | [2.3](#23-acwr-desacoplado-si-vas-pasado-o-corto-de-carga) |
| ¿Cómo se comparan mis **músculos** si escalo? | La escalada reciente (-48 h) se convierte en series secundarias (`equivSets × 0.5`) sobre antebrazos, espalda, bíceps y core (alimentando fatiga aguda y volumen 7d), y activa el indicador `recentSecondaryFromClimbing`. | [3.1](#31-cómo-cuenta-el-volumen-y-cómo-se-recupera-un-músculo), [6](#6-escalada-indoor) |
| ¿Qué diferencia hay entre *bajón puntual* y *retroceso*? | Una mala sesión aislada es **bajón puntual**. Se vuelve **retroceso** si se repite 2 sesiones seguidas o si coincide con una molestia (≥ 2) en esa zona. | [5.2](#52-tendencias-de-fuerza-progresando-estancado-bajón-puntual-retroceso) |
| ¿Por qué una **molestia leve (1/3)** no me baja el peso? | Solo las molestias **moderadas (2/3)** y **altas (3/3)** frenan el `push`, activan el semáforo ámbar/rojo o confirman un retroceso. | [4.2](#42-semáforo-de-recuperación-verde--ámbar--rojo), [4.3](#43-check-ins-etiquetas-y-molestias) |
| ¿Por qué el aviso de **meseta de peso** no salta aunque lleve días igual? | Pide tener meta de peso a ≥ 1 kg, ≥ 6 pesajes recientes sin huecos > 7 días, durar ≥ 14 días y avanzar menos de 0.1% de tu peso por semana. | [8](#8-cuerpo-y-composición) |
| ¿Por qué el Coach IA no me habla siempre del sueño si duermo mal? | Tiene memoria editorial (~50% de cadencia): si no es un repunte agudo, alterna días de tregua para no repetir el mismo sermón todos los días. | [9.2](#92-memoria-editorial-por-qué-no-repite-siempre-lo-mismo) |
| ¿Ve el Coach IA si una serie era `F` o `D` al inspeccionar un ejercicio? | **No.** La herramienta `inspect_exercise_deep` solo envía peso, reps, RIR y PR; deduce el fallo si pusiste `RIR 0`. | [9.4](#94-qué-ve-y-qué-no-ve-la-ia-en-cada-flujo-y-herramienta) |
| ¿Sube Petao mis notas o entrenos públicos a **Hevy**? | **No.** Siempre sube borradores privados, sin notas personales (solo la *obsesión musical* de 7 días si usas Traza) y sin sobrescribir entrenos ya subidos. | [10](#10-comportamientos-transversales-hora-hevy-traza-wrapped-ntfy) |
| ¿Por qué se fusionaron (o duplicaron) un entreno manual y uno de Google Health? | Solo se enlazan fuerza y escalada si hay ≤ 2 h de separación (o mismo día como último recurso); si el destino ya tenía telemetría, no la sobrescribe. | [10.1](#101-emparejamiento-y-duplicados-con-google-health) |
| ¿Qué pasa si pierdo conexión en el gimnasio o edito en móvil y reloj a la vez? | Al guardar sin red pasa a una cola offline persistente. Entre móvil y reloj se fusiona por serie individual ganando la última edición; lo borrado o ya finalizado no resucita y un borrado diferido solo afecta a su misma sesión (`expectedClientRequestId`). | [10.2](#102-modo-offline-y-sincronización-con-wear-os) |

---

## 1. Fuerza: series, tipos, modos de carga y récords

### 1.1. Tipos de serie (`C`, normal, `D`, `F`)

Cada serie que marcas como **Hecha** se trata de forma distinta según su tipo:

- **Calentamiento (`C` / `warmup`):** se **excluye** de series efectivas, volumen semanal, frescura muscular, e1RM, PRs, fatiga intra-serie, carga de sesión (ACWR), tendencias y herramientas del Coach IA. *(Única excepción menor: en la vista histórica cruda de un ejercicio `getExerciseHistory`, `totalVolumeKg` sí suma cualquier serie completada de tipo `weight`.)*
- **Normal (`S` / `normal`):** cuenta en todo como una serie efectiva completa.
- **Drop set (`D` / `dropset`):** cuenta como serie efectiva para volumen, frescura, carga y PRs, pero **no recibe el objetivo sugerido** en el prefill automático al empezar la siguiente sesión, no sirve para calcular el peso máximo de trabajo en ese prefill y se **excluye** del cálculo de fatiga intra-serie (`repDropPct` y `rirDrop`).
- **Al fallo (`F` / `failure`):**
  - Cuenta como serie efectiva completa.
  - Se suma al contador `failureSetsCount` del periodo (y a `failureOrDropSets` en el Wrapped anual).
  - En el **e1RM ajustado por RIR**, fuerza **RIR = 0** aunque hayas dejado la casilla de RIR vacía.
  - **Punto ciego en la carga (ACWR):** el cálculo de carga de sesión solo mira el número de `RIR`, no la etiqueta `F`. Si marcas `F` y dejas el RIR vacío, suma `6.2` pts (como RIR 2) en vez de `7.0` pts (RIR 0). *Consejo: pon siempre `0` en RIR cuando marques `F`.*

### 1.2. Modos de carga y equipamiento

Las marcas, récords y tendencias se **separan por equipamiento efectivo** (si cambias un ejercicio de *barra* a *mancuernas* o *máquina*, cada variante lleva su propio historial).

| Modo | Cómo se entiende la carga | Volumen (kg) | Récord / comparación |
|---|---|---|---|
| **Peso (`weight`)** | Kilos levantados. | `peso × reps` (**`× 2`** si es mancuerna). | **e1RM** (estimación a 1 repetición). |
| **Asistido (`assisted`)** | Kilos de **ayuda** (menos ayuda = mejor). | `0` (no suma tonelaje). | Puntuación virtual donde `100 - ayuda` actúa como peso equivalente (más alto = mejor). |
| **Peso corporal (`bodyweight`)** | Solo repeticiones (permite `½` rep). | `0`. | Más repeticiones. |
| **Número libre (`custom_number`)** | Valor numérico con unidad opcional (p. ej. segundos o nivel). | `0`. | Mayor valor (e1RM si > 0 en PRs). |
| **Opciones (`options`)** | Etiqueta elegida (p. ej. goma verde/roja). | `0`. | Se separa por **equipamiento + opción**; gana quien haga más reps con esa misma opción. |

- **Medias repeticiones (`½`):** se redondean siempre en pasos de `0.5` (`10`, `10.5`, `11`…).
- **Borrado de ejercicios:** si un ejercicio ya tiene historial o está en alguna rutina, se **archiva** (no se borra físicamente) para no romper tus estadísticas.

### 1.3. Fuerza estimada (e1RM bruto vs ajustado por RIR)

Para poder comparar un `60 kg × 10` con un `70 kg × 6`, Petao estima cuánto levantarías a 1 repetición (fórmula de Epley con tope práctico en 30 reps):

- **e1RM bruto:** `peso × (1 + reps / 30)` *(si haces 1 rep, es directamente el peso).*
- **e1RM ajustado por RIR:** hace el mismo cálculo pero sumando las repeticiones que te guardaste en recámara (con un **tope de 4**): `peso × (1 + (reps + RIR) / 30)`.
  - Si no pones RIR, el ajustado coincide con el bruto (salvo en series `F`, donde asume RIR 0).
  - **Dónde se usa cada uno:** los PRs y el *Debrief* post-entreno usan el **bruto**; las **tendencias de fuerza** a lo largo de las semanas usan el **ajustado por RIR** (así no parece que pierdes fuerza un día que decidiste parar 2 reps antes).

### 1.4. Récords personales (PRs)

- Cada vez que se recalculan los PRs de un ejercicio, se ordenan cronológicamente todas tus series válidas (completadas, no calentamiento y con `reps > 0`).
- **La primera sesión histórica es línea base:** nunca marca `PR`, ni aunque tu segunda serie de ese primer día sea mejor que la primera.
- A partir de la segunda sesión, cualquier serie que **supere estrictamente** tu mejor marca previa de esa combinación de equipamiento (y opción, en modo `options`) se marca como **PR**.
- Si editas un ejercicio y cambias su equipamiento o modo de carga, o si reactivas uno archivado, los PRs se recalculan automáticamente.

### 1.5. Tiempos de ciclo en vivo y registro por lotes

Mientras entrenas, Petao calcula el **ciclo** como los segundos transcurridos entre marcar una serie como hecha y marcar la siguiente:

- Solo se muestran tiempos entre **20 segundos y 15 minutos** (`20–900 s`).
- **Detección de registro por lotes:** si marcas 3 o más series y al menos el **60%** van separadas por **menos de 15 segundos**, la app asume que estás volcando el entreno a posteriori y no descansando en tiempo real.
- **Importante:** el instante en que marcas cada serie (`completed_at`) se guarda en la base de datos, pero **ningún algoritmo de fatiga, carga, progresión ni el Coach IA lo usa todavía**. Descansar 4 min en vez de 2 min no cambia tu carga ni tu puntuación.

### 1.6. Prefill al abrir una sesión

Cuando empiezas un ejercicio ya entrenado antes, Petao copia tus marcas previas y aplica la **sugerencia del Pre-Workout** solo donde toca:

- Busca tu **peso máximo de trabajo** entre las series `normal` y `failure` (ignorando `warmup` y `dropset`).
- La sugerencia de peso/reps/RIR **solo se aplica** a las series `normal`/`failure` que igualan ese peso máximo. Las series de calentamiento, aproximación o *back-off* conservan lo que hiciste la última vez.
- Si editas el mismo borrador en el móvil y en el reloj (Wear OS), el servidor fusiona ambos quedándose con la última actualización por cada serie individual, y los ítems borrados no «resucitan».

### 1.7. Ejemplo resuelto: pirámide con aproximación y fallo

Imagina este registro en un ejercicio de fuerza (rango objetivo `8–10`):

| Serie | Registro | ¿Cuenta como efectiva? | Qué hace la app |
|---|---|---|---|
| `1·C` | `35 kg × 12` | **No** (calentamiento) | Ignorada en volumen, e1RM, PRs, fatiga, carga y Coach IA. |
| `S2` | `50 kg × 11`, RIR vacío | **Sí** (normal) | Suma `+1` serie efectiva, `550 kg` de volumen y **`6.2` pts** de carga (asume RIR 2). Al ser la 1.ª efectiva, **se compara con `4·F` para la fatiga** → como `50 → 60` es +20% (> 5%), **anula `repDropPct`**. |
| `S3` | `60 kg × 10`, RIR `1` | **Sí** (normal) | **Domina el rendimiento del día:** e1RM bruto **`80.0 kg`**, ajustado **`82.0 kg`**. Suma `+1` serie, `600 kg` y **`6.6` pts** de carga. |
| `4·F` | `60 kg × 6`, RIR `0` | **Sí** (fallo) | **No baja tu e1RM ni tu PR.** Suma `+1` serie, `360 kg`, **`7.0` pts** de carga y `+1` en `failureSetsCount`. |

- **Totales del ejercicio:** `3` series efectivas, `19.8` pts de carga, RIR medio **`0.5`** (promedia solo `S3` y `4·F`, ignora el vacío de `S2`), caída de RIR **`1.0`**, caída de reps **`null`**.
- **Próxima sesión:** aunque llegaste al techo de `10` reps en `S3`, el Pre-Workout te recomienda **consolidar (`hold`) en `60 kg × 10` con RIR 2** porque tu RIR medio (`0.5`) está por debajo de `1.5`.
- *¿Qué habría pasado si `S2` hubiese estado marcada como `C`?* No inflaría el volumen efectivo y la app **sí habría detectado la caída del 40%** entre `60×10` y `60×6`.

---

## 2. Fatiga intra-serie, carga de sesión y ACWR

### 2.1. Fatiga dentro de un ejercicio (caída de reps y de RIR)

Para medir cuánto te ha costado sostener el rendimiento dentro de un mismo ejercicio, Petao calcula dos cosas:

- **Caída de repeticiones (`repDropPct`):** compara únicamente la **primera serie efectiva** con la **última serie efectiva** de ese ejercicio, **solo si sus pesos difieren un 5% o menos** (o si ambas tienen peso `0`).
  - Fórmula simple: `(reps primera − reps última) / reps primera × 100`.
  - Si haces `60×10`, `60×9`, `60×8` → caída del `20%`.
  - **Punto ciego en pirámides:** si empiezas con `50 kg` (marcada normal) y terminas con `60 kg`, como difieren un `20%`, devuelve **`null`** y no detecta la fatiga entre tus series de `60 kg`.
- **Caída de RIR (`rirDrop`):** toma solo las series efectivas (excluyendo *drop sets*) que **tienen RIR relleno** y carga equivalente (`<= 5%` de diferencia de peso), y resta `primer RIR − último RIR`.
- En el *Debrief* post-entreno, la caída de reps se clasifica en **baja** (`<= 10%`), **moderada** (`10–22%`) o **alta** (`> 22%`).

### 2.2. Carga de cada tipo de sesión

Petao pone la fuerza, la escalada y el cardio en una misma escala orientativa para poder medir tu carga semanal:

- **Caminatas (`walking`):** siempre **`0` pts** (no se consideran carga de estrés para el ACWR).
- **Fuerza (`strength`):**
  - Si hay series efectivas, **la duración en minutos no infla la carga** (descansar más no te suma más carga).
  - Cada serie efectiva aporta según su RIR:
    - RIR `0` → **`7.0` pts**
    - RIR `1` → **`6.6` pts**
    - RIR `2` (o **RIR vacío**) → **`6.2` pts**
    - RIR `3` → **`5.8` pts**
    - RIR `4+` → **`5.4` pts**
  - Si no hay series registradas (p. ej. sesión traída del reloj), usa `duración (min) × 0.55`.
- **Escalada indoor (`indoor_climbing`):**
  - Con rutas: combina `duración × 0.45` más puntos por cada ruta según su dificultad (`gradeScore`), si la completaste (`100%` vs `45%` si fue proyecto) y el número de intentos (hasta `+45%` extra). Mínimo `12` pts.
  - Sin rutas: `duración × 0.65 + series efectivas × 2` (mínimo `10` pts).
- **Otros deportes:** `duración × 0.35 + series efectivas × 2`. *(En el análisis cardio también existe una carga aeróbica basada en zonas de FC y desnivel; ver [sección 7](#7-rutas-y-cardio-gps-y-telemetría)).*

### 2.3. ACWR desacoplado (si vas pasado o corto de carga)

El **ACWR** compara lo que has entrenado esta semana frente a tu media semanal habitual **de las 3 semanas anteriores** (sin mezclarse a sí misma, por eso se llama *desacoplado*):

- **Carga aguda:** suma de tus últimos `7` días.
- **Carga crónica:** media semanal de los `21` días previos (de hace 8 a 28 días).
- **Cuándo no se muestra (`null`):** si tienes menos de `2` días con carga en los últimos 28 días, o menos de **`3` sesiones en las 3 semanas previas**.
- **Qué significan los rangos:**
  - `< 0.8`: semana ligera / posible descarga (*underload*).
  - `0.8 – 1.3`: zona dulce / carga habitual.
  - `1.3 – 1.5`: carga exigente (activa **ámbar**).
  - `>= 1.5`: pico brusco de carga (activa **rojo**).

### 2.4. Monotonía

> [!NOTE]
> En el **Pre-Workout (`buildPreWorkoutBriefing`)**, la monotonía de Foster (media de carga diaria 7d ÷ desviación estándar; `10` si hay carga media `> 0` con `sd = 0`) **sí se calcula** y dispara semáforo **ámbar** cuando **`monotonía >= 2.2`**. En el motor de correlaciones y los presets analíticos del Coach no se calcula como serie independiente.

---

## 3. Frescura muscular, volumen semanal y rutinas

### 3.1. Cómo cuenta el volumen y cómo se recupera un músculo

Cada serie efectiva (no calentamiento) suma:
- **`1.0` serie** al grupo muscular principal.
- **`0.5` series** a cada grupo muscular secundario (en el optimizador de rutinas, si el subgrupo secundario pertenece al *mismo* macrogrupo que un primario, pesa **`0.7`**; si es de otro macrogrupo, **`0.5`**).

**Cómo calcula la frescura (0–100%) de cada músculo:**
1. Parte de `100` y resta la fatiga de las sesiones de los últimos 7 días. Cada sesión pesa menos cuanto más tiempo ha pasado:
   - Menos de `20 h`: **`100%`** del golpe de fatiga.
   - `20–36 h`: **`65%`**.
   - `36–56 h`: **`32%`**.
   - `56–84 h`: **`12%`**.
   - Más de `84 h`: **`3%`**.
2. Además resta una penalización suave por **volumen acumulado en 7 días** (hasta `-25` pts).
3. Toda sesión de **escalada indoor dentro de la ventana de 7 días** (`168 h`) aporta **series secundarias (`equivSets × 0.5`)** sobre antebrazos, espalda, bíceps y core (alimentando tanto la fatiga aguda con su curva de decaimiento como `effectiveSets7d`). Si además ocurrió en los últimos 2 días (`<= 48 h`), activa el indicador `recentSecondaryFromClimbing`.
4. Clasificación:
   - **`>= 75%`:** fresco (`fresh`).
   - **`45–74%`:** recuperándose (`recovering`).
   - **`< 45%`:** fatigado (`fatigued` — dispara descarga `deload` si toca ese músculo).

### 3.2. Taxonomía muscular y clasificación automática

Petao organiza el cuerpo en **14 macrogrupos** (11 de fuerza: pecho, espalda, hombros, bíceps, tríceps, antebrazos, cuádriceps, isquios, glúteos, gemelos y core; más `cardio`, `full_body` y `other`) y **31 subgrupos** anatómicos.

Cuando creas un ejercicio, un clasificador por palabras clave deduce los subgrupos primarios y secundarios (por ejemplo, detecta gemelo/sóleo/tibial, antebrazo/muñeca/dead hang, o cruces en polea donde quita tríceps como secundario).

### 3.3. Auditoría y optimizador de rutinas

La auditoría revisa tus últimos **28 días** (ignorando fechas futuras) comparando lo que **planificas** frente a lo que **ejecutas**:

- **3 modos (`preset`):**
  - `essential` (80/20): solo revisa los **16** subgrupos esenciales (más los 5 antagonistas de escalada si escalaste en esos 28 días).
  - `balanced` (por defecto): revisa los **31** subgrupos aceptando cobertura por sinergia.
  - `bodybuilding` (31/31): revisa los **31** exigiendo trabajo directo.
- **Escalada implícita:** una sesión válida (con rutas o `>= 20 min`) suma estímulo semanal a antebrazos flexores (`2.5`), dorsal (`2.0`), bíceps/braquial (`1.5`), espalda alta (`1.0`), core anti-extensión (`1.0`), etc.
- **Qué estados detecta por subgrupo:** *cubierto*, *cubierto por sinergia*, *hueco de adherencia* (está en tu rutina pero no lo hiciste), *hueco estructural* (no está ni directo ni indirecto), *solo indirecto* o *subestimulado* (no llega al mínimo efectivo MEV).
- **Cómo propone cambios (parches):**
  - Si un subgrupo está **ignorado** por ti, nunca recibe parches.
  - Una **molestia moderada (`2/3`) o alta (`3/3`)** bloquea propuestas de parche sobre esa zona en el optimizador de rutinas.
  - Primero intenta subir series (`adjust_sets`, tope `4` por sesión), luego **sustituir** (`swap`) si hay solapamiento (`>= 7` series y `>= 2` ejercicios del mismo subgrupo en una rutina), y por último **añadir** (`add`) si la rutina no pasa del tope de series.
- **Señales de evolución que vigila:**
  - *Estancamiento:* ≥ 4 sesiones sin superar en `0.5%` tu mejor e1RM base en las últimas 3 (con RIR medio `<= 2.5`).
  - *Conflicto con molestias:* molestia ≥ 2 en zonas que toca la rutina.
  - *Sesión larga:* media `>= 80 min` (o `>= 75 min` con `>= 18` series).
  - *Antagonistas de escalada pendientes:* en el optimizador de rutinas (`routine-optimizer`) se vigila si escalaste **≥ 4 veces en 28 días** (para proponer cobertura y parches de antagonistas), mientras que en el motor de señales del Coach (`signals.ts`) el aviso de antagonistas puede dispararse con un umbral más sensible según la frecuencia reciente en la ventana analizada.
  - *Baja adherencia:* rutinas hechas `<= 1` vez en 28 días (si hiciste ≥ 4 sesiones de fuerza).

### 3.4. Cómo decide qué rutina toca hoy

- **Modo secuencia fija / ciclo (`fixed_sequence`):** solo cuenta rutinas activas (no archivadas) y en el orden que configuraste.
  - Política **`advance`:** tras la última rutina hecha, simplemente propone la siguiente en círculo.
  - Política **`recover_skipped`:** detecta si te saltaste una rutina del ciclo actual y te la propone primero para recuperarla (marcada como `recoveredSkipped`).
  - En ambos casos, si la rutina que toca tiene molestia severa (`3/3`) o frescura media `< 55%`, el Pre-Workout te avisa y sugiere una alternativa fresca.
- **Modo libre por frescura (`free_freshness`, por defecto):** puntúa cada rutina sumando los días que lleva sin hacerse (`× 8`) y su frescura media (`× 0.8`), y restando **`35` pts** por cada músculo fatigado que toque.

---

## 4. Salud, Readiness, semáforo y check-ins

### 4.1. Puntuación de Readiness (0–100)

Tu línea base personal se calcula de forma robusta con tus días anteriores (necesita al menos **`3`** muestras previas dentro de los últimos 30 días `[hoy − 30d .. hoy − 1d]` para HRV, FC reposo y respiración, y al menos **`3`** días en 7d para deuda de sueño):

- **Parte de `70` puntos.**
- **Eje autonómico (hasta `±25` pts):** combina HRV (`55%`) y FC de reposo invertida (`45%`). Si solo tienes una de las dos métricas, usa esa al `100%`.
- **Deuda de sueño de 7 días (hasta `−18` pts):** resta **`2` pts por cada hora** acumulada de sueño por debajo de tu objetivo.
- **Penalización por biosensores nocturnos (hasta `−20` pts):**
  - Frecuencia respiratoria alta (`z >= 1.8`): **`−9` pts** *(y activa veto)*.
  - Temperatura cutánea alterada (`>= +0.5 °C` o `<= −0.8 °C`): **`−9` pts** *(y activa veto)*.
  - SpO₂ nocturna baja (`< 94%`, y en semáforo/alertas con `spo2Z <= -2` cuando existe línea base 30d suficiente): **`−12` pts** *(y activa veto)*.
- **Etiqueta final:**
  - **`alta`:** `>= 75` puntos **y sin veto** de biosensores.
  - **`normal`:** `50–74` puntos (o `>= 75` con algún veto activo).
  - **`baja`:** `< 50` puntos.

### 4.2. Semáforo de recuperación (verde / ámbar / rojo)

En el **Pre-Workout** el semáforo combina biometría, carga y check-in. Basta **una** condición para bajar de nivel:

- **Rojo (descarga / prioridad recuperación):**
  - Etiqueta **`enfermo`** hoy (o heredada de ayer).
  - Molestia **alta (`3/3`)** en una zona que afecta a la rutina elegida.
  - HRV muy baja (`z <= -1.5`), frecuencia respiratoria `z >= 2`, temperatura cutánea `>= +0.5 °C` o `<= -0.8 °C`, o SpO₂ `< 94%` (con `z <= -2` si existe).
  - **ACWR `>= 1.5`**.
  - FC de reposo muy alta (`z >= 1.5`) **y** sueño muy corto (`objetivo − 90 min` o menos).
- **Ámbar (precaución, RIR 2+):**
  - Molestia **moderada (`2/3`)** que afecta a la rutina, o molestia **alta (`3/3`)** en otra zona.
  - Energía baja (`<= 2/5`) **y** estrés alto (`>= 4/5`) a la vez.
  - HRV algo baja (`z <= -0.8`), FC de reposo alta (`z >= 1.2`), respiración `z >= 1.2`, temp. `>= +0.3` / `<= -0.5 °C`, o SpO₂ `< 95%`.
  - Sueño justo (`objetivo − 60 min` o menos).
  - **ACWR `>= 1.3`** o **monotonía de Foster `>= 2.2`**.
- **Verde:** todo en orden para buscar progresión.

> [!TIP]
> El Pre-Workout solo usa datos de salud si tienen **como máximo 2 días de antigüedad**. Si hoy aún no hiciste check-in, hereda automáticamente de ayer la etiqueta `enfermo` y las molestias moderadas/altas (`>= 2`).

### 4.3. Check-ins, etiquetas y molestias

- **8 zonas de molestia** (severidad `1` leve, `2` moderada, `3` alta): *dedos/poleas*, *antebrazo*, *muñeca*, *codo*, *hombro* (las 5 afectan a escalada), *lumbar*, *cadera* y *rodilla*.
- **18 etiquetas base** divididas en estimulantes/sueño (`pre_workout`, `cafeina_tarde`, `te_tarde`, `alcohol`, `cena_tardia`, `pantallas_tarde`, `siesta`), contexto de salud (`enfermo`, `estres_alto`, `viaje`, `calor_extremo`, `medicacion`) y nutrición/recuperación (`creatina`, `magnesio`, `hidratacion_baja`, `deficit_calorico`, `superavit`, `movilidad`).
- **Regla de autoridad para `pre_workout`:** si ese día tiene check-in, **manda la etiqueta del check-in** sobre la casilla histórica del entrenamiento. Se considera *pre-entreno tarde* si entrenas (no caminata) a partir de las **16:00**.
- Las **molestias leves (`1/3`)** se guardan y las ve el check-in, pero **no** activan alertas del semáforo ni frenan la progresión.

### 4.4. Señales, alertas y «brotes verdes»

El motor analítico detecta automáticamente señales ordenadas por prioridad (y las acompaña de posibles explicaciones o *confounders* como alcohol, viaje, cafeína/té tarde, cena tardía, enfermedad, estrés alto o pre-entreno tarde):

- **Autonómicas y biosensores:** caída autonómica (`hrvZ <= -1.5` o `rhrZ >= 1.5`), pico autonómico positivo, tensión nocturna (FR `>= 2`, temp. fuera de rango, SpO₂ `< 94%`), resiliencia autonómica (aguantas bien estrés/deuda/carga sin caer).
- **Sueño y ritmo circadiano:** deuda alta (`>= 3 h` en 7 días), irregularidad de horarios (desviación `>= 55 min` o cambio de fin de semana `>= 75 min`), impacto del pre-entreno en el sueño.
- **«Brote verde» de sueño:** si vienes arrastrando deuda o horarios irregulares y **anoche dormiste al menos 6 h** mejorando en `>= 35 min` (o acercándote al objetivo) o acostándote `>= 40 min` antes, la app celebra el paso adelante y suaviza el tono de la deuda acumulada.
- **Entrenamiento, cuerpo y subjetivo:** pico de ACWR, semana de descarga, progresión/estancamiento/retroceso de ejercicios, cambio brusco de volumen muscular (`±40%`) o cardio (`±45%`), deriva cardíaca alta (`> 8%`), divergencia del peso respecto a tu meta, flujo energético de **28 días cerrados** (`body:tdee`, apoyado en la **frescura de pesajes EMA** y su base de 30d estrictamente previa cuando aplica), enfermedad, molestia persistente y desajuste entre cómo te sientes (energía baja/estrés alto) y tu HRV/FC estables.

### 4.5. Qué pasa si no usas el módulo de Salud

Sin biometría conectada (o si tienes `healthModuleEnabled` desactivado), Petao no se bloquea ni se queja de que falte sueño o HRV:
- El semáforo se basa en **carga (ACWR)**, **check-in diario**, **molestias** y **enfermedad**.
- El Coach IA recibe instrucción explícita de **no reprocharte la falta de datos de sueño, pasos o HRV**.

---

## 5. Progresión Pre-Workout y tendencias de fuerza

### 5.1. Qué te recomienda hacer en cada ejercicio (`new` / `push` / `hold` / `deload`)

Para cada ejercicio de tu rutina, el algoritmo mira tu **mejor serie efectiva** de la última sesión manual (en ejercicios con peso, la de mayor e1RM; en asistidos, la de menor ayuda/mayor puntuación virtual).

```mermaid
flowchart TD
    A["¿Hay historial previo?"] -->|No| N["new: empezar suave (RIR 2-3)"]
    A -->|Sí| B{"¿Semáforo rojo, músculo fatigado (<45%) o molestia 3/3?"}
    B -->|Sí| D["deload: bajar carga ~10% (o +5 kg ayuda / -15% reps), RIR 3"]
    B -->|No| C{"¿Verde + sin molestia 2/3 + sesión previa NO al límite?"}
    C -->|No| H["hold: consolidar peso y reps (RIR 2-3)"]
    C -->|Sí| E{"¿Caída intra-serie ≤15% (o 2 sesiones fáciles) y RIR medio ≥1.5?"}
    E -->|No| H
    E -->|Sí| F{"¿Alcanzaste el techo de reps del rango?"}
    F -->|Sí| P1["push (peso): +2.5 kg (≥40 kg) o +1.25 kg (<40 kg) y vuelve al mín. de reps"]
    F -->|No| P2["push (reps): +1 rep (o completar media rep ½ pendiente)"]
```

- **Asistidos:** al alcanzar el techo de reps, quita **`5 kg`** de ayuda (si ayudaba `>= 30 kg`) o **`2.5 kg`** (`< 30 kg`).
- **Unidades / nivel (`custom_number`):** al alcanzar el techo de reps en `push` sube **`+1` unidad**; en `deload` baja **`-1` unidad** y **`-15%` reps**.
- **Molestia localizada `3/3`:** pone `trafficLight = 'red'`, pero solo fuerza `deload` en los ejercicios que tocan el músculo afectado (los demás ejercicios de la rutina quedan en `hold`).
- **Sensación percibida de la sesión (`perceivedDifficulty`):**
  - Si la última sesión fue **`max_effort` (al límite)**, nunca sube en la siguiente: consolida (`hold`).
  - Si llevas **2 sesiones seguidas `easy` (fáciles)** en los últimos 21 días, puede activar `push` aunque la caída de reps fuera algo mayor (siempre que haya margen de RIR).
- **Ojo con el RIR vacío:** si no rellenas RIR **y** `repDropPct` es `null`, ambas comprobaciones pasan y el sistema puede recomendarte `push` antes de tiempo.

### 5.2. Tendencias de fuerza (`progresando`, `estancado`, `bajón puntual`, `retroceso`)

Se evalúan sobre el **e1RM ajustado por RIR** en ejercicios de peso (o mejor carga/reps en el resto):

1. **Un PR en la última sesión anula cualquier retroceso.**
2. **Retroceso confirmado (`persistente`):** necesitas al menos `3` sesiones. Salta si la última cayó **`>= 5%`** y la penúltima ya venía **`>= 2.5%`** por debajo de la mediana previa (de hasta 4 sesiones).
3. **Bajón puntual vs retroceso por molestia:** si solo cayó la última sesión (`>= 5%` frente a la mediana previa), comprueba si tienes una **molestia (`>= 2`)** en esa zona entre 3 días antes y 1 día después.
   - Si **sí** hay molestia → **`retroceso (molestia)`**.
   - Si **no** hay molestia → **`bajón puntual`** (aviso suave, no alarma).
4. **Si no hay retroceso (evaluado con pendiente robusta Theil-Sen sobre hasta 8 semanas y PRs de las últimas 2 sesiones):**
   - **Peso:** `progresando` si sube `>= 1.5%` o hay PR en las últimas 2 sesiones; `estancado` si hay ≥ 3 sesiones sin PR reciente y variación `< 1.5%`; si no, `estable`.
   - **Asistido:** mejora si quitas `>= 0.5 kg` de ayuda, sumas `>= 1 rep` (sin aumentar la ayuda `> 0.5 kg`) o hay PR reciente.
   - **Unidades (`custom_number`):** mejora si subes `> 0.5` unidades, sumas `>= 1 rep` o hay PR reciente.
   - **Peso corporal / opciones:** mejora si sumas `>= 1 rep` o hay PR reciente.

---

## 6. Escalada indoor

- **Colores Natural Climb** (hasta 3 colores por ruta, ordenados de fácil a difícil):
  - Azul `25` (Start, `IV–V`) · Verde `35` (`V–6A`) · Naranja `40` (`V+–6A+`) · Amarillo `50` (`6A+–6B+`) · Morado `58` (`6B–6C+`) · Rojo `68` (`6C–7A+`) · Negro `78` (`7A+↑`).
- **Grado manual vs colores:** si escribes un grado manual válido (escala francesa `3`–`9C+` o escala `V0`–`V17`), **manda el grado manual** para la puntuación (`gradeScore`). Si no, se usa la **media** de los colores.
- **Flash y PRs:**
  - **Flash:** ruta completada en **`1` intento**.
  - **PRs:** misma regla que en fuerza — la **primera sesión** histórica solo fija tu línea base y nunca marca PR; en sesiones posteriores cuenta cualquier ruta completada que supere tu mejor `gradeScore` previo.
- **Plan pre-entreno de escalada:** usa tus últimas **5 sesiones con rutas** y la frescura media de antebrazo, espalda, bíceps y core:
  - **`new`:** sin sesiones previas (`5–8` rutas suaves).
  - **`deload`:** semáforo rojo, frescura `< 45%` o molestia `3/3` (baja volumen al 70–85%, baja 1 color, sin proyecto).
  - **`push`:** semáforo verde, frescura `>= 75%`, sin molestias `>= 2` y ≥ 1 día de descanso (permite proyecto +1 color y hasta 4 intentos).
  - **`hold`:** resto de casos.
- **Interferencia escalada ↔ fuerza:** analiza 120 días y compara sesiones con actividad del otro tipo en las `<= 72 h` previas (mín. 3 sesiones en cada grupo para opinar).

---

## 7. Rutas y Cardio (GPS y telemetría)

- **Subtipos:** se clasifican por orden en `running`, `hiking`, `cycling`, `walking` y `other_cardio`.
- **Filtro de caminatas ligeras (Google Health):** las sesiones manuales y otros deportes se guardan siempre. Una caminata genérica (`WALKING`) solo se guarda si dura **`>= 30 min`** **Y** cumple al menos una señal: ritmo `<= 10:30 min/km`, `>= 15` min en zona activa, FC media `>= 115` (si no hay minutos de zona activa), desnivel `>= 150 m`, o volumen largo (`>= 60 min` o `>= 5 km`).
- **Best Efforts (mejores tramos):** busca tus mejores tiempos en **`400 m`, `1 km`, `3 km`, `5 km`, `10 km` y `21.1 km`** (excluye ciclismo). Corta segmentos si hay huecos de GPS `> 120 s` o velocidades imposibles a pie (`> 8.5 m/s`).
- **Eficiencia aeróbica (`m/latido`):** `metros por minuto ÷ FC media` (requiere `>= 300 m`, `>= 5 min`, `FC >= 50`). La tendencia solo evalúa deportes a pie (`running`, `walking`, `hiking` en ese orden de prioridad), exige `>= 4` sesiones de `>= 20 min`, `>= 1 km` y `FC >= 55`, y en la vista `'all'` acota la tendencia a los últimos **`84` días** (mientras `weeklySeries` cubre hasta 520 semanas desde la primera sesión).
- **Deriva cardíaca (%):** compara tu eficiencia en la primera mitad vs la segunda de la sesión **saltando los primeros 5 minutos** de calentamiento (requiere `>= 20 min`). Si sube de **`8%`**, indica fatiga aeróbica, calor o deshidratación.
- **Carga aeróbica:** pondera cada minuto por zona de FC (`ligera ×0.4`, `moderada ×1.0`, `vigorosa ×1.8`, `pico ×2.5`) más un extra por desnivel (`+0.08` por metro subido).

---

## 8. Cuerpo y composición

- **Fórmulas clásicas:** IMC, masa magra y FFMI (normalizado a 1.80 m), TMB (Mifflin-St Jeor), FC máxima estimada (Tanaka: `208 − 0.7 × edad`), índice cintura/altura (WHtR), V-Taper (`pecho/cintura`), cintura/cadera (WHR) y grasa estimada RFM.
- **Peso suavizado (EMA):** da más peso a los pesajes recientes para filtrar el agua y la sal del día a día.
- **Aviso de meseta de peso:** salta solo si cumples **todas** estas condiciones:
  1. Tienes una meta de peso a **`>= 1.0 kg`** de tu EMA actual.
  2. Tienes al menos **`6` pesajes** y el último fue hace **`<= 7 días`**.
  3. En un tramo continuo reciente (sin huecos `> 7 días`) de **`>= 14 días`**, tu peso EMA se ha movido **`<= 0.5%`** y tu ritmo hacia la meta es **`< 0.1%` por semana** *(nota: alejarse de la meta también cumple `< 0.1%`)*.
- **Estimación de ingesta calórica y balance (28 días cerrados):** calcula primero el **balance tisular real** desde la pendiente del peso EMA (`7700 kcal ≈ 1 kg`), sin depender del reloj. Para el gasto medio del reloj y la **ingesta inferida**, usa únicamente los **últimos 28 días cerrados** (excluyendo el día en curso incompleto) y exige al menos **`7` días cerrados** con calorías totales registradas. Dado que los relojes de muñeca presentan un error individual típico de **`±15%`** (y mayor en trabajo anaeróbico/agarre isométrico), Petao aplica una horquilla de **`±15%`** por defecto —ampliada a **`±20%`** si al menos la mitad de tus sesiones en esos 28 días son de fuerza o escalada— y muestra la ingesta inferida como rango orientativo en vez de una cifra exacta.
- **Calorías del reloj en sesiones y heatmap de Salud:** en el listado compacto de sesiones y resumen de fuerza del Coach, las calorías del reloj se priorizan en cardio/rutas GPS (donde el error es menor) y se dejan solo en el detalle expandido de fuerza y escalada. En el heatmap anual de `/health`, los niveles `1–4` de **Kcal activas** se calculan por percentiles personales (`p25 / p50 / p80` sobre tus días cerrados con `>= 14` registros) para neutralizar el sesgo fijo de cada wearable, usando los cortes base (`250 / 450 / 700 kcal`) solo como respaldo inicial.
- **Clasificación de etapa corporal:** compara los dos extremos de la ventana con datos de composición corporal (corte preservando músculo vs catabólico, volumen limpio vs alto, recomposición o mantenimiento).

---

## 9. Coach IA: qué ve, cómo decide y qué NO ve

### 9.1. Cuándo se generan los informes y cómo funciona la caché

- **Informe matinal (`morning`):** se dispara a partir de las `05:00` en cuanto detecta un despertar válido (sueño `>= 90 min` terminado a partir de las `04:00`) o al llegar a la hora de respaldo (por defecto **`11:30`**). Si regeneras manualmente el informe diario de **hoy** desde la interfaz antes de la hora del cierre nocturno, se mantiene como edición **`morning`** (sin marcar como récord negativo pasos/calorías de un día aún abierto ni bloquear el cierre automático de la noche).
- **Segundo despertar (`wakeup_update`):** si te vuelves a dormir y antes de las **`14:15`** tu sueño aumenta **`>= 30 min`** (o llega sueño que faltaba), regenera el informe automáticamente.
- **Cierre nocturno (`final`):** por defecto a las **`21:00`**, sustituye al informe matinal como cierre definitivo del día. Los semanales y mensuales se cierran también como `final`.
- **Reintentos:** hasta `6` intentos si falla un informe pendiente reciente.
- **Caché de Pre-Workout y Post-Workout:** cada briefing se identifica con una huella (hash) exacta de tus datos, idioma y modelo. Si nada ha cambiado, reutiliza la respuesta guardada en vez de llamar al LLM otra vez.

### 9.2. Memoria editorial (por qué no repite siempre lo mismo)

Para no convertirse en un loro, el Coach lee hasta tus **6 informes anteriores**:

- **Cadencia ~50% (días de tregua):** si un tema crónico (sueño, fatiga autonómica, estancamiento, ACWR, tendencia de peso o molestia) ya salió como alerta ayer **y no es un repunte agudo**, hoy se **silencia** (se retira de `topSignals` y del resumen del catálogo en el informe ejecutivo general, resta `-28` pts en rankings por pestaña y pide al modelo no repetirlo en titular ni sermón). Además, en informes diarios solo se emiten señales de progresión o estancamiento de un ejercicio concreto si ese ejercicio se entrenó ese mismo día, y las horas de sueño del día se distinguen explícitamente de tu media habitual de 7 días (`bedtime`/`waketime` + `sleepSessions` frente a `avgBedtime7d`/`avgWaketime7d`).
- **Repuntes agudos que NUNCA se silencian:** enfermedad, tensión nocturna, caída autonómica grave, molestia `3/3`, pico ACWR `>= 1.5`, o dormir `< 5 h` / caer `>= 60 min` / acostarse `>= 75 min` más tarde.
- **Rotación de enfoque:** evita repetir el mismo dominio de titular dos días seguidos (salvo emergencia real).

### 9.3. Laboratorio de hipótesis y Playbook

- El *Scientist* prueba patrones tuyos en los últimos **120 días** usando **validación walk-forward (70/30)** con purga de frontera (`lagDays`) en el 70% de entrenamiento: exige `>= 5` muestras por grupo en train y en test, Mann-Whitney bilateral `p <= 0.05`, **`|Cliff's d| >= 0.33`** global y acuerdo de dirección con **`|Cliff's d| >= 0.20`** fuera de muestra en el 30% más reciente.
- En descubrimiento automático aplica además control **FDR Benjamini-Hochberg (`q = 0.15`)** sobre todo el lote de plantillas candidatas evaluadas para evitar colar ruido en el Playbook.
- También prueba dinámicamente tus **etiquetas personalizadas** del check-in (con al menos `5` apariciones, excluyendo `pre_workout`).
- **Ciclo de vida del Playbook:** toda hipótesis recién confirmada entra primero en **`observing`** (esperando que la actives en **1 clic** si te encaja). Cada ciclo recalibra `active`, `observing` y `drifted` comparando el histórico (`120d`) con los últimos **`45 días`**: si una regla se debilita pasa a `observing`; si se invierte o desaparece pasa a `drifted`. Las que tú archivas manualmente nunca se reactivan solas.
- En el **Pre-Workout**, solo se inyectan hasta **`4` reglas `active`** relevantes para la sesión de hoy (filtrando las reglas manuales textuales por dominio y limitándolas a máximo `1` cuando hay reglas cuantitativas disparadas).

### 9.4. Qué ve y qué NO ve la IA en cada flujo y herramienta

- **Pre-Workout:** ve tu semáforo y motivo, biometría reciente, rutina elegida, frescura muscular, objetivos de hasta **`8` ejercicios**, top **`4`** reglas del Playbook, check-in de hoy y molestias `>= 2`. **NO ve** ejercicios a partir del 9.º, molestias leves (`1/3`) como alerta, ni notas/series históricas crudas.
- **Regla sobre calorías del reloj en informes del Coach:** las calorías del wearable (`totalCaloriesKcal`, `activeCaloriesKcal`, `caloriesKcal`) se instruyen al modelo como **tendencia relativa intrasujeto** (`±15–25%` de error individual en muñeca) y nunca como presupuesto nutricional exacto; para balance energético real el Coach prioriza la curva EMA de peso y los pasos, y para fuerza/escalada las series efectivas, RIR y vías/grado.
- **Post-Workout:** ve duración, series, volumen, PRs, carga de sesión, caída intra-serie, RIR medio, comparación vs tu media de la rutina, mejoras de e1RM, resumen de escalada/cardio y ACWR resultante.
- **Herramientas internas (`inspect_*`) que puede llamar el Coach:**
  1. `query_conditioned_split` (compara días con condición A vs el resto).
  2. `query_partial_correlation` (correlación controlando una tercera variable).
  3. `inspect_interaction_matrix` (cruces 2×2 carga × sueño → HRV/RIR).
  4. **`inspect_exercise_deep`:** ve tus últimas sesiones del ejercicio con `weightKg`, `reps`, `rir`, `isPr`, `bestE1RmKg`, `repDropPct` y notas. **Omisión importante: NO recibe `setType` (`F`/`D`/`normal`), ni `loadMode`, ni tiempos de ciclo.**
  5. `inspect_muscle_volume_recovery` (volumen semanal MEV/MRV, días sin estimular y subgrupos descuidados).
  6. `inspect_day_timeline` (zoom de ±1–3 días con sueño, biometría, cuerpo, check-in y entrenos).
  7. `search_similar_episodes` (recuerdos similares por *embeddings* si está configurado).
  8. `test_hypothesis_rule` (evalúa una hipótesis sobre 120 días).
  9. `inspect_climbing_sessions` (detalle de rutas, color/grado, intentos, flash, PRs y notas).
  10. `inspect_daily_checkins` (energía, estrés, tags y molestias recientes).
  11. `inspect_music_physiology` (música 2 h antes de dormir × HRV/sueño y música en entrenos).
  12. `inspect_cardio_and_gps_sessions` (distancia, ritmo, mejor parcial, desnivel, zonas FC y deriva cardíaca).

### 9.5. Chat, verificador, memoria y fallos sin LLM

- **Chat:** recuerda los últimos **`12` mensajes** del hilo, puede encadenar hasta `6` rondas de herramientas y parte con tu readiness, top `8` reglas del Playbook y hasta `12` rutinas activas.
- **Verificador automático:** antes de dar por bueno un informe, comprueba que las referencias de evidencia citadas existen (exige `>= 1` cuando hay catálogo), que las cifras coinciden con tus datos reales en todos los campos (incluyendo `sugerencias`, `metricas` e hipótesis; las horas `HH:MM` se validan con tolerancia de `±2 min` frente a un conjunto propio sin contaminar enteros globales), rechaza bullets telegráficos (`< 5` palabras) y bloquea textos degenerados (bucles de n-gramas repetidos, coletillas clonadas entre elementos, longitudes descontroladas o cortes/artefactos literales como `/n/n`, limpiando además cualquier bloque JSON espurio de la fase de investigación y cortando en tiempo real cualquier bucle repetitivo durante el streaming SSE). Si tras el pase de `repair` siguen quedando cifras sueltas no verificadas, **se conservan marcadas como avisos visibles (`unmatched`)**; pero si persiste texto degenerado o truncado, la ejecución falla de forma controlada sin sobrescribir un informe válido previo.
- **Sin textos falsos si falla la IA:** si LM Studio no está configurado, no responde o devuelve JSON inválido, Petao **muestra un error controlado** y **no inventa** nunca un texto heurístico que finja venir del modelo.

---

## 10. Comportamientos transversales (hora, Hevy, Traza, Wrapped, ntfy)

- **Zona horaria y corte de día:** todo se ancla a la zona configurada (por defecto **`Europe/Madrid`**), gestionando correctamente los cambios de hora (DST).
- **Hevy:** sube sesiones con al menos 1 serie/ruta completada **siempre como borrador privado**, sin notas personales (solo la *obsesión musical* de los últimos 7 días si usas Traza). Nunca sobrescribe entrenos ya subidos salvo que pidas explícitamente una copia nueva.
- **Traza Music:** analiza ventanas de **`2 h` antes de dormir** para cruzarlas con HRV y sueño, y selecciona la *obsesión reciente de 7 días* sin repetir canción entre posts de Hevy. Cachea datos (7 días para pasado, 5 min para hoy) y si Traza cae usa lo cacheado sin romper nada.
- **Petao Wrapped y Ficha RPG:** la vista previa se cachea **`6 h`** (y si cambia el toggle de Salud o llega petición con `useLlm=1` sobre una preview determinista, se actualiza). Del **1 al 15 de enero** muestra el banner anual (solo para años con actividad real; los snapshots vacíos no contaminan el selector ni el banner) y entre el **1 (desde las `09:00` locales) y el 7 de enero** congela el resumen definitivo (con push `ntfy` e idempotencia). Los *Best Efforts* de la slide cardio excluyen ciclismo igual que `/routes`, la escalada sin grado no se etiqueta como «Sin grado», y al re-tirar la Ficha RPG (`reroll`), si LM Studio no está disponible responde error (`503`) conservando la ficha previa sin sobrescribirla. La ficha RPG acota sus 6 atributos entre **`15` y `99`** y asigna rareza según sesiones totales (`<30` común, `>=30` raro, `>=80` épico, `>=150` legendario).
- **Recordatorio de perímetros (`ntfy`):** avisa el día **anterior** (víspera) y el **mismo día** según tu cadencia configurada; si ya te pasaste de fecha, no reenvía en bucle.

### 10.1. Emparejamiento y duplicados con Google Health

- **Qué se puede enlazar:** únicamente entrenos de **fuerza** y **escalada indoor** (siempre del mismo tipo entre sí).
- **Requisitos de la sesión del reloj:** debe durar al menos **`3 min`** o traer calorías (`calories_kcal`).
- **Prioridad 1 — Ventana de 2 horas:** si el hueco entre el fin de una sesión y el inicio de la otra es **`<= 2 horas`** (o se solapan), se emparejan priorizando sesiones de `>= 5 min`, mayor solape, menor hueco y mayor duración.
- **Prioridad 2 — Mismo día (fallback):** si no encajó en las 2 horas, busca una sesión del mismo `date_iso` (eligiendo la más cercana en hora de inicio).
- **Telemetría GPS/FC:** al fusionar, la telemetría solo se traslada si la sesión destino aún no tiene datos propios (nunca sobrescribe).

### 10.2. Modo offline y sincronización con Wear OS

- **Cola offline al guardar:** si terminas un entreno sin cobertura o falla la red, Petao guarda la petición en IndexedDB (con respaldo de identificador único `clientRequestId` para no duplicar la sesión al reintentar) y la reenvía al recuperar conexión.
- **Fusión entre móvil y reloj (Wear OS):**
  - Solo se fusionan borradores que compartan el mismo `clientRequestId` y tipo de sesión (`strength` o `indoor_climbing`).
  - Los conflictos se resuelven **serie a serie / ruta a ruta**: gana la que tenga el `updatedAtMs` más reciente.
  - Los ítems que borras se guardan en una lista de los últimos **`200`** borrados para que **no «resuciten»** desde el otro dispositivo, y los presets de aviso de descanso se sincronizan como `[0, 60, 90, 120, 180, 240]` s (`restAlertSec`).
  - La hora de inicio de la sesión siempre conserva la más temprana de ambos.

---

## 11. Más ejemplos resueltos paso a paso

### 11.1. «Escalo hoy y quiero hacer espalda mañana: ¿qué me frena?»
- Al terminar escalada hoy, antebrazos, espalda, bíceps y core reciben las series equivalentes de la sesión convertidas a **series secundarias (`equivSets × 0.5`)** dentro de toda la **ventana de 7 días** (`168 h`, alimentando `acuteFatigueByMuscle` con su curva de decaimiento y `effectiveSets7d`). Si la escalada ocurrió en los últimos 2 días (`<= 48 h`), además activa el indicador `recentSecondaryFromClimbing`.
- Mañana, si alguno de esos músculos cae por debajo del **`45%`** de frescura, el Pre-Workout marcará **`deload`** para ese ejercicio (`-10%` de carga o `-15%` de reps, RIR 3) aunque tu HRV y tu sueño estén perfectos.
- En el modo libre por frescura (`free_freshness`), la app restará **`35` pts** por cada músculo fatigado a tu rutina de tirón y probablemente te sugerirá antes una rutina de empuje o pierna.

### 11.2. «Tengo una molestia leve (1/3) vs moderada (2/3) vs alta (3/3)»
- **Leve (`1/3`):** se guarda en tu check-in e historial, pero **no** cambia el color del semáforo, **no** frena el `push` y **no** confirma un retroceso de fuerza.
- **Moderada (`2/3`):** si afecta a la rutina elegida, pone el semáforo en **ámbar** (evita `push`, te pide consolidar con RIR 2–3). Si además caíste `>= 5%` en la última sesión de un ejercicio de esa zona, convierte un *bajón puntual* en **`retroceso (molestia)`**.
- **Alta (`3/3`):** si afecta a la rutina elegida, pone el semáforo en **rojo** y fuerza **`deload`** en los ejercicios afectados (los no afectados quedan en `hold`). Si afecta a otra zona distinta, deja el semáforo en **ámbar**. En el optimizador de rutinas, tanto la molestia moderada (`2/3`) como la alta (`3/3`) bloquean propuestas de parche sobre esa zona.

### 11.3. «Cómo nace, se confirma y se cae una regla del Playbook»
1. **Descubrimiento con FDR:** el *Scientist* evalúa todas las plantillas candidatas sobre los últimos **120 días** aplicando **FDR Benjamini-Hochberg (`q = 0.15`)** y exigiendo `|Cliff's d| >= 0.33`.
2. **Validación 70/30 y aprobación en 1 clic:** calcula las medianas de referencia exclusivamente sobre el **primer 70%** (*train*, sin fuga) y comprueba la réplica en el **30% más reciente** (*test*) con `n_test >= 5` por grupo, `|Cliff's d test| >= 0.20` y purga de frontera (`lagDays`). Al confirmarse entra en el Playbook en estado **`observing`** para que tú la actives en **1 clic** cuando quieras que influya en el Pre-Workout.
3. **Vigilancia continua:** cada ciclo compara tus últimos **45 días** contra el histórico de 120:
   - Si una regla `active` se debilita → pasa a **`observing`**.
   - Si desaparece o se invierte → pasa a **`drifted`**.
   - Si tú la archivas a mano → **nunca** se reactiva sola.

### 11.4. Otras salvaguardas v1.6 (Opción A)
- **Readiness, semáforo unificado y deriva 90d:** Salud, Analítica y Pre-Entreno comparten un único contrato de semáforo (`evaluateUnifiedTrafficLight`), con mínimo **5 días** para calcular z-scores robustos, extrapolación proporcional de la deuda de sueño 7d en semanas parciales y detección de **deriva autonómica a 90 días** (cuando la media 7d cae `>= 12%` en HRV o sube `>= 4 bpm` en FC de reposo pese a que la ventana de 30d se haya adaptado). Una caída aislada de HRV entre `z = -1.5` y `-1.99` (con FC de reposo, sueño y ACWR normales) marca **ámbar**, no rojo sistémico; la deuda de sueño 7d `>= 240 min` activa **ámbar**.
- **Carga multisport, ACWR y poda de señales:** en cardio/otros, la carga usa **zonas de FC** (`0.55/0.95/1.35/1.75` pts/min), minutos activos o FC media (fallback `0.9 pts/min` en lugar de `0.35`). En fuerza, diferencia ejercicios **multiarticulares** (`6.6` base) de aislamiento pequeño (`4.8` base). El **ACWR** exige al menos **2 semanas de base crónica previa** y >=3 sesiones antes de mostrar ratio. Se han retirado las 4 señales celebratorias redundantes (`sleep_recovery_step`, `autonomic_resilience`, `training_consistency`, `neat_goal_hit`) para no diluir alertas reales.
- **e1RM, mancuernas unilaterales y frescura continua:** `e1RM` mantiene Epley exacto hasta **15 repeticiones** y amortigua ligeramente por encima (`15 + (reps - 15) * 0.25`). Los ejercicios unilaterales detectados por nombre (p. ej. *a una mano*, *alterno*, *búlgara*) no se multiplican por `2x` en mancuernas. La frescura muscular (`muscle-freshness.ts`) usa **decaimiento exponencial continuo** (vidas medias `30 h` para grupos grandes/axiales y `22 h` para pequeños), ponderado por proximidad al fallo (`RIR`) y sin la doble penalización por volumen semanal. En escalada, la frescura del bloque queda limitada por el **antebrazo** como cuello de botella.
- **Pre-Workout seguro y preset `essential` por defecto:** la bonificación por antigüedad de rutina (`rotationDays`) tiene un **tope de 14 días** (`+112 pts`) y una molestia severa `3/3` penaliza `-110 pts` para evitar que una rutina antigua desplace a una sana. En la prescripción de ejercicios se prioriza el ***top set*** real frente a *back-offs* ligeros de altas repeticiones y nunca se mezclan historiales de equipamientos incompatibles. La auditoría de rutinas arranca por defecto en modo **`essential`** (16 subgrupos clave + señales de evolución).
- **Curvas de volumen, matrices 2×2 y `Scientist`:** `computeMuscleVolumeCurves` descuenta la deriva basal global, excluye semanas de descarga (`< 0.6 × media`), evalúa la ventana posterior de 14 días ponderada por series y exige **`>= 14` semanas válidas**, **Mann-Whitney `p <= 0.05`** y **`Cliff's d >= 0.45`** para emitir una banda óptima (`MC3` baja de `42%` a **`7.0%`** en Time-Machine). Las matrices `2×2` suben a `n >= 10` por celda usando **medianas** y **se retiran del prompt/evidencias del Coach IA**. Las correlaciones parciales, comparaciones condicionadas y el *Scientist* ajustan por autocorrelación AR(1) (**`nEff`**) + **FDR `0.15`**, con purga exacta de frontera en `splitIso`, `drift` 45d a **`n >= 6`** y poda de *lag shopping* redundante (`MC1` baja a **`1.0%`**).
- **Peso EMA continuo en tiempo, mesetas y BIA:** la EMA de peso aplica $\alpha(\Delta t) = 1 - (1 - 0.2)^{\Delta t}$ para responder con realismo tras huecos de varios días. El ritmo semanal (`weeklyRateKg`) se unifica en todos los módulos mediante regresión robusta **Theil-Sen sobre 28 días** (exigiendo `>= 3` pesajes y `>= 12–14` días para erradicar picos calóricos falsos de `±770 kcal/d`). El detector de mesetas añade una **guardia macro de 28 días** contra retención de agua transitoria y acota la amplitud EMA (`<= 0.5% BW`, `MC2 = 2.0%`). En ventanas cortas de **30 días**, se bloquean las etiquetas alarmistas de partición BIA (`catabolic_cut` / `hyper_bulk`) y `biaVsRfmDeltaPct` exige `<= 14` días entre peso/BIA y cintura.
- **Sincronización en vivo Web ↔ Wear OS:** cada bloque de ejercicio lleva su propio **`uid`** (permitiendo duplicar el mismo ejercicio en bloques distintos) con sellado **`structureUpdatedAtMs`** y tombstones atómicos de bloque. El polling es adaptativo: **`6–8 s`** en uso activo o con cambios pendientes y **`24 s`** en reposo.

---

## 12. Glosario rápido en lenguaje llano

| Término | Qué significa para ti en la práctica |
|---|---|
| **e1RM (bruto)** | Estimación de cuánto levantarías a 1 repetición según el peso y las reps de tu mejor serie del día. |
| **e1RM ajustado por RIR** | Lo mismo, pero sumando las reps que te dejaste en recámara (hasta 4) para ver tu fuerza real aunque no llegases al fallo. |
| **RIR** | Repeticiones en recámara: cuántas más podrías haber hecho con buena técnica (`0` = al fallo). |
| **ACWR** | Relación entre lo que entrenaste los últimos 7 días y tu media semanal de las 3 semanas anteriores (`0.8–1.3` = zona normal). |
| **`z-score` (`z`)** | Cuánto se desvía un dato de hoy (HRV, FC reposo, respiración) respecto a tu normalidad habitual (`|z| >= 1.5` es ya una desviación clara). |
| **Readiness** | Puntuación 0–100 de cómo de recuperado estás hoy (parte de 70 y ajusta por HRV, FC reposo, deuda de sueño y biosensores). |
| **MEV / MRV** | Mínimo de series semanales para progresar (MEV) y máximo antes de no recuperar bien (MRV). |
| **EMA (peso)** | Media suavizada de tu peso que da más importancia a los pesajes recientes y filtra los picos de agua/sal. |
| **Deriva cardíaca** | Cuánto te sube el pulso en la segunda mitad de una sesión cardio para mantener el mismo ritmo (`> 8%` = fatiga aeróbica o calor). |
| **Flash** | Ruta de escalada completada al **primer intento**. |
| **Brote verde** | Señal positiva cuando, tras venir arrastrando deuda de sueño u horarios irregulares, logras una buena noche de recuperación. |
| **Playbook** | Lista de patrones personales tuyos ya validados en tus propios datos (el Coach solo inyecta los `active` relevantes en tu Pre-Workout). |

---

## 13. Tabla resumen: casos borde, sorpresas y puntos ciegos

| Caso borde / sorpresa | Qué hace realmente Petao | Qué te conviene hacer |
|---|---|---|
| **Pirámide con serie de aproximación sin `C`** (`50×11 → 60×10 → 60×6`) | `repDropPct` compara solo 1.ª vs última serie efectiva; como `50 → 60` es +20% (> 5%), devuelve `null` y no detecta el `-40%` en `60 kg`. | Marca las aproximaciones submáximas como **`C` (calentamiento)**. |
| **Serie `F` (fallo) con RIR vacío** | e1RM ajustado y contador de fallos sí la tratan como fallo, pero la carga ACWR la cuenta como RIR 2 (`6.2` pts) en vez de RIR 0 (`7.0` pts). | Pon siempre **`0` en RIR** al marcar `F`. |
| **RIR vacío en todo el ejercicio + pirámide** | `avgRir` es `null` y `repDropPct` es `null`; ambos filtros pasan y el Pre-Workout puede recomendar `push` demasiado pronto. | Rellena el RIR al menos en las series efectivas exigentes. |
| **Ver detalle en el Coach IA (`inspect_exercise_deep`)** | El modelo no recibe `setType` (`F` / `D` / `normal`) ni tiempos de ciclo. | El RIR `0` le sirve de pista fiable para saber cuándo hubo fallo. |
| **Primer día de un ejercicio o escalada** | Nunca marca PR (se usa como línea base). | Es normal; los PRs saltan desde tu segunda sesión. |
| **Tiempos de `ciclo` entre series** | Se muestran en vivo y se guardan, pero no cambian carga, fatiga ni progresión. | Tómalos como referencia de ritmo personal en el gimnasio. |
| **Caminata ligera en Google Health** | Se descarta al importar si dura `< 30 min` o no supera ningún umbral de esfuerzo/distancia. | Normal para evitar llenar el historial con recados cortos. |
| **Alejarse de la meta de peso en meseta** | Un ritmo negativo hacia la meta también cumple `< 0.1% / semana`. | Fíjate en la tendencia EMA y en el aviso completo, no solo en la palabra «meseta». |
| **Pre-Workout con > 8 ejercicios** | El briefing compacto del LLM solo recibe los 8 primeros objetivos. | Los objetivos deterministas de cada tarjeta sí cubren toda la rutina. |
| **Sin módulo de Salud activo** | El semáforo funciona con carga, check-ins y molestias; la IA no te reprocha la falta de sueño/HRV. | Registra check-ins rápidos para afinar las recomendaciones. |
