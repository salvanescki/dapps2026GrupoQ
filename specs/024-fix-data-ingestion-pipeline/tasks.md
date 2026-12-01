---

description: "Lista de tareas accionables y ordenadas por dependencias para la feature 024-fix-data-ingestion-pipeline"
---

# Tasks: Corrección del Pipeline de Ingestión y Scraping para el Panel de Observabilidad

**Input**: Documentos de diseño en `/specs/024-fix-data-ingestion-pipeline/` (`plan.md`, `spec.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/openapi-ingestion-observability.yaml`, `contracts/frontend-observability-contracts.md`)

**Prerequisites**: `plan.md` (requerido), `spec.md` (requerido), `research.md`, `data-model.md`, `contracts/`, `.specify/memory/constitution.md`

**Tests**: Se incluyen tareas explícitas de pruebas unitarias, de integración con Testcontainers (backend) y de pruebas unitarias/integración con Vitest + React Testing Library (frontend), tal como exigen `spec.md` (FR-018, SC-007) y la Constitución del proyecto (Principios III, IV y VI: cobertura `>= 80%` en líneas y ramas por stack).
> **Nota de Gobernanza (Constitución IV)**: Ningún test preexistente será modificado salvo la **única excepción explícitamente autorizada por el usuario** en `T040` (líneas 207 y 224 de `backend/test/unit/scraping/scraping.service.spec.ts`: `'fallido'` → `'recuperada_atasco'`).

**Organization**: Las tareas están agrupadas por User Story (`US1`, `US2`, `US3`, `US4`) para permitir implementación y verificación independiente por incremento.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Puede ejecutarse en paralelo (archivos distintos, sin dependencia sobre tareas incompletas de la misma ola)
- **[Story]**: User Story a la que pertenece la tarea (`[US1]`, `[US2]`, `[US3]`, `[US4]`) — solo en fases de User Story
- Todas las tareas incluyen rutas exactas de archivo desde la raíz del repositorio

## Path Conventions

- **Backend (NestJS + TypeScript)**: `backend/src/`, `backend/test/`
- **Frontend (React + Vite + TypeScript)**: `frontend/src/`, `frontend/tests/`
- **CI / Automatización**: `.github/workflows/`
- **Colección Postman**: `postman/collection.json`

---

## Phase 1: Setup (Configuración Compartida, Constantes y Tipos Base)

**Purpose**: Preparar las variables de configuración de umbrales/resiliencia, las constantes de métricas Prometheus y los contratos de tipos retrocompatibles del frontend antes de modificar dominio y servicios.

- [X] T001 Extender `ScrapingConfig` y `getScrapingConfig()` en `backend/src/config/scraping.config.ts` agregando `minTasaAsociacion` (env `WHOSCORED_MIN_TASA_ASOCIACION`, default `85`), `staleTimeoutMs` (env `WHOSCORED_STALE_EXECUTION_TIMEOUT_MS`, default `45 * 60 * 1000`) y `discoveryMaxRetries` (env `WHOSCORED_DISCOVERY_MAX_RETRIES`, default `3`), preservando intactas las propiedades existentes (`delayMinMs`, `delayMaxMs`, `seasonLabel`, `minJugadoresPorLiga`, `minJugadoresGlobal`, `leagueConfigs`).
- [X] T002 [P] Agregar `PARCIAL = 'parcial'` al enum `EstadoScrapingMetrica` en `backend/src/observability/constants/metric-names.constant.ts` preservando `EXITOSO`, `FALLIDO` y `RECUPERADA_ATASCO`.
- [X] T003 [P] Extender `frontend/src/types/observability.types.ts` agregando los tipos `EstadoEjecucionIngestion` (`'en_progreso' | 'exitoso' | 'parcial' | 'fallido' | 'recuperada_atasco'`), `DisparadorEjecucionIngestion` (`'programado' | 'manual' | 'independiente'`), `EstadoLigaIngestion` (`'aprobada' | 'rechazada' | 'fallida'`), `EstadoSaludProgramacionIngestion` (`'al_dia' | 'degradado' | 'fallido' | 'vencido' | 'sin_ejecuciones'`), `ResumenLigaIngestion`, `ResumenUltimaEjecucionIngestion`, `SaludProgramacionIngestion`, `ResumenIngestionApiResponse`, los campos opcionales retrocompatibles en `MetricaDeIngestion` (`ejecucionesParciales?`, `ultimaEjecucion?`, `saludProgramacion?`, `resumenLigas?`) y `errorIngestion?: string | null` en `PanelDeObservabilidadEstado` según `specs/024-fix-data-ingestion-pipeline/contracts/frontend-observability-contracts.md`.

---

## Phase 2: Foundational (Persistencia PostgreSQL, Dominio Base y Contrato de Repositorio)

**Purpose**: Infraestructura bloqueante (esquema PostgreSQL retrocompatible, Aggregate Root `EjecucionScraping` enriquecido y repositorio TypeORM) requerida antes de iniciar cualquier User Story.

**⚠️ CRITICAL**: Ninguna User Story debe comenzar hasta completar esta fase.

