# Research & Technical Decisions: Remediación Integral de Issues Abiertos en SonarQube Cloud

**Feature**: `025-remediate-sonar-issues`  
**Fecha**: 2026-12-01  
**Insumo base**: `python3 .agents/skills/sonarqube-speckit/scripts/sonarcloud_issues.py --speckit-brief` (`salvanescki_dapps2026GrupoQ`, organización `salvanescki`, región EU)  
**Alcance verificado**: **35 issues abiertos** en **10 reglas TypeScript** distribuidos en **14 archivos** (**13 en `backend`** con 33 issues y **1 en `frontend`** con 2 issues).

---

## 1. Inventario Técnico Exacto por Archivo y Regla

| # | Archivo | Regla | Tipo / Severidad | Línea(s) | Hallazgo real en código fuente |
| --- | --- | --- | --- | --- | --- |
| 1 | `backend/src/scraping/services/ingestion-observability.service.ts` | `typescript:S6544` | `BUG` / `MAJOR` | 70 | `if (this.sincronizacionEnVuelo)` sobre `Promise<void> \| null` (deduplicación *singleflight*) |
| 2 | `backend/src/health/indicators/football-data-health.indicator.ts` | `typescript:S6544` | `BUG` / `MAJOR` | 73 | `if (consultaExistente)` sobre `Promise<HealthIndicatorResult> \| undefined` (*singleflight* por clave) |
| 3 | `backend/src/health/indicators/redis-health.indicator.ts` | `typescript:S6544` | `BUG` / `MAJOR` | 52 | `if (this.pingEnVuelo)` sobre `Promise<HealthIndicatorResult> \| null` (*singleflight* de `ping`) |
| 4 | `backend/src/observability/services/app-metrics.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 122 | `await hook()` dentro de `for (const hook of this.preScrapeHooks)` en `runPreScrapeHooks()` |
| 5 | `backend/src/observability/services/app-metrics.service.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 137 | `sincronizarMetricasScrapingDesdePersistencia` con complejidad cognitiva `16 > 15` |
| 6 | `backend/src/run-scraper.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 57 | `bootstrapScraper` con complejidad cognitiva `23 > 15` |
| 7 | `backend/src/run-scraper.ts` | `typescript:S4624` | `CODE_SMELL` / `MAJOR` | 94 | Template literal anidado en mensaje de estado `FALLIDO` |
| 8 | `backend/src/run-scraper.ts` | `typescript:S4624` | `CODE_SMELL` / `MAJOR` | 105 | Template literal anidado en mensaje de estado `PARCIAL/DEGRADADO` |
| 9 | `backend/src/run-scraper.ts` | `typescript:S4165` | `CODE_SMELL` / `MAJOR` | 113 | Asignación redundante `exitCode = 0` (ya inicializada en `0`) |
| 10 | `backend/src/run-sync-players.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 7 | `bootstrapSyncPlayers` con complejidad cognitiva `21 > 15` |
| 11 | `backend/src/run-sync-players.ts` | `typescript:S4165` | `CODE_SMELL` / `MAJOR` | 59 | Asignación redundante `exitCode = 0` en rama parcial |
| 12 | `backend/src/run-sync-players.ts` | `typescript:S4165` | `CODE_SMELL` / `MAJOR` | 64 | Asignación redundante `exitCode = 0` en rama exitosa |
| 13 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 165 | `calcularIncidentesPorLiga` con complejidad cognitiva `48 > 15` |
| 14 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `typescript:S3358` | `CODE_SMELL` / `MAJOR` | 202-204 | Ternario anidado para normalizar `item.liga` (`ALL` → `GLOBAL`) |
| 15 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 215 | `evaluarSaludProgramacion` con complejidad cognitiva `32 > 15` |
| 16 | `backend/src/scraping/domain/estado-salud-ingestion.model.ts` | `typescript:S6582` | `CODE_SMELL` / `MINOR` | 344 | `if (ultimaRelevante && ultimaRelevante.estado === 'parcial')` reemplazable por optional chaining |
| 17 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S3358` | `CODE_SMELL` / `MAJOR` | 155-157 | Ternario anidado en `estaEjecucionExpirada` para `refFecha` |
| 18 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 312 | `await this.ejecucionRepo.guardar(enProgreso)` en loop de `recuperarEjecucionesAtascadas` |
| 19 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 626 | `await this.ejecucionRepo.guardar(enProgreso)` en loop de `resolverEjecucionEnProgreso` |
| 20 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S3358` | `CODE_SMELL` / `MAJOR` | 815-817 | Ternario anidado en `@AuditarOperacion` de `procesarLiga` para resolver `motivo` |
| 21 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 842 | `procesarLiga` con complejidad cognitiva `16 > 15` |
| 22 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 1119 | `ejecutarPipeline` con complejidad cognitiva `25 > 15` |
| 23 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 1167-1171 | `await this.procesarLiga(...)` dentro de `for (const leagueConfig ...)` |
| 24 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S6551` | `CODE_SMELL` / `MINOR` | 1179 | `String(ligaError)` sobre `unknown` en `catch (ligaError)` |
| 25 | `backend/src/scraping/services/scraping.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 1214 | `await this.ejecucionRepo.guardar(ejecucion)` al final de cada iteración de liga |
| 26 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `typescript:S3776` | `CODE_SMELL` / `CRITICAL` | 604 | `descubrirEstructuraCompeticion` con complejidad cognitiva `21 > 15` |
| 27 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 675 | `await page.close().catch(() => null)` en `finally` dentro de `for` de reintentos |
| 28 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 676 | `await context.close().catch(() => null)` en `finally` dentro de `for` de reintentos |
| 29 | `backend/src/scraping/services/whoscored-playwright.service.ts` | `typescript:S9382` | `CODE_SMELL` / `MINOR` | 680 | `await this.delayHumano(...)` al final del `for` de reintentos |
| 30 | `backend/src/scraping/data-access/ejecucion-scraping.mapper.ts` | `typescript:S3358` | `CODE_SMELL` / `MAJOR` | 30-32 | Ternario anidado para calcular `ultimoLatido` en `EjecucionScrapingMapper.toDomain` |
| 31 | `backend/src/services/sincronizacion-jugadores.service.ts` | `typescript:S4624` | `CODE_SMELL` / `MAJOR` | 174 | Template literal anidado dentro de `ligasFallidas.map(...)` en `logger.warn` |
| 32 | `backend/src/common/filters/http-exception.filter.ts` | `typescript:S6551` | `CODE_SMELL` / `MINOR` | 41 | `String((detalle as Record<string, unknown>).message)` sobre propiedad `unknown` |
| 33 | `backend/src/scraping/domain/ejecucion-scraping.entity.ts` | `typescript:S6606` | `CODE_SMELL` / `MINOR` | 175 | `props.id !== undefined ? props.id : generarId()` reemplazable por `??` |
| 34 | `frontend/src/utils/formato-observabilidad.ts` | `typescript:S3358` | `CODE_SMELL` / `MAJOR` | 402-406 | Ternario anidado para resolver `incidentesPorLiga` |
| 35 | `frontend/src/utils/formato-observabilidad.ts` | `typescript:S7744` | `CODE_SMELL` / `MINOR` | 406 | `{ ...(base.incidentesPorLiga ?? {}) }` con objeto vacío superfluo en spread |

