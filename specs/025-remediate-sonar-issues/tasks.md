---

description: "Lista de tareas accionables y ordenadas por dependencias para remediar los 35 issues abiertos en SonarQube Cloud"
---

# Tasks: Remediación Integral de Issues Abiertos en SonarQube Cloud

**Input**: Design documents from `/specs/025-remediate-sonar-issues/` (`spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/no-api-contract-changes.md`)

**Prerequisites**: `plan.md` (requerido), `spec.md` (requerido), `research.md`, `data-model.md`, `quickstart.md`, `contracts/no-api-contract-changes.md`

**Tests**: Se incluyen tareas de tests unitarios estrictamente **aditivos** (4 archivos nuevos planificados en `plan.md` y `research.md`) y ejecución completa de suites existentes y cobertura independiente (`≥ 80%` líneas y branches en `backend` y `frontend`, con variación `≥ 0%`). **PROHIBIDO modificar o eliminar cualquier test preexistente** (Constitución Principio IV / `FR-010`).

**Organization**: Las tareas se organizan por fase y por historia de usuario (`US1` → `US4`) siguiendo prioridad, dependencias intra-archivo y fronteras de la arquitectura en 5 capas, cubriendo el **100% de los 35 issues abiertos** (33 en `backend` y 2 en `frontend`, 10 reglas TypeScript, 14 archivos existentes + 1 utilidad común nueva).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Puede ejecutarse en paralelo (archivos distintos, sin dependencia sobre tareas incompletas de la misma fase)
- **[Story]**: Historia de usuario a la que pertenece la tarea (`US1`, `US2`, `US3`, `US4`; omitido en Setup, Foundational y Polish)
- Todas las tareas especifican rutas exactas de archivo, regla SonarQube, línea(s) e invariantes aplicables

## Path Conventions

- **Backend (NestJS + TypeScript, 5 capas + DDD)**: `backend/src/`, `backend/test/`
- **Frontend (React + Vite + TypeScript)**: `frontend/src/`, `frontend/tests/`
- **Contratos y Colección Postman**: `specs/025-remediate-sonar-issues/contracts/`, `postman/collection.json`

---

## Phase 1: Setup (Línea Base de Cobertura y Arquitectura)

**Purpose**: Capturar las métricas base de cobertura independiente (`backend` y `frontend`) y confirmar la línea base arquitectónica antes de modificar cualquier archivo de producción.

- [X] T001 Capturar línea base de pruebas unitarias y cobertura de `backend` ejecutando `cd backend && npm run test:unit:cov` sobre `backend/src/` y `backend/test/unit/`, registrando los porcentajes iniciales de líneas y branches (`FR-012` / `SC-005`)
- [X] T002 [P] Capturar línea base de pruebas y cobertura de `frontend` ejecutando `cd frontend && npm run test:coverage` sobre `frontend/src/` y `frontend/tests/`, registrando los porcentajes iniciales de líneas y branches (`FR-012` / `SC-005`)
- [X] T003 [P] Verificar línea base arquitectónica de 5 capas y ausencia de ciclos en `backend` ejecutando `cd backend && npm run test:arch` contra `backend/.dependency-cruiser.cjs` (`FR-009`)

---

## Phase 2: Foundational (Infraestructura Compartida Bloqueante)

**Purpose**: Crear y verificar la utilidad pura transversal de serialización segura de errores `unknown` requerida por múltiples capas (`common/filters` y `scraping/services`) para remediar `typescript:S6551` sin duplicación de código ni riesgo de `'[object Object]'`.

**⚠️ CRITICAL**: Esta fase debe completarse antes de integrar la serialización segura de errores en `http-exception.filter.ts` y `scraping.service.ts`.

- [X] T004 Crear utilidad pura compartida `formatearValorError(valor: unknown, fallback = 'Error desconocido'): string` en `backend/src/common/utils/formatear-error.util.ts` aplicando exactamente las reglas de `data-model.md` §3.2: `valor === null || valor === undefined` → `fallback`; `typeof valor === 'string'` → `valor`; `valor instanceof Error` → `valor.message`; `typeof valor === 'number' || typeof valor === 'boolean' || typeof valor === 'bigint'` → `` `${valor}` ``; `typeof valor === 'symbol'` → `valor.description ?? fallback`; `typeof valor === 'function'` → `valor.name || fallback`; `typeof valor === 'object'` (objetos planos, arrays, estructuras anidadas) → `try { return JSON.stringify(valor) ?? fallback; } catch { return fallback; }` garantizando cero `'[object Object]'` y cero excepciones secundarias ante referencias circulares
- [X] T005 Crear test unitario aditivo en `backend/test/unit/common/formatear-error.util.spec.ts` (depende de T004) cubriendo `string`, `Error`, `number`, `boolean`, `bigint`, `null`, `undefined`, fallback personalizado (`'down'`), objetos planos, arrays, objetos anidados, objetos con referencias circulares, `symbol` (con y sin descripción) y `function` (nombrada y anónima), y ejecutarlo con `cd backend && npx jest test/unit/common/formatear-error.util.spec.ts`

**Checkpoint**: Línea base registrada y utilidad compartida `formatearValorError` implementada y verificada. Las historias de usuario pueden ejecutarse de forma ordenada e incremental.

---

## Phase 3: User Story 1 - Confiabilidad en Evaluaciones Condicionales de Salud y Observabilidad (Priority: P1) 🎯 MVP

**Goal**: Remediar los **3 defectos `BUG` (`MAJOR`, `typescript:S6544`)** en `backend` para que las comprobaciones condicionales *singleflight* en observabilidad de ingesta e indicadores de salud evalúen comparaciones estrictamente booleanas (`!== null` / `!== undefined`), garantizando coalescencia concurrente y propagación exacta de éxitos, fallos y timeouts sin falsos positivos (`FR-001`).

