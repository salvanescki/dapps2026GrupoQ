# Implementation Plan: Remediación Integral de Issues Abiertos en SonarQube Cloud

**Branch**: `025-remediate-sonar-issues` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/025-remediate-sonar-issues/spec.md` e insumo técnico exacto de `python3 .agents/skills/sonarqube-speckit/scripts/sonarcloud_issues.py --speckit-brief`.

---

## Summary

Remediar de forma limpia y sin supresiones arbitrarias el **100% de los 35 issues abiertos** en SonarQube Cloud (`salvanescki_dapps2026GrupoQ`, región EU) distribuidos en **10 reglas TypeScript** y **14 archivos** (**13 en `backend`** con 33 issues y **1 en `frontend`** con 2 issues):

1. **P1 — 3 `BUG` (`MAJOR`, `S6544`)**: Reemplazar evaluaciones de truthiness directa sobre promesas en vuelo (*singleflight*) por comparaciones explícitas (`!== null` / `!== undefined`) en `IngestionObservabilityService`, `FootballDataHealthIndicator` y `RedisHealthIndicator`, preservando coalescencia concurrente y propagación exacta de éxitos y fallos (`HealthCheckError`).
2. **P2 — 8 `CRITICAL` (`S3776`)**: Reducir la complejidad cognitiva de las 8 funciones críticas de `backend` (actualmente entre `16` y `48`) a `≤ 10` (muy por debajo del máximo `15`) mediante extracción de helpers puros de dominio y métodos privados cohesivos dentro de la misma capa arquitectónica.
3. **P3 — 11 `MAJOR` (`S3358`×5, `S4624`×3, `S4165`×3)**: Extraer ternarios anidados a helpers puros en `backend` (4) y `frontend` (1), eliminar template literals anidados preservando redacción exacta en español y eliminar asignaciones redundantes de `exitCode` en `run-scraper.ts` y `run-sync-players.ts`.
4. **P4 — 13 `MINOR` (`S9382`×8, `S6551`×2, `S6606`×1, `S6582`×1, `S7744`×1)**: Paralelizar bucles independientes con `Promise.all` (3 casos) y estructurar ejecución estrictamente secuencial sin `await` en bucles mediante encadenamiento `reduce<Promise<void>>` y recursión acotada para scraping/reintentos anti-bot (5 casos); centralizar formateo seguro de errores `unknown` en `backend/src/common/utils/formatear-error.util.ts` para eliminar `'[object Object]'`; y aplicar `??`, optional chaining `?.` y limpieza de spread redundante `?? {}`.

Todo se ejecutará preservando la arquitectura en 5 capas, el Rich Domain Model, la inmutabilidad absoluta de pruebas preexistentes, cobertura independiente `≥ 80%` en líneas y branches en ambos stacks y `0` cambios en contratos REST/Swagger/Postman.

---

## Technical Context

**Language/Version**: TypeScript `5.3.3` (`backend`, Node.js 20+) y TypeScript `~5.6.0` (`frontend`, ES modules)

**Primary Dependencies**:
- `backend`: NestJS `11.2.5`, TypeORM `0.3.20`, `@nestjs/terminus` `11.1.1`, `prom-client` `15.1.3`, `ioredis` `5.5.0`, `playwright` `1.64.1`, `nestjs-pino` `4.6.1`
- `frontend`: React `18.3.1`, Vite `6.0.0`, Zod `4.6.5`

**Storage**: PostgreSQL (persistencia primaria A.C.I.D.) y Redis (caché L1) — **sin cambios de esquema ni migraciones** en esta feature.

**Testing**:
- `backend`: Jest `30.5.2` + `ts-jest`, `@testcontainers/postgresql` `10.7.1` (integración/e2e con PostgreSQL real), `dependency-cruiser` `16.10.4` (`npm run test:arch`)
- `frontend`: Vitest `4.1.11` + `@vitest/coverage-v8`, Testing Library (`@testing-library/react`), `jsdom`

**Target Platform**: Linux server / contenedores Docker (API NestJS + procesos CLI standalone `run-scraper.js` y `run-sync-players.js`) y navegadores modernos (SPA React).

**Project Type**: Aplicación web full-stack monorepo (`backend/` + `frontend/`).

**Performance Goals**:
- Preservar coalescencia *singleflight* en health checks (`FootballDataHealthIndicator`, `RedisHealthIndicator`) y sincronización de métricas (`IngestionObservabilityService`).
- Mejorar latencia de `AppMetricsService.runPreScrapeHooks()` paralelizando hooks independientes con `Promise.all`.
- Mantener ejecución estrictamente secuencial de ligas en `ScrapingService` y backoff humano en `WhoScoredPlaywrightService` para evitar bloqueos anti-bot y picos de memoria en Chromium.

**Constraints**:
- Cero modificaciones ni eliminaciones sobre tests preexistentes (Constitución Principio IV).
- Cero supresiones arbitrarias `// NOSONAR` (`spec.md` Assumptions).
- Cobertura independiente `≥ 80%` líneas y `≥ 80%` branches tanto en `backend` como en `frontend`, con variación `≥ 0%` respecto de la línea base previa.
- Cero cambios de contratos HTTP/OpenAPI/Swagger/Postman ni códigos de salida CLI.
- Cero violaciones en `.dependency-cruiser.cjs`.