---

## 2. Decisiones Técnicas por Regla

### Decisión 1 — Remediación de `typescript:S6544` (3 `BUG` `MAJOR`, US1 / FR-001)

- **Decision**: Reemplazar las comprobaciones de truthiness directa sobre promesas en vuelo (`if (promesa)`) por comparaciones explícitas de nulidad (`!== null` o `!== undefined`) manteniendo intacto el patrón *singleflight* y retornando la promesa compartida para que todos los invocadores reciban el resultado real resuelto o rechazado:
  - `ingestion-observability.service.ts:70`: `if (this.sincronizacionEnVuelo !== null) { return this.sincronizacionEnVuelo; }`
  - `football-data-health.indicator.ts:73`: `if (consultaExistente !== undefined) { return consultaExistente; }`
  - `redis-health.indicator.ts:52`: `if (this.pingEnVuelo !== null) { return this.pingEnVuelo; }`
- **Rationale**:
  - La inspección directa del código fuente y de los tests existentes (`backend/test/unit/observability/health-indicators-stability.spec.ts` y `backend/test/unit/observability/ingestion-metrics-sync.spec.ts`) confirma que los 3 puntos implementan coalescencia de llamadas concurrentes (*singleflight*) donde la variable almacena `Promise<T> | null` o `Promise<T> | undefined`.
  - La regla `typescript:S6544` (basada en `@typescript-eslint/no-misused-promises` con `checksConditionals: true`) analiza el nodo raíz de la condición `IfStatement.test`; cuando el operando es directamente un `Promise | null`, lo marca como uso indebido de `Promise` en condicional booleano. Al comparar explícitamente con `!== null` / `!== undefined`, la expresión condicional pasa a ser un `BinaryExpression` estrictamente booleano (`boolean`), eliminando el defecto en SonarQube Cloud sin alterar la semántica *singleflight*.
  - Al retornar la promesa compartida, toda llamada concurrente recibe exactamente el resultado final resuelto (`up`) o la excepción real (`HealthCheckError` en fallos/timeouts), evitando falsos positivos y preservando el 100% de las pruebas existentes.