**Independent Test**: Ejecutar las pruebas unitarias de estabilidad de health indicators y sincronización de métricas (`cd backend && npx jest test/unit/observability/health-indicators-stability.spec.ts test/unit/observability/ingestion-metrics-sync.spec.ts`) confirmando coalescencia *singleflight*, propagación de `HealthCheckError` en fallos/timeouts y `0` defectos `S6544`.

### Implementation for User Story 1

- [X] T006 [P] [US1] Remediar `typescript:S6544` (L70) en `backend/src/scraping/services/ingestion-observability.service.ts` reemplazando `if (this.sincronizacionEnVuelo)` por `if (this.sincronizacionEnVuelo !== null)` sobre `Promise<void> | null`, preservando el retorno de la promesa compartida (*singleflight*) y su limpieza al finalizar
- [X] T007 [P] [US1] Remediar `typescript:S6544` (L73) en `backend/src/health/indicators/football-data-health.indicator.ts` reemplazando `if (consultaExistente)` por `if (consultaExistente !== undefined)` sobre `consultasEnVuelo.get(key)` (`Promise<HealthIndicatorResult> | undefined`), preservando coalescencia concurrente y propagación exacta de `HealthCheckError`
- [X] T008 [P] [US1] Remediar `typescript:S6544` (L52) en `backend/src/health/indicators/redis-health.indicator.ts` reemplazando `if (this.pingEnVuelo)` por `if (this.pingEnVuelo !== null)` sobre `Promise<HealthIndicatorResult> | null`, preservando coalescencia *singleflight* de `ping` y propagación exacta de `'PONG'`, fallos y timeouts
- [X] T009 [US1] Validar de forma independiente US1 ejecutando `cd backend && npx jest test/unit/observability/health-indicators-stability.spec.ts test/unit/observability/ingestion-metrics-sync.spec.ts` confirmando 100% de casos existentes en verde sin modificar ningún test preexistente

**Checkpoint**: User Story 1 (MVP) completa — 3 de 3 `BUG` (`S6544`) remediados y validados independientemente.

---

## Phase 4: User Story 2 - Reducción de Complejidad Cognitiva en Flujos Críticos de Negocio y Operación (Priority: P2)

**Goal**: Reducir la complejidad cognitiva de las **8 funciones críticas (`CRITICAL`, `typescript:S3776`)** en `backend` (actualmente entre `16` y `48`) a `≤ 10` (muy por debajo del límite `15`), mediante descomposición cohesiva que respeta estrictamente la arquitectura en 5 capas y el Rich Domain Model (`FR-002`, `FR-009`).

**Independent Test**: Ejecutar `cd backend && npm run test:arch && npm run test:unit` confirmando `0` violaciones arquitectónicas, 100% de pruebas preexistentes en verde y equivalencia exacta de reglas de dominio, métricas, scraping y procesos CLI.

### Implementation for User Story 2

#### Capa de Dominio (`backend/src/scraping/domain/`)

- [X] T010 [P] [US2] Remediar `typescript:S3776` (L165, complejidad `48 → ≤ 4`) en `backend/src/scraping/domain/estado-salud-ingestion.model.ts` descomponiendo `EvaluadorSaludIngestion.calcularIncidentesPorLiga` en helpers puros privados dentro de la capa de dominio (`acumularIncidentesDesdeResumenLigas`, `acumularIncidentesGlobalesDetalle`, `acumularIncidentesDesdeDetalleLegado`), preservando íntegro el cómputo de `incidentesPorLiga`
- [X] T011 [US2] Remediar `typescript:S3776` (L215, complejidad `32 → ≤ 8`) en `backend/src/scraping/domain/estado-salud-ingestion.model.ts` (depende de T010) descomponiendo `EvaluadorSaludIngestion.evaluarSaludProgramacion` en helpers puros de dominio (`construirSaludProgramacion`, `calcularMetricasVentanaSemanal`, `evaluarEstadoCicloVencido`, `evaluarEstadoEjecucionActual`), preservando las constantes de dominio (`CICLO_SEMANAL_DIAS = 7`, `TOLERANCIA_PROGRAMACION_DIAS = 1`, `UMBRAL_VENCIMIENTO_DIAS = 8`), los 5 valores de `EstadoSaludProgramacion` (`'al_dia' | 'degradado' | 'fallido' | 'vencido' | 'sin_ejecuciones'`) y los mensajes diagnósticos en español

#### Capa de Servicios (`backend/src/observability/services/` y `backend/src/scraping/services/`)

- [X] T012 [P] [US2] Remediar `typescript:S3776` (L137, complejidad `16 → ≤ 3`) en `backend/src/observability/services/app-metrics.service.ts` descomponiendo `AppMetricsService.sincronizarMetricasScrapingDesdePersistencia` en métodos privados cohesivos (`sincronizarContadoresEstadoScraping`, `sincronizarIncidentesScrapingPorLiga`, `sincronizarTasasAsociacionRecientes`, `sincronizarDuracionesScrapingRecientes`) sin alterar nombres, labels ni reconciliación por delta de métricas Prometheus
- [X] T013 [P] [US2] Remediar `typescript:S3776` (L604, complejidad `21 → ≤ 6`) en `backend/src/scraping/services/whoscored-playwright.service.ts` descomponiendo `WhoScoredPlaywrightService.descubrirEstructuraCompeticion` mediante extracción del método privado cohesivo `ejecutarIntentoDescubrimiento`, preservando el aislamiento de `context`/`page` con cierre garantizado en `finally` y la estructura de retorno
- [X] T014 [P] [US2] Remediar `typescript:S3776` (L842, complejidad `16 → ≤ 7`) en `backend/src/scraping/services/scraping.service.ts` descomponiendo `ScrapingService.procesarLiga` en métodos privados de orquestación (`registrarRechazoPorCobertura`, `registrarRechazoPorAsociacion`, `publicarYRegistrarLigaAprobada`), manteniendo todas las reglas de negocio en la capa de dominio y preservando firma pública y metadatos de auditoría
- [X] T015 [US2] Remediar `typescript:S3776` (L1119, complejidad `25 → ≤ 8`) en `backend/src/scraping/services/scraping.service.ts` (depende de T014) descomponiendo `ScrapingService.ejecutarPipeline` en métodos privados de orquestación (`iniciarYPersistirEjecucion`, `procesarLigaConAislamientoYLatido`, `registrarFalloAisladoLiga`, `evaluarYCerrarEjecucion`), manteniendo procesamiento ordenado por liga, actualización de `primerErrorCritico`, latido/checkpoint y transiciones válidas de `EjecucionScraping`

