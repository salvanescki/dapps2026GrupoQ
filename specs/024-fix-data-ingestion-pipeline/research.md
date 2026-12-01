# Phase 0 Research: Corrección del Pipeline de Ingestión y Scraping para el Panel de Observabilidad

**Feature**: `024-fix-data-ingestion-pipeline`  
**Date**: 2026-12-01  
**Spec**: [spec.md](./spec.md)

## Resumen de Hallazgos Técnicos y Decisiones de Diseño

La investigación integral sobre el repositorio (`backend/`, `frontend/`, `.github/workflows/`, `postman/` y suites de pruebas existentes) confirmó las seis causas raíz documentadas en `spec.md` y permitió resolver todas las incógnitas técnicas preservando la arquitectura en 5 capas, el Rich Domain Model, las reglas de `dependency-cruiser` y la compatibilidad con la suite de pruebas preexistente.

---

### Decisión 1: Persistencia Compartida como Fuente de Verdad y Doble Canal de Observabilidad (`GET /metrics` + `GET /observability/ingestion`)

- **Decision**:
  1. Convertir la tabla PostgreSQL `ejecuciones_scraping` en la fuente de verdad compartida entre ejecuciones efímeras (GitHub Actions `run-scraper.js`), ejecuciones manuales (`POST /scraping/ejecutar`) y el servidor web principal.
  2. Agregar un endpoint REST dedicado `GET /observability/ingestion` (protegido por `@UseGuards(JwtAuthGuard, RolesGuard)` y `@Roles('ADMIN')`) que consulte el historial persistido a través de un servicio de aplicación (`IngestionObservabilityService`) y un modelo de dominio puro (`EvaluadorSaludIngestion`) y entregue el resumen enriquecido exigido por FR-004 (contadores por estado, última ejecución con disparador y marcas temporales, salud de la programación semanal 7+1 días y desglose completo por liga).
  3. Mantener simultáneamente sincronizadas las métricas Prometheus en `GET /metrics` mediante un mecanismo de *pre-scrape hooks* desacoplado en `AppMetricsService` (`registerPreScrapeHook` / `runPreScrapeHooks`) con caché TTL corto (5 s) y *singleflight*, evitando ciclos entre `ObservabilityModule` y `ScrapingModule`.
  4. La reconciliación de contadores Prometheus (`scraping_executions_total`, `scraping_incidents_total`) aplicará incremento por delta positivo (`max(0, dbCount - inMemoryCount)`), las gauges (`scraping_player_match_rate`) se actualizarán solo cuando existan ejecuciones persistidas y el histograma (`scraping_execution_duration_seconds`) registrará observaciones una única vez por `ejecucionId` no observada localmente.
- **Rationale**:
  - Prometheus en formato texto plano no permite modelar limpiamente timestamps de última ejecución, motivos legibles de rechazo por liga ni el estado de frescura semanal sin explosión de cardinalidad de etiquetas.
  - Exponer `GET /observability/ingestion` además de sincronizar `GET /metrics` garantiza: (a) visibilidad inmediata en el panel frontend con toda la riqueza de FR-004, (b) continuidad para consumidores Prometheus/Grafana tras reinicios o corridas en procesos efímeros, (c) ausencia total de doble conteo en ejecuciones manuales locales y (d) compatibilidad total con los tests preexistentes `scraping-metrics.integration.spec.ts` (donde la BD está vacía) y `modules-and-controllers.spec.ts` (que instancia `new MetricsController()` sin argumentos, usando `@Optional()`).
- **Alternatives considered**:
  - *Prometheus Pushgateway*: rechazado porque introduce infraestructura adicional no contemplada en el stack aprobado (PostgreSQL + Redis) y duplica el almacenamiento ya disponible en PostgreSQL.
  - *Solo Prometheus `/metrics` con etiquetas de texto libre*: rechazado por alta cardinalidad en motivos de error/timestamps y violación de buenas prácticas Prometheus.
  - *Agregar `RolesGuard` a `ScrapingController` existente*: rechazado porque `backend/test/integration/scraping/scraping.controller.spec.ts` (test inmutable por Constitución IV) firma JWTs sin insertar usuario en la tabla `usuarios`, lo cual fallaría ante la consulta de `RolesGuard`.

---

### Decisión 2: Extensión del Esquema de `ejecuciones_scraping` y Migración Retrocompatible