- [X] T004 Crear la migración retrocompatible `EnhanceScrapingExecutionsObservability1731000000000` en `backend/src/migrations/1731000000000-enhance-scraping-executions-observability.ts` aplicando exactamente las restricciones de `data-model.md`: ampliar `estado` de `VARCHAR(20)` a `VARCHAR(30) NOT NULL DEFAULT 'en_progreso'` con `CHECK (estado IN ('en_progreso','exitoso','parcial','fallido','recuperada_atasco'))`; agregar `disparador VARCHAR(20) NOT NULL DEFAULT 'manual'` con `CHECK (disparador IN ('programado','manual','independiente'))`; agregar `ultimo_latido TIMESTAMPTZ NOT NULL DEFAULT NOW()` con backfill `COALESCE(fin, inicio)` para filas existentes; agregar `resumen_ligas JSONB NOT NULL DEFAULT '[]'::jsonb`; crear índice `idx_ejecuciones_disparador_inicio` sobre `(disparador, inicio DESC)`; normalizar de forma segura eventuales filas históricas duplicadas `'en_progreso'` y crear índice único parcial `uq_ejecuciones_scraping_en_progreso` sobre `((1)) WHERE estado = 'en_progreso'`; e implementar `down()` reversible.
- [X] T005 Registrar la migración `EnhanceScrapingExecutionsObservability1731000000000` en la lista de migraciones de `backend/src/config/database.config.ts` (depende de T004).
- [X] T006 Evolucionar el Aggregate Root `EjecucionScraping` en `backend/src/scraping/domain/ejecucion-scraping.entity.ts` incorporando `EstadoEjecucion` (`'en_progreso' | 'exitoso' | 'parcial' | 'fallido' | 'recuperada_atasco'`), `DisparadorEjecucion` (`'programado' | 'manual' | 'independiente'`), `EstadoLigaEjecucion` (`'aprobada' | 'rechazada' | 'fallida'`), Value Object `ResumenLigaEjecucion` con sus invariantes literales (`liga` obligatorio no vacío, `duracionSegundos` numérico finito `>= 0` redondeado a 2 decimales, `descubiertos`/`deduplicados`/`asociados`/`descartados`/`incidentes` enteros `>= 0`, `tasaAsociacion` numérico en `[0, 100]` redondeado a 2 decimales, `motivo` texto descriptivo obligatorio cuando `estado !== 'aprobada'` y `null` si `'aprobada'`, sin códigos de liga duplicados), propiedades `disparador` (default `'manual'`), `ultimoLatido` (`Date` válida `>= inicio`, normalizada a `fin ?? inicio` en `reconstituir` para filas legadas) y `resumenLigas` (default `[]`), invariante `fin !== null && fin.getTime() >= inicio.getTime()` para todo `estado !== 'en_progreso'`, y métodos ricos `iniciar(disparador?, ahora?)`, `registrarLatido(ahora?)`, `registrarResumenLiga(resumen)`, `estaExpirada(umbralInactividadMs, ahora?)`, `finalizarParcial(fin?)`, `finalizarRecuperadaAtasco(errorGlobal?, fin?)` y `clasificarYCerrar(params)`.
- [X] T007 [P] Extender la interfaz `IEjecucionScrapingRepository` en `backend/src/scraping/domain/ejecucion-scraping.repository.interface.ts` preservando los métodos existentes (`guardar`, `buscarPorId`, `buscarUltima`, `buscarEnProgreso`, `listarPaginado`) y agregando `buscarTodasEnProgreso(): Promise<EjecucionScraping[]>`, `obtenerContadoresPorEstado(): Promise<Record<EstadoEjecucion, number>>`, `buscarUltimaPorDisparador(disparador: DisparadorEjecucion): Promise<EjecucionScraping | null>`, `buscarUltimaPorEstado(estado: EstadoEjecucion, disparador?: DisparadorEjecucion): Promise<EjecucionScraping | null>` y `listarRecientesFinalizadas(limite: number): Promise<EjecucionScraping[]>`.
- [X] T008 [P] Actualizar `EjecucionScrapingOrmEntity` en `backend/src/scraping/data-access/ejecucion-scraping.orm-entity.ts` con columna `estado` (`varchar(30)`, default `'en_progreso'`), `disparador` (`varchar(20)`, default `'manual'`), `ultimoLatido` (`ultimo_latido`, `timestamptz`) y `resumenLigas` (`resumen_ligas`, `jsonb`, default `'[]'`).
- [X] T009 Actualizar `EjecucionScrapingMapper` en `backend/src/scraping/data-access/ejecucion-scraping.mapper.ts` para mapear `disparador`, `ultimoLatido`, `resumenLigas` y los 5 valores de `estado` entre ORM y dominio con valores de respaldo retrocompatibles para registros históricos (depende de T006, T008).
- [X] T010 Implementar los nuevos métodos de consulta (`buscarTodasEnProgreso`, `obtenerContadoresPorEstado` mediante `GROUP BY estado`, `buscarUltimaPorDisparador`, `buscarUltimaPorEstado` y `listarRecientesFinalizadas`) en `backend/src/scraping/data-access/ejecucion-scraping.typeorm-repository.ts` (depende de T007, T008, T009).
- [X] T011 [P] Crear suite de pruebas unitarias de dominio en `backend/test/unit/scraping/ejecucion-scraping-observability.entity.spec.ts` cubriendo invariantes de `EjecucionScraping` y `ResumenLigaEjecucion`, `registrarLatido`, `estaExpirada`, transiciones a `parcial` y `recuperada_atasco`, `clasificarYCerrar` y reconstitución retrocompatible de registros legados (depende de T006).

**Checkpoint**: Base persistente, migración, entidad de dominio `EjecucionScraping` y repositorio listos; las User Stories pueden comenzar.

---

## Phase 3: User Story 1 - Reflejo Confiable de Ejecuciones Programadas y Manuales en el Panel de Observabilidad (Priority: P1) 🎯 MVP

**Goal**: Convertir PostgreSQL en la fuente de verdad compartida entre ejecuciones efímeras/manuales y el servidor web, exponer `GET /observability/ingestion` (protegido por `ADMIN`), sincronizar `GET /metrics` mediante *pre-scrape hooks* desacoplados sin ciclos ni doble conteo, restaurar el envío del Bearer JWT desde el frontend y mostrar en `ScrapingMetricsCard` contadores completos, última ejecución, origen (`Programado`/`Manual`/`Independiente`), salud semanal y desglose enriquecido por liga.

**Independent Test**: Persistir una corrida con `disparador = 'programado'` directamente en PostgreSQL (simulando GitHub Actions), recrear el contexto NestJS (simulando reinicio del servidor), invocar `GET /observability/ingestion` y `GET /metrics` con token `ADMIN` (y validar `401` sin token y `403` con rol `USUARIO`), y montar `useObservability` + `ScrapingMetricsCard` dentro de `AuthProvider` verificando visibilidad completa de contadores, origen `"Programado"`, marcas temporales y 5 ligas sin romper ninguna otra tarjeta del panel.