#### Entrypoints Standalone CLI (`backend/src/`)

- [X] T016 [P] [US2] Remediar `typescript:S3776` (L57, complejidad `23 → ≤ 6`) en `backend/src/run-scraper.ts` descomponiendo `bootstrapScraper` en funciones privadas (`configurarLoggerStandalone`, `formatearLigasNoAprobadas`, `emitirAnotacionGithub`, `reportarResultadoEjecucionScraper`), preservando el contrato CLI de códigos de salida (`0` en `exitoso`, `0` en `parcial` salvo `SCRAPING_FAIL_ON_PARTIAL=true` que devuelve `1`, `1` en `fallido`/excepción) y las salidas en `GITHUB_ACTIONS` y `GITHUB_STEP_SUMMARY`
- [X] T017 [P] [US2] Remediar `typescript:S3776` (L7, complejidad `21 → ≤ 5`) en `backend/src/run-sync-players.ts` descomponiendo `bootstrapSyncPlayers` en funciones privadas (`configurarLoggerStandalone`, `emitirAnotacionGithub`, `reportarResultadoSincronizacion`), preservando el contrato CLI de códigos de salida (`0` en `exitoso` y `parcial`, `1` en `fallido`/excepción) y anotaciones `::error::` / `::warning::` en `GITHUB_ACTIONS=true`
- [X] T018 [US2] Validar de forma independiente US2 ejecutando `cd backend && npm run test:arch && npm run test:unit` confirmando `0` violaciones de `.dependency-cruiser.cjs` y 100% de pruebas unitarias preexistentes en verde

**Checkpoint**: User Stories 1 y 2 completas — 3 `BUG` y 8 `CRITICAL` (`S3776`) remediados y validados.

---

## Phase 5: User Story 3 - Claridad Lógica, Composición de Mensajes y Control de Flujo en Backend y Frontend (Priority: P3)

**Goal**: Remediar las **11 incidencias `MAJOR` (`CODE_SMELL`)** en `backend` (10) y `frontend` (1): eliminar 5 expresiones condicionales anidadas (`typescript:S3358`), eliminar 3 template literals anidados (`typescript:S4624`) preservando redacción exacta en español y eliminar 3 asignaciones redundantes de `exitCode` (`typescript:S4165`) en procesos CLI (`FR-003`, `FR-004`, `FR-005`).

**Independent Test**: Ejecutar las pruebas unitarias de `backend` (`cd backend && npm run test:unit`) y `frontend` (`cd frontend && npm run test:unit`) confirmando outputs idénticos para todos los estados condicionales, textos en español sin cambios y códigos de salida CLI inalterados.

### Implementation for User Story 3

#### Backend — Ternarios Anidados (`typescript:S3358`, 4 issues)

- [ ] T019 [P] [US3] Remediar `typescript:S3358` (L202-204) en `backend/src/scraping/domain/estado-salud-ingestion.model.ts` (depende de T010) extrayendo el helper puro de dominio `normalizarClaveLigaIncidente(liga: unknown): string` con retornos tempranos que normaliza valores faltantes o vacíos a `'GLOBAL'`, convierte `'ALL'` a `'GLOBAL'` y conserva el código recortado para ligas válidas
- [ ] T020 [P] [US3] Remediar `typescript:S3358` (L30-32) en `backend/src/scraping/data-access/ejecucion-scraping.mapper.ts` extrayendo el helper privado `resolverUltimoLatido(ultimoLatidoRaw, fin, inicio)` con retornos tempranos en `EjecucionScrapingMapper.toDomain`, garantizando la invariante `_ultimoLatido >= _inicio` bajo precedencia estricta `ultimoLatidoRaw` válido → `fin` válido → `inicio`
- [ ] T021 [P] [US3] Remediar `typescript:S3358` (L155-157 y L815-817, 2 issues) en `backend/src/scraping/services/scraping.service.ts` (depende de T014) reemplazando el ternario anidado de `estaEjecucionExpirada` por evaluación explícita `if / else if` (o helper privado `obtenerFechaReferenciaEjecucion`) y extrayendo `resolverMotivoRechazoAuditoriaLiga(meta: Record<string, unknown>): string | null` invocado desde `@AuditarOperacion` en `procesarLiga`

#### Backend — Template Literals Anidados (`typescript:S4624`, 3 issues) y Asignaciones Redundantes (`typescript:S4165`, 3 issues)

