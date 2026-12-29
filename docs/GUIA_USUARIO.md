# Guía de Usuario de Petao

Manual completo de referencia de **Petao**: qué hace cada botón, interruptor, estado cíclico, modal y sistema interno de la aplicación. Todas las capturas están generadas con una instancia demo local (sin datos personales reales).

> **¿Quieres entender cómo calculan tus datos los algoritmos y el Coach IA?** Consulta [`COMO_FUNCIONA_PETAO.md`](./COMO_FUNCIONA_PETAO.md) (explicado en lenguaje natural, con ejemplos y casos borde).

---

## Índice

1. [Acceso y navegación general](#1-acceso-y-navegación-general)
2. [Entrenar (`/`)](#2-entrenar-)
   - [Cabecera y lanzador rápido](#21-cabecera-y-lanzador-rápido)
   - [Banner «Mis métricas»](#22-banner-mis-métricas)
   - [Briefing Pre-entreno](#23-briefing-pre-entreno)
   - [Check-in diario](#24-check-in-diario)
   - [Cola offline y Wrapped](#25-cola-offline-y-aviso-de-wrapped)
   - [Constancia anual (Heatmap)](#26-constancia-anual-heatmap)
   - [Historial de sesiones y Debrief post-entreno](#27-historial-de-sesiones-y-debrief-post-entreno)
3. [Sesión activa de Fuerza](#3-sesión-activa-de-fuerza)
   - [Tipos de serie (`S1` / `1·C` / `1·D` / `1·F`)](#31-botón-de-tipo-de-serie-s1--1c--1d--1f)
   - [Controles de cada serie y comportamientos automáticos](#32-controles-de-cada-serie-y-comportamientos-automáticos)
   - [Cadencia, tiempos por serie y guardado](#33-cadencia-tiempos-por-serie-y-guardado)
4. [Sesión activa de Escalada indoor](#4-sesión-activa-de-escalada-indoor)
5. [Planificación y Rutinas (`/routines`)](#5-planificación-y-rutinas-routines)
   - [Secuencia semanal / Ciclo](#51-secuencia-semanal--ciclo)
   - [Mis Rutinas y Archivadas](#52-mis-rutinas-y-archivadas)
   - [Catálogo de ejercicios y biblioteca](#53-catálogo-de-ejercicios-y-biblioteca)
   - [Revisión de rutinas, cobertura y Arquitecto IA](#54-revisión-de-rutinas-cobertura-y-arquitecto-ia)
6. [Rutas y Cardio (`/routes`)](#6-rutas-y-cardio-routes)
7. [Cuerpo y Composición (`/body`)](#7-cuerpo-y-composición-body)
8. [Salud y Recuperación (`/health`)](#8-salud-y-recuperación-health)
9. [Coach IA (`/coach`)](#9-coach-ia-coach)
   - [Informe y Lentes](#91-informe-y-lentes)
   - [Playbook y Laboratorio de hipótesis](#92-playbook-y-laboratorio-de-hipótesis)
   - [Chat analítico](#93-chat-analítico)
10. [Ajustes, Integraciones y Backups (`/settings`)](#10-ajustes-integraciones-y-backups-settings)
11. [Petao Wrapped anual (`/wrapped`)](#11-petao-wrapped-anual-wrapped)
12. [Sistemas transversales (Offline, Hevy, Música, Glosario)](#12-sistemas-transversales)

---

## 1. Acceso y navegación general

![Pantalla de acceso a Petao](./guia/01-acceso.png)

- **Primer arranque (`setupRequired`)**: pide `Nueva contraseña` (mín. 4 caracteres) y `Repite la contraseña` → botón **`Crear acceso y entrar`**.
- **Inicios posteriores**: introduce tu `Contraseña` → **`Entrar`**.
- **Navegación escritorio**: barra lateral izquierda con botón para contraer/expandir el menú (guardado en el navegador), enlaces por módulo con color acento propio y **`Cerrar sesión`** (invalida sesión, limpia la caché de la API en el Service Worker y resetea preferencias locales de vista).
  - Si el **Módulo de Salud** está desactivado en Ajustes, se ocultan **Salud** y **Rutas y Cardio**.
- **Navegación móvil**: barra inferior fija de hasta 5 pestañas (Ajustes pasa al icono de engranaje en la cabecera superior; Rutas se accede desde una pestaña dentro de Salud).
- **Píldora flotante de entreno activo**: si tienes una sesión en curso y navegas a otra pantalla, aparece abajo una píldora pulsable (`<Nombre> · Volver`) que te devuelve directamente a `/` sin perder nada.
- **Banner offline / cola pendiente**: aparece automáticamente arriba si pierdes cobertura o hay sesiones esperando sincronización. Cuando vuelve la red muestra **`Sincronizar ahora`**.

---

## 2. Entrenar (`/`)

![Pantalla principal de Entrenar en escritorio](./guia/02-entrenar-desktop.png)

![Pantalla principal de Entrenar en móvil](./guia/03-entrenar-movil.png)

### 2.1. Cabecera y lanzador rápido

- **`Entreno libre`**: crea un borrador de fuerza vacío con la fecha de hoy (según tu zona horaria configurada, por defecto `Europe/Madrid`).
- **`Sesión de escalada`**: consulta el briefing pre-entreno de escalada (si hay red, con límite de 1,8 s) y abre un borrador con tu plan de calentamiento y bloques sugeridos.
- **En curso · `<reloj>` / `Editando escalada`**: sustituye a los botones anteriores mientras hay un borrador abierto y te lleva a la sesión activa.
- **Select `Ordenar rutinas por` + botón dirección (↑/↓)**: ordena las tarjetas por *Alfabético*, *Fecha de creación* o *Última fecha*. La preferencia se guarda en el navegador y en el servidor.
- **`+ Nueva rutina` / `Crear primera rutina`**: salta a `/routines` y abre directamente el formulario de nueva rutina.
- **`Entrenar`** (en cada tarjeta de rutina): inicia la rutina precargando automáticamente las series de tu **sesión anterior** (si el equipamiento es fijo o no hay variantes) y sobrescribiendo las series de trabajo al peso máximo previo (`normal`/`failure`) con la carga objetivo sugerida. Si ya tienes un borrador activo, pide confirmación antes de reemplazarlo.
- **`Escalar`**: equivalente a `Sesión de escalada`.

### 2.2. Banner «Mis métricas»

- Muestra 4 tarjetas configurables con un resumen rápido de tu estado.
- **Botón contextual dentro de cada tarjeta**: lanza la rutina recomendada, inicia escalada o navega al módulo correspondiente (`/routines`, `/body`, etc.).
- **`Personalizar`**: abre el modal **Configurar «Mis métricas»**:
  - **4 selectores (`Hueco 1` .. `Hueco 4`)**: elige qué métrica ocupa cada hueco (las ya elegidas aparecen deshabilitadas para evitar duplicados).
  - **`Objetivo semanal de entrenos`** (`1–14`, por defecto `3`): actualiza el anillo semanal y los avisos de ritmo.
  - **`Restablecer`**: devuelve localmente la combinación por defecto (no persiste hasta pulsar **`Guardar`**).
  - **`Guardar`**: persiste la configuración en ajustes.

### 2.3. Briefing Pre-entreno

- **Selector de sesión/rutina**: permite cambiar entre cualquiera de tus rutinas (etiquetadas como *Toca hoy*, *Recomendada* o *Alternativa fresca*) o *Escalada indoor*.
- **`Empezar <Rutina>` / `Empezar Escalada`**: lanza la sesión pasándole los objetivos sugeridos y el consejo táctico capturado.
- **`Cambiar hoy a <Alternativa>`**: aparece cuando la rutina que tocaba tiene un aviso de fatiga/molestia y existe una alternativa fresca.
- **Acordeón `Objetivos sugeridos (...)` / `Plan sugerido para Escalada indoor`**: despliega la tabla de cargas, repeticiones y RIR recomendados (o los colores e intentos de escalada).
- **`Analizar con IA` / `Regenerar IA`**: solicita al Coach IA un análisis táctico para la sesión de hoy. Si la conexión cae momentáneamente mientras piensa el modelo, la app sondea automáticamente hasta recuperar el resultado.

### 2.4. Check-in diario

Tarjeta pensada para registrar en pocos segundos cómo te encuentras hoy (o editar días pasados). Todos los cambios se **autoguardan** tras una breve pausa (~0,45 s en botones, ~0,65 s o al salir del campo en notas) e invalidan automáticamente telemetría, briefing, analítica y auditoría de rutinas.

- **Navegación de fecha**: **`Ayer`**, **`Hoy`**, **`<`**, selector de fecha y **`>`** (topado a hoy; no permite fechas futuras).
- **`Ocultar` / `Editar`**: colapsa la tarjeta a un resumen de una línea cuando ya tiene datos.
- **Escalas `Energía percibida` (1–5) y `Estrés percibido` (1–5)**: pulsar el número activo **lo desmarca** (`toggle`).
- **`Etiquetas del día`**:
  - Pulsa cualquier chip para activarlo/desactivarlo en ese día.
  - **`Gestionar` / `Listo`**: muestra iconos para archivar etiquetas personalizadas y una sección para restaurar las archivadas.
  - **`Nueva tag`**: crea una etiqueta personalizada (2–32 caracteres + categoría) y la marca automáticamente en el día activo.
- **`Molestias articulares / musculares`**: cada zona cicla en **4 estados** al pulsar:

  | Pulsación | Estado | Significado |
  | :---: | :--- | :--- |
  | 0 | Sin marcar | Sin molestia |
  | 1 | **Leve (1)** | Aviso suave |
  | 2 | **Moderada (2)** | Molestia clara a vigilar |
  | 3 | **Alta (3)** | Limitación importante |
  | 4 | Vuelve a Sin marcar | Limpia el registro |

- **`Añadir nota breve del día (opcional)`**: abre el campo de texto libre (máx. 500 caracteres).

### 2.5. Cola offline y aviso de Wrapped

- **Cola offline** (solo visible cuando no hay borrador activo y hay sesiones en cola):
  - **`Sincronizar ahora`**: intenta subir todas las sesiones pendientes.
  - **`Editar borrador`**: reabre la sesión congelando su duración original (`frozenDurationMinutes`).
  - **`Reintentar`** / **Papelera** (solo si falló de forma permanente): reencola o descarta definitivamente.
- **Aviso post-guardado**: tras guardar un entreno puedes pulsar **`Ver debrief`** o **`X`** para cerrarlo.
- **Banner `Tu Petao Wrapped <año> ya está disponible`**: abre `/wrapped/<año>`.

### 2.6. Constancia anual (Heatmap)

- **Botones `365d` y años**: cambian el rango del mapa de calor y guardan la preferencia.
- **Celdas**: al pasar el ratón o enfocar muestran fecha, nº de entrenos, minutos y desglose por tipo de actividad (los días con varias actividades dividen el color en gradiente).

### 2.7. Historial de sesiones y Debrief post-entreno

- **Título / flecha (`Expandir` / `Contraer`)**: despliega notas, series agrupadas por ejercicio y equipamiento (con estrella `★` en PRs), rutas de escalada, telemetría/mapa y banda sonora.
- **Botón `Hevy`**:
  | Estado visual | Qué ocurre al pulsar |
  | :--- | :--- |
  | `Hevy` (sin subir) | Sube la sesión como borrador privado a Hevy |
  | `Hevy` (con check, *synced*) | Pide confirmación y sube una **copia nueva** como borrador |
  | `Hevy · Mapear (N)` | Lleva a `/settings#hevy` para vincular ejercicios pendientes |
  | `Hevy · Subiendo…` | Informativo (no pulsable) |
  | `Hevy · Reintentar` | Reintenta la subida fallida sin confirmación |
- **`Ver ruta` / `Ver cardio`**: abre la sesión en `/routes?workout=<id>`.
- **`Debrief`**: abre el modal `PostWorkoutDebriefModal` con KPIs clave, subidas de 1RM estimado, recomendación de sueño y botón **`Analizar con IA` / `Regenerar IA`**.
- **`Editar rutas` / `Añadir rutas`** (solo escalada y sin borrador activo): edita las rutas de una sesión ya guardada.
- **`Repetir`**: crea un borrador nuevo con fecha de hoy copiando ejercicios/series o rutas (con checks desmarcados e intentos a `1`).
- **Papelera (`Eliminar sesión`)**: pide confirmación y borra la sesión en Petao (si estaba en Hevy, avisa que debes borrarla manualmente allí).

---

## 3. Sesión activa de Fuerza

![Sesión activa de fuerza en móvil mostrando S1, 2·C, 3·D y 4·F](./guia/04-entreno-activo-fuerza-movil.png)

### 3.1. Botón de tipo de serie (`S1` / `1·C` / `1·D` / `1·F`)

Pulsar el botón del número de serie cambia su **tipo en ciclo**:

`S1` (Normal) → `1·C` (Calentamiento) → `1·D` (Dropset) → `1·F` (Al fallo) → `S1`

| Estado | Etiqueta | Color | Efecto real en Petao |
| :--- | :--- | :--- | :--- |
| **`S1`** | **Normal** | Gris | Serie de trabajo estándar. Cuenta para volumen, series efectivas, récords (PRs), analítica y Coach IA. Si está en el peso máximo, recibe el objetivo sugerido de progresión. |
| **`1·C`** | **Calentamiento** | Ámbar | **Se excluye** de volumen efectivo, series efectivas, PRs, analítica, correlaciones, optimizador de rutinas, Coach IA, Wrapped y progresión sugerida. |
| **`1·D`** | **Dropset** | Cian | **Sí cuenta** como serie efectiva (volumen, PRs, analítica, Coach IA), pero el motor de objetivos sugeridos **no sobrescribe** su carga. Suma en la métrica de series *al fallo/dropset* de **Wrapped**. |
| **`1·F`** | **Al fallo** | Rojo/rosa | **Sí cuenta** como serie efectiva y **sí recibe** objetivo sugerido si va al peso máximo. Se registra aparte en `failureSetsCount` (analítica) y suma en *al fallo/dropset* de **Wrapped**. |

*(Si usas Hevy, el tipo de serie también se envía tal cual al exportar.)*

### 3.2. Controles de cada serie y comportamientos automáticos

- **`¿Calent.?`** (aparece solo): si una serie `normal` tiene peso > 0, RIR vacío o ≥ 4, y su peso es **≤ 68%** de alguna serie posterior del mismo bloque, Petao sugiere marcarla como calentamiento (`C`) con un toque.
- **Etiqueta `Ant: ...`**: muestra tu marca de la sesión anterior en esa misma posición de serie.
- **Input `RIR`**: repeticiones en recámara (acepta decimales, se acota a `0–10` al guardar).
- **Botón `X` (eliminar serie)**: si la serie está completada o tiene datos, pide confirmación; si está vacía, la borra al instante.
- **Botón `Copiar peso/valor anterior`**: aparece cuando la serie actual está vacía, no hay `Ant:` en esa posición y existe una serie previa con valor en el mismo bloque.
- **Controles de carga** (según el modo del ejercicio):
  - `weight` / `assisted`: `-10`, `-2,5`, campo numérico, `+2,5`, `+10`. (Si el equipamiento es **mancuerna**, el volumen en vivo multiplica automáticamente por **2**.)
  - `options`: botones de opción única (ej. color de banda).
  - `custom_number`: `-1`, campo numérico, `+1` (no suma al volumen en kg).
- **Controles de repeticiones**: `-1`, campo decimal (pasos de 0,5), `+1` y botón **`+½`** (añade o quita media repetición).
- **Botón `OK` / `Hecha`**: marca la serie como completada y guarda el instante exacto (`completedAt`). **Atajo automático**: si la marcas sin haber escrito peso o reps, Petao los autorrellena desde el peso copiable / marca anterior.
- **Select de equipamiento** (si el ejercicio no tiene equipamiento fijo): al elegirlo recarga la marca anterior y objetivo compatible de ese equipamiento. *Nota*: no podrás guardar un bloque con reps > 0 si no tiene equipamiento elegido.
- **Botones ↑ / ↓ y Papelera del bloque**: reordenan bloques o quitan el ejercicio (pide confirmación si ya tocaste o completaste alguna serie).
- **`Añadir serie`**, **`Añadir ejercicio a la sesión...`** (modal con buscador y filtros por músculo), **`Crear ejercicio`** (salta a `/routines` conservando tu borrador).

### 3.3. Cadencia, tiempos por serie y guardado

- **Cronómetro de sesión** (barra sticky superior): tiempo transcurrido desde el inicio (o duración congelada si viene de cola offline).
- **Temporizador entre series (`InterSetCadenceTimer`)**: aparece automáticamente tras marcar tu primer check verde (si está activo en Ajustes). Si supera **15 minutos (900 s)** pasa a estado neutro **`En pausa (>15m)`**.
- **Badge `X:XX ciclo`**: en cada serie completada muestra el tiempo entre el check anterior y este (solo si está entre 20 s y 15 min).
- **Checkbox `Guardar tiempos por serie`**: si lo desmarcas, oculta el temporizador y al guardar descarta los `completedAt` individuales (útil cuando registras una sesión a posteriori de golpe para no falsear descansos ni banda sonora). Si Petao detecta que marcaste ≥ 3 series seguidas en < 15 s, te muestra un aviso recomendando desmarcarlo.
- **`Guardar` / `Finalizar y guardar entreno`**:
  - Si ya marcaste al menos una serie como hecha **y** dejaste otras modificadas con reps > 0 sin marcar, te pregunta si quieres *Guardar solo marcadas* o *Incluir las editadas y guardar*.
  - Si no marcaste ningún check verde pero hay series con reps > 0, las guarda todas automáticamente como completadas.
- **`Descartar borrador`**: pide confirmación y borra la sesión en curso.

---

## 4. Sesión activa de Escalada indoor

![Sesión activa de escalada indoor en móvil](./guia/04b-entreno-activo-escalada-movil.png)

- **Barra sticky**: reloj (o *Editando rutas* si editas una pasada), temporizador entre rutas, contador `encadenadas/totales`, mejor grado en vivo y **`Guardar` / `Guardar offline`**.
- **Cabecera**: nombre, fecha y duración manual en minutos (*Auto* si lo dejas vacío).
- **Bloque `Plan de hoy`** (si viene con briefing): progreso frente al rango recomendado, límite de intentos por bloque y botón **`Precargar calentamiento (N rutas)`** (visible con 0 rutas).
- **Añadir rutas rápido**:
  - **7 botones de color (Natural Climb)**: añaden una ruta con ese color en 1 toque; muestran su rol si hay plan (*Calent.*, *Objetivo*, *Proyecto*).
  - **Input `Grado a mano` + `+ Añadir grado`** (o tecla `Enter`): valida el grado y crea la ruta.
  - **Chips de grados comunes**: añaden directamente ese grado.
- **Tarjeta de cada ruta (`R1`, `R2`...)**:
  - **`+1` (Duplicar)** y **`X` (Eliminar)**.
  - **7 toggles de color**: permiten combinar varios colores en un mismo bloque.
  - **Contador de intentos `-1` / `+1`** (1–100; avisa si supera el límite del plan por cuidado de piel/fatiga).
  - **Toggle `Proyecto / Intento` ↔ `Encadenada (Top)`**: alterna completada y registra/limpia `completedAt`.
  - **Nota por ruta**, **notas globales** y checkbox **`Guardar tiempos por ruta`** (idéntico al de fuerza).

---

## 5. Planificación y Rutinas (`/routines`)

![Pantalla de Planificación y Rutinas](./guia/05-rutinas.png)

### 5.1. Secuencia semanal / Ciclo

- **`Secuencia fija` / `Libre por frescura`**: elige si el recomendador de `/` sigue tu orden exacto o elige la rutina más fresca.
- **`Cargar rutinas actuales`** / **`Vaciar`**: rellena el ciclo con tus rutinas actuales o lo limpia.
- **Tarjetas `Día 1`, `Día 2`...**: admiten **arrastrar y soltar**, flechas para reordenar y `X` para quitar.
- **Rutinas disponibles**: pulsa **`+`** o arrastra para añadir al ciclo (máx. 21).
- **Política de salto** (en `Secuencia fija`):
  - *Recuperar pendiente*: si te saltas un día, mantiene la rutina pendiente.
  - *Seguir hacia delante*: avanza igualmente al siguiente paso del ciclo.

### 5.2. Mis Rutinas y Archivadas

- **`Nueva rutina`**: abre el editor inline (nombre, descripción, color, buscador de ejercicios con filtro muscular, `Series`, `Reps mín`, `Reps máx`, flechas ↑/↓ y papelera).
- **En cada tarjeta**: **`Entrenar`** (lanza la sesión), **Lápiz** (editar), **Archivo** (oculta de la auditoría y selector rápido sin borrar historial) y **Papelera** (elimina).
- **`Archivadas (N)`**: carpeta colapsable con **`Restaurar`** y eliminación definitiva.

### 5.3. Catálogo de ejercicios y biblioteca

- **`Revisar subgrupos`**: panel rápido para comprobar subgrupos primarios/secundarios de cada ejercicio.
- **`Biblioteca`**: abre un modal con ejercicios curados, búsqueda sin tildes, filtro por músculo, **`Seleccionar visibles`**, **`Limpiar`** y **`Añadir N ejercicios`**.
- **`Nuevo ejercicio`**: al escribir el nombre en creación, **autoinfiere** subgrupos y secundarios. También ofrece botón **`Auto-detectar`**, presets de opciones (`2 piernas, 1 pierna`, `Banda suave, Media, Fuerte`), chips manuales de subgrupos/músculos secundarios (`0,5×`) y métrica de carga.
- **En cada tarjeta**: **Lupa** (abre búsqueda en Google en nueva pestaña), **Gráfica** (abre `Evolución: <nombre>` con curva de progresión filtrable por equipamiento), **Lápiz** (editar) y **Papelera** (eliminar/archivar).

### 5.4. Revisión de rutinas, cobertura y Arquitecto IA

Desplegable colapsado por defecto (**`Revisión de rutinas y evolución · Abrir`**) con 3 pestañas:
- **`Señales`**: alertas de estancamiento, molestias, duración, escalada y frecuencia.
- **`Cobertura y ajustes`**: selector de preset de auditoría, chips de subgrupos pendientes con **`X`** para ignorarlos (y sección `Ignorados` para restaurarlos), y tarjetas con **`Aplicar a rutina`**.
- **`Huecos de catálogo`**: **`Rellenar todos los huecos (1 por subgrupo)`**, explorador inline de biblioteca y botones **`+ Crear`** individuales.
- **`Consultar Arquitecto IA`**: pide opcionalmente una indicación y genera propuestas aplicables en 1 clic (`Generar plan IA`).

---

## 6. Rutas y Cardio (`/routes`)

![Pantalla de Rutas y Cardio con telemetría y mapa](./guia/06-rutas-cardio.png)

*(Requiere tener activo el módulo de Salud; si está desactivado ofrece `Activar módulo de Salud` e `Ir a Ajustes`.)*

- **Pestañas superiores**: `Salud` (`/health`) | `Rutas y Cardio` (`/routes`).
- **Ventana temporal**: `30d` | `90d` | `365d` | `Todo`.
- **Visor principal (Hero)**: flechas **`‹`** / **`›`** para saltar entre rutas más reciente/antigua y botón **`Debrief IA`**.
- **Mapa interactivo (`WorkoutRouteMap`)**:
  - **Coloreado del trazado**: `Pulso` | `Ritmo` | `Altitud` (se deshabilita si faltan datos).
  - **Mapa base**: `Oscuro` | `Callejero` | `Radar` (vectorial offline; si fallan >3 teselas cambia automáticamente a `Radar` con botón `Reintentar`).
  - **Controles**: `+`, `−`, **Centrar ruta** y **Vista panorámica / compacta**. Soporta arrastrar, pellizco táctil, `Ctrl/Cmd + rueda` y *hover* sincronizado con la gráfica.
- **Telemetría y Replay**:
  - **`GPX` / `TCX`**: descarga directa del track.
  - **`Refrescar`**: fuerza recálculo desde el servidor saltándose la caché del Service Worker.
  - **`Replay` / `Pausar`**, velocidad cíclica **`1×` → `2×` → `3×` → `4×`** y deslizador de posición del recorrido.
  - **Gráfica sincronizada**: alterna `Pulso` | `Ritmo` | `Cadencia` y eje X (`km` | `min`).
- **Filtros y galería**: `Todas` | `Con GPS` | `<Subtipo>`, chips de zona explorada (activan/limpian filtro), toggle **`km` | `Carga`** en evolución semanal y récords outdoor pulsables.

---

## 7. Cuerpo y Composición (`/body`)

![Pantalla de Cuerpo y Composición](./guia/07-cuerpo.png)

- **`Perfil biométrico` / `Completar perfil`**: despliega fecha de nacimiento, sexo biológico, altura (cm) y peso objetivo (kg). Al pulsar **`Guardar perfil`** recalcula TMB, IMC, FFMI, WHtR, grasa RFM, FC máx. Tanaka y ETA de peso.
- **`Registrar medición` / `Cerrar registro`**: abre/cierra el formulario de peso, `% Grasa`, `Masa muscular`, nota y toggle **`+ Añadir perímetros (cm)`** (`Cintura`, `Pecho`, `Cadera`, `Brazo`, `Muslo`).
- **Ventana temporal**: `30d` | `90d` | `180d` | `365d` | `Todo`.
- **Gráfica de composición**: alterna **`EMA + Agua`** (peso bruto, media exponencial y ruido hídrico) | **`Magra vs Grasa`**.
- **Evolución de perímetros**: filtra entre `Todos` | `Cintura` | `Pecho` | `Brazo` | `Muslo` | `Cadera`.
- **Recordatorio de perímetros (`ntfy`)**: botón **`Registrar ahora`** (cuando toca o está atrasado), **`Cómo medir`** (guía desplegable) y **`Configurar` / `Activar`** (cadencia `7d/14d/21d/30d` o 7–60, horas de aviso víspera y día, próxima fecha, **`Probar aviso`** y **`Guardar recordatorio`**).
- **Historial antropométrico**: **Lápiz** (carga la fila en el formulario para editar) y **Papelera** (elimina tras confirmar).

---

## 8. Salud y Recuperación (`/health`)

![Pantalla de Salud y Recuperación en escritorio](./guia/08-salud.png)

![Pantalla de Salud y Recuperación en móvil](./guia/12-salud-movil.png)

- **Cabecera**: ventana temporal (`14d` | `30d` | `90d` | `365d`), **`Registro manual`** (12 campos biométricos; los vacíos respetan datos ya sincronizados) y **`Sincronizar`** (importa últimos 14 días desde Google Health).
- **Corredor autonómico**: pestañas **`VFC (ms)`** | **`FC reposo`** | **`Cuadrante 2D`**. En `Cuadrante 2D` tienes el toggle **`Trayectoria 7d`** y filtros interactivos por cuadrante (`Limpiar`).
- **Arquitectura del sueño y circadiano**:
  - Botón **`Meta <Xh Ym>`**: editor inline con presets de horas y pasos `− 15m` / `+ 15m` (rango 3–14 h).
  - Pestañas: **`Arquitectura`** | **`Horarios`** | **`Biosensores`**.
- **Heatmap multimétrico e inspector `Radiografía`**:
  - Selector de métrica: `Readiness` | `Sueño` | `VFC` | `Pasos` | `Kcal act.`.
  - Selector de año (`365d` o año concreto).
  - Al pulsar cualquier celda se abre la **Radiografía** del día con accesos directos a **`Editar check-in` / `+ Check-in`**, **`Editar día`** y enlaces a las sesiones/rutas de esa fecha.
- **Check-in diario integrado**: mismas funciones que en `/`.
- **Historial biométrico diario**: **Lápiz** (editar día) y **Papelera** (eliminar registro).

---

## 9. Coach IA (`/coach`)

![Pantalla del Coach IA](./guia/09-coach.png)

### 9.1. Informe y Lentes

- **3 pestañas principales**: **`Informe y Lentes`**, **`Playbook y Laboratorio`** (con badge de hipótesis abiertas / reglas con deriva) y **`Chat analítico`**.
- **Navegación temporal**: `‹`, `›`, **`Último`**, breadcrumbs **`Mes › Sem N › Día`** y tira de días/semanas (en vista mensual incluye toggle **`Calendario del mes`**).
- **`Generar` / `Regenerar`**: lanza el análisis del periodo con streaming en vivo. *(Si activas **Modo diagnóstico IA** en Ajustes aparecen también **`Probar`**, selección de modelo/servidor y el drawer diagnóstico con pasos del pipeline, JSON de entrada y comparador externo.)*
- **Señales deterministas**: tarjetas clicables que abren directamente el preset analítico afectado.
- **5 Lentes (presets)** con selector de ventana **`30d` | `90d`** y botón **`Analizar este preset con IA`**:
  - `Carga × Recuperación` (toggles `Carga entreno | Min activos` y `HRV | FC rep`)
  - `Sueño × Autonómico` (oculta si Salud está desactivado)
  - `Fuerza, Escalada y Cardio` (filtros de auditoría, `RoutinePatchCards` y Arquitecto IA)
  - `Composición y Energía` (toggle `Pasos | Kcal activas`)
  - `Sinergias 60–90d`
- **Chips de evidencia (`EvidenceChips`)**: pulsar cualquier chip abre un modal con los datos exactos y muestra que respalda la afirmación.
- **Valoración**: botones **`Útil`** y **`Flojo`** (toggle para deshacer).

### 9.2. Playbook y Laboratorio de hipótesis

- **`Descubrir patrones`**: busca correlaciones nuevas y reevalúa hipótesis.
- **`Reevaluar ahora`**: reevalúa las hipótesis abiertas y comprueba si alguna regla del playbook perdió vigencia (*deriva*).
- **Leyes confirmadas**: toggle **`Ver archivadas (N)` / `Ver activas`** y botón **`Archivar regla` / `Reactivar regla`**.
- **Laboratorio de Hipótesis**: **`Confirmar`**, **`Descartar`** o **`Reabrir`**.

### 9.3. Chat analítico

- **Barra lateral de hilos**: **`Nueva`** (crea conversación con el periodo actual como contexto), selector de hilo y papelera.
- **Preguntas sugeridas** en hilos vacíos, botón desplegable **`N consulta(s) a herramientas`** en respuestas del asistente, `EvidenceChips` clicables, botón flotante **`Ir al final`** y **`Enviar` / `Detener`** (cancela el streaming en curso).

---

## 10. Ajustes, Integraciones y Backups (`/settings`)

![Pantalla de Ajustes, integraciones y backups](./guia/10-ajustes.png)

0. **Idioma y formato regional (`ES`/`EN`)**: selector de idioma de interfaz, formato de fecha y reloj 12 h/24 h.
1. **Salud y Wearables (`#google-health`)**:
   - Switch **`Activar módulo de Salud y Wearables`** (guardado inmediato; muestra/oculta Salud y Rutas y controla el sync automático).
   - Switch **`Temporizador automático entre series y rutas`** (guardado inmediato).
   - Sync manual: **`Desde última`**, **`14d`**, **`365d`** y **`Todo`** (pide confirmación inline; hasta 10 años).
   - Credenciales OAuth2 Google Health (`Guardar credenciales`, `1. Autorizar con Google`, `Desconectar`, `Vincular` código/URL) y **Webhook** (`Generar token` / `Rotar token`).
2. **Coach IA**:
   - Activar módulo, generación automática al despertar, cierre nocturno automático y **Modo diagnóstico IA**.
   - URLs de LM Studio principal y alternativa con botones **`Probar`**, modelo principal y de embeddings, rondas máximas (2–10), horarios límite y metas (sueño, pasos/semana, peso).
   - **Notificaciones push (`ntfy`)**: servidor, topic, token Bearer (`Borrar`), URL base, **`Probar ntfy`** y toggles para análisis al despertar y recordatorio de perímetros.
   - Botón **`Guardar ajustes del entrenador`**.
3. **Música (Traza / Last.fm)**: activar integración, URL, token, **`Probar conexión`** y **`Guardar música`**.
4. **Hevy (`#hevy`)**: activar integración, subida automática como borrador privado, API key, **`Correspondencia de ejercicios (X/Y)`** (abre modal de mapeo con *Confirmar sugerencias claras*, buscador en Hevy y *Crear custom*), **`Publicar rutinas en "Petao"`**, **`Probar y sincronizar catálogo`** y **`Guardar Hevy`**.
5. **Mapas y Rutas GPS (`#maps`)**: clave API de CARTO (con botón ojo para mostrar/ocultar, `Quitar clave` y `Guardar clave`) y checkbox **`Nombre automático de zona (Nominatim)`**.
6. **API Externa (`/api/v1`) y Wear OS**: **`Generar token` / `Rotar token`** (visible una sola vez), **`Revocar`**, y emparejamiento del reloj **Wear OS** mediante código temporal de **6 dígitos** (5 min de validez).
7. **Seguridad y Backups**: **`Actualizar contraseña`**, **`Cerrar sesión`**, **`Crear backup ahora`** (copia SQLite en caliente; mantiene las 10 últimas) y enlace **`Descargar`** por cada backup.

---

## 11. Petao Wrapped anual (`/wrapped`)

![Pantalla de Petao Wrapped anual](./guia/11-wrapped.png)

- **Barras superiores de progreso**: pulsa cualquiera para saltar a esa diapositiva.
- **Barra de control**: selector de **año**, **`Recalcular Wrapped`** (regenera datos y narrativa IA), **`Pausar` / `Reanudar`** (avance automático cada 9 s; se pausa solo en la tarjeta RPG y la final) y **`×`** (vuelve a `/`).
- **Gestos y teclado**: mantener pulsado pausa; tap izquierda/derecha o swipe horizontal retrocede/avanza; teclas `←` / `→`, `Espacio` y `Escape`.
- **Tarjeta RPG**: cambia entre **`Ficha & Equipo`** y **`Crónica & Roast`** (`Crónica Épica` | `Roast sin piedad`), y botón **`Re-tirar dados`** (genera una nueva ficha con IA; si LM Studio no está disponible devuelve error `503` y conserva la ficha anterior).
- **Tarjeta final (póster 1080×1920)**: **`Descargar PNG`** y **`Compartir`** (Web Share API en móvil o descarga).

---

## 12. Sistemas transversales

- **Glosario contextual (`TermTooltip`)**: en toda la app los términos técnicos subrayados con puntos (`HRV`, `z`, `ACWR`, `RIR`, `1RM estimado`, `Deriva cardíaca`, `FFMI`, `TMB`, etc.) se pueden pulsar o pasar el ratón para leer su definición rápida.
- **Banda sonora (`WorkoutSoundtrackPanel`)**: dentro del detalle de cualquier sesión (o en Rutas) pulsa **`Ver banda sonora de la sesión`** para cruzar los temas escuchados durante el entreno con Traza Music / Last.fm (`Refrescar` y `Ver los N temas escuchados`).
- **Búsqueda de técnica (`ExerciseSearchButton`)**: el icono de lupa junto a un ejercicio abre en nueva pestaña una búsqueda directa en Google (`<nombre> ejercicio`) sin activar la tarjeta padre.
- **Modo Offline (PWA)**: las rutinas, catálogo y último briefing permanecen en caché del Service Worker. Si guardas una sesión sin cobertura, queda en cola persistente y se sincroniza automáticamente cuando vuelve la red.