### Dominio y Sincronización Backend (US1)

- [X] T012 [P] [US1] Crear el Rich Domain Model `EvaluadorSaludIngestion` en `backend/src/scraping/domain/estado-salud-ingestion.model.ts` definiendo `CICLO_SEMANAL_DIAS = 7`, `TOLERANCIA_PROGRAMACION_DIAS = 1`, `UMBRAL_VENCIMIENTO_DIAS = 8`, los tipos de salida (`EstadoSaludProgramacion`, `ContadoresEjecucionesIngestion`, `ResumenUltimaEjecucion`, `SaludProgramacionSemanal`, `ResumenObservabilidadIngestion`), las reglas priorizadas de evaluación semanal (`sin_ejecuciones`, `vencido`, `fallido`, `degradado`, `al_dia`) y la proyección retrocompatible segura desde `detalle` para ejecuciones históricas sin `resumenLigas` (FR-004, FR-005).
- [X] T013 [P] [US1] Crear pruebas unitarias aisladas de `EvaluadorSaludIngestion` en `backend/test/unit/scraping/estado-salud-ingestion.model.spec.ts` cubriendo los 5 estados de salud semanal, la frontera exacta de 8 días (`7 + 1`), demoras de cola dentro de tolerancia, registros legados sin `resumenLigas` ni `disparador` y cálculo de incidentes por liga (depende de T012).
- [X] T014 [US1] Extender `AppMetricsService` en `backend/src/observability/services/app-metrics.service.ts` para inicializar `EstadoScrapingMetrica.PARCIAL`, incorporar el registro/ejecución desacoplada de *pre-scrape hooks* (`registerPreScrapeHook` / `runPreScrapeHooks`) y agregar `sincronizarMetricasScrapingDesdePersistencia(...)` con reconciliación idempotente por delta positivo (`max(0, dbCount - inMemoryCount)`) para `scraping_executions_total` y `scraping_incidents_total`, actualización de `scraping_player_match_rate` solo si existen ejecuciones persistidas y observación única por `ejecucionId` en el histograma `scraping_execution_duration_seconds` (sin doble conteo en corridas locales).
- [X] T015 [US1] Actualizar `MetricsController` en `backend/src/observability/controllers/metrics.controller.ts` inyectando `@Optional() private readonly appMetricsService?: AppMetricsService` (preservando compatibilidad con `new MetricsController()` sin argumentos) y ejecutando `await this.appMetricsService?.runPreScrapeHooks()` antes de delegar en `super.index(response)` (depende de T014).
- [X] T016 [US1] Crear el servicio de aplicación `IngestionObservabilityService` en `backend/src/scraping/services/ingestion-observability.service.ts` que consulta `IEjecucionScrapingRepository`, delega el cálculo de resumen y salud semanal en `EvaluadorSaludIngestion`, implementa `obtenerResumenIngestion(ahora?: Date)` y registra en `onModuleInit()` un *pre-scrape hook* en `AppMetricsService` con caché TTL corto (5 s) y patrón *singleflight* para hidratar Prometheus desde PostgreSQL sin crear ciclos entre módulos (depende de T010, T012, T014).
- [X] T017 [US1] Crear `ObservabilityIngestionController` en `backend/src/scraping/controllers/observability-ingestion.controller.ts` exponiendo `GET /observability/ingestion` protegido con `@UseGuards(JwtAuthGuard, RolesGuard)` y `@Roles('ADMIN')`, documentado integralmente con `@ApiTags('Observabilidad')`, `@ApiBearerAuth()`, `@ApiOperation` y `@ApiResponse` (200, 401, 403 conforme a `specs/024-fix-data-ingestion-pipeline/contracts/openapi-ingestion-observability.yaml`), delegando únicamente en `IngestionObservabilityService` sin lógica de negocio (depende de T016).
- [X] T018 [US1] Actualizar `ScrapingModule` en `backend/src/scraping/scraping.module.ts` importando `AuthModule` (para `JwtAuthGuard` y `RolesGuard`), registrando `ObservabilityIngestionController` e `IngestionObservabilityService`, y exportando `IngestionObservabilityService` sin introducir dependencias circulares con `ObservabilityModule` (depende de T016, T017).
- [X] T019 [P] [US1] Actualizar `ScrapingController` en `backend/src/scraping/controllers/scraping.controller.ts` para exponer los campos aditivos retrocompatibles (`disparador`, `ultimoLatido`, `resumenLigas`) y documentación Swagger actualizada en `GET /scraping/ejecuciones` y `GET /scraping/ejecuciones/:id`, y pasar el disparador `'manual'` en `POST /scraping/ejecutar`.

### Cliente API, Hook y Tarjeta Frontend (US1)