- [ ] T022 [P] [US3] Remediar `typescript:S4624` (L174) en `backend/src/services/sincronizacion-jugadores.service.ts` extrayendo `const detalleFallidas = formatearDetalleLigasFallidas(ligasFallidas)` (reutilizando la misma lógica de formateo de L161) antes de `this.logger.warn(...)`, preservando el mensaje operativo en español byte a byte idéntico
- [ ] T023 [P] [US3] Remediar `typescript:S4624` (L94, L105 — 2 issues) y `typescript:S4165` (L113 — 1 issue) en `backend/src/run-scraper.ts` (depende de T016) extrayendo variables previas `sufijoDetalle` (`` ligasFallidas ? `, detalle=${ligasFallidas}` : '' ``) y `sufijoAfectadas` (`` ligasAfectadas ? `, afectadas=${ligasAfectadas}` : '' ``) para los mensajes de estado `FALLIDO` y `PARCIAL/DEGRADADO`, y asignando `exitCode` una única vez desde el valor retornado por `reportarResultadoEjecucionScraper(...)` sin reasignación redundante `exitCode = 0`
- [ ] T024 [P] [US3] Remediar `typescript:S4165` (L59, L64 — 2 issues) en `backend/src/run-sync-players.ts` (depende de T017) eliminando las dos asignaciones redundantes `exitCode = 0` en las ramas parcial y exitosa mediante retorno directo del código numérico desde `reportarResultadoSincronizacion(...)` y asignación única en `bootstrapSyncPlayers`

#### Frontend — Ternario Anidado (`typescript:S3358`, 1 issue)

- [ ] T025 [P] [US3] Remediar `typescript:S3358` (L402-406) en `frontend/src/utils/formato-observabilidad.ts` extrayendo el helper privado `resolverIncidentesPorLiga(resumenPersistido, tieneResumenLigas, baseIncidentesPorLiga)` con retornos tempranos respetando la precedencia exacta de `data-model.md` §3.3: (1) `resumenPersistido.incidentesPorLiga` con claves → `{ ...incidentesPersistidos }`; (2) si no, y `resumenPersistido.resumenLigas` tiene elementos → mapa `[item.liga, item.incidentes]`; (3) caso contrario → copia superficial de `baseIncidentesPorLiga`
- [ ] T026 [US3] Validar de forma independiente US3 ejecutando `cd backend && npm run test:unit` y `cd frontend && npm run test:unit` confirmando 100% de pruebas unitarias en verde en ambos stacks

**Checkpoint**: User Stories 1, 2 y 3 completas — los 22 issues de severidad `BUG`/`CRITICAL`/`MAJOR` están remediados y validados.

---

## Phase 6: User Story 4 - Eficiencia en Ciclos Asíncronos, Diagnóstico Legible de Errores y Simplificación Expresiva (Priority: P4)

**Goal**: Remediar los **13 issues `MINOR` restantes** (`12` en `backend` y `1` en `frontend`) sin supresiones `// NOSONAR`: eliminar 8 `await` en bucles (`typescript:S9382`), integrar serialización segura en 2 puntos de errores `unknown` (`typescript:S6551`) y aplicar 3 simplificaciones expresivas (`typescript:S6606`, `typescript:S6582`, `typescript:S7744`) junto con tests unitarios aditivos de casos borde (`FR-006`, `FR-007`, `FR-008`, `SC-006`).

**Independent Test**: Ejecutar las pruebas unitarias de `backend` (incluyendo `http-exception-filter-error-serialization.spec.ts`) y `frontend` (incluyendo `formato-observabilidad-incidentes.test.ts`), confirmando aislamiento de fallos en iteraciones asíncronas, `0` apariciones de `'[object Object]'` y preservación exacta de valores falsy y ausentes.

### Implementation for User Story 4

#### Backend — Ciclos Asíncronos (`typescript:S9382`, 8 issues) y Serialización Segura (`typescript:S6551`, 2 issues)

- [ ] T027 [P] [US4] Remediar `typescript:S9382` (L122) en `backend/src/observability/services/app-metrics.service.ts` (depende de T012) paralelizando `runPreScrapeHooks()` con `await Promise.all(this.preScrapeHooks.map((hook) => this.ejecutarPreScrapeHookSeguro(hook)))`, asegurando que cada hook ejecute con su propio `try/catch` aislado sin `// NOSONAR`
- [ ] T028 [P] [US4] Remediar `typescript:S9382` (L675, L676, L680 — 3 issues) en `backend/src/scraping/services/whoscored-playwright.service.ts` (depende de T013) reemplazando el bucle `for (let intento = 1; intento <= maxIntentos; intento++)` de `descubrirEstructuraCompeticion` por el método privado recursivo acotado `ejecutarDescubrimientoConReintentos(browser, config, intento, maxIntentos, acumulado)` que delega cada intento en `ejecutarIntentoDescubrimiento(...)`, ejecutando `await page.close().catch(() => null)`, `await context.close().catch(() => null)` en `finally` y `await this.delayHumano(500 * intento, 1000 * intento)` fuera de cualquier bucle `for`/`while` y sin `// NOSONAR`
- [ ] T029 [P] [US4] Remediar `typescript:S9382` (L312, L626, L1167-1171, L1214 — 4 issues) y `typescript:S6551` (L1179 — 1 issue) en `backend/src/scraping/services/scraping.service.ts` (depende de T004, T015, T021): (a) en `recuperarEjecucionesAtascadas` (L312), filtrar expiradas y persistirlas con `await Promise.all(expiradas.map((ej) => this.persistirEjecucionRecuperada(ej)))`; (b) en `resolverEjecucionEnProgreso` (L626), verificar primero `enProgresoList.some(...)` para lanzar `ConflictException` de forma atómica antes de mutar y recuperar expiradas con `await Promise.all(enProgresoList.map((ej) => this.recuperarEjecucionExpiradaEnInicio(ej)))`; (c) en `ejecutarPipeline` (L1167-1171 y L1214), encadenar las ligas estrictamente en secuencia mediante `await this.config.leagueConfigs.reduce<Promise<void>>((cadena, leagueConfig) => cadena.then(() => this.procesarLigaConAislamientoYLatido(leagueConfig, contextoPipeline)), Promise.resolve())` preservando aislamiento por liga, latido/checkpoint y protección anti-bot sin `// NOSONAR`; (d) en `catch (ligaError)` / `registrarFalloAisladoLiga` (L1179), reemplazar `String(ligaError)` por `sanitizarTexto(formatearValorError(ligaError))` importado de `backend/src/common/utils/formatear-error.util.ts`
- [ ] T030 [P] [US4] Remediar `typescript:S6551` (L41) en `backend/src/common/filters/http-exception.filter.ts` (depende de T004) reemplazando `String((detalle as Record<string, unknown>).message)` por `formatearValorError((detalle as Record<string, unknown>).message, 'down')` importado de `backend/src/common/utils/formatear-error.util.ts`, preservando intactos el payload Terminus `503` `{ status, info, error, details }` y el envoltorio `{ codigoEstado, mensaje, marcaDeTiempo }`

