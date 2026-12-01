# Contract Continuity Verification: Remediación Integral de Issues en SonarQube Cloud

**Feature**: `025-remediate-sonar-issues`  
**Fecha**: 2026-12-01  
**Estado de Contratos Externos**: **SIN CAMBIOS (100% Retrocompatible)** — Cumplimiento de `FR-011` y `DoD #3` de la Constitución.

---

## 1. Declaración de Inmutabilidad de Contratos Externos

Esta feature remedia exclusivamente defectos internos de análisis estático (35 issues en SonarQube Cloud). **No crea, modifica ni elimina** ningún endpoint HTTP, método, parámetro de ruta/query, DTO de entrada/salida, código de estado HTTP, esquema OpenAPI (Swagger), métrica Prometheus ni contrato de código de salida de scripts ejecutables.

---

## 2. Superficies Externas Auditadas y Garantías de Preservación

### 2.1 API REST & OpenAPI (Swagger) + Colección Postman (`postman/collection.json`)

| Superficie | Endpoints / Componentes relacionados | Garantía de Continuidad |
| --- | --- | --- |
| Health Checks Terminus | `GET /health`, `GET /health/live`, `GET /health/ready` (`FootballDataHealthIndicator`, `RedisHealthIndicator`, `HttpExceptionFilter`) | Mismo payload `200 OK` y mismo payload Terminus `{ status, info, error, details }` en `503 Service Unavailable`. La mejora de `S6551` afecta únicamente a la legibilidad de `response.locals.auditError.mensaje` cuando `error[dep].message` es un objeto estructurado. |
| Métricas Prometheus | `GET /metrics` (`AppMetricsService`, `IngestionObservabilityService`) | Mismos nombres de métricas (`scraping_executions_total`, `scraping_execution_duration_seconds`, `scraping_player_match_rate`, `scraping_incidents_total`), mismos labels y misma reconciliación por delta sin doble conteo. |
| Observabilidad de Ingesta | `GET /observability/ingestion` / resumen expuesto por `IngestionObservabilityService` y consumido por `frontend/src/utils/formato-observabilidad.ts` | Mismo esquema `ResumenObservabilidadIngestion` y mismos 5 estados (`al_dia`, `degradado`, `fallido`, `vencido`, `sin_ejecuciones`). |
| Pipeline de Scraping y Sincronización | `ScrapingService` (`POST /scraping/run` o disparador administrativo), `SincronizacionJugadoresService` | Mismas respuestas, mismos códigos `409 Conflict` por concurrencia y mismos mensajes diagnósticos en español. |

### 2.2 Contratos de Procesos Standalone (CLI)

| Proceso | Archivo | Contrato de Códigos de Salida (Inmutable) |
| --- | --- | --- |
| Scraper WhoScored | `backend/src/run-scraper.ts` (`npm run scraper:run`) | `0` en `exitoso`; `0` en `parcial` salvo `SCRAPING_FAIL_ON_PARTIAL=true` (`1`); `1` en `fallido` o excepción no controlada. Mismas anotaciones `::error::` / `::warning::` en `GITHUB_ACTIONS=true` y mismo resumen en `GITHUB_STEP_SUMMARY`. |
| Sincronización de Jugadores | `backend/src/run-sync-players.ts` (`npm run sync:run`) | `0` en `exitoso` y `parcial`; `1` en `fallido` o excepción no controlada. Mismas anotaciones `::error::` / `::warning::` en `GITHUB_ACTIONS=true`. |

---

## 3. Verificación Obligatoria en Implementación (`DoD #3`)

Durante la ejecución de tareas (`speckit-implement`), se deberá verificar y registrar evidencia explícita de que:
1. `git diff` no modifica ningún `*.controller.ts`, `*.dto.ts` ni decorador `@Api*` de Swagger.
2. `postman/collection.json` permanece completamente sincronizada con los endpoints vigentes (sin cambios requeridos).
3. Las pruebas de integración de health probes, métricas, observabilidad de ingesta, scraping y sincronización pasan íntegramente sin modificar ningún test preexistente.