- **Decision**:
  - Crear la migración `1731000000000-enhance-scraping-executions-observability.ts` (registrada en `backend/src/config/database.config.ts`) que amplía `ejecuciones_scraping` de forma 100% retrocompatible con registros previos:
    - Ampliar `estado` de `VARCHAR(20)` a `VARCHAR(30)` (necesario para `'recuperada_atasco'`, 17 caracteres, y margen seguro) con `CHECK` o validación de dominio permitiendo `'en_progreso' | 'exitoso' | 'parcial' | 'fallido' | 'recuperada_atasco'`.
    - Agregar `disparador VARCHAR(20) NOT NULL DEFAULT 'manual'` (valores `'programado' | 'manual' | 'independiente'`).
    - Agregar `ultimo_latido TIMESTAMPTZ` (backfill con `COALESCE(fin, inicio)` para filas existentes y `NOT NULL DEFAULT NOW()`).
    - Agregar `resumen_ligas JSONB NOT NULL DEFAULT '[]'::jsonb` para persistir el arreglo estructurado de `ResumenLigaEjecucion` por las 5 ligas.
    - Agregar índice parcial único `uq_ejecuciones_scraping_unica_en_progreso` sobre `((true)) WHERE estado = 'en_progreso'` **o** reforzar exclusión mutua con PostgreSQL Advisory Lock (ver Decisión 4) + índice compuesto `(disparador, inicio DESC)` para consultas rápidas de frescura semanal.
  - **Nota sobre índice único parcial vs. tests existentes**: se verificó `ejecucion-scraping.repository.spec.ts` y `scraping.service.spec.ts` — ningún test crea dos filas `'en_progreso'` simultáneamente en BD; aun así, combinar PostgreSQL Advisory Lock con índice único parcial `CREATE UNIQUE INDEX IF NOT EXISTS uq_ejecuciones_scraping_en_progreso ON ejecuciones_scraping ((1)) WHERE estado = 'en_progreso'` brinda defensa en profundidad atómica a nivel relacional (A.C.I.D.).
- **Rationale**:
  - Preserva todos los campos previos (`id`, `inicio`, `fin`, `jugadores_procesados`, `errores`, `estado`, `detalle`) garantizando compatibilidad con `GET /scraping/ejecuciones`, `GET /scraping/ejecuciones/:id` y los registros históricos sin `resumen_ligas` (FR-005).
  - Para registros históricos previos con `resumen_ligas = []`, `EvaluadorSaludIngestion` reconstruye de forma segura cualquier resumen disponible desde entradas estructuradas previas en `detalle` o devuelve una vista parcial degradada sin producir `NaN`/`undefined`.
- **Alternatives considered**:
  - *Tabla hija `ejecuciones_scraping_ligas`*: evaluada, pero `JSONB` estructurado en `resumen_ligas` (5 elementos fijos por corrida) evita joins complejos, mantiene la atomicidad de lectura/escritura del agregado `EjecucionScraping` en una sola fila y simplifica la retrocompatibilidad con el mapper existente.

---

### Decisión 3: Clasificación Estricta de Estados, Validación de Umbrales y Compatibilidad con Tests Preexistentes