#### Backend — Simplificaciones Expresivas en Dominio (`typescript:S6606`, `typescript:S6582`, 2 issues)

- [ ] T031 [P] [US4] Remediar `typescript:S6606` (L175) en `backend/src/scraping/domain/ejecucion-scraping.entity.ts` reemplazando `this._id = props.id !== undefined ? props.id : generarId();` por `this._id = props.id ?? generarId();`, garantizando la invariante `_id` obligatorio y no vacío (una cadena vacía `''` se preserva y sigue disparando `ReglaDeNegocioException` en `validarInvariantes()`)
- [ ] T032 [P] [US4] Remediar `typescript:S6582` (L344) en `backend/src/scraping/domain/estado-salud-ingestion.model.ts` (depende de T011, T019) reemplazando `if (ultimaRelevante && ultimaRelevante.estado === 'parcial')` por `if (ultimaRelevante?.estado === 'parcial')`, verificando explícitamente NO alterar comparaciones con `!==` (como `ultimaProgramada && ultimaProgramada.estado !== 'en_progreso'`)

#### Frontend — Estructura Vacía Superflua (`typescript:S7744`, 1 issue)

- [ ] T033 [P] [US4] Remediar `typescript:S7744` (L406) en `frontend/src/utils/formato-observabilidad.ts` (depende de T025) eliminando el fallback redundante `?? {}` en el spread de `resolverIncidentesPorLiga`, retornando `{ ...baseIncidentesPorLiga }` con equivalencia exacta ante `undefined`

#### Tests Unitarios Aditivos de User Story 4 (`FR-010`, `FR-012`, `SC-006`)

- [ ] T034 [US4] Crear test unitario aditivo en `backend/test/unit/filters/http-exception-filter-error-serialization.spec.ts` (depende de T030) cubriendo errores de Terminus `503` con `error[dep].message` como objeto plano, array, estructura anidada, referencia circular, `null` y `undefined`, verificando `0` apariciones de `'[object Object]'` y preservación del payload HTTP
- [ ] T035 [US4] Crear test unitario aditivo en `frontend/tests/unit/utils/formato-observabilidad-incidentes.test.ts` (depende de T033) cubriendo las 3 ramas de `resolverIncidentesPorLiga` (incidentes persistidos con claves, derivación desde `resumenLigas` y fallback sobre `baseIncidentesPorLiga` definido y `undefined`)
- [ ] T036 [US4] Validar de forma independiente US4 ejecutando `cd backend && npx jest test/unit/common/formatear-error.util.spec.ts test/unit/filters/http-exception-filter-error-serialization.spec.ts` y `cd frontend && npx vitest run tests/unit/utils/formato-observabilidad-incidentes.test.ts`

**Checkpoint**: User Stories 1, 2, 3 y 4 completas — el 100% de los 35 issues (33 en `backend` y 2 en `frontend`) está remediado.

---

## Phase 7: Polish & Cross-Cutting Concerns (Cobertura Aditiva, Builds, Suites Completas, Contratos y Cierre SonarQube)

**Purpose**: Cubrir todas las ramas refactorizadas con tests unitarios transversales aditivos y ejecutar el protocolo completo de validación definido en `quickstart.md`, `contracts/no-api-contract-changes.md` y la Constitución (`DoD #1`, `#2`, `#3`).