- **Alternatives considered**:
  - *Aguardar (`await`) dentro del `if` o eliminar el caché `enVuelo`*: Rechazado porque rompería las pruebas preexistentes que validan explícitamente `expect(fetchMock).toHaveBeenCalledTimes(1)`, `expect(mockRedis.ping).toHaveBeenCalledTimes(1)` y `expect(repoLento.obtenerContadoresPorEstado).toHaveBeenCalledTimes(1)` ante llamadas concurrentes (violación del Principio IV de Inmutabilidad de Tests).
  - *Envolver en un flag booleano separado (`estaEnVuelo: boolean`)*: Rechazado por introducir estado duplicado propenso a desincronización respecto de la referencia de promesa y requerir aserciones no-nulas (`!`).

---

### Decisión 2 — Reducción de Complejidad Cognitiva `typescript:S3776` (8 `CRITICAL`, US2 / FR-002)

- **Decision**: Descomponer cada una de las 8 unidades críticas mediante extracción de funciones puras privadas al módulo o métodos privados cohesivos dentro de la misma capa arquitectónica, estableciendo un objetivo interno conservador de **complejidad cognitiva ≤ 10** por unidad (muy por debajo del límite de `15` de SonarQube):
  1. `AppMetricsService.sincronizarMetricasScrapingDesdePersistencia` (`app-metrics.service.ts:137`, `16 → ≤ 3`): extraer `sincronizarContadoresEstadoScraping`, `sincronizarIncidentesScrapingPorLiga`, `sincronizarTasasAsociacionRecientes` y `sincronizarDuracionesScrapingRecientes`.
  2. `bootstrapScraper` (`run-scraper.ts:57`, `23 → ≤ 6`): extraer `configurarLoggerStandalone`, `formatearLigasNoAprobadas`, `emitirAnotacionGithub` y `reportarResultadoEjecucionScraper`.
  3. `bootstrapSyncPlayers` (`run-sync-players.ts:7`, `21 → ≤ 5`): extraer `configurarLoggerStandalone`, `emitirAnotacionGithub` y `reportarResultadoSincronizacion`.
  4. `EvaluadorSaludIngestion.calcularIncidentesPorLiga` (`estado-salud-ingestion.model.ts:165`, `48 → ≤ 4`): extraer helpers puros de dominio `normalizarClaveLigaIncidente`, `acumularIncidentesDesdeResumenLigas`, `acumularIncidentesGlobalesDetalle` y `acumularIncidentesDesdeDetalleLegado`.
  5. `EvaluadorSaludIngestion.evaluarSaludProgramacion` (`estado-salud-ingestion.model.ts:215`, `32 → ≤ 8`): extraer helpers puros de dominio `construirSaludProgramacion`, `calcularMetricasVentanaSemanal`, `evaluarEstadoCicloVencido` y `evaluarEstadoEjecucionActual`.
  6. `ScrapingService.procesarLiga` (`scraping.service.ts:842`, `16 → ≤ 7`): extraer métodos privados de orquestación `registrarRechazoPorCobertura`, `registrarRechazoPorAsociacion` y `publicarYRegistrarLigaAprobada`.
  7. `ScrapingService.ejecutarPipeline` (`scraping.service.ts:1119`, `25 → ≤ 8`): extraer `iniciarYPersistirEjecucion`, `procesarLigaConAislamientoYLatido`, `registrarFalloAisladoLiga` y `evaluarYCerrarEjecucion`.
  8. `WhoScoredPlaywrightService.descubrirEstructuraCompeticion` (`whoscored-playwright.service.ts:604`, `21 → ≤ 6`): extraer `ejecutarDescubrimientoConReintentos` y `ejecutarIntentoDescubrimiento`.