**Scale/Scope**: 35 issues abiertos en 10 reglas SonarQube Cloud sobre 14 archivos existentes (`13` en `backend`, `1` en `frontend`) + 1 nueva utilidad pura compartida (`backend/src/common/utils/formatear-error.util.ts`) + 4 archivos nuevos de tests unitarios aditivos.

---

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio / Regla Constitucional | Gate Pre-Research | Gate Post-Design | Evidencia de Cumplimiento |
| --- | --- | --- | --- |
| **I. Arquitectura en 5 Capas y Backend Stateless** | PASS | PASS | Toda descomposición respeta su capa exacta: lógica de dominio en `scraping/domain/`, orquestación en `services/` y `observability/services/`, mapeo en `scraping/data-access/`, utilidad pura transversal en `common/utils/`, filtro HTTP en `common/filters/` y presentación en `frontend/src/utils/`. Se verifica automáticamente con `npm run test:arch` (`.dependency-cruiser.cjs`). |
| **II. Rich Domain Model y DDD** | PASS | PASS | `EjecucionScraping` (`S6606`) y `EvaluadorSaludIngestion` (`S3776`×2, `S3358`, `S6582`) conservan el 100% de las reglas de negocio e invariantes dentro de `backend/src/scraping/domain/`. No se introducen objetos anémicos ni se filtra lógica de negocio hacia services o mappers. |
| **III. Estrategia de Testing Rigurosa y Testcontainers** | PASS | PASS | Se mantienen y ejecutan todas las suites de `backend` (unitarias aisladas de dominio/servicios, integración con Testcontainers y E2E) y `frontend` (unitarias, integración y E2E), incorporando tests unitarios aditivos para casos felices y edge cases (objetos estructurados, referencias circulares, ramas de fallback y códigos de salida). |
| **IV. Política Estricta de Inmutabilidad de Tests (NON-NEGOTIABLE)** | PASS | PASS | Ningún archivo de prueba existente en `backend/test/` ni `frontend/tests/` será modificado ni eliminado. Todas las firmas públicas, comportamientos *singleflight*, mensajes en español y contratos son 100% retrocompatibles con la suite existente. |
| **V. Convenciones de Idioma y Terminología Técnica** | PASS | PASS | Todos los nuevos identificadores de dominio/utilidades se formulan en español sin acentos ni `ñ` (p. ej. `formatearValorError`, `normalizarClaveLigaIncidente`, `resolverUltimoLatido`, `resolverIncidentesPorLiga`), documentación y mensajes de error en español, y términos técnicos en inglés (`Controller`, `Service`, `Repository`, `Testcontainers`, `singleflight`). |
| **VI. Calidad de Testing: Test Coverage Mínimo (`≥ 80%`)** | PASS | PASS | Se exige baseline previo y verificación post-cambio independiente en `backend` (`≥ 80%` líneas y branches) y `frontend` (`≥ 80%` líneas y branches) con variación `≥ 0%`, respaldado por tests aditivos que cubren el 100% del código nuevo o extraído. |
| **DoD #1 (Tests), #2 (Build/Local) y #3 (Swagger/Postman)** | PASS | PASS | Planificado en `quickstart.md` y `contracts/no-api-contract-changes.md`: compilación completa (`nest build` + `tsc -b && vite build`), ejecución íntegra de suites, y evidencia explícita de `0` cambios en controllers/DTOs/Swagger/`postman/collection.json`. |