- [ ] T037 [P] Crear test unitario aditivo transversal en `backend/test/unit/scraping/remediation-edge-cases.spec.ts` cubriendo ramas refactorizadas y casos límite de US2, US3 y US4: `EjecucionScrapingMapper.toDomain` (precedencia de `ultimoLatido`), `EvaluadorSaludIngestion` (normalización `ALL`/vacío → `GLOBAL` y estados límite de programación semanal), `EjecucionScraping` (`props.id = ''` dispara `ReglaDeNegocioException`), `ScrapingService` (error estructurado de liga sin `'[object Object]'` y recuperación en lote de ejecuciones atascadas), `run-scraper` (ramas `fallido` y `parcial` con/sin `SCRAPING_FAIL_ON_PARTIAL` y `GITHUB_ACTIONS`) y `run-sync-players` (ramas `fallido` y `parcial`)
- [ ] T038 Verificar inmutabilidad estricta de pruebas preexistentes (`FR-010` / `SC-004`) y ausencia de supresiones arbitrarias ejecutando `git status --short backend/test frontend/tests`, `git diff --name-status -- backend/test frontend/tests` (confirmando `0` archivos `M` o `D`, únicamente nuevos aditivos `??`/`A`) y `git diff -- backend/src frontend/src | grep -n "NOSONAR"` (salida vacía) (depende de T037)
- [ ] T039 [P] Verificar cumplimiento de arquitectura en 5 capas y ausencia de dependencias prohibidas o ciclos (`FR-009`) ejecutando `cd backend && npm run test:arch` contra `backend/.dependency-cruiser.cjs`
- [ ] T040 [P] Verificar compilación limpia sin errores de tipado ni empaquetado (`SC-007` / `DoD #2`) ejecutando `cd backend && npm run build` y `cd frontend && npm run build`
- [ ] T041 Ejecutar suite completa de `backend` (unitarias con cobertura, integración con Testcontainers PostgreSQL y E2E) mediante `cd backend && npm run test:unit:cov && npm run test:integration && npm run test:e2e` (depende de T037), verificando 100% de pruebas en verde y cobertura independiente `≥ 80%` en líneas y `≥ 80%` en branches con variación `≥ 0%` respecto de la línea base de T001 (`FR-012` / `SC-004` / `SC-005`)
- [ ] T042 [P] Ejecutar suite completa de `frontend` (unitarias, integración, E2E y cobertura) mediante `cd frontend && npm run test:all && npm run test:coverage`, verificando 100% de pruebas en verde y cobertura independiente `≥ 80%` en líneas y `≥ 80%` en branches con variación `≥ 0%` respecto de la línea base de T002 (`FR-012` / `SC-004` / `SC-005`)
- [ ] T043 [P] Verificar y registrar evidencia formal de continuidad de contratos REST, OpenAPI (Swagger) y colección Postman (`FR-011` / `DoD #3`) ejecutando `git diff --name-only -- 'backend/src/**/controllers/**' 'backend/src/**/*.dto.ts' 'postman/**'` (salida vacía) y validando contra `specs/025-remediate-sonar-issues/contracts/no-api-contract-changes.md` que `postman/collection.json` permanece sincronizada sin cambios requeridos
- [ ] T044 Validar el cierre integral de los 35 issues en SonarQube Cloud (`SC-001`, `SC-002`, `SC-003`) una vez ejecutado el análisis CI/CD remoto mediante `python3 .agents/skills/sonarqube-speckit/scripts/sonarcloud_issues.py --summary` y `python3 .agents/skills/sonarqube-speckit/scripts/sonarcloud_issues.py --speckit-brief`, confirmando `0` issues abiertos (`0` `BUG`, `0` `CRITICAL`, `0` `MAJOR`, `0` `MINOR`) y Quality Gate `PASSED` (depende de T038-T043)

---

## Matriz de Trazabilidad: 35 Issues SonarQube → Tareas

| # | Archivo | Regla | Tipo / Sev. | Línea(s) | Historia | Tarea |
| --- | --- | --- | --- | --- | :---: | :---: |
| 1 | `backend/src/scraping/services/ingestion-observability.service.ts` | `S6544` | `BUG` / `MAJOR` | 70 | US1 | T006 |
| 2 | `backend/src/health/indicators/football-data-health.indicator.ts` | `S6544` | `BUG` / `MAJOR` | 73 | US1 | T007 |
| 3 | `backend/src/health/indicators/redis-health.indicator.ts` | `S6544` | `BUG` / `MAJOR` | 52 | US1 | T008 |
| 4 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 165 | US2 | T010 |
| 5 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 215 | US2 | T011 |
| 6 | `backend/src/observability/services/app-metrics.service.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 137 | US2 | T012 |
| 7 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 604 | US2 | T013 |
| 8 | `backend/src/scraping/services/scraping.service.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 842 | US2 | T014 |
| 9 | `backend/src/scraping/services/scraping.service.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 1119 | US2 | T015 |
| 10 | `backend/src/run-scraper.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 57 | US2 | T016 |
| 11 | `backend/src/run-sync-players.ts` | `S3776` | `CODE_SMELL` / `CRITICAL` | 7 | US2 | T017 |
| 12 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `S3358` | `CODE_SMELL` / `MAJOR` | 202-204 | US3 | T019 |
| 13 | `backend/src/scraping/data-access/ejecucion-scraping.mapper.ts` | `S3358` | `CODE_SMELL` / `MAJOR` | 30-32 | US3 | T020 |
| 14 | `backend/src/scraping/services/scraping.service.ts` | `S3358` | `CODE_SMELL` / `MAJOR` | 155-157 | US3 | T021 |
| 15 | `backend/src/scraping/services/scraping.service.ts` | `S3358` | `CODE_SMELL` / `MAJOR` | 815-817 | US3 | T021 |
| 16 | `backend/src/services/sincronizacion-jugadores.service.ts` | `S4624` | `CODE_SMELL` / `MAJOR` | 174 | US3 | T022 |
| 17 | `backend/src/run-scraper.ts` | `S4624` | `CODE_SMELL` / `MAJOR` | 94 | US3 | T023 |
| 18 | `backend/src/run-scraper.ts` | `S4624` | `CODE_SMELL` / `MAJOR` | 105 | US3 | T023 |
| 19 | `backend/src/run-scraper.ts` | `S4165` | `CODE_SMELL` / `MAJOR` | 113 | US3 | T023 |
| 20 | `backend/src/run-sync-players.ts` | `S4165` | `CODE_SMELL` / `MAJOR` | 59 | US3 | T024 |
| 21 | `backend/src/run-sync-players.ts` | `S4165` | `CODE_SMELL` / `MAJOR` | 64 | US3 | T024 |
| 22 | `frontend/src/utils/formato-observabilidad.ts` | `S3358` | `CODE_SMELL` / `MAJOR` | 402-406 | US3 | T025 |
| 23 | `backend/src/observability/services/app-metrics.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 122 | US4 | T027 |
| 24 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 675 | US4 | T028 |
| 25 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 676 | US4 | T028 |
| 26 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 680 | US4 | T028 |
| 27 | `backend/src/scraping/services/scraping.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 312 | US4 | T029 |
| 28 | `backend/src/scraping/services/scraping.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 626 | US4 | T029 |
| 29 | `backend/src/scraping/services/scraping.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 1167-1171 | US4 | T029 |
| 30 | `backend/src/scraping/services/scraping.service.ts` | `S9382` | `CODE_SMELL` / `MINOR` | 1214 | US4 | T029 |
| 31 | `backend/src/scraping/services/scraping.service.ts` | `S6551` | `CODE_SMELL` / `MINOR` | 1179 | US4 | T029 |
| 32 | `backend/src/common/filters/http-exception.filter.ts` | `S6551` | `CODE_SMELL` / `MINOR` | 41 | US4 | T030 |
| 33 | `backend/src/scraping/domain/ejecucion-scraping.entity.ts` | `S6606` | `CODE_SMELL` / `MINOR` | 175 | US4 | T031 |
| 34 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `S6582` | `CODE_SMELL` / `MINOR` | 344 | US4 | T032 |
| 35 | `frontend/src/utils/formato-observabilidad.ts` | `S7744` | `CODE_SMELL` / `MINOR` | 406 | US4 | T033 |

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Sin dependencias — puede iniciar inmediatamente.
- **Phase 2 (Foundational)**: Depende de Phase 1 (captura de línea base) — bloquea las tareas de serialización de errores (`T029`, `T030`).
- **Phase 3 (US1 - P1 🎯 MVP)**: Depende de Phase 1 — **sin conflictos de archivos** con ninguna otra historia (`ingestion-observability.service.ts`, `football-data-health.indicator.ts`, `redis-health.indicator.ts`).
- **Phase 4 (US2 - P2)**: Depende de Phase 1 — descomposición estructural previa en `estado-salud-ingestion.model.ts`, `app-metrics.service.ts`, `whoscored-playwright.service.ts`, `scraping.service.ts`, `run-scraper.ts` y `run-sync-players.ts`.
- **Phase 5 (US3 - P3)**: Depende de Phase 4 en los archivos compartidos (`T019` ← `T010`, `T021` ← `T014`, `T023` ← `T016`, `T024` ← `T017`); los archivos no compartidos (`T020`, `T022`, `T025`) son independientes.
- **Phase 6 (US4 - P4)**: Depende de Phase 2 (`T004`) y de las tareas previas sobre archivos compartidos (`T027` ← `T012`, `T028` ← `T013`, `T029` ← `T004, T015, T021`, `T030` ← `T004`, `T032` ← `T011, T019`, `T033` ← `T025`); `T031` (`ejecucion-scraping.entity.ts`) es independiente.
- **Phase 7 (Polish & Cross-Cutting)**: Depende de la finalización de todas las historias de usuario (`T006–T036`).