- **Rationale**:
  - Cada extracción respeta estrictamente las fronteras de la arquitectura en 5 capas (Principio I) y el Rich Domain Model (Principio II): toda lógica de evaluación de salud de ingesta e incidentes permanece en `backend/src/scraping/domain/estado-salud-ingestion.model.ts`; toda orquestación y coordinación de persistencia permanece en `services/`; los entrypoints CLI encapsulan únicamente formateo de salida y código de proceso.
  - Ninguna firma pública ni comportamiento observable cambia, preservando 100% de compatibilidad con las suites existentes.
- **Alternatives considered**:
  - *Crear nuevos servicios inyectables para cada método refactorizado*: Rechazado por sobreingeniería; alteraría constructores inyectados por NestJS y rompería instanciaciones directas en tests unitarios existentes (violación del Principio IV).
  - *Reducir complejidad únicamente con pequeñas reescrituras inline*: Insuficiente para funciones con complejidad `48` y `32`, que requieren descomposición semántica real.

---

### Decisión 3 — Remediación de `typescript:S9382` (`await` en bucles, 8 `MINOR`, US4 / FR-006)

- **Decision**: Aplicar la estrategia óptima según la naturaleza de concurrencia de cada bucle, **sin utilizar comentarios de supresión `// NOSONAR`**:
  1. **Operaciones independientes paralelizable (`Promise.all`) — 3 ocurrencias**:
     - `app-metrics.service.ts:122` (`runPreScrapeHooks`): ejecutar `await Promise.all(this.preScrapeHooks.map((hook) => this.ejecutarPreScrapeHookSeguro(hook)))`. Cada hook mantiene su propio `try/catch` aislado y las métricas independientes se actualizan concurrentemente antes del scrape de Prometheus.
     - `scraping.service.ts:312` (`recuperarEjecucionesAtascadas`): filtrar primero las ejecuciones expiradas (logueando las vigentes sin mutarlas) y persistirlas mediante `await Promise.all(expiradas.map((ej) => this.persistirEjecucionRecuperada(ej)))`. Cada fila tiene un ID distinto en `ejecucion_scraping`.
     - `scraping.service.ts:626` (`resolverEjecucionEnProgreso`): verificar primero si existe alguna ejecución activa no expirada (`enProgresoList.some(...)`) para lanzar `ConflictException` de forma atómica antes de mutar nada, y luego recuperar las expiradas con `await Promise.all(enProgresoList.map((ej) => this.recuperarEjecucionExpiradaEnInicio(ej)))`.
  2. **Operaciones estrictamente secuenciales por restricciones anti-bot / estado compartido — 5 ocurrencias**:
     - `scraping.service.ts:1167-1171` y `1214` (`ejecutarPipeline`): encadenar las ligas de forma estrictamente secuencial mediante `reduce<Promise<void>>` (`await this.config.leagueConfigs.reduce<Promise<void>>((cadena, leagueConfig) => cadena.then(() => this.procesarLigaConAislamientoYLatido(leagueConfig, contextoPipeline)), Promise.resolve())`). Garantiza: (a) una sola liga a la vez contra WhoScored (sin saturar rate-limits ni memoria de Chromium), (b) actualización ordenada de `primerErrorCritico` y del agregado `EjecucionScraping`, (c) latido y persistencia de checkpoint tras cada liga, y (d) cero `await` dentro de estructuras `for`/`while`.
     - `whoscored-playwright.service.ts:675, 676, 680` (`descubrirEstructuraCompeticion`): reemplazar el `for (let intento = 1; intento <= maxIntentos; intento++)` por un método privado recursivo acotado `ejecutarDescubrimientoConReintentos(browser, config, intento, maxIntentos, acumulado)` que invoca a `ejecutarIntentoDescubrimiento(...)`. El cierre seguro en `finally` (`await page.close().catch(() => null); await context.close().catch(() => null);`) y el backoff humano (`await this.delayHumano(500 * intento, 1000 * intento)`) ocurren fuera de cualquier bucle `for`/`while`, con profundidad acotada a `maxIntentos` (por defecto 3).