- [X] T020 [P] [US1] Actualizar `ObservabilityApi` y `ObservabilityApiClient` en `frontend/src/api/observabilityApi.ts`: agregar parámetro opcional `tokenDeAcceso?: string | null` en `obtenerMetrics` enviando `Authorization: Bearer ${tokenDeAcceso}` únicamente cuando no sea vacío (manteniendo `{ Accept: 'text/plain' }` exacto si se omite), implementar `obtenerResumenIngestion(signal?, tokenDeAcceso?)` hacia `GET ${BASE_URL}/observability/ingestion` con validación de estructura básica (`contadores` y `saludProgramacion`), y devolver mensajes de error localizados en español para HTTP `401` y `403` según `specs/024-fix-data-ingestion-pipeline/contracts/frontend-observability-contracts.md`.
- [X] T021 [P] [US1] Incorporar funciones puras en `frontend/src/utils/formato-observabilidad.ts`: `fusionarMetricasIngestion(ingestionPrometheus, resumenPersistido)` (priorizando contadores, última ejecución, salud semanal y `resumenLigas` persistidos con respaldo seguro en Prometheus si `resumenLigas` está vacío) y formateadores `formatearDisparadorIngestion`, `formatearEstadoEjecucionIngestion`, `formatearEstadoSaludProgramacion` y `formatearEstadoLigaIngestion`.
- [X] T022 [US1] Actualizar `useObservability` en `frontend/src/hooks/useObservability.ts` para leer el token de forma segura mediante `useContext(AuthContext)?.tokenDeAcceso` (con override opcional `options?.tokenDeAcceso`, sin invocar `useAuth()` para preservar tests sin `AuthProvider`), enviar el token a `api.obtenerMetrics(signal, token)` y `api.obtenerResumenIngestion?.(signal, token)` en paralelo vía `Promise.allSettled`, fusionar el resultado persistido en `metricas.ingestion` usando `fusionarMetricasIngestion` (construyendo `metricas.ingestion` aun si `/metrics` falló parcialmente y manteniendo degradación elegante si `obtenerResumenIngestion` no está definido o falla), y exponer `errorIngestion` sin afectar el resto de las tarjetas (depende de T020, T021).
- [X] T023 [US1] Actualizar `ScrapingMetricsCard` en `frontend/src/components/admin/observability/ScrapingMetricsCard.tsx` manteniendo título `"Pipeline de Ingestión y Scraping"`, badge `"WHOSCORED"` y etiquetas/valores existentes, e incorporando: badge de salud semanal (`Al día`, `Degradado`, `Fallido`, `Vencido`, `Sin ejecuciones`), banner condicional de alerta operativa para estados `degradado`/`fallido`/`vencido`, contador condicional `Ejecuciones Parciales` cuando `ejecucionesParciales !== undefined`, bloque de resumen de última ejecución (origen traducido `"Programado"`/`"Manual"`/`"Independiente"`, estado final, fechas de inicio/fin y jugadores procesados) y desglose enriquecido por liga mostrando estado individual (`Aprobada`, `Rechazada`, `Fallida`), motivo legible de rechazo/fallo y visibilidad de ligas rechazadas incluso con duración o tasa `0` (depende de T021, T022).

### Tests de Verificación (US1)

- [X] T024 [P] [US1] Crear pruebas unitarias de sincronización delta y *pre-scrape hooks* en `backend/test/unit/observability/ingestion-metrics-sync.spec.ts` verificando que múltiples scrapes de `/metrics` y corridas manuales locales nunca producen doble conteo en `scraping_executions_total`, `scraping_incidents_total` ni en el histograma de duración (depende de T014, T015, T016).
- [X] T025 [P] [US1] Crear pruebas de integración backend con Testcontainers PostgreSQL en `backend/test/integration/observability/ingestion-observability.integration.spec.ts` verificando: visibilidad inmediata de ejecución `'programado'` insertada externamente en `GET /observability/ingestion` y `GET /metrics`, supervivencia intacta de contadores y ligas tras recrear el contexto NestJS (reinicio del servidor), coexistencia de corrida manual y programada sin duplicados, y control RBAC (`401` sin token, `403` rol `USUARIO`, `200` rol `ADMIN`) en ambos endpoints (depende de T018).
- [X] T026 [P] [US1] Crear pruebas unitarias del cliente API en `frontend/tests/unit/api/observabilityApi-ingestion-auth.test.ts` validando envío condicional de `Authorization: Bearer`, preservación de `{ Accept: 'text/plain' }` sin token, `obtenerResumenIngestion` (éxito y payload inválido) y mensajes localizados `401`/`403` (depende de T020).
- [X] T027 [P] [US1] Crear pruebas unitarias de fusión y formateadores en `frontend/tests/unit/utils/formato-observabilidad-ingestion.test.ts` cubriendo `fusionarMetricasIngestion` (con y sin métricas Prometheus previas, con `resumenLigas` vacío) y todos los formateadores de salud, disparador y estado (depende de T021).
- [X] T028 [P] [US1] Crear pruebas de integración del hook en `frontend/tests/integration/hooks/useObservability-ingestion.test.tsx` verificando lectura de token desde `AuthProvider`, reenvío a `/metrics` y `/observability/ingestion`, fusión de telemetría persistida, degradación elegante si falla `/observability/ingestion` y preservación del resto de tarjetas (depende de T022).
- [X] T029 [P] [US1] Crear pruebas de integración del componente en `frontend/tests/integration/components/ScrapingMetricsCard-enriched.test.tsx` validando renderizado de `Ejecuciones Parciales`, disparador `"Programado"`/`"Manual"`, banners de salud (`al_dia`, `degradado`, `fallido`, `vencido`), motivo legible de liga rechazada (ej. `FL1` con `0%` y bloqueo anti-bot) y compatibilidad con mocks legados (depende de T023).

**Checkpoint**: User Story 1 (MVP) completamente funcional y verificable de forma independiente: las corridas programadas del domingo y las manuales son visibles de forma persistente y autenticada en el panel de observabilidad.

---

## Phase 4: User Story 2 - Detección Precisa y Reporte Explícito de Fallos, Degradaciones y Retrasos de Programación (Priority: P1)

**Goal**: Eliminar todo enmascaramiento silencioso de fallos aplicando estrictamente las tres puertas de calidad (`>= 350` jugadores/liga, `>= 85%` asociación bloqueando publicación degradada y `>= 2.000` cobertura global), registrando duración/asociación/incidentes/motivo en ligas rechazadas o fallidas, clasificando la ejecución como `exitoso | parcial | fallido` y propagando fallos y degradaciones explícitas desde `SincronizacionJugadoresService`, `run-scraper.ts`, `run-sync-players.ts` y `.github/workflows/whoscored-scraper.yml`.