- **Decision**:
  1. Incorporar en `EjecucionScraping` (capa de dominio) el método rico `clasificarYCerrar(...)` y los estados `'parcial'` y `'recuperada_atasco'`, además de `finalizarParcial()` y `finalizarRecuperadaAtasco()`.
  2. Incorporar `minTasaAsociacion` (por defecto `85`, configurable vía `WHOSCORED_MIN_TASA_ASOCIACION`) en `ScrapingConfig` junto con `minJugadoresPorLiga` (`350`) y `minJugadoresGlobal` (`2000`).
  3. En `ScrapingService.procesarLiga(...)`:
     - Envolver cada liga en `try/catch` independiente (FR-013) para que una excepción inesperada en una liga marque únicamente esa liga como `'fallida'`, registre su duración e incidente, preserve sus estadísticas previas y permita continuar con las restantes.
     - Cuando los umbrales de calidad están activos (`minJugadoresPorLiga > 0`):
       - Evaluar cobertura por liga (`>= minJugadoresPorLiga`); si falla, marcar liga `'rechazada'`, registrar duración, tasa `0%`, incidentes y motivo legible, sin publicar.
       - Evaluar asociación local (`>= minTasaAsociacion`, calculada sobre la tasa final tras matching + respaldo de normalización); si falla, **bloquear publicación** (`rechazada_baja_asociacion`), preservar datos previos de esa liga, registrar duración, tasa real, incidentes y motivo legible.
     - Evaluar cobertura global (`validarCoberturaGlobal`) al finalizar todas las ligas cuando `minJugadoresGlobal > 0 && minJugadoresPorLiga > 0`.
     - Clasificar estado final vía `ejecucion.clasificarYCerrar(...)`:
       - `exitoso`: todas las ligas configuradas `'aprobada'` y cobertura global válida.
       - `parcial`: `>= 1` liga `'aprobada'`, pero `>= 1` liga `'rechazada'`/`'fallida'` o cobertura global insuficiente.
       - `fallido`: `0` ligas `'aprobada'` (incluyendo 0 jugadores procesados) o fallo crítico global.
     - Si todas las ligas fallaron por excepción no controlada (`ligasAprobadas === 0 && primerErrorCritico`), relanzar `primerErrorCritico` tras persistir `'fallido'` (mantiene compatibilidad exacta con `scraping-metrics.spec.ts` L90-98).
  4. **Excepción autorizada bajo Constitución IV**: El usuario autorizó explícitamente actualizar únicamente las 2 aserciones de estado de recuperación de atasco en `backend/test/unit/scraping/scraping.service.spec.ts` (líneas 207 y 224: de `'fallido'` a `'recuperada_atasco'`) para alinear la entidad `EjecucionScraping` con FR-006 y SC-004. En `scraping-metrics.spec.ts` (línea 54), `ScrapingService` invocará `finalizarRecuperadaAtasco` si existe en el objeto y mantendrá respaldo defensivo a `finalizarFallido`, preservando dicho test 100% intacto.
  5. En `backend/test/unit/scraping/scraping.service.spec.ts` (L79-86, L116-137), `scraping-resilience.spec.ts` (L82-89) y `scraping-metrics.spec.ts` (L64-88), dichos tests sobrescriben explícitamente `config.minJugadoresPorLiga` como `undefined` o `0` para probar el pipeline en modo unitario sintético con 1–4 jugadores; mantener las puertas de cobertura/asociación estrictas vinculadas a `minJugadoresPorLiga > 0` (siempre `350 > 0` en ejecución real) conserva el 100% de esos tests sin modificación.
- **Rationale**:
  - Elimina por completo el enmascaramiento silencioso de fallos (FR-007, FR-008, FR-009) en todas las ejecuciones reales y pruebas de integración, manteniendo intacta la suite histórica y acotando la única modificación de test a las 2 líneas explícitamente autorizadas por el usuario.
- **Alternatives considered**:
  - *Guardar `recuperada_atasco` solo en un campo secundario dejando `estado = 'fallido'`*: descartado tras confirmación explícita del usuario a favor de un modelo de dominio limpio y fiel a FR-006.

---

### Decisión 4: Exclusión Mutua Atómica con PostgreSQL Advisory Lock y Recuperación Segura Basada en Latido (*Heartbeat*)

- **Decision**:
  1. Adoptar el patrón ya probado en el proyecto (`QuotesSchedulerService` lock `20261101`, `TeamOfTheWeekSchedulerService` lock `20261102`) asignando un **PostgreSQL session-level Advisory Lock dedicado** `SCRAPING_ADVISORY_LOCK_ID = 20261103` (adquirido sobre una conexión `QueryRunner` dedicada durante toda la ejecución de `ejecutarPipeline` y liberado en `finally`).
  2. Combinar el advisory lock con la restricción única parcial en PostgreSQL sobre `estado = 'en_progreso'` (`uq_ejecuciones_scraping_en_progreso`). Si `pg_try_advisory_lock(20261103)` retorna `false` (o la inserción choca con el índice único), lanzar `ConflictException('Ya existe una ejecución de scraping en progreso.')` inmediatamente sin tocar ni abortar la corrida activa.
  3. Actualizar `ultimo_latido` en la fila `ejecuciones_scraping` al inicio y al completar cada liga (vía `ejecucion.registrarLatido()` + `ejecucionRepo.guardar(ejecucion)`).
  4. En `recuperarEjecucionesAtascadas()` (invocada en `onModuleInit()` y al iniciar `ejecutarPipeline`):
     - Primero verificar si el advisory lock `20261103` está activamente retenido por otro proceso (consultando `pg_locks` o intentando `pg_try_advisory_lock` + `pg_advisory_unlock` de forma no bloqueante): **si está retenido, NO marcar la ejecución como atascada** (hay un proceso vivo ejecutando).
     - Segundo, verificar `ejecucion.estaExpirada(staleTimeoutMs)` usando `ultimoLatido ?? inicio` contra un umbral seguro configurable `WHOSCORED_STALE_EXECUTION_TIMEOUT_MS` (por defecto `45 * 60 * 1000` ms = 45 minutos, alineado con `timeout-minutes: 45` de GitHub Actions y mayor a la duración normal de ~18–20 min de 5 ligas; además menor a 60 min por lo que el test unitario de 1 hora en `scraping.service.spec.ts` sigue clasificándola como expirada).
     - Solo si **no hay lock activo Y el latido expiró** (o el stub unitario carece de `inicio`/`ultimoLatido`), cerrar cada ejecución huérfana en estado `'recuperada_atasco'`, persistirla y registrar la métrica `'recuperada_atasco'`.
