# Feature Specification: Corrección del Pipeline de Ingestión y Scraping para el Panel de Observabilidad

**Feature Branch**: `024-fix-data-ingestion-pipeline`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "feature: fix-data-ingestion-pipeline — Investigate and fix the observability dashboard's data ingestion and scraping pipeline. There is an issue with the scheduled automatic execution: the expected Sunday execution was not reflected in the frontend observability dashboard. Requirements: Investigate the complete ingestion and scraping workflow. Identify why the expected Sunday automatic execution was not picked up. Verify the scheduling mechanism, execution triggers, data collection, processing, persistence, and dashboard data availability. Identify whether the issue is related to scheduling, execution failures, scraping, ingestion, or data synchronization. Implement a reliable fix that prevents similar failures. Ensure that failed executions can be detected and properly reported. Preserve existing ingestion behavior and avoid duplicate data processing. Define acceptance criteria covering successful scheduled executions, failure detection, data consistency, and regression testing. Do not assume the root cause. The investigation must establish it. Do not implement anything yet. Only produce the specification."

---

## Diagnóstico de Causa Raíz: Pipeline de Ingestión, Scraping y Visibilidad en el Panel

A partir de la auditoría integral de extremo a extremo del flujo completo de ingestión y scraping —abarcando programación automática, disparadores de ejecución, recolección de datos externos, procesamiento y validación, persistencia y disponibilidad de telemetría en el panel de observabilidad— se determinó con evidencia empírica que la ejecución automática del domingo **sí se disparó y ejecutó**, pero el problema responde a una combinación de **fallas de sincronización y disponibilidad de datos hacia el panel** agravadas por **deficiencias de detección de fallos, resiliencia de recolección y coordinación de concurrencia**:

| Etapa Auditada | Hallazgo Empírico | Clasificación |
| --- | --- | --- |
| **1. Programación automática** | El disparo semanal programado para los domingos (02:00 UTC) **sí se ejecutó** en las últimas cinco semanas, incluida la corrida del domingo `2026-11-29` (iniciada a las `09:44 UTC` y finalizada a las `10:03 UTC`, con demora habitual de cola en la plataforma de automatización). No obstante, no existe monitoreo de cumplimiento de ventana programada ni alerta cuando una corrida esperada se atrasa o no se registra. | Operativa con demora de cola; falta supervisión de ventana esperada |
| **2. Disparadores y aislamiento de procesos** | La corrida automática semanal se ejecuta en un **proceso independiente y efímero** fuera del servidor web principal. Al finalizar el proceso efímero, toda la telemetría recolectada en su memoria volátil se descarta permanentemente y nunca llega al servidor web que atiende el panel de observabilidad. | **Causa raíz principal (Sincronización de datos)** |
| **3. Disponibilidad de datos en el panel** | (a) El servidor web únicamente expone contadores volátiles en memoria inicializados en cero y nunca lee ni sincroniza los registros persistidos de ejecuciones de ingestión; además, cualquier reinicio del servidor borra el historial visible. (b) Tras habilitar la protección de acceso administrativo sobre la telemetría del servidor, el cliente del panel de observabilidad no envía las credenciales administrativas de sesión al solicitar las métricas, impidiendo que la tarjeta reciba datos incluso de corridas locales. | **Causa raíz principal (Disponibilidad en el panel)** |
| **4. Persistencia de metadatos de ejecución** | El historial persistido de ejecuciones registra únicamente totales agregados y una lista heterogénea de detalles, pero omite datos esenciales para la observabilidad: tipo de disparador (programado vs. manual), duración por liga, tasa de asociación por liga, conteo de incidentes por liga, estado individual por liga (aprobada, rechazada o fallida) y diferenciación explícita entre fallo normal, resultado parcial/degradado y recuperación por atasco. | **Causa raíz secundaria (Persistencia incompleta de telemetría)** |
| **5. Recolección de datos externos (Scraping)** | En la corrida del domingo `2026-11-29`, las cuatro primeras ligas (Premier League, La Liga, Serie A y Bundesliga) recolectaron y publicaron `1.774` jugadores, pero **Ligue 1 fue bloqueada por una verificación anti-bot** durante el descubrimiento de equipos. El proceso esperó un único intervalo fijo sin comprobar si el bloqueo se resolvió ni reintentar, devolvió cero equipos de forma silenciosa y rechazó la liga con `0` jugadores. En semanas previas (por ejemplo, domingo `2026-11-08`), el mismo patrón afectó a 4 de las 5 ligas (`447` jugadores totales). | **Causa raíz contribuyente (Resiliencia de scraping)** |
| **6. Procesamiento, validación y detección de fallos** | (a) **Enmascaramiento silencioso de fallos**: el pipeline finaliza como "exitoso" y reporta terminación satisfactoria en la tarea programada aun cuando una o varias ligas (o incluso las 5 ligas con `0` jugadores procesados) son rechazadas por cobertura insuficiente, porque la validación de cobertura global mínima (`2.000` jugadores) nunca se invoca y las ligas rechazadas no degradan ni fallan la corrida ni registran incidentes/duración en métricas. (b) Una tasa de asociación inferior al `85%` solo emite advertencia pero no bloquea la publicación degradada de la liga. (c) La sincronización previa del catálogo externo captura errores por liga sin propagar fallos críticos, reportando éxito con cero jugadores. (d) Un error inesperado en una liga aborta el procesamiento de las ligas restantes. (e) La protección contra ejecuciones concurrentes no es atómica y la rutina de arranque del servidor marca incondicionalmente cualquier ejecución en progreso como fallida sin verificar si pertenece a un proceso activo ni si superó un umbral seguro de inactividad, exponiendo corridas legítimas a ser abortadas falsamente ante reinicios o procesos paralelos. | **Causa raíz contribuyente (Detección de fallos e integridad operativa)** |