**Independent Test**: Simular: (a) 4 ligas aprobadas + 1 rechazada por cobertura → `estado = 'parcial'`, 4 publicadas y 1 intacta con incidente y motivo; (b) 0 ligas aprobadas → `estado = 'fallido'` y `run-scraper` finaliza con código `1`; (c) liga con asociación `< 85%` → publicación bloqueada preservando datos previos; (d) cobertura global `< 2.000` → `estado = 'parcial'` con incidente `GLOBAL`; (e) fallo total en sincronización de catálogo → excepción explícita y `run-sync-players` finaliza con código `1`.

### Implementación (US2)

- [X] T030 [US2] Actualizar `ScrapingService` en `backend/src/scraping/services/scraping.service.ts` para aplicar estrictamente las puertas de calidad cuando `minJugadoresPorLiga > 0`: (a) rechazar publicación y preservar estadísticas previas cuando cobertura `< minJugadoresPorLiga` o tasa de asociación `< minTasaAsociacion` (`85%`); (b) evaluar `validarCoberturaGlobal` (`>= minJugadoresGlobal`) al concluir las ligas; (c) registrar siempre `ResumenLigaEjecucion` (duración, tasa real o `0%`, incidentes y motivo descriptivo) y métricas Prometheus (`registrarDuracionScraping`, `registrarTasaAsociacion`, `registrarIncidenteScraping`) también para ligas rechazadas/fallidas; (d) cerrar la corrida vía `ejecucion.clasificarYCerrar(...)` emitiendo métrica `EstadoScrapingMetrica.EXITOSO | PARCIAL | FALLIDO`; y (e) preservar compatibilidad con tests unitarios sintéticos donde `minJugadoresPorLiga === 0 || undefined` y relanzar `primerErrorCritico` si `0` ligas aprobaron por excepción no controlada (FR-007, FR-008, FR-009).
- [X] T031 [P] [US2] Actualizar `SincronizacionJugadoresService.sincronizarLigasYPlanteles()` en `backend/src/services/sincronizacion-jugadores.service.ts` para registrar por liga `ligasExitosas`, `ligasFallidas: { codigo: string; mensaje: string }[]` y `estado: 'exitoso' | 'parcial' | 'fallido'`, lanzando error explícito si todas las ligas fallan (`ligasExitosas.length === 0`) y conservando `mensaje: 'Sincronización de jugadores completada exitosamente.'` en fallo parcial para mantener compatibilidad estricta con el test inmutable `sincronizacion-jugadores.service.spec.ts` (FR-011).
- [X] T032 [US2] Actualizar `backend/src/run-scraper.ts` para mover `await app.close()` a un bloque `finally`, resolver `SCRAPING_TRIGGER` (default `'programado'`, admitiendo `'manual'` e `'independiente'`), pasar el disparador a `scrapingService.ejecutarPipeline(disparador)`, escribir resumen estructurado (incluyendo `$GITHUB_STEP_SUMMARY` cuando esté definido), emitir advertencia explícita (`::warning::` si `GITHUB_ACTIONS=true`) cuando `estado === 'parcial'` (retornando código `1` solo si `SCRAPING_FAIL_ON_PARTIAL === 'true'`), y retornar código de salida `1` no silencioso cuando `estado === 'fallido'` (FR-010; depende de T030).
- [X] T033 [P] [US2] Actualizar `backend/src/run-sync-players.ts` para mover `await app.close()` a un bloque `finally`, emitir advertencias auditables por cada liga fallida (`::warning::` si `GITHUB_ACTIONS=true`) cuando `resultado.estado === 'parcial'` y retornar código de salida `1` ante fallo total de sincronización (FR-011; depende de T031).
- [X] T034 [P] [US2] Actualizar `.github/workflows/whoscored-scraper.yml` para asignar `SCRAPING_TRIGGER` según el evento (`programado` en `schedule`, `manual` en `workflow_dispatch`), inyectar las variables de umbrales y resiliencia (`WHOSCORED_MIN_JUGADORES_LIGA`, `WHOSCORED_MIN_JUGADORES_GLOBAL`, `WHOSCORED_MIN_TASA_ASOCIACION`, `WHOSCORED_STALE_EXECUTION_TIMEOUT_MS`, `WHOSCORED_DISCOVERY_MAX_RETRIES`, `SCRAPING_FAIL_ON_PARTIAL`) y asegurar que fallos y degradaciones queden reflejados en el resultado del job y en el resumen de ejecución (depende de T032, T033).

### Tests de Verificación (US2)

- [X] T035 [P] [US2] Crear pruebas unitarias en `backend/test/unit/scraping/scraping-pipeline-reliability.spec.ts` cubriendo los escenarios obligatorios de detección de fallos: 4 ligas válidas + 1 rechazada (`parcial`), 0 ligas aprobadas (`fallido`), asociación `< 85%` bloqueando publicación y preservando datos previos, cobertura global `< 2000` (`parcial` + incidente `GLOBAL`), registro de duración/incidentes/motivo en ligas rechazadas y salida `1` vs advertencia en `bootstrapScraper` (depende de T030, T032).
- [X] T036 [P] [US2] Crear pruebas de integración con Testcontainers PostgreSQL en `backend/test/integration/scraping/sincronizacion-jugadores-failure.integration.spec.ts` verificando fallo total con error explícito y fallo parcial con reporte auditable de `ligasFallidas` en `SincronizacionJugadoresService` y `bootstrapSyncPlayers` (depende de T031, T033).

**Checkpoint**: User Story 2 completa e independientemente verificable: ningún fallo total, parcial, baja cobertura, baja asociación ni fallo de sincronización previa vuelve a enmascararse como exitoso.

---

## Phase 5: User Story 3 - Resiliencia en Recolección, Aislamiento por Liga y Prevención de Procesamiento Duplicado (Priority: P2)

**Goal**: Fortalecer el descubrimiento de ligas en WhoScored mediante detección explícita de bloqueos anti-bot y reintentos acotados (sin bypass de CAPTCHA), aislar excepciones inesperadas a nivel de cada liga sin abortar las demás, garantizar exclusión mutua atómica con PostgreSQL Advisory Lock (`20261103`) + índice único parcial, implementar recuperación segura basada en latido (`ultimo_latido`) que no aborte corridas activas ante reinicios, y verificar idempotencia de `estadisticas_jugadores`.