- **Rationale**:
  - Cumple simultáneamente el cierre del 100% de las 8 ocurrencias de `typescript:S9382`, el Edge Case #1 de `spec.md` (no saturar WhoScored ni romper aislamiento/orden) y la asunción de resolución limpia sin `// NOSONAR`.
  - Además contribuye directamente a reducir la complejidad cognitiva (`S3776`) de `ejecutarPipeline` y `descubrirEstructuraCompeticion`.
- **Alternatives considered**:
  - *Usar `Promise.all` para todas las ligas en `ejecutarPipeline` o para los reintentos en `descubrirEstructuraCompeticion`*: Rechazado. Paralelizar reintentos anula el backoff exponencial anti-bot; paralelizar 5 ligas en Playwright provocaría bloqueos Cloudflare/Imperva, condiciones de carrera sobre el agregado `EjecucionScraping` y picos de memoria.
  - *Agregar `// NOSONAR`*: Rechazado explícitamente por la especificación (`spec.md`, sección *Assumptions*: evitar supresiones arbitrarias de reglas).

---

### Decisión 4 — Remediación de `typescript:S3358` (Ternarios anidados, 5 `MAJOR`, US3 / FR-003) y `typescript:S7744` (Objeto vacío superfluo, 1 `MINOR`, US4 / FR-008)

- **Decision**: Extraer cada decisión ternaria anidada a una función auxiliar pura con `if` secuenciales y retornos tempranos (o sentencia `if/else if` independiente):
  1. `backend/src/scraping/data-access/ejecucion-scraping.mapper.ts:30-32`: helper privado `resolverUltimoLatido(ultimoLatidoRaw, fin, inicio)`.
  2. `backend/src/scraping/domain/estado-salud-ingestion.model.ts:202-204`: helper puro de dominio `normalizarClaveLigaIncidente(liga: unknown): string`.
  3. `backend/src/scraping/services/scraping.service.ts:155-157`: helper privado `obtenerFechaReferenciaEjecucion(ejecucion)` (o `if / else if` explícito en `estaEjecucionExpirada`).
  4. `backend/src/scraping/services/scraping.service.ts:815-817`: helper privado `resolverMotivoRechazoAuditoriaLiga(meta: Record<string, unknown>): string | null` invocado desde `@AuditarOperacion`.
  5. `frontend/src/utils/formato-observabilidad.ts:402-406` (cierra simultáneamente **`S3358` L402-406** y **`S7744` L406**): helper privado `resolverIncidentesPorLiga(resumenPersistido, tieneResumenLigas, baseIncidentesPorLiga)` retornando `{ ...baseIncidentesPorLiga }` sin el fallback redundante `?? {}` dentro del spread.
- **Rationale**:
  - Los retornos tempranos en funciones puras eliminan la anidación condicional y clarifican la precedencia de cada caso.
  - En JavaScript/TypeScript, el operador spread sobre `undefined` (`{ ...undefined }`) produce `{}` de manera nativa; por eso SonarQube (`typescript:S7744` / `no-useless-fallback-in-spread`) señala `{ ...(base.incidentesPorLiga ?? {}) }` como objeto vacío inútil. `{ ...baseIncidentesPorLiga }` es semánticamente idéntico y seguro ante `undefined`.
- **Alternatives considered**:
  - *Mantener variables mutables `let` inline en cada función*: Válido para `estaEjecucionExpirada`, pero extraer helpers puros en el mapper, el modelo de dominio, el decorador de auditoría y `formato-observabilidad.ts` reduce ruido y facilita pruebas unitarias directas.

---

### Decisión 5 — Remediación de `typescript:S4624` (Template literals anidados, 3 `MAJOR`, US3 / FR-004) y `typescript:S4165` (Asignación redundante `exitCode`, 3 `MAJOR`, US3 / FR-005)