La especificación siguiente resuelve de manera integral estas causas raíz: convierte la persistencia auditable en la fuente de verdad compartida entre ejecuciones efímeras, manuales y el panel de observabilidad; restaura y enriquece la disponibilidad de telemetría en el panel; elimina el enmascaramiento silencioso de fallos; fortalece la resiliencia de recolección y la exclusión mutua segura; y preserva intacta la idempotencia de las estadísticas ya ingestadas.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Reflejo Confiable de Ejecuciones Programadas y Manuales en el Panel de Observabilidad (Priority: P1)

Como administrador del sistema que supervisa el panel de observabilidad, quiero que todas las ejecuciones del pipeline de ingestión y scraping —especialmente las ejecuciones automáticas programadas de los domingos realizadas en procesos independientes, así como las ejecuciones manuales— queden reflejadas de forma automática, persistente y consistente en la tarjeta de "Pipeline de Ingestión y Scraping", sobreviviendo a cierres de procesos efímeros y reinicios del servidor, para poder verificar con certeza si la actualización semanal se ejecutó y con qué resultado.

**Why this priority**: Es el síntoma directo reportado por el usuario. Mientras el panel dependa exclusivamente de contadores volátiles en memoria del servidor web y falle al enviar credenciales administrativas al solicitar telemetría, las ejecuciones automáticas semanales nunca serán visibles en el panel.

**Independent Test**: Puede verificarse ejecutando una corrida automática programada en un proceso independiente (separado del servidor web), reiniciando el servidor web y consultando el panel de observabilidad con una sesión administrativa válida, comprobando que la tarjeta muestra el conteo actualizado de ejecuciones, la marca temporal y el tipo de disparador de la última corrida, y el desglose completo por liga (duración, tasa de asociación, incidentes y estado).

**Acceptance Scenarios**:

1. **Given** que una ejecución automática programada del domingo se completa en un proceso independiente y persiste su resultado y telemetría por liga, **When** un administrador autenticado abre o actualiza el panel de observabilidad sin reiniciar ni re-ejecutar nada manualmente, **Then** la tarjeta "Pipeline de Ingestión y Scraping" refleja la ejecución completada en los contadores agregados, muestra la fecha/hora y el origen ("Programado") de la última corrida y presenta la duración, la tasa de asociación y los incidentes de cada una de las 5 ligas.
2. **Given** que el servidor web se reinicia o se redespliega luego de una o más ejecuciones programadas o manuales previas, **When** el administrador consulta nuevamente el panel de observabilidad, **Then** los totales históricos de ejecuciones (exitosas, parciales/degradadas, fallidas y recuperadas de atasco), los incidentes y el último rendimiento por liga se conservan intactos sin reiniciarse a cero.
3. **Given** un administrador autenticado con sesión vigente accediendo al panel de observabilidad, **When** el panel solicita la telemetría de métricas y estado del pipeline de ingestión, **Then** la solicitud incluye las credenciales administrativas válidas de la sesión activa y obtiene la información completa sin errores de autorización ni pérdida de las demás tarjetas del panel.
4. **Given** que un administrador dispara una ejecución manual desde el sistema, **When** la corrida finaliza, **Then** el panel de observabilidad refleja dicha corrida con origen "Manual" junto con el acumulado histórico sin sobrescribir ni duplicar ejecuciones programadas anteriores.

---

### User Story 2 - Detección Precisa y Reporte Explícito de Fallos, Degradaciones y Retrasos de Programación (Priority: P1)