**Resultado de Verificación Constitucional**: **APROBADO (PASS)** en ambos gates (Pre-Research y Post-Design). **0 violaciones**.

---

## Project Structure

### Documentation (this feature)

```text
specs/025-remediate-sonar-issues/
├── spec.md                                 # Especificación funcional y trazabilidad (existente)
├── plan.md                                 # Este archivo (salida /speckit-plan)
├── research.md                             # Phase 0: inventario de 35 issues y decisiones técnicas
├── data-model.md                           # Phase 1: entidades, invariantes y modelos preservados
├── quickstart.md                           # Phase 1: guía ejecutable de validación integral
├── contracts/
│   └── no-api-contract-changes.md          # Phase 1: verificación de continuidad API/Swagger/Postman/CLI
└── tasks.md                                # Phase 2 (/speckit-tasks — NO generado en esta fase)
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── common/
│   │   ├── filters/
│   │   │   └── http-exception.filter.ts                     # [EDIT] S6551 (L41)
│   │   └── utils/
│   │       └── formatear-error.util.ts                      # [NEW] Utilidad pura compartida S6551
│   ├── health/
│   │   └── indicators/
│   │       ├── football-data-health.indicator.ts            # [EDIT] S6544 (L73)
│   │       └── redis-health.indicator.ts                    # [EDIT] S6544 (L52)
│   ├── observability/
│   │   └── services/
│   │       └── app-metrics.service.ts                       # [EDIT] S9382 (L122), S3776 (L137)
│   ├── scraping/
│   │   ├── data-access/
│   │   │   └── ejecucion-scraping.mapper.ts                 # [EDIT] S3358 (L30-32)
│   │   ├── domain/
│   │   │   ├── ejecucion-scraping.entity.ts                 # [EDIT] S6606 (L175)
│   │   │   └── estado-salud-ingestion.model.ts              # [EDIT] S3776 (L165, L215), S3358 (L202-204), S6582 (L344)
│   │   └── services/
│   │       ├── ingestion-observability.service.ts           # [EDIT] S6544 (L70)
│   │       ├── scraping.service.ts                          # [EDIT] S3358 (L155-157, L815-817), S9382 (L312, L626, L1167-1171, L1214), S3776 (L842, L1119), S6551 (L1179)
│   │       └── whoscored-playwright.service.ts              # [EDIT] S3776 (L604), S9382 (L675, L676, L680)
│   ├── services/
│   │   └── sincronizacion-jugadores.service.ts              # [EDIT] S4624 (L174)
│   ├── run-scraper.ts                                       # [EDIT] S3776 (L57), S4624 (L94, L105), S4165 (L113)
│   └── run-sync-players.ts                                  # [EDIT] S3776 (L7), S4165 (L59, L64)
└── test/
    └── unit/                                                # [ADDITIVE ONLY — 0 tests existentes modificados]
        ├── common/
        │   └── formatear-error.util.spec.ts                 # [NEW] Cobertura completa de serialización segura
        ├── filters/
        │   └── http-exception-filter-error-serialization.spec.ts  # [NEW] Casos estructurados Terminus 503
        └── scraping/
            └── remediation-edge-cases.spec.ts               # [NEW] Cobertura de ramas refactorizadas y CLIs

frontend/
├── src/
│   └── utils/
│       └── formato-observabilidad.ts                        # [EDIT] S3358 (L402-406), S7744 (L406)
└── tests/
    └── unit/
        └── utils/
            └── formato-observabilidad-incidentes.test.ts    # [NEW — ADDITIVE ONLY] Cobertura de ramas de incidentes
```