**Independent Test**: Simular: (a) bloqueo intersticial transitorio que se recupera en reintento y bloqueo persistente que reporta diagnóstico explícito; (b) excepción inesperada en la segunda liga verificando que las otras 4 completan y publican; (c) dos disparos simultáneos contra PostgreSQL real verificando `409 ConflictException` sin duplicación; (d) `onModuleInit()` con lock activo o latido vigente sin marcar fallo, frente a corrida huérfana sin lock y con latido expirado recuperada como `'recuperada_atasco'`; y (e) doble corrida consecutiva con datos idénticos produciendo `0` duplicados en `estadisticas_jugadores`.

### Implementación (US3)

- [X] T037 [P] [US3] Extender `EstructuraCompeticionWhoScored` en `backend/src/scraping/services/whoscored-playwright.types.ts` agregando los campos diagnósticos opcionales `bloqueoDetectado?: boolean` y `motivoBloqueo?: string | null` (retrocompatible).
- [X] T038 [US3] Actualizar `WhoScoredPlaywrightService` en `backend/src/scraping/services/whoscored-playwright.service.ts` para detectar páginas intersticiales anti-bot o errores transitorios (`"Just a moment"`, `"security verification"`, `"Access Denied"`, `"Attention Required"`, HTTP `403`/`503`) sin intentar resolver ni evadir CAPTCHAs, aplicar reintentos acotados con espera controlada configurable (`discoveryMaxRetries`, default `3`) en `descubrirEstructuraCompeticion`, poblar `bloqueoDetectado`/`motivoBloqueo` cuando se agoten los reintentos y propagar el diagnóstico `"Bloqueo anti-bot persistente durante el descubrimiento de equipos"` en `extraerEstadisticasLigaPorEquipos` preservando compatibilidad con el test inmutable `whoscored-descubrimiento.spec.ts` (FR-012; depende de T001, T037).
- [X] T039 [US3] Incorporar en `ScrapingService` (`backend/src/scraping/services/scraping.service.ts`): (a) aislamiento por liga con `try/catch` independiente registrando estado `'fallida'`, duración, incidente y motivo sin abortar las ligas restantes (FR-013); (b) exclusión mutua atómica mediante PostgreSQL session-level Advisory Lock `SCRAPING_ADVISORY_LOCK_ID = 20261103` en un `QueryRunner` dedicado liberado en `finally`, capturando también conflicto del índice único parcial (`23505`) para lanzar `ConflictException('Ya existe una ejecución de scraping en progreso.')` (FR-014); (c) actualización periódica de `ultimoLatido` al iniciar y al finalizar cada liga; y (d) `recuperarEjecucionesAtascadas()` verificando ausencia de lock activo `20261103` y expiración de `ultimoLatido` (`estaExpirada(staleTimeoutMs)`) antes de cerrar filas huérfanas con `finalizarRecuperadaAtasco` (con respaldo defensivo a `finalizarFallido` solo para stubs legados sin dicho método) y registrar la métrica `'recuperada_atasco'` (FR-015; depende de T030, T038).

### Tests de Verificación (US3)

- [X] T040 [US3] Aplicar la actualización explícitamente autorizada por el usuario bajo Constitución IV únicamente en las líneas 207 y 224 de `backend/test/unit/scraping/scraping.service.spec.ts`, cambiando las 2 aserciones de estado de recuperación de atasco de `'fallido'` a `'recuperada_atasco'` sin alterar ningún otro test ni aserción (depende de T039).
- [X] T041 [P] [US3] Crear pruebas unitarias de resiliencia en descubrimiento y diagnóstico anti-bot en `backend/test/unit/scraping/whoscored-discovery-resilience.spec.ts` verificando recuperación en reintento acotado, agotamiento de reintentos con `bloqueoDetectado = true` y `motivoBloqueo` explícito, y preservación del flujo normal sin bloqueo (depende de T038).
- [X] T042 [P] [US3] Ampliar `backend/test/unit/scraping/scraping-pipeline-reliability.spec.ts` con pruebas unitarias de aislamiento de excepciones por liga (liga 2 falla mientras ligas 1, 3, 4 y 5 publican), actualización de latido por liga y protección contra falsa recuperación cuando existe lock activo o latido vigente (depende de T039).
- [X] T043 [P] [US3] Crear pruebas de integración con Testcontainers PostgreSQL en `backend/test/integration/scraping/scraping-concurrency-and-recovery.integration.spec.ts` validando: aplicación limpia de migración `1731000000000` sobre filas legadas, exclusión mutua atómica ante disparos concurrentes (`ConflictException` y 0 filas superpuestas `'en_progreso'`), `onModuleInit()` preservando intacta una ejecución activa con lock/latido vigente, recuperación de ejecución huérfana expirada sin lock como `'recuperada_atasco'` e idempotencia ante doble ejecución consecutiva con `0` registros duplicados en `estadisticas_jugadores` (FR-014, FR-015, FR-016; depende de T004, T039).

**Checkpoint**: User Story 3 completa e independientemente verificable: descubrimiento resiliente y diagnosticable, aislamiento por liga, exclusión mutua atómica, recuperación segura sin falsos positivos e idempotencia preservada.

---

## Phase 6: User Story 4 - Consistencia de Datos, Preservación del Comportamiento Existente y Pruebas de Regresión (Priority: P2)

**Goal**: Sincronizar la colección Postman con Swagger OpenAPI, verificar las reglas arquitectónicas de 5 capas (`dependency-cruiser`), validar la no regresión sobre todos los contratos y pruebas preexistentes de backend y frontend, y confirmar cobertura `>= 80%` en líneas y ramas de forma independiente en cada stack.