Como operador o administrador de la plataforma, quiero que cualquier fallo total, fallo parcial por liga rechazada, degradación por baja cobertura o baja asociación, fallo en la sincronización previa del catálogo o ausencia/retraso de la ejecución automática semanal esperada sea detectado con precisión y reportado de forma inequívoca tanto en el resultado de la tarea programada como en el panel de observabilidad, para evitar falsos "exitosos" y poder actuar oportunamente ante incidentes reales.

**Why this priority**: Las corridas del `2026-11-29` (1 liga rechazada con 0 jugadores, 1.774 jugadores globales) y del `2026-11-08` (4 de 5 ligas rechazadas, 447 jugadores globales) finalizaron falsamente como "exitosas", ocultando degradaciones graves en los datos que alimentan las cotizaciones del marketplace.

**Independent Test**: Puede verificarse simulando cinco escenarios independientes: (a) rechazo de una liga por cobertura insuficiente, (b) rechazo de todas las ligas (0 jugadores procesados), (c) tasa de asociación por debajo del umbral mínimo en una liga, (d) fallo total en la sincronización previa del catálogo externo y (e) superación de la ventana semanal esperada sin una ejecución reciente exitosa; comprobando en cada caso la clasificación exacta del estado, el reporte de error/alerta en el panel y el resultado fallido o degradado del proceso ejecutado.

**Acceptance Scenarios**:

1. **Given** una ejecución programada en la que 4 ligas aprueban cobertura y asociación pero 1 liga (por ejemplo, Ligue 1) es rechazada por cobertura insuficiente o bloqueo anti-bot, **When** finaliza el pipeline, **Then** las 4 ligas válidas publican sus datos, la liga rechazada mantiene intactos sus datos previos, la corrida **no** se clasifica como plenamente exitosa sino como **parcial/degradada**, se contabiliza el incidente en la liga afectada junto con su motivo legible y el panel de observabilidad destaca visualmente la degradación y la liga afectada.
2. **Given** una ejecución en la que ninguna liga supera las validaciones (0 jugadores procesados) o ocurre un fallo crítico que impide publicar datos válidos, **When** finaliza el pipeline, **Then** la corrida se persiste con estado **fallido**, el proceso de ejecución retorna un resultado de fallo no silencioso que marca la tarea programada como fallida, y el panel de observabilidad incrementa el contador de ejecuciones fallidas y muestra el motivo del fallo.
3. **Given** una ejecución en la que una liga obtiene una tasa de asociación inferior al umbral mínimo configurado (`85%`), **When** se evalúa la liga antes de publicar, **Then** el sistema rechaza la publicación de esa liga, registra el incidente y el motivo en la auditoría persistida, preserva intactos los datos vigentes previos de la liga y refleja el rechazo en el panel de observabilidad.
4. **Given** una ejecución donde el total global de jugadores procesados resulta inferior al umbral global configurado (`2.000` jugadores), **When** concluye el procesamiento de todas las ligas, **Then** el sistema detecta explícitamente el incumplimiento de cobertura global, registra el incidente global correspondiente y evita clasificar la ejecución como plenamente exitosa.
5. **Given** que falla la etapa previa de sincronización del catálogo de equipos y planteles para una o todas las ligas, **When** concluye esa etapa en la ejecución programada, **Then** los fallos por liga no se silencian como "éxito"; si todas las ligas fallan la etapa termina con error explícito, y si el fallo es parcial se registra una advertencia/incidente auditable antes de continuar o abortar según corresponda.
6. **Given** que han transcurrido más de 8 días (ciclo semanal de 7 días más 1 día de tolerancia operativa) sin una ejecución programada exitosa o que la última ejecución programada finalizó en estado fallido o parcial/degradado, **When** el administrador consulta el panel de observabilidad, **Then** la tarjeta de ingestión muestra un indicador claro de frescura/estado de la programación (al día, degradado, fallido o vencido/atrasado) con la fecha de última corrida y el resumen del problema detectado.

---

### User Story 3 - Resiliencia en Recolección, Aislamiento por Liga y Prevención de Procesamiento Duplicado (Priority: P2)

Como responsable de confiabilidad de datos, quiero que el pipeline maneje con mayor resiliencia los bloqueos transitorios del sitio fuente durante el descubrimiento de ligas, aísle fallos inesperados a nivel de cada liga sin abortar las demás y coordine de forma segura el acceso exclusivo a la ejecución para impedir corridas concurrentes duplicadas o cancelaciones falsas causadas por reinicios del servidor, preservando íntegramente el comportamiento idempotente existente.