**Structure Decision**: Se preserva intacta la estructura monorepo existente de 2 aplicaciones (`backend/` en 5 capas NestJS/DDD y `frontend/` en React/Vite). Solo se introduce una utilidad pura transversal en `backend/src/common/utils/formatear-error.util.ts` (junto a `generar-id.ts`) para eliminar duplicación al resolver `typescript:S6551`, más 4 archivos de tests unitarios estrictamente aditivos.

---

## Arquitectura de Remediación por Prioridad y Capa

### Fase A — Confiabilidad de Condicionales Asíncronos (US1 / FR-001 — 3 `BUG` `MAJOR`)
- **`backend/src/scraping/services/ingestion-observability.service.ts:70`**: cambiar `if (this.sincronizacionEnVuelo)` → `if (this.sincronizacionEnVuelo !== null)`.
- **`backend/src/health/indicators/football-data-health.indicator.ts:73`**: cambiar `if (consultaExistente)` → `if (consultaExistente !== undefined)`.
- **`backend/src/health/indicators/redis-health.indicator.ts:52`**: cambiar `if (this.pingEnVuelo)` → `if (this.pingEnVuelo !== null)`.

### Fase B — Utilidad Común de Serialización Segura (US4 / FR-007 — 2 `MINOR` `S6551`)
- Crear `backend/src/common/utils/formatear-error.util.ts` (`formatearValorError`).
- Integrar en `backend/src/common/filters/http-exception.filter.ts:41` (con fallback `'down'`) y en `backend/src/scraping/services/scraping.service.ts:1179` (envuelto en `sanitizarTexto(...)`).

### Fase C — Capa de Dominio y Data Access de Scraping (US2, US3, US4 — 6 issues)
- **`backend/src/scraping/domain/ejecucion-scraping.entity.ts:175`**: `props.id ?? generarId()` (`S6606`).
- **`backend/src/scraping/data-access/ejecucion-scraping.mapper.ts:30-32`**: extraer `resolverUltimoLatido(...)` (`S3358`).
- **`backend/src/scraping/domain/estado-salud-ingestion.model.ts`**:
  - Descomponer `calcularIncidentesPorLiga` (`48 → ≤ 4`, `S3776`) y eliminar ternario anidado (`L202-204`, `S3358`) con `normalizarClaveLigaIncidente`, `acumularIncidentesDesdeResumenLigas`, `acumularIncidentesGlobalesDetalle` y `acumularIncidentesDesdeDetalleLegado`.
  - Descomponer `evaluarSaludProgramacion` (`32 → ≤ 8`, `S3776`) y aplicar `ultimaRelevante?.estado === 'parcial'` (`L344`, `S6582`) con `construirSaludProgramacion`, `calcularMetricasVentanaSemanal`, `evaluarEstadoCicloVencido` y `evaluarEstadoEjecucionActual`.

### Fase D — Servicios de Observabilidad, Sincronización y Scraping (US2, US3, US4 — 15 issues)
- **`backend/src/observability/services/app-metrics.service.ts`**:
  - `runPreScrapeHooks` (`L122`, `S9382`): `await Promise.all(this.preScrapeHooks.map((hook) => this.ejecutarPreScrapeHookSeguro(hook)))`.
  - `sincronizarMetricasScrapingDesdePersistencia` (`L137`, `S3776`, `16 → ≤ 3`): extraer `sincronizarContadoresEstadoScraping`, `sincronizarIncidentesScrapingPorLiga`, `sincronizarTasasAsociacionRecientes` y `sincronizarDuracionesScrapingRecientes`.