- **Rationale**:
  - Resuelve tanto la condición de carrera de disparos simultáneos (FR-014) como el defecto crítico actual donde reiniciar la API o lanzar `run-sync-players.js` abortaba falsamente una corrida legítima en progreso (FR-015, SC-004).
  - Usa exclusivamente PostgreSQL A.C.I.D., respetando Backend Stateless (Constitución I) y funcionando de forma idéntica entre contenedores, procesos efímeros de GitHub Actions y múltiples réplicas.
- **Alternatives considered**:
  - *Lock distribuido en Redis (Redlock)*: rechazado porque en `whoscored-scraper.yml` el proceso efímero no siempre requiere Redis y PostgreSQL ya es dependencia obligatoria con soporte nativo de advisory locks transaccionales/de sesión que se liberan automáticamente ante caída abrupta del proceso.

---

### Decisión 5: Resiliencia de Descubrimiento en WhoScored y Propagación Explícita de Fallos en Runners & Workflow

- **Decision**:
  1. En `WhoScoredPlaywrightService.descubrirEstructuraCompeticion(config)`:
     - Detectar explícitamente si la página cargada presenta una página de bloqueo/verificación intersticial o error transitorio de navegación (título `"Just a moment"`, texto `"security verification"` / `"Access Denied"` / `"Attention Required"` / HTTP `403`/`503`).
     - Aplicar una política acotada de reintentos con espera controlada configurable (por defecto `WHOSCORED_DISCOVERY_MAX_RETRIES = 3`, backoff exponencial acotado entre intentos en contexto limpio — sin intentar resolver ni evadir CAPTCHAs/Turnstile).
     - Si tras agotar los reintentos la página sigue bloqueada o sin estructura válida, **no devolver silenciosamente `equipos: []` sin diagnóstico**: poblar un campo diagnóstico explícito `bloqueoDetectado` / `motivoBloqueo` en `EstructuraCompeticionWhoScored` (y en `extraerEstadisticasLigaPorEquipos` propagar un error/resultado diagnosticado cuando `equipos.length === 0 && motivoBloqueo`), de modo que la liga registre exactamente `"Bloqueo anti-bot persistente durante el descubrimiento de equipos"` en sus incidentes y `resumenLigas`.
     - Conservar intacto el comportamiento cuando no hay bloqueo detectado ni `page.evaluate` (compatibilidad 100% con `whoscored-descubrimiento.spec.ts`).
  2. En `SincronizacionJugadoresService.sincronizarLigasYPlanteles()` (FR-011):
     - Registrar por cada liga su resultado (`ligasExitosas`, `ligasFallidas: { codigo, mensaje }[]`) y un `estado` (`'exitoso' | 'parcial' | 'fallido'`).
     - Si **todas** las ligas fallan (`ligasExitosas.length === 0`), lanzar una excepción explícita en lugar de devolver un mensaje de éxito.
     - Si fallan `1..4` ligas (`estado === 'parcial'`), conservar `mensaje: 'Sincronización de jugadores completada exitosamente.'` por compatibilidad con el test inmutable `sincronizacion-jugadores.service.spec.ts` L147, exponiendo además `ligasFallidas` y `estado: 'parcial'` para que `run-sync-players.ts` emita advertencias explícitas auditables (y `::warning::` en GitHub Actions).
  3. En `backend/src/run-scraper.ts` y `backend/src/run-sync-players.ts` (FR-010, FR-011):
     - Mover `await app.close()` a un bloque `finally` en ambos scripts para garantizar liberación ordenada de pools y conexiones.
     - En `run-scraper.ts`: soportar `SCRAPING_TRIGGER` (`programado` por defecto para mantener compatibilidad con `run-scraper.spec.ts`, o `independiente` si se invoca manualmente fuera de cron). Evaluar el `EjecucionScraping` retornado:
       - Si `ejecucion?.estado === 'fallido'`: registrar resumen detallado de causa y retornar código de salida `1` (fallo explícito no silencioso de la tarea programada).
       - Si `ejecucion?.estado === 'parcial'`: emitir advertencia estructurada explícita (incluyendo ligas rechazadas/fallidas y anotación `::warning::` cuando `GITHUB_ACTIONS=true`) y retornar `0` (o `1` solo si `SCRAPING_FAIL_ON_PARTIAL=true` — por defecto `0` con degradación explícita conforme a FR-010, que exige fallo de tarea en `fallido` y reporte explícito y visible de degradación en `parcial`, evitando perder los datos válidos ya publicados).
     - En `.github/workflows/whoscored-scraper.yml`: agregar paso de resumen en `$GITHUB_STEP_SUMMARY` (`if: always()` o desde el script) y pasar las nuevas variables configurables opcionales (`WHOSCORED_MIN_JUGADORES_LIGA`, `WHOSCORED_MIN_JUGADORES_GLOBAL`, `WHOSCORED_MIN_TASA_ASOCIACION`, `WHOSCORED_STALE_EXECUTION_TIMEOUT_MS`, `SCRAPING_TRIGGER`).