### Intra-File Sequential Order (sin colisiones de edición)

- `backend/src/scraping/domain/estado-salud-ingestion.model.ts`: `T010` → `T011` → `T019` → `T032`
- `backend/src/observability/services/app-metrics.service.ts`: `T012` → `T027`
- `backend/src/scraping/services/whoscored-playwright.service.ts`: `T013` → `T028`
- `backend/src/scraping/services/scraping.service.ts`: `T014` → `T015` → `T021` → `T029`
- `backend/src/run-scraper.ts`: `T016` → `T023`
- `backend/src/run-sync-players.ts`: `T017` → `T024`
- `frontend/src/utils/formato-observabilidad.ts`: `T025` → `T033` → `T035`

### Parallel Opportunities

- **Phase 1**: `T001`, `T002` y `T003` pueden ejecutarse en paralelo.
- **Phase 3 (US1)**: `T006`, `T007` y `T008` tocan 3 archivos distintos y pueden ejecutarse en paralelo.
- **Phase 4 (US2)**: `T010`, `T012`, `T013`, `T014`, `T016` y `T017` tocan 6 archivos distintos y pueden ejecutarse en paralelo; luego `T011` y `T015` completan las segundas funciones de sus respectivos archivos.
- **Phase 5 (US3)**: `T019`, `T020`, `T021`, `T022`, `T023`, `T024` y `T025` tocan 7 archivos distintos y pueden ejecutarse en paralelo una vez completada Phase 4.
- **Phase 6 (US4)**: `T027`, `T028`, `T029`, `T030`, `T031`, `T032` y `T033` tocan 7 archivos distintos y pueden ejecutarse en paralelo una vez completadas Phase 2 y Phase 5.
- **Phase 7 (Polish)**: `T037`, `T039`, `T040`, `T042` y `T043` pueden ejecutarse en paralelo; luego `T038` y `T041` cierran la verificación local antes del check remoto `T044`.

---

## Parallel Examples

### Parallel Example: User Story 1 (MVP)

```bash
# Ejecutar en paralelo los 3 fixes BUG S6544 (archivos independientes):
Task: "T006 [P] [US1] S6544 en backend/src/scraping/services/ingestion-observability.service.ts (L70)"
Task: "T007 [P] [US1] S6544 en backend/src/health/indicators/football-data-health.indicator.ts (L73)"
Task: "T008 [P] [US1] S6544 en backend/src/health/indicators/redis-health.indicator.ts (L52)"
```

### Parallel Example: User Story 2