**Why this priority**: Mejora la tasa real de éxito completo de las 5 ligas en cada ejecución semanal (atacando el bloqueo transitorio sufrido por Ligue 1) y elimina condiciones de carrera y falsas marcas de fallo que pueden interrumpir o duplicar el procesamiento de datos.

**Independent Test**: Puede verificarse simulando: (a) un desafío anti-bot o error transitorio de carga en el descubrimiento de una liga que se recupera en un reintento controlado, (b) un fallo irrecuperable en la segunda liga verificando que las ligas 1, 3, 4 y 5 completan normalmente, (c) dos disparos simultáneos del pipeline verificando exclusión mutua sin duplicación de trabajo ni de registros, y (d) el inicio de una instancia del servidor mientras una corrida válida está en progreso verificando que no marca falsamente la corrida activa como fallida.

**Acceptance Scenarios**:

1. **Given** que durante el descubrimiento de una liga aparece un desafío transitorio de verificación anti-bot o falla temporal de carga, **When** el extractor intenta obtener la estructura y equipos de la liga, **Then** el sistema verifica si la página efectivamente superó el desafío y aplica una política acotada de reintentos con espera controlada antes de declarar el descubrimiento fallido; si tras agotar los reintentos persiste el bloqueo, registra explícitamente el motivo del bloqueo como incidencia de esa liga en lugar de retornar silenciosamente cero resultados.
2. **Given** que ocurre una excepción inesperada al procesar una liga específica (por ejemplo, la segunda liga de las cinco), **When** el pipeline continúa su ejecución, **Then** el error queda aislado a esa liga (registrando su estado fallido, duración e incidente), sus datos previos permanecen inalterados y las restantes ligas continúan procesándose y publicándose normalmente.
3. **Given** que dos disparadores (por ejemplo, una ejecución programada y una solicitud manual simultánea, o dos disparos manuales concurrentes) intentan iniciar el pipeline al mismo tiempo, **When** el segundo disparador solicita ejecutarse, **Then** un mecanismo atómico de exclusión mutua impide la superposición, rechaza de forma controlada el segundo intento sin duplicar el procesamiento ni crear registros duplicados y preserva intacta la ejecución en curso.
4. **Given** que una ejecución válida y activa del pipeline está corriendo en un proceso independiente (cuya duración normal para 5 ligas puede superar los 15 minutos), **When** el servidor web principal se inicia, se reinicia o recibe una nueva consulta, **Then** el servidor **no** marca esa ejecución activa como atascada o fallida; solo se marcan como recuperadas por atasco (`recuperada_atasco`) aquellas ejecuciones cuya señal de actividad haya expirado realmente más allá de un umbral seguro superior al tiempo normal de ejecución y que no posean un bloqueo activo.
5. **Given** que una ejecución completa se ejecuta dos veces consecutivas con los mismos datos de origen (por ejemplo, reintento tras un incidente o corrida manual posterior a la dominical), **When** finaliza la segunda corrida, **Then** la cantidad total de registros de estadísticas por jugador y contexto permanece invariable sin generar duplicados ni alterar injustificadamente datos ya publicados.

---

### User Story 4 - Consistencia de Datos, Preservación del Comportamiento Existente y Pruebas de Regresión (Priority: P2)

Como equipo de ingeniería, quiero que todas las correcciones mantengan plena compatibilidad con la ingesta existente, las consultas de estadísticas de jugadores, el historial de ejecuciones, las cotizaciones dependientes de estadísticas y el resto de las tarjetas del panel de observabilidad, respaldadas por pruebas automatizadas de regresión que cubran ejecuciones programadas exitosas, detección de fallos, consistencia de datos y visualización en el panel.

**Why this priority**: El pipeline alimenta directamente las estadísticas de jugadores y el motor de cotizaciones del marketplace; introducir regresiones en la ingesta, en la idempotencia o en el resto del panel comprometería funcionalidades ya estabilizadas.

**Independent Test**: Puede verificarse ejecutando la suite completa de pruebas automatizadas (unitarias, de integración con persistencia real y de componentes/hooks del panel), validando escenarios de corrida exitosa completa, corrida parcial/degradada, corrida fallida, recuperación de corrida genuinamente atascada, reinicio del servidor con hidratación de métricas, doble ejecución idempotente y preservación intacta de todas las demás tarjetas y controles del panel de observabilidad.

**Acceptance Scenarios**:

1. **Given** la corrección aplicada al pipeline de ingestión y a la sincronización de telemetría, **When** se consultan las estadísticas individuales de jugadores y los cálculos de cotizaciones posteriores a una ejecución exitosa, **Then** los contratos de consulta, el modelo de identidad externa y la unicidad contextual de estadísticas continúan funcionando sin alteraciones ni pérdida de datos históricos.
2. **Given** la actualización del panel de observabilidad para reflejar ejecuciones persistidas y estados de fallo/degradación, **When** un administrador navega y utiliza el panel completo, **Then** las demás tarjetas (salud e infraestructura, marketplace y trading, cotizaciones, integraciones/caché/seguridad), la barra de navegación, el refresco automático/manual y la protección exclusiva para administradores operan sin regresiones.
3. **Given** la suite de pruebas de regresión del proyecto, **When** se ejecutan las verificaciones automatizadas tras la implementación, **Then** existen pruebas reproducibles que cubren explícitamente: (a) visibilidad en el panel tras ejecución programada en proceso separado y tras reinicio del servidor, (b) detección y reporte de fallos totales, parciales, baja cobertura, baja asociación y programación vencida, (c) idempotencia y exclusión mutua ante ejecuciones repetidas o concurrentes y (d) cumplimiento de la política de inmutabilidad de pruebas preexistentes.

---

### Edge Cases

- **Proceso programado ejecutado mientras el servidor web está apagado o en un entorno separado**: Cuando la corrida dominical finaliza en un proceso externo y el servidor web arranca horas después, la telemetría expuesta al panel MUST reflejar automáticamente la ejecución persistida sin requerir intervención manual ni re-ejecución.
- **Reinicio del servidor web durante una corrida programada en curso**: Si el servidor web se reinicia mientras el proceso externo está recolectando datos activamente (por ejemplo, en el minuto 12 de una corrida de 18 minutos), el servidor MUST reconocer que el bloqueo o latido de actividad sigue vigente y MUST NOT marcar la ejecución como fallida ni huérfana.
- **Abandono real del proceso de scraping por corte abrupto o timeout de la plataforma de ejecución**: Si el proceso externo muere abruptamente sin actualizar el estado final, una vez que el bloqueo exclusivo se libera y/o expira la ventana de latido de actividad, el sistema MUST detectar la ejecución huérfana, cerrarla en estado diferenciado de recuperación por atasco (`recuperada_atasco`) y reflejarla en el contador correspondiente del panel.
- **Fallo total de las 5 ligas (0 jugadores procesados)**: Si las 5 ligas son rechazadas por bloqueo anti-bot o falla de red, la ejecución MUST quedar marcada como `fallido` (nunca `exitoso`), el proceso programado MUST concluir con estado fallido y los datos vigentes previos de las 5 ligas MUST permanecer completamente intactos.
- **Fallo parcial de 1 a 4 ligas**: Si algunas ligas superan cobertura (`>= 350` jugadores con minutos) y asociación (`>= 85%`) y otras no, las ligas aprobadas MUST publicarse normalmente, las rechazadas MUST conservar sus datos previos intactos, y la corrida MUST registrarse con estado `parcial` (degradado), contabilizando las incidencias de cada liga rechazada y alertando explícitamente en el panel.
- **Ejecución duplicada o solapada por reintento manual de la tarea programada**: Si un operador dispara manualmente la ejecución mientras el cron semanal ya está corriendo (o dos disparos coinciden en el mismo instante), el bloqueo atómico de exclusión mutua MUST impedir la ejecución simultánea y evitar cualquier procesamiento duplicado.
- **Datos históricos persistidos antes de esta mejora (compatibilidad hacia atrás)**: Registros previos en el historial de ejecuciones que carezcan de metadatos estructurados por liga o de campo de disparador MUST interpretarse de forma segura sin producir errores de lectura ni valores inválidos o ausentes en las métricas ni en el panel de observabilidad.
- **Demora de cola en el disparo programado del domingo**: Si la plataforma de programación inicia la corrida varias horas después de la hora nominal del domingo (como ocurrió entre `02:00 UTC` y `09:44 UTC`), la ventana de frescura semanal (hasta 8 días desde la última ejecución satisfactoria) MUST evitar falsas alarmas de "vencido" mientras la corrida se complete dentro de la tolerancia esperada.
- **Sesión expirada o usuario sin privilegios administrativos en el panel**: Si la sesión administrativa expira mientras el panel está abierto o se intenta consultar la telemetría sin rol administrativo, el panel MUST informar el error de autorización de forma clara y localizada sin exponer datos ni romper la vista.

---

## Requirements *(mandatory)*

### Functional Requirements

#### Sincronización de Telemetría y Disponibilidad en el Panel de Observabilidad