- **Rationale**:
  - Cumple estrictamente FR-010, FR-011 y FR-012 sin implementar ningún bypass de CAPTCHA y preservando `run-scraper.spec.ts`, `run-sync-players.spec.ts` y `sincronizacion-jugadores.service.spec.ts`.
- **Alternatives considered**:
  - *Fallar el job completo de GitHub Actions también en estado `parcial`*: descartado como comportamiento por defecto porque FR-010 distingue explícitamente entre `fallido` (marcar la tarea programada como fallida) y `parcial` (emitir reporte explícito y visible de degradación), aunque se deja opcional vía `SCRAPING_FAIL_ON_PARTIAL`.

---

### Decisión 6: Autenticación Administrativa y Enriquecimiento Retrocompatible del Panel de Observabilidad Frontend

- **Decision**:
  1. En `frontend/src/api/observabilityApi.ts`:
     - Actualizar la firma de `obtenerMetrics(signal?: AbortSignal, tokenDeAcceso?: string | null): Promise<string>`: construir `headers` incluyendo `'Authorization': \`Bearer ${tokenDeAcceso}\`` **solo si `tokenDeAcceso` está presente y no vacío**. Cuando se llama sin token (como en el test inmutable `observabilityApi.test.ts`), `headers` permanece exactamente `{ Accept: 'text/plain' }`.
     - Mapear respuestas HTTP `401` y `403` con mensajes claros y localizados en español (por ejemplo, `"Sesión expirada o credenciales inválidas. Iniciá sesión nuevamente como administrador."` / `"Acceso denegado. Se requiere rol de administrador para consultar la telemetría."`).
     - Agregar método opcional `obtenerResumenIngestion?(signal?: AbortSignal, tokenDeAcceso?: string | null): Promise<ResumenIngestionApiResponse>` en `ObservabilityApi` e implementarlo en `ObservabilityApiClient` apuntando a `GET ${BASE_URL}/observability/ingestion` con `Authorization: Bearer <tokenDeAcceso>`.
  2. En `frontend/src/hooks/useObservability.ts`:
     - Obtener `tokenDeAcceso` mediante `useContext(AuthContext)?.tokenDeAcceso` (idéntico al patrón usado en `useAdminGovernance.ts`, **nunca** `useAuth()` que lanzaría error en tests unitarios sin `AuthProvider`), con override opcional vía `options?.tokenDeAcceso` y respaldo de `StorageService.obtenerSesion()?.tokenDeAcceso` únicamente cuando no hay un mock de `apiClient` o cuando hay sesión almacenada.
     - En cada ciclo de refresco, ejecutar en paralelo `Promise.allSettled([readiness, liveness, metrics, resumenIngestion])`:
       - Si `api.obtenerResumenIngestion` existe y responde `200`, fusionar los datos persistidos en `metricas.ingestion` (y construir `metricas.ingestion` incluso si `/metrics` falló parcialmente o está en cero), garantizando que el panel muestre contadores persistidos, ejecuciones parciales, última ejecución, salud semanal y desglose enriquecido por liga.
       - Si `api.obtenerResumenIngestion` no está definido en un mock preexistente (tests inmutables de `useObservability`), continuar funcionando exclusivamente con `/metrics` sin errores.
  3. En `frontend/src/types/observability.types.ts` y `frontend/src/components/admin/observability/ScrapingMetricsCard.tsx`:
     - Extender `MetricaDeIngestion` exclusivamente con campos **opcionales** (`ejecucionesParciales?`, `ultimaEjecucion?`, `saludProgramacion?`, `resumenLigas?`, `fuenteDatos?`) para preservar 100% la compatibilidad de tipos y renderizado con `ScrapingMetricsCard.test.tsx`.
     - En `ScrapingMetricsCard`:
       - Mostrar el contador de `Ejecuciones Parciales` cuando esté presente (o junto al resto de estados).
       - Mostrar badge/banner de salud de la programación semanal (`Al día`, `Degradado`, `Fallido`, `Vencido`, `Sin ejecuciones`) con la explicación legible.
       - Mostrar resumen de la última ejecución (fecha/hora de inicio y fin, disparador `"Programado"` / `"Manual"` / `"Independiente"`, estado final y jugadores procesados).
       - Mostrar por cada liga su estado individual (`Aprobada`, `Rechazada`, `Fallida`), duración, tasa de asociación, conteo de incidentes y motivo resumido cuando haya rechazo o fallo.