**Independent Test**: Ejecutar paridad Postman-Swagger, `npm run test:arch`, suites completas unitarias + integración (Testcontainers) + cobertura de backend y suites completas unitarias + integración + cobertura de frontend, comprobando `0` violaciones, `100%` de tests aprobados y `>= 80%` de cobertura sobre todo el código nuevo en ambos stacks.

- [X] T044 [P] [US4] Actualizar `postman/collection.json` (carpeta `"8. Observabilidad"`) agregando las solicitudes con scripts `pm.test(...)` para `GET /observability/ingestion` (`200 OK` con `{{admin_token}}` verificando `contadores`, `ultimaEjecucion`, `saludProgramacion`, `resumenLigas`; `401 Unauthorized` sin token; `403 Forbidden` sin rol `ADMIN`) y verificando los campos aditivos en `GET /scraping/ejecuciones` y `GET /scraping/ejecuciones/:id` conforme a `specs/024-fix-data-ingestion-pipeline/contracts/openapi-ingestion-observability.yaml`.
- [X] T045 [US4] Ejecutar el test de paridad `backend/test/integration/marketplace/postman-swagger-parity.spec.ts` y la auditoría de arquitectura `cd backend && npm run test:arch` confirmando `0` violaciones de `dependency-cruiser` (dominio puro, sin ciclos `ObservabilityModule <-> ScrapingModule`) y 100% de paridad Postman ↔ OpenAPI (depende de T017, T018, T019, T044).
- [X] T046 [US4] Ejecutar la suite completa de regresión y cobertura del backend en `backend/test/` (`cd backend && npm run test:unit`, `npm run test:integration -- --runInBand --testTimeout=90000`, `npm run test:cov -- --runInBand --testTimeout=90000`) verificando 100% de tests exitosos (incluyendo todas las suites preexistentes intactas salvo las 2 líneas autorizadas en `backend/test/unit/scraping/scraping.service.spec.ts` por `T040`) y `>= 80%` en líneas y ramas sobre el código nuevo de `backend/src/` (depende de T011, T013, T024, T025, T035, T036, T040, T041, T042, T043, T045).
- [X] T047 [P] [US4] Ejecutar la suite completa de regresión y cobertura del frontend en `frontend/tests/` (`cd frontend && npm run test:unit`, `npm run test:integration`, `npm run test:coverage`) verificando 100% de tests exitosos (incluyendo `frontend/tests/unit/api/observabilityApi.test.ts`, `frontend/tests/integration/hooks/useObservability.test.ts`, `frontend/tests/integration/hooks/useObservability-stability.test.ts`, `frontend/tests/integration/components/ScrapingMetricsCard.test.tsx` y `frontend/tests/integration/views/ObservabilityView.test.tsx` intactos), cero regresiones en las demás tarjetas del panel y `>= 80%` en líneas y ramas sobre el código nuevo de `frontend/src/` (depende de T026, T027, T028, T029).

**Checkpoint**: User Story 4 completa: paridad Postman/Swagger verificada, 0 violaciones arquitectónicas, 0 regresiones y cobertura `>= 80%` acreditada en ambos stacks.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Verificación final de compilación de producción y validación end-to-end del escenario reportado siguiendo `quickstart.md` y el Definition of Done constitucional.

- [X] T048 [P] Verificar compilación limpia sin errores de tipado ni empaquetado en `backend/package.json` y `frontend/package.json` ejecutando `cd backend && npm run build` y `cd frontend && npm run build`.
- [X] T049 Ejecutar la guía de validación completa en `specs/024-fix-data-ingestion-pipeline/quickstart.md` (aplicación de migración `1731000000000`, corrida programada independiente reflejada en `/admin/observability`, persistencia tras reinicio del servidor, verificación de alertas ante fallo/degradación y control de acceso `ADMIN`) y confirmar cumplimiento de los 3 criterios del Definition of Done en `.specify/memory/constitution.md` (depende de T046, T047, T048).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Sin dependencias — puede iniciar inmediatamente.
- **Phase 2 (Foundational)**: Depende de `T001`–`T003` — **BLOQUEA** todas las User Stories (`US1`, `US2`, `US3`, `US4`).
- **Phase 3 (US1 — P1 🎯 MVP)**: Depende de Phase 2 (`T004`–`T011`). Entregable independiente completo para visibilidad del pipeline en el panel.
- **Phase 4 (US2 — P1)**: Depende de Phase 2 (`T004`–`T011`) y de `T002`/`T014` para emitir métrica `EstadoScrapingMetrica.PARCIAL`. Se beneficia de `US1` para visualizar inmediatamente degradaciones/fallos en el panel.
- **Phase 5 (US3 — P2)**: Depende de Phase 2 (`T004`–`T011`) y de `T030` (para extender `backend/src/scraping/services/scraping.service.ts` sin conflictos de archivo). `T037`–`T038` (resiliencia Playwright) pueden avanzar en paralelo con Phase 3 y Phase 4.
- **Phase 6 (US4 — P2)**: Depende de la finalización de `US1`, `US2` y `US3` (`T044` puede iniciarse apenas termine `T017`–`T019`).
- **Phase 7 (Polish)**: Depende de Phase 6 (`T046`, `T047`).

### User Story Dependencies

- **US1 (P1)**: Independiente tras Phase 2. No requiere US2 ni US3 para mostrar ejecuciones persistidas, origen `"Programado"` y salud semanal.
- **US2 (P1)**: Depende de Phase 2 (y `T014` para la etiqueta `parcial` en Prometheus). Independiente del frontend de US1 para detección de fallos en backend/runners/workflow.
- **US3 (P2)**: Depende de Phase 2 y modifica `scraping.service.ts` secuencialmente después de `T030` (US2); sus tareas de Playwright (`T037`, `T038`, `T041`) son independientes y paralelizables.
- **US4 (P2)**: Consolida verificación transversal (Postman ↔ Swagger, `test:arch`, regresión completa y cobertura `>= 80%`) una vez integradas US1–US3.