```bash
# Primera oleada paralela de descomposición S3776 (6 archivos distintos):
Task: "T010 [P] [US2] calcularIncidentesPorLiga en backend/src/scraping/domain/estado-salud-ingestion.model.ts"
Task: "T012 [P] [US2] sincronizarMetricasScrapingDesdePersistencia en backend/src/observability/services/app-metrics.service.ts"
Task: "T013 [P] [US2] descubrirEstructuraCompeticion en backend/src/scraping/services/whoscored-playwright.service.ts"
Task: "T014 [P] [US2] procesarLiga en backend/src/scraping/services/scraping.service.ts"
Task: "T016 [P] [US2] bootstrapScraper en backend/src/run-scraper.ts"
Task: "T017 [P] [US2] bootstrapSyncPlayers en backend/src/run-sync-players.ts"
```

### Parallel Example: User Story 3

```bash
# Remediación paralela de 11 issues MAJOR (7 archivos distintos en backend y frontend):
Task: "T019 [P] [US3] S3358 en backend/src/scraping/domain/estado-salud-ingestion.model.ts"
Task: "T020 [P] [US3] S3358 en backend/src/scraping/data-access/ejecucion-scraping.mapper.ts"
Task: "T021 [P] [US3] S3358 (x2) en backend/src/scraping/services/scraping.service.ts"
Task: "T022 [P] [US3] S4624 en backend/src/services/sincronizacion-jugadores.service.ts"
Task: "T023 [P] [US3] S4624 (x2) + S4165 en backend/src/run-scraper.ts"
Task: "T024 [P] [US3] S4165 (x2) en backend/src/run-sync-players.ts"
Task: "T025 [P] [US3] S3358 en frontend/src/utils/formato-observabilidad.ts"
```

### Parallel Example: User Story 4

```bash
# Remediación paralela de 13 issues MINOR (7 archivos distintos en backend y frontend):
Task: "T027 [P] [US4] S9382 en backend/src/observability/services/app-metrics.service.ts"
Task: "T028 [P] [US4] S9382 (x3) en backend/src/scraping/services/whoscored-playwright.service.ts"
Task: "T029 [P] [US4] S9382 (x4) + S6551 en backend/src/scraping/services/scraping.service.ts"
Task: "T030 [P] [US4] S6551 en backend/src/common/filters/http-exception.filter.ts"
Task: "T031 [P] [US4] S6606 en backend/src/scraping/domain/ejecucion-scraping.entity.ts"
Task: "T032 [P] [US4] S6582 en backend/src/scraping/domain/estado-salud-ingestion.model.ts"
Task: "T033 [P] [US4] S7744 en frontend/src/utils/formato-observabilidad.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Completar Phase 1: Setup (`T001–T003`, captura de línea base de cobertura y arquitectura).
2. Completar Phase 3: User Story 1 (`T006–T009`, 3 `BUG` `S6544`).
3. **STOP & VALIDATE**: Confirmar en verde los tests de health indicators y sincronización de métricas de ingesta.

### Incremental Delivery

1. Setup + Foundational (`T001–T005`) → Línea base y `formatearValorError` listos.
2. User Story 1 (`T006–T009`) → 3 `BUG` (`MAJOR`) cerrados y verificados (MVP).
3. User Story 2 (`T010–T018`) → 8 `CRITICAL` (`S3776`) reducidos a complejidad `≤ 10` con verificación arquitectónica y unitaria.
4. User Story 3 (`T019–T026`) → 11 `MAJOR` (`S3358`, `S4624`, `S4165`) resueltos en `backend` y `frontend`.
5. User Story 4 (`T027–T036`) → 13 `MINOR` (`S9382`, `S6551`, `S6606`, `S6582`, `S7744`) resueltos + tests aditivos específicos.
6. Polish & Verification (`T037–T044`) → Test aditivo transversal, auditoría de inmutabilidad de tests, `test:arch`, builds, suites completas + cobertura independiente `≥ 80%`, continuidad Swagger/Postman y verificación final en SonarQube Cloud (`0/35` issues abiertos).

### Parallel Team Strategy

- **Developer A (Backend Dominio & Salud)**: Phase 1 (`T001`, `T003`) → US1 (`T006–T009`) → `estado-salud-ingestion.model.ts` (`T010`, `T011`, `T019`, `T032`) + `ejecucion-scraping.mapper.ts` (`T020`) + `ejecucion-scraping.entity.ts` (`T031`).
- **Developer B (Backend Servicios & CLI)**: Phase 2 (`T004`, `T005`) → `app-metrics.service.ts` (`T012`, `T027`) + `whoscored-playwright.service.ts` (`T013`, `T028`) + `scraping.service.ts` (`T014`, `T015`, `T021`, `T029`) + `http-exception.filter.ts` (`T030`, `T034`) + `sincronizacion-jugadores.service.ts` (`T022`) + `run-scraper.ts` (`T016`, `T023`) + `run-sync-players.ts` (`T017`, `T024`).
- **Developer C (Frontend & Verificación)**: Phase 1 (`T002`) → `formato-observabilidad.ts` (`T025`, `T033`, `T035`) → `T040`, `T042`, `T043`.

---

## Notes

- **Inmutabilidad de Tests (Constitución Principio IV)**: Bajo ninguna circunstancia modificar o eliminar pruebas preexistentes en `backend/test/` ni `frontend/tests/`; toda prueba nueva debe crearse exclusivamente en los 4 archivos aditivos listados (`T005`, `T034`, `T035`, `T037`).
- **Resolución Limpia**: No agregar comentarios `// NOSONAR` en ninguno de los 14 archivos remediados.
- **Cautela en `S6582`**: En `backend/src/scraping/domain/estado-salud-ingestion.model.ts`, aplicar optional chaining únicamente en `ultimaRelevante?.estado === 'parcial'` (L344); nunca en comparaciones con `!==`.
- **Seguridad de Credenciales**: No hardcodear ni versionar `SONARQUBE_TOKEN`; el script `sonarcloud_issues.py` en `T044` lee las credenciales desde `~/.gemini/config/sonarqube.env` o `.env.local`.