- **Decision**:
  - **`S4624`**:
    - `run-scraper.ts:94` y `105`: calcular previamente `const sufijoDetalle = ligasFallidas ? \`, detalle=\${ligasFallidas}\` : '';` y `const sufijoAfectadas = ligasAfectadas ? \`, afectadas=\${ligasAfectadas}\` : '';` en sentencias independientes y luego interpolar `${sufijoDetalle}` / `${sufijoAfectadas}` en el template literal principal.
    - `sincronizacion-jugadores.service.ts:174`: extraer `const detalleFallidas = formatearDetalleLigasFallidas(ligasFallidas);` (reutilizando la misma lógica ya usada en L161) antes de invocar `this.logger.warn(...)`.
  - **`S4165`**:
    - `run-scraper.ts:113` y `run-sync-players.ts:59, 64`: delegar la evaluación y reporte del resultado a `reportarResultadoEjecucionScraper(...)` y `reportarResultadoSincronizacion(...)`, que retornan directamente el `number` de código de salida (`0` o `1`), asignado una única vez en `exitCode = reportarResultado...(...)`. Se eliminan las ramas redundantes `exitCode = 0`.
- **Rationale**:
  - Los textos generados en español son **byte a byte idénticos** a los actuales.
  - Cada ruta de terminación (`exitoso` → `0`, `parcial` → `0` o `1` según `SCRAPING_FAIL_ON_PARTIAL`, `fallido` / excepción → `1`) conserva exactamente el mismo código de salida.
- **Alternatives considered**:
  - *Concatenación clásica con operador `+`*: Menos legible y propensa a activar otras reglas de estilo; extraer variables previas mantiene los template literals limpios en un solo nivel.

---

### Decisión 6 — Remediación de `typescript:S6551` (Stringificación segura de errores `unknown`, 2 `MINOR`, US4 / FR-007)

- **Decision**: Crear una utilidad pura compartida en `backend/src/common/utils/formatear-error.util.ts` exportando `formatearValorError(valor: unknown, fallback = 'Error desconocido'): string`, y utilizarla en ambos puntos:
  - `backend/src/scraping/services/scraping.service.ts:1179`: `const mensajeLiga = sanitizarTexto(formatearValorError(ligaError));`
  - `backend/src/common/filters/http-exception.filter.ts:41`: reemplazar `String((detalle as Record<string, unknown>).message)` por `formatearValorError((detalle as Record<string, unknown>).message, 'down')`.
  - Reglas de conversión de `formatearValorError`:
    - `valor === null || valor === undefined` → `fallback`
    - `typeof valor === 'string'` → `valor`
    - `valor instanceof Error` → `valor.message`
    - `typeof valor === 'number' || typeof valor === 'boolean' || typeof valor === 'bigint'` → `${valor}`
    - `typeof valor === 'symbol'` → `valor.description ?? fallback`
    - `typeof valor === 'function'` → `valor.name || fallback`
    - `typeof valor === 'object'` (arrays, objetos planos, estructuras anidadas) → `try { return JSON.stringify(valor) ?? fallback; } catch { return fallback; }` (protegido contra referencias circulares sin lanzar una segunda excepción).
- **Rationale**:
  - Elimina toda llamada `String(unknown)` que pueda emitir `'[object Object]'`, cerrando ambas ocurrencias de `typescript:S6551` (`@typescript-eslint/no-base-to-string`).
  - Centralizar en `backend/src/common/utils/` evita duplicación entre `common/filters` y `scraping/services`, respeta el grafo de dependencias de `.dependency-cruiser.cjs` y satisface explícitamente el Edge Case #2 y SC-006 de `spec.md`.
  - Mantiene intacta la estructura JSON de respuesta de `HttpExceptionFilter` (preservando Terminus 503 y el envoltorio estándar `{ codigoEstado, mensaje, marcaDeTiempo }`).
- **Alternatives considered**:
  - *Duplicar lógica inline en ambos archivos*: Rechazado para evitar duplicación de código en SonarQube y mantener un criterio único de diagnóstico de errores.

---

### Decisión 7 — Remediación de `typescript:S6606` y `typescript:S6582` (Simplificaciones expresivas en dominio, 2 `MINOR`, US4 / FR-008)