### Within Each User Story

- Dominio puro y contratos antes de servicios de aplicación y controllers.
- Servicios antes de runners/workflows y endpoints HTTP.
- API cliente y utilidades puras frontend antes del hook `useObservability` y del componente `ScrapingMetricsCard`.
- Tests unitarios y de integración (Testcontainers / RTL) validando happy paths y todos los edge cases del incremento antes de cerrar el checkpoint.

---

## Parallel Examples

### Parallel Example: Phase 2 (Foundational)

```bash
# Tras completar T006 (EjecucionScraping) y T004 (migración), lanzar en paralelo:
Task T007: "Extender IEjecucionScrapingRepository en backend/src/scraping/domain/ejecucion-scraping.repository.interface.ts"
Task T008: "Actualizar EjecucionScrapingOrmEntity en backend/src/scraping/data-access/ejecucion-scraping.orm-entity.ts"
Task T011: "Crear pruebas unitarias de dominio en backend/test/unit/scraping/ejecucion-scraping-observability.entity.spec.ts"
```

### Parallel Example: User Story 1 (MVP)

```bash
# Backend dominio/controller y Frontend cliente/utils en paralelo tras Phase 2:
Task T012: "Crear EvaluadorSaludIngestion en backend/src/scraping/domain/estado-salud-ingestion.model.ts"
Task T014: "Extender AppMetricsService (pre-scrape hooks + delta sync) en backend/src/observability/services/app-metrics.service.ts"
Task T019: "Actualizar campos aditivos y Swagger en backend/src/scraping/controllers/scraping.controller.ts"
Task T020: "Actualizar Bearer auth y obtenerResumenIngestion en frontend/src/api/observabilityApi.ts"
Task T021: "Agregar fusionarMetricasIngestion y formateadores en frontend/src/utils/formato-observabilidad.ts"

# Tests independientes de US1 en paralelo al completar implementación:
Task T024: "backend/test/unit/observability/ingestion-metrics-sync.spec.ts"
Task T025: "backend/test/integration/observability/ingestion-observability.integration.spec.ts"
Task T026: "frontend/tests/unit/api/observabilityApi-ingestion-auth.test.ts"
Task T027: "frontend/tests/unit/utils/formato-observabilidad-ingestion.test.ts"
Task T028: "frontend/tests/integration/hooks/useObservability-ingestion.test.tsx"
Task T029: "frontend/tests/integration/components/ScrapingMetricsCard-enriched.test.tsx"
```

### Parallel Example: User Story 2 & User Story 3

```bash
# En US2, SincronizacionJugadoresService y run-sync-players en paralelo con ScrapingService:
Task T030: "Puertas 350/85%/2000 y clasificación estricta en backend/src/scraping/services/scraping.service.ts"
Task T031: "Reporte por liga y error en fallo total en backend/src/services/sincronizacion-jugadores.service.ts"

# En US3, resiliencia Playwright en paralelo con tests de integración de concurrencia:
Task T037: "Campos diagnósticos en backend/src/scraping/services/whoscored-playwright.types.ts"
Task T041: "Pruebas unitarias de resiliencia en backend/test/unit/scraping/whoscored-discovery-resilience.spec.ts"
Task T043: "Pruebas Testcontainers de lock/recuperación/idempotencia en backend/test/integration/scraping/scraping-concurrency-and-recovery.integration.spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Completar **Phase 1: Setup** (`T001`–`T003`).
2. Completar **Phase 2: Foundational** (`T004`–`T011`) — base persistente y dominio `EjecucionScraping`.
3. Completar **Phase 3: User Story 1** (`T012`–`T029`).
4. **STOP & VALIDATE**: Verificar independientemente que las corridas dominicales persistidas y manuales se reflejan en `/observability/ingestion`, `/metrics` y `ScrapingMetricsCard` con autenticación `ADMIN` y supervivencia a reinicios.

### Incremental Delivery

1. **Setup + Foundational** → Migración `1731000000000` y dominio base listos.
2. **+ User Story 1 (MVP)** → Visibilidad persistente, autenticada y enriquecida en el panel de observabilidad.
3. **+ User Story 2** → Detección estricta de fallos/degradaciones sin falsos positivos en pipeline, sync previa, runners y GitHub Actions.
4. **+ User Story 3** → Resiliencia anti-bot, aislamiento por liga, exclusión mutua atómica (`20261103`) y recuperación segura por latido.
5. **+ User Story 4 + Polish** → Paridad Postman/Swagger, `0` violaciones `dependency-cruiser`, regresión completa, cobertura `>= 80%` por stack y validación `quickstart.md`.

### Parallel Team Strategy

Con dos desarrolladores (Backend + Frontend) tras completar Phase 1 y Phase 2:
- **Developer A (Backend)**: `T012`–`T019`, `T024`–`T025` (US1 backend) → `T030`–`T036` (US2) → `T037`–`T043` (US3) → `T044`–`T046` (US4 backend & Postman).
- **Developer B (Frontend)**: `T020`–`T023`, `T026`–`T029` (US1 frontend) → `T047` (US4 frontend coverage & regresión).

---

## Notes

- Todas las tareas cumplen estrictamente el formato `- [ ] TXXX [P?] [USX?] Descripción con ruta exacta`.
- `[P]` marca únicamente tareas sobre archivos distintos sin dependencias pendientes dentro de la misma ola.
- Mantener la Política de Inmutabilidad de Tests (Constitución IV): solo `T040` modifica las 2 aserciones explícitamente autorizadas por el usuario en `backend/test/unit/scraping/scraping.service.spec.ts` (L207 y L224).
- No implementar resolución ni evasión de CAPTCHAs en `T038`: únicamente detección explícita, reintentos acotados de carga y reporte diagnóstico.
- Verificar en cada checkpoint que `npm run test:arch` retorne `0` violaciones y que la cobertura en líneas y ramas del código nuevo se mantenga `>= 80%` en backend y frontend por separado.