- **FR-001**: El sistema MUST utilizar el historial persistido de ejecuciones de ingestión y scraping como fuente de verdad duradera para las métricas de observabilidad del pipeline, garantizando que las ejecuciones realizadas en procesos independientes o efímeros (como la tarea programada semanal) se reflejen automáticamente en el servidor web y en el panel de observabilidad.
- **FR-002**: El servidor web MUST reflejar el estado actualizado de las ejecuciones persistidas tanto al iniciar (sobreviviendo a reinicios y redespliegues) como ante nuevas ejecuciones completadas por procesos externos sin requerir reinicio del servidor ni sincronización manual.
- **FR-003**: El cliente del panel de observabilidad MUST incluir las credenciales administrativas vigentes de la sesión autenticada en todas las consultas hacia los recursos protegidos de métricas y estado del pipeline de ingestión, restaurando el acceso autorizado del administrador a la telemetría.
- **FR-004**: El panel de observabilidad MUST mostrar en la tarjeta "Pipeline de Ingestión y Scraping":
  - Contadores acumulados consistentes con la persistencia: ejecuciones exitosas, ejecuciones parciales/degradadas, ejecuciones fallidas, ejecuciones recuperadas de atasco e incidentes totales.
  - Resumen de la última ejecución registrada: fecha/hora de inicio y fin, tipo de disparador (programado, manual o independiente), estado final y total de jugadores procesados.
  - Estado de salud de la programación semanal (al día, degradado, fallido o vencido/atrasado respecto al ciclo de 7 días + 1 día de tolerancia).
  - Desglose por liga correspondiente a la última ejecución (o última corrida con datos por liga): estado individual (aprobada, rechazada o fallida), duración, tasa de asociación, conteo de incidentes y motivo resumido cuando la liga haya sido rechazada o haya fallado.
- **FR-005**: La sincronización entre persistencia y telemetría MUST mantener compatibilidad hacia atrás con registros históricos anteriores a esta mejora que carezcan de metadatos extendidos, evitando errores de cálculo o visualización.

#### Persistencia de Metadatos de Ejecución y Trazabilidad

- **FR-006**: Cada registro persistido de ejecución del pipeline MUST almacenar de forma estructurada, además de los campos existentes (identificador, inicio, fin, jugadores procesados, errores, estado y detalle):
  - El origen o disparador de la ejecución (`programado`, `manual` o `independiente`).
  - La diferenciación explícita de estados finales: `en_progreso`, `exitoso`, `parcial` (degradado), `fallido` y `recuperada_atasco`.
  - Un resumen estructurado por cada una de las 5 ligas configuradas con: código de liga, estado individual (`aprobada`, `rechazada` o `fallida`), duración en segundos, jugadores descubiertos, deduplicados, asociados y descartados, tasa de asociación porcentual, cantidad de incidentes y motivo de rechazo o fallo cuando aplique.
  - Una marca temporal de última actividad (latido/progreso) actualizada durante la corrida para distinguir ejecuciones activas de ejecuciones genuinamente atascadas.

#### Detección Precisa y Reporte de Fallos

- **FR-007**: El pipeline de ingestión MUST evaluar y aplicar explícitamente todas las reglas de validación configuradas en cada corrida:
  - Cobertura mínima por liga (por defecto `>= 350` jugadores con minutos).
  - Tasa mínima de asociación por liga (por defecto `>= 85%`), bloqueando la publicación de cualquier liga que no alcance este umbral y preservando sus datos vigentes previos.
  - Cobertura global mínima combinada (por defecto `>= 2.000` jugadores procesados en la corrida completa).
- **FR-008**: El pipeline MUST clasificar el estado final de cada ejecución de forma estricta y sin enmascaramiento silencioso:
  - `exitoso`: únicamente cuando todas las ligas configuradas aprueban sus validaciones y se cumple el umbral de cobertura global.
  - `parcial`: cuando al menos una liga aprueba y publica datos válidos, pero una o más ligas son rechazadas/fallan o no se alcanza el umbral de cobertura global.
  - `fallido`: cuando ninguna liga logra publicar datos válidos (0 ligas aprobadas / 0 jugadores procesados) o ocurre un fallo crítico global que impide completar el flujo.
- **FR-009**: Toda liga rechazada (por cobertura insuficiente o baja asociación) o fallida MUST registrar obligatoriamente su duración, su tasa de asociación real (o `0%`), su conteo de incidentes incrementado y el motivo descriptivo tanto en la persistencia estructurada como en la telemetría de observabilidad.
- **FR-010**: La ejecución automática programada (y la ejecución en modo independiente) MUST propagar un resultado de fallo explícito y no silencioso (marcando la tarea programada como fallida junto con el registro claro de la causa) cuando la ejecución finalice en estado `fallido`, y MUST emitir un reporte explícito y visible de degradación cuando finalice en estado `parcial`, evitando reportar silenciosamente como completamente saludable una corrida con fallos.
- **FR-011**: La etapa previa de sincronización del catálogo de equipos y planteles desde la fuente deportiva complementaria MUST detectar y reportar fallos por liga y MUST terminar con error explícito si falla completamente (sin retornar mensajes falsos de éxito ni ocultar errores de autenticación, red o cuota).