- **`backend/src/services/sincronizacion-jugadores.service.ts:174`**: extraer `detalleFallidas` antes de `this.logger.warn(...)` (`S4624`).
- **`backend/src/scraping/services/whoscored-playwright.service.ts`**:
  - `descubrirEstructuraCompeticion` (`L604`, `S3776` `21 → ≤ 6`; `L675, L676, L680`, `S9382`×3): extraer `ejecutarDescubrimientoConReintentos` (recursión acotada a `maxIntentos`) y `ejecutarIntentoDescubrimiento` (con cierre garantizado de `page` y `context` en `finally` fuera de bucles).
- **`backend/src/scraping/services/scraping.service.ts`**:
  - `estaEjecucionExpirada` (`L155-157`, `S3358`): reemplazar ternario anidado por sentencias `if / else if`.
  - `recuperarEjecucionesAtascadas` (`L312`, `S9382`): filtrar expiradas y persistir mediante `await Promise.all(...)`.
  - `resolverEjecucionEnProgreso` (`L626`, `S9382`): validar ausencia de ejecución activa no expirada y recuperar expiradas mediante `await Promise.all(...)`.
  - `@AuditarOperacion` de `procesarLiga` (`L815-817`, `S3358`): extraer `resolverMotivoRechazoAuditoriaLiga(meta)`.
  - `procesarLiga` (`L842`, `S3776` `16 → ≤ 7`): extraer `registrarRechazoPorCobertura`, `registrarRechazoPorAsociacion` y `publicarYRegistrarLigaAprobada`.
  - `ejecutarPipeline` (`L1119`, `S3776` `25 → ≤ 8`; `L1167-1171` y `L1214`, `S9382`×2; `L1179`, `S6551`): extraer `iniciarYPersistirEjecucion`, `procesarLigaConAislamientoYLatido`, `registrarFalloAisladoLiga` y `evaluarYCerrarEjecucion`, encadenando las ligas estrictamente en secuencia con `reduce<Promise<void>>`.

### Fase E — Entrypoints Standalone CLI (US2, US3 — 7 issues)
- **`backend/src/run-scraper.ts`**: extraer `configurarLoggerStandalone`, `formatearLigasNoAprobadas`, `emitirAnotacionGithub` y `reportarResultadoEjecucionScraper` (`S3776` `23 → ≤ 6`, `S4624` L94 & L105, `S4165` L113).
- **`backend/src/run-sync-players.ts`**: extraer `configurarLoggerStandalone`, `emitirAnotacionGithub` y `reportarResultadoSincronizacion` (`S3776` `21 → ≤ 5`, `S4165` L59 & L64).

### Fase F — Utilidad Frontend de Observabilidad (US3, US4 — 2 issues)
- **`frontend/src/utils/formato-observabilidad.ts`**: extraer `resolverIncidentesPorLiga` con retornos tempranos y spread limpio `{ ...baseIncidentesPorLiga }` (`S3358` L402-406, `S7744` L406).

### Fase G — Tests Aditivos, Cobertura y Verificación Integral
- Añadir los 4 archivos de tests unitarios aditivos sin tocar ninguno preexistente.
- Ejecutar las validaciones descritas en `quickstart.md` (`test:arch`, `build`, `test:unit:cov`, `test:integration`, `test:e2e`, `frontend` `test:all` + `test:coverage`, continuidad Postman/Swagger y verificación final en SonarQube Cloud).

---

## Complexity Tracking

> No existen violaciones a la Constitución en ningún principio ni gate. No se requieren justificaciones de excepciones.