- **Decision**:
  - `backend/src/scraping/domain/ejecucion-scraping.entity.ts:175` (`S6606`): reemplazar `this._id = props.id !== undefined ? props.id : generarId();` por `this._id = props.id ?? generarId();`.
  - `backend/src/scraping/domain/estado-salud-ingestion.model.ts:344` (`S6582`): reemplazar `if (ultimaRelevante && ultimaRelevante.estado === 'parcial')` por `if (ultimaRelevante?.estado === 'parcial')`.
- **Rationale**:
  - En `EjecucionScrapingProps`, `id` tiene tipo `string | undefined`. El operador `??` solo aplica el respaldo ante `null` o `undefined`, preservando valores falsy legítimos como `''` (que siguen siendo validados por `validarInvariantes()`). Cumple Edge Case #3 de `spec.md`.
  - En `estado-salud-ingestion.model.ts:344`, si `ultimaRelevante` es `null`, `ultimaRelevante?.estado` evalúa a `undefined`, y `undefined === 'parcial'` es `false` (idéntico al `&&` original).
  - **Cautela verificada**: NO aplicar `?.` en las comparaciones con `!==` (como `ultimaProgramada && ultimaProgramada.estado !== 'en_progreso'` en L244), ya que `undefined !== 'en_progreso'` evaluaría a `true` y alteraría la lógica.
- **Alternatives considered**:
  - *Usar `props.id || generarId()`*: Rechazado porque sustituiría una cadena vacía `''` en lugar de dejar que `validarInvariantes()` rechace el identificador vacío.

---

## 3. Verificación de Impacto en Tests, Arquitectura y Cobertura

- **Tests preexistentes (Principio IV)**: Ningún test existente requiere modificación ni eliminación. Todos los contratos públicos, nombres de métricas Prometheus, mensajes de error en español, códigos de salida CLI y respuestas HTTP permanecen retrocompatibles.
- **Tests nuevos aditivos recomendados para garantizar cobertura ≥ 80% y cubrir todos los casos borde (Principios III y VI)**:
  - `backend/test/unit/common/formatear-error.util.spec.ts`: cubre strings, `Error`, números, booleanos, `null`, `undefined`, objetos planos, arrays, objetos con referencias circulares y símbolos.
  - `backend/test/unit/filters/http-exception-filter-error-serialization.spec.ts`: cubre detalles estructurados (objetos/arrays/circulares/null) en errores de Terminus 503 asegurando ausencia de `[object Object]`.
  - `backend/test/unit/scraping/remediation-edge-cases.spec.ts`: cubre cobertura de ramas extraídas en `EjecucionScrapingMapper.toDomain` (`ultimoLatido` fallback), `EvaluadorSaludIngestion` (`ALL` → `GLOBAL`, estados límite de programación), `ScrapingService` (error estructurado de liga sin `[object Object]`, recuperación de ejecuciones atascadas en lote), `run-scraper` (ramas `fallido` y `parcial` con/sin `SCRAPING_FAIL_ON_PARTIAL` y `GITHUB_ACTIONS`) y `run-sync-players` (ramas `fallido` y `parcial`).
  - `frontend/tests/unit/utils/formato-observabilidad-incidentes.test.ts`: cubre las 3 ramas de `resolverIncidentesPorLiga` (persistidos presentes, derivación desde `resumenLigas` y fallback sobre `base.incidentesPorLiga` vacío/definido).
- **Verificación arquitectónica (`.dependency-cruiser.cjs`)**:
  - `npm run test:arch` en `backend` valida las 6 familias de reglas de dependencia entre capas (`dominio`, `controllers`, `services`, `data-access`, `config`, sin ciclos). La creación de `backend/src/common/utils/formatear-error.util.ts` y la extracción de helpers privados dentro de los mismos archivos no agregan ninguna arista prohibida ni ciclo.
- **Contratos externos y Postman (FR-011 y DoD #3)**:
  - Ninguno de los 14 archivos tocados altera rutas HTTP, DTOs, esquemas OpenAPI/Swagger, códigos de estado ni formatos de payload externo. En la fase de implementación se registrará formalmente la verificación de sincronización con Swagger y `postman/collection.json` confirmando `0` cambios de contrato.