- **Rationale**:
  - Restaura de inmediato las 4 tarjetas basadas en Prometheus tras Feature `022` (resolviendo el 401 silencioso) y entrega toda la visibilidad de FR-003 y FR-004 sin romper un solo test preexistente del frontend (`observabilityApi.test.ts`, `useObservability.test.ts`, `useObservability-stability.test.ts`, `ScrapingMetricsCard.test.tsx`, `ObservabilityView.test.tsx`).
- **Alternatives considered**:
  - *Usar `useAuth()` en `useObservability`*: rechazado porque rompe los 3 archivos de tests existentes que renderizan `useObservability` fuera de `AuthProvider`.
  - *Leer únicamente `StorageService` dentro de `ObservabilityApiClient.obtenerMetrics()`*: evaluado como respaldo, pero recibir `tokenDeAcceso` explícitamente desde el hook (vía `AuthContext`) es más limpio, determinista y seguro para tests unitarios donde `localStorage` está vacío.

---

### Decisión 7: Sincronización OpenAPI (Swagger) y Colección Postman

- **Decision**:
  - Documentar completamente `GET /observability/ingestion` con decoradores `@ApiTags('Observabilidad')`, `@ApiBearerAuth()`, `@ApiOperation`, `@ApiResponse` (200, 401, 403) en `ObservabilityIngestionController`.
  - Actualizar `GET /scraping/ejecuciones` y `GET /scraping/ejecuciones/:id` en Swagger con los nuevos campos aditivos (`disparador`, `ultimoLatido`, `resumenLigas` y estados `'parcial'`, `'recuperada_atasco'`).
  - Agregar en `postman/collection.json` (carpeta `"8. Observabilidad"`) las solicitudes y scripts `pm.test(...)` para:
    - `GET Resumen de Ingestión y Scraping (/observability/ingestion)` (200 con `{{admin_token}}`)
    - `GET Resumen de Ingestión sin token (-> 401)`
    - `GET Resumen de Ingestión sin rol ADMIN (-> 403)`
  - Verificar paridad automática ejecutando `backend/test/integration/marketplace/postman-swagger-parity.spec.ts`.
- **Rationale**:
  - Requisito obligatorio de la Constitución (Stack Tecnológico y DoD criterio #3).

---

## Conclusión de Fase 0

Todas las incógnitas técnicas están resueltas, la excepción puntual de Constitución IV (2 líneas en `scraping.service.spec.ts`) cuenta con autorización explícita del usuario y no queda ningún punto marcado como `NEEDS CLARIFICATION`. Se procede a Fase 1 (Diseño y Contratos).