#### Resiliencia de Recolección, Aislamiento y Prevención de Duplicados

- **FR-012**: El mecanismo de descubrimiento de estructura y equipos por liga MUST validar si la respuesta externa logró superar una eventual verificación anti-bot o fallo transitorio de navegación, aplicando una política acotada de reintentos con espera controlada antes de desistir; si el bloqueo persiste, MUST registrar explícitamente la causa del bloqueo en lugar de silenciar una lista vacía de equipos.
- **FR-013**: El procesamiento de cada liga dentro de una corrida MUST estar aislado frente a excepciones inesperadas: un error irrecuperable en una liga MUST registrarse como fallo de esa liga preservando sus datos previos, sin abortar el procesamiento ni la publicación de las demás ligas restantes.
- **FR-014**: El inicio del pipeline MUST garantizar exclusión mutua atómica entre procesos (incluidos disparos programados, manuales e independientes) para impedir ejecuciones simultáneas y evitar procesamiento duplicado.
- **FR-015**: La detección y recuperación de ejecuciones atascadas o huérfanas MUST verificar que no exista un bloqueo activo y que la marca de actividad de la ejecución haya excedido un umbral seguro superior a la duración normal de una corrida completa (configurable y acorde al timeout operativo de la corrida), evitando que reinicios del servidor o procesos paralelos aborten o marquen como fallida una corrida legítima en progreso.
- **FR-016**: El pipeline MUST preservar íntegramente el comportamiento idempotente existente en la persistencia de estadísticas de jugadores (actualización por clave contextual única sin inserciones duplicadas) y en el enriquecimiento de identificadores externos del catálogo.

#### Compatibilidad y Verificación de Regresión

- **FR-017**: Todos los cambios MUST preservar la retrocompatibilidad de los flujos existentes: consulta de estadísticas por jugador, disparo manual administrativo, consulta del historial de ejecuciones, cálculo de cotizaciones basado en estadísticas y operación normal de todas las demás secciones y tarjetas del panel de observabilidad.
- **FR-018**: La solución MUST estar respaldada por pruebas automatizadas de regresión que validen:
  - Visibilidad en el panel de ejecuciones programadas originadas en procesos independientes y persistencia tras reinicios del servidor.
  - Clasificación exacta y reporte de fallos totales, ejecuciones parciales/degradadas, rechazo por baja cobertura, rechazo por baja asociación, fallos de sincronización previa y detección de programación vencida.
  - Exclusión mutua ante concurrencia, recuperación segura de ejecuciones genuinamente atascadas sin falsos positivos durante corridas activas e idempotencia ante re-ejecuciones consecutivas.
  - No regresión sobre pruebas y contratos preexistentes (respetando la política de inmutabilidad de tests del proyecto).

### Key Entities

- **Ejecución del Pipeline de Ingestión**: Registro persistido y auditable de cada corrida del proceso de recolección e ingestión de estadísticas. Incluye identificador único, origen de disparo (`programado`, `manual` o `independiente`), marcas temporales de inicio, última actividad y fin, estado final (`en_progreso`, `exitoso`, `parcial`, `fallido` o `recuperada_atasco`), totales de jugadores procesados y errores, resumen estructurado por liga y detalle de incidencias.
- **Resultado de Ingestión por Liga**: Registro estructurado asociado a una ejecución que resume el desempeño de cada una de las 5 ligas europeas: código de liga, estado individual (`aprobada`, `rechazada` o `fallida`), duración en segundos, conteo de jugadores descubiertos, deduplicados, asociados y descartados, tasa porcentual de asociación, cantidad de incidentes y motivo legible ante rechazo o fallo.
- **Estado de Salud de la Programación Semanal**: Vista consolidada derivada del historial persistido que indica si el ciclo semanal automático se encuentra al día, degradado (última corrida parcial), fallido (última corrida fallida) o vencido/atrasado (superado el ciclo de 7 días más 1 día de tolerancia sin corrida satisfactoria), junto con la marca temporal y el disparador de la última ejecución.
- **Estadística de Jugador** *(existente, preservada)*: Registro idempotente de métricas deportivas de rendimiento por jugador y contexto único (jugador, fuente, competencia, liga, temporada y etapa), publicado transaccionalmente por liga solo cuando la liga aprueba las validaciones.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El **100%** de las ejecuciones automáticas programadas completadas en procesos independientes se reflejan automáticamente en el panel de observabilidad (contadores de ejecución, marca temporal, origen, estado y desglose por liga) en el siguiente ciclo de actualización del panel sin intervención manual ni re-ejecución.
- **SC-002**: Tras el **100%** de los reinicios o redespliegues del servidor web, el panel de observabilidad conserva íntegramente los contadores acumulados, el estado de la última ejecución y el rendimiento por liga provenientes del almacenamiento persistente (0 pérdida de visibilidad por reinicio).
- **SC-003**: El **100%** de los escenarios de fallo simulados (fallo total con 0 jugadores, rechazo de 1 a 4 ligas por cobertura insuficiente o bloqueo anti-bot, rechazo por asociación menor al `85%`, incumplimiento de cobertura global menor a `2.000` jugadores y fallo total de sincronización previa) son detectados y clasificados con precisión (`fallido` o `parcial`, 0 falsos "exitosos") y reportan su causa legible en el panel de observabilidad.
- **SC-004**: El **100%** de las ejecuciones en progreso legítimas que duren dentro de la ventana operativa normal continúan sin ser marcadas falsamente como fallidas ante reinicios del servidor o consultas concurrentes, mientras que el **100%** de las ejecuciones genuinamente abandonadas tras superar el umbral de inactividad sin bloqueo activo son recuperadas y clasificadas como `recuperada_atasco`.
- **SC-005**: Ejecutar el pipeline de forma repetida con los mismos datos o disparar ejecuciones simultáneas produce **0** registros duplicados de estadísticas de jugadores y **0** corridas superpuestas activas al mismo tiempo.
- **SC-006**: Cuando el ciclo semanal automático supera los 8 días (7 días + 1 día de tolerancia) sin una ejecución satisfactoria o la última corrida finalizó degradada/fallida, el panel de observabilidad exhibe una alerta clara de estado en el **100%** de las visitas administrativas.
- **SC-007**: El **100%** de la suite de pruebas de regresión nueva y preexistente (cubriendo ejecuciones programadas exitosas, detección de fallos, consistencia/idempotencia de datos y visualización del panel) pasa sin regresiones y mantiene al menos el `80%` de cobertura en líneas y ramas sobre el código nuevo incorporado.

---

## Assumptions

- **Mismo almacén de datos persistente por entorno**: Se asume que, en cada entorno desplegado (por ejemplo, producción o staging), el proceso automático semanal programado y el servidor web principal que alimenta el panel de observabilidad comparten la misma base de datos relacional persistente; en entornos de desarrollo local apuntando a una base de datos local aislada, el panel reflejará las ejecuciones registradas en dicha base de datos local.
- **Continuidad del mecanismo de programación externa**: Se asume que la ejecución automática dominical continúa disparándose desde la automatización programada externa existente (con ejecución manual bajo demanda también habilitada), corrigiendo su detección de fallos, resiliencia y sincronización de telemetría a través de la persistencia compartida, sin requerir reemplazar la plataforma de automatización existente por un orquestador externo nuevo.
- **Umbrales de calidad vigentes**: Se mantienen por defecto los umbrales de validación definidos en la especificación de ingesta previa (`>= 350` jugadores con minutos por liga, `>= 85%` de tasa de asociación por liga y `>= 2.000` jugadores globales para las 5 ligas), permaneciendo configurables por entorno.
- **Ventana de tolerancia semanal**: Se adopta el criterio ya establecido en las especificaciones previas del proyecto de 7 días de periodicidad más 1 día de tolerancia operativa (8 días en total) para considerar vencida o atrasada la programación semanal, absorbiendo demoras normales de cola en la plataforma de programación.
- **Alineación con seguridad de telemetría y políticas de pruebas**: Se asume que el acceso a las métricas del servidor permanece restringido exclusivamente a cuentas activas con rol `ADMIN` (según la especificación `022-secure-metrics-endpoints`) y que toda prueba automatizada preexistente permanece inmutable salvo autorización explícita del usuario (Constitución, Principio IV).
- **Alcance acotado al pipeline de ingestión y su observabilidad**: Quedan fuera de alcance cambios en la lógica de cálculo de cotizaciones del marketplace, la reprogramación de horarios de otros procesos periódicos independientes (como recálculo de cotizaciones o equipo de la semana) y el envío de notificaciones por canales externos (correo electrónico, Slack o webhooks de terceros), enfocándose la notificación operativa en el resultado de la tarea programada, los registros de auditoría y el panel de observabilidad.
