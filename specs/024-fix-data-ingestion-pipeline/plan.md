# Implementation Plan: Corrección del Pipeline de Ingestión y Scraping para el Panel de Observabilidad

**Branch**: `024-fix-data-ingestion-pipeline` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/024-fix-data-ingestion-pipeline/spec.md`

## Summary

Esta implementación corrige integralmente las causas raíz que impiden visualizar la ejecución semanal automática de ingestión y scraping en el panel de observabilidad y que enmascaran degradaciones o fallos reales del pipeline:

1. **Fuente de verdad persistida y doble sincronización de telemetría**: extiende la tabla PostgreSQL `ejecuciones_scraping` (`disparador`, `ultimo_latido`, `resumen_ligas` y estados `parcial` / `recuperada_atasco`), expone un endpoint administrativo `GET /observability/ingestion` respaldado por el modelo de dominio puro `EvaluadorSaludIngestion`, y sincroniza `GET /metrics` mediante *pre-scrape hooks* desacoplados con reconciliación por delta y *singleflight* para sobrevivir reinicios y reflejar ejecuciones de procesos efímeros (GitHub Actions) sin ciclos entre módulos ni doble conteo.
2. **Acceso autenticado y tarjeta enriquecida en el panel frontend**: restaura el envío de credenciales administrativas (`Authorization: Bearer <token>`) desde `useObservability` (leyendo `AuthContext` de forma segura) y `observabilityApi.ts` hacia `/metrics` y `/observability/ingestion`, fusiona la telemetría persistida y muestra en `ScrapingMetricsCard` el estado de salud semanal (`al_dia`, `degradado`, `fallido`, `vencido`), el origen (`Programado`, `Manual`, `Independiente`), los contadores completos (incluyendo `parciales`) y el desglose por liga con estado individual y motivo de rechazo/fallo.
3. **Detección estricta de fallos y resiliencia operativa**: aplica en `EjecucionScraping` y `ScrapingService` todas las puertas configuradas (cobertura por liga `>= 350`, asociación `>= 85%` bloqueando publicación degradada, cobertura global `>= 2.000`), aísla excepciones por liga sin abortar las demás, agrega reintentos acotados con detección explícita de bloqueos anti-bot en `WhoScoredPlaywrightService`, propaga fallos reales en `run-scraper.ts`, `run-sync-players.ts`, `SincronizacionJugadoresService` y `.github/workflows/whoscored-scraper.yml`, e implementa exclusión mutua atómica con PostgreSQL Advisory Lock (`20261103`) + índice parcial único + recuperación segura basada en latido (`ultimo_latido`).

## Technical Context

**Language/Version**: TypeScript `^5.3.3` sobre Node.js `20` (backend) y TypeScript `~5.6.0` (frontend)

**Primary Dependencies**:
- Backend: NestJS `^11.2.5`, TypeORM `^0.3.20`, `pg ^8.11.3`, `ioredis ^5.5.0`, `playwright ^1.64.1`, `playwright-extra ^4.3.6`, `prom-client ^15.1.3`, `@willsoto/nestjs-prometheus ^7.0.0`, `@nestjs/swagger ^11.4.7`, `@nestjs/terminus ^11.1.1`, `nestjs-pino ^4.6.1`
- Frontend: React `^18.3.1`, React Router `^7.18.4`, Vite `^6.0.0`, Recharts `^2.15.4`

**Storage**: PostgreSQL 16 (relacional, A.C.I.D., tabla `ejecuciones_scraping` ampliada vía migración TypeORM `1731000000000` y tabla `estadisticas_jugadores` preservada con `uq_estadistica_jugador_contexto`); Redis 7 (L1 Cache, preservado para caché de descubrimiento/equipos)

**Testing**:
- Backend: Jest `^30.5.2`, `ts-jest`, Supertest, Testcontainers (`@testcontainers/postgresql ^10.7.1`, `postgres:16-alpine`), `dependency-cruiser ^16.10.4` (`npm run test:arch`)
- Frontend: Vitest `^4.1.11`, `@vitest/coverage-v8`, React Testing Library `^16.1.0`, `jsdom`

**Target Platform**: Linux server / contenedores Docker (`backend` + `postgres` + `redis`), procesos efímeros de automatización en GitHub Actions (`ubuntu-latest`, `timeout-minutes: 45`) y navegadores web modernos (SPA React)

**Project Type**: Web application (monorepo `backend/` + `frontend/` + `.github/workflows/` + `postman/`)

**Performance Goals**:
- `GET /observability/ingestion` y sincronización de `GET /metrics`: `< 150 ms` p95 usando índices dedicados (`idx_ejecuciones_disparador_inicio`, `idx_ejecuciones_estado`) y caché TTL corta (5 s) con *singleflight* en el *pre-scrape hook*
- Corrida semanal completa de 5 ligas: dentro de la ventana operativa de `timeout-minutes: 45` de GitHub Actions con latido actualizado por liga

**Constraints**:
- Backend estrictamente **Stateless** y A.C.I.D.; toda exclusión mutua y sincronización de telemetría debe coordinarse vía PostgreSQL
- Cero violaciones en `dependency-cruiser` (dominio puro, sin acceso de controllers/services a `data-access`, sin ciclos entre `ObservabilityModule` y `ScrapingModule`)
- Acceso a `/metrics` y `/observability/ingestion` restringido exclusivamente a cuentas activas con rol `ADMIN` (`JwtAuthGuard` + `RolesGuard` + `@Roles('ADMIN')`)
- Cobertura mínima de pruebas `>= 80%` en líneas y ramas sobre todo código nuevo incorporado en backend y frontend de forma independiente
- Sin resolución ni evasión automatizada de CAPTCHAs/anti-bot: solo detección explícita, reintentos acotados de carga y reporte claro del bloqueo
- Política de inmutabilidad de tests (Constitución IV): solo se autorizan explícitamente las 2 aserciones de estado en `backend/test/unit/scraping/scraping.service.spec.ts` (líneas 207 y 224)

**Scale/Scope**: 5 ligas europeas (`PL`, `PD`, `SA`, `BL1`, `FL1`), umbral mínimo `>= 350` jugadores/liga, `>= 85%` asociación/liga, `>= 2.000` jugadores globales, ciclo semanal (7 días + 1 día de tolerancia = 8 días)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

### Evaluación Pre-Diseño (Fase 0) y Post-Diseño (Fase 1)

| Principio / Requisito Constitucional | Estado Pre-Diseño | Estado Post-Diseño | Evidencia de Cumplimiento |
| --- | --- | --- | --- |
| **I. Arquitectura en 5 Capas y Backend Stateless** | PASS | PASS | Toda regla de negocio de clasificación de ejecución y salud semanal se ubica en `src/scraping/domain/` (`EjecucionScraping`, `EvaluadorSaludIngestion`); `ObservabilityIngestionController` solo adapta HTTP/RBAC; `IngestionObservabilityService` y `ScrapingService` solo orquestan; `EjecucionScrapingTypeOrmRepository` encapsula PostgreSQL. La exclusión mutua usa PostgreSQL Advisory Lock (`20261103`) + índice parcial único sin estado volátil local. Cero ciclos entre `ObservabilityModule` y `ScrapingModule` mediante *pre-scrape hooks* registrados por inversión de dependencias. |
| **II. Rich Domain Model y DDD** | PASS | PASS | `EjecucionScraping` incorpora `registrarLatido`, `registrarResumenLiga`, `estaExpirada`, `finalizarParcial`, `finalizarRecuperadaAtasco` y `clasificarYCerrar` con invariantes estrictas. `EvaluadorSaludIngestion` encapsula la política de salud semanal (7+1 días) y retrocompatibilidad con registros históricos. Ningún objeto anémico. |
| **III. Estrategia de Testing Rigurosa y Testcontainers** | PASS | PASS | Tests unitarios aislados para dominio backend (`EjecucionScraping`, `EvaluadorSaludIngestion`) y lógica pura frontend (`observabilityApi`, `formato-observabilidad`); tests de integración backend contra PostgreSQL real vía Testcontainers (migración, lock concurrente, recuperación segura, sincronización post-reinicio, RBAC 401/403/200, idempotencia); tests de integración frontend (Vitest + RTL) para `useObservability`, `ScrapingMetricsCard` y `ObservabilityView`. |
| **IV. Política Estricta de Inmutabilidad de Tests** | PASS (con autorización explícita) | PASS (con autorización explícita) | Todos los tests preexistentes de backend y frontend se preservan intactos, con la **única excepción explícitamente autorizada por el usuario** durante planificación: actualizar las 2 aserciones de `backend/test/unit/scraping/scraping.service.spec.ts` (líneas 207 y 224) de `'fallido'` a `'recuperada_atasco'` para cumplir FR-006 y SC-004. |
| **V. Convenciones de Idioma y Terminología Técnica** | PASS | PASS | Identificadores de dominio en español sin acentos ni `ñ` (`disparador`, `ultimoLatido`, `resumenLigas`, `saludProgramacion`, `tasaAsociacion`, `recuperada_atasco`), documentación y mensajes orientados al usuario en español, términos técnicos/arquitectónicos en inglés (`Controller`, `Service`, `Repository`, `Stateless`, `Testcontainers`, `Advisory Lock`). |
| **VI. Calidad de Testing: Coverage >= 80%** | PASS | PASS | Se planifican suites nuevas específicas en backend y frontend cubriendo happy paths y todos los edge cases (`spec.md` FR-018, SC-007) para alcanzar `>= 80%` en líneas y ramas por separado en cada stack sin reducir el coverage global. |
| **Stack, Swagger OpenAPI y Colección Postman (DoD)** | PASS | PASS | Contrato OpenAPI en `contracts/openapi-ingestion-observability.yaml`, decoradores Swagger completos en `ObservabilityIngestionController` y `ScrapingController`, actualización de `postman/collection.json` (carpeta `8. Observabilidad`) y verificación automática con `postman-swagger-parity.spec.ts`. |

**Gate Result**: **PASS** (sin violaciones injustificadas; excepción puntual de Principio IV formalmente aprobada por el usuario).

## Project Structure

### Documentation (this feature)

```text
specs/024-fix-data-ingestion-pipeline/
├── plan.md                                         # Este documento (/speckit-plan)
├── research.md                                     # Fase 0: hallazgos y decisiones arquitectónicas
├── data-model.md                                   # Fase 1: entidades de dominio, máquina de estados y esquema SQL
├── quickstart.md                                   # Fase 1: guía de validación end-to-end y suites de prueba
├── contracts/
│   ├── openapi-ingestion-observability.yaml        # Fase 1: contrato OpenAPI 3.0.3 (backend REST + /metrics)
│   └── frontend-observability-contracts.md         # Fase 1: contratos de API cliente, hook y UI frontend
└── tasks.md                                        # Fase 2 (/speckit-tasks — no creado por /speckit-plan)
```

### Source Code (repository root)

```text
.github/
└── workflows/
    └── whoscored-scraper.yml                       # Propagación de fallos/degradación, resumen de ejecución y env vars

backend/
├── src/
│   ├── config/
│   │   ├── database.config.ts                      # Registro de migración 1731000000000
│   │   └── scraping.config.ts                      # Umbrales (minTasaAsociacion, staleTimeoutMs, discoveryMaxRetries)
│   ├── migrations/
│   │   └── 1731000000000-enhance-scraping-executions-observability.ts
│   ├── observability/
│   │   ├── constants/
│   │   │   └── metric-names.constant.ts            # EstadoScrapingMetrica.PARCIAL
│   │   ├── controllers/
│   │   │   └── metrics.controller.ts               # @Optional() AppMetricsService -> runPreScrapeHooks()
│   │   └── services/
│   │       └── app-metrics.service.ts              # Pre-scrape hooks + sincronización delta idempotente de scraping
│   ├── scraping/
│   │   ├── scraping.module.ts                      # Importa AuthModule; registra ObservabilityIngestionController e IngestionObservabilityService
│   │   ├── domain/
│   │   │   ├── ejecucion-scraping.entity.ts        # Estados parcial/recuperada_atasco, disparador, ultimoLatido, resumenLigas, clasificarYCerrar
│   │   │   ├── estado-salud-ingestion.model.ts     # Nuevo Rich Domain Model: EvaluadorSaludIngestion (salud 7+1 días y retrocompatibilidad)
│   │   │   └── ejecucion-scraping.repository.interface.ts
│   │   ├── data-access/
│   │   │   ├── ejecucion-scraping.orm-entity.ts    # Columnas disparador, ultimo_latido, resumen_ligas, estado VARCHAR(30)
│   │   │   ├── ejecucion-scraping.mapper.ts        # Mapeo retrocompatible dominio <-> ORM
│   │   │   └── ejecucion-scraping.typeorm-repository.ts
│   │   ├── services/
│   │   │   ├── scraping.service.ts                 # Advisory lock 20261103, latido, aislamiento por liga, puertas 350/85%/2000, recuperación segura
│   │   │   ├── ingestion-observability.service.ts  # Nuevo servicio de aplicación: consulta persistida + pre-scrape hook TTL/singleflight
│   │   │   ├── whoscored-playwright.service.ts     # Detección explícita anti-bot + reintentos acotados en descubrimiento
│   │   │   └── whoscored-playwright.types.ts       # Campo diagnóstico bloqueoDetectado/motivoBloqueo
│   │   └── controllers/
│   │       ├── scraping.controller.ts              # Campos aditivos en GET /scraping/ejecuciones y :id
│   │       └── observability-ingestion.controller.ts # Nuevo GET /observability/ingestion (JwtAuthGuard + RolesGuard + @Roles('ADMIN'))
│   ├── services/
│   │   └── sincronizacion-jugadores.service.ts     # Reporte por liga (ligasFallidas, estado) y error explícito en fallo total
│   ├── run-scraper.ts                              # finally app.close(), SCRAPING_TRIGGER, exit 1 en 'fallido', aviso explícito en 'parcial'
│   └── run-sync-players.ts                         # finally app.close(), advertencia explícita en fallo parcial, exit 1 en fallo total
└── test/
    ├── unit/
    │   ├── scraping/
    │   │   ├── scraping.service.spec.ts            # Solo 2 aserciones autorizadas (L207, L224: 'fallido' -> 'recuperada_atasco')
    │   │   ├── ejecucion-scraping-observability.entity.spec.ts   # Nuevo: dominio enriquecido
    │   │   ├── estado-salud-ingestion.model.spec.ts              # Nuevo: salud semanal y compatibilidad legada
    │   │   ├── scraping-pipeline-reliability.spec.ts             # Nuevo: puertas 350/85%/2000, aislamiento, lock/latido, runners
    │   │   └── whoscored-discovery-resilience.spec.ts            # Nuevo: reintentos acotados y diagnóstico anti-bot
    │   └── observability/
    │       └── ingestion-metrics-sync.spec.ts                    # Nuevo: reconciliación delta sin doble conteo + pre-scrape hooks
    └── integration/
        ├── scraping/
        │   ├── scraping-concurrency-and-recovery.integration.spec.ts  # Nuevo (Testcontainers): lock atómico, recuperación segura, migración, idempotencia
        │   └── sincronizacion-jugadores-failure.integration.spec.ts   # Nuevo (Testcontainers): fallo total vs parcial en sync previo
        └── observability/
            └── ingestion-observability.integration.spec.ts            # Nuevo (Testcontainers): proceso efímero, reinicio, RBAC 401/403/200 en /observability/ingestion y /metrics

frontend/
├── src/
│   ├── api/
│   │   └── observabilityApi.ts                     # Bearer token condicional en obtenerMetrics + nuevo obtenerResumenIngestion + errores 401/403
│   ├── hooks/
│   │   └── useObservability.ts                     # AuthContext seguro (useContext) + carga y fusión paralela de /observability/ingestion
│   ├── types/
│   │   └── observability.types.ts                  # Campos opcionales retrocompatibles en MetricaDeIngestion
│   ├── utils/
│   │   └── formato-observabilidad.ts               # Helpers puros fusionarMetricasIngestion, formateadores de salud/disparador/estado
│   └── components/
│       └── admin/
│           └── observability/
│               └── ScrapingMetricsCard.tsx         # Badge salud semanal, última ejecución, parciales y desglose enriquecido por liga
└── tests/
    ├── unit/
    │   ├── api/
    │   │   └── observabilityApi-ingestion-auth.test.ts        # Nuevo: Bearer auth, 401/403 y obtenerResumenIngestion
    │   └── utils/
    │       └── formato-observabilidad-ingestion.test.ts       # Nuevo: fusión persistida + estado semanal + compatibilidad
    └── integration/
        ├── hooks/
        │   └── useObservability-ingestion.test.tsx            # Nuevo: token desde AuthProvider + fusión persistida + no regresión otras tarjetas
        └── components/
            └── ScrapingMetricsCard-enriched.test.tsx          # Nuevo: estados parcial/fallido/vencido, disparador Programado, motivos por liga

postman/
└── collection.json                                 # Carpeta 8. Observabilidad: GET /observability/ingestion (200, 401, 403) + pm.test
```

**Structure Decision**: Se mantiene la estructura monorepo existente de aplicación web (`backend/` + `frontend/` + `.github/workflows/` + `postman/`), ubicando toda la lógica de negocio de ingestión y salud de programación dentro de `backend/src/scraping/domain/` y el nuevo endpoint protegido `GET /observability/ingestion` dentro de `ScrapingModule` (con importación de `AuthModule`) para cumplir estrictamente las 5 capas y evitar ciclos con el módulo global `ObservabilityModule`.

## Complexity Tracking

> No existen violaciones a la Constitución que requieran compensación arquitectónica. Se registra únicamente la excepción explícitamente autorizada bajo Principio IV para trazabilidad de auditoría:

| Governance Note | Why Needed | Authorization & Scope |
| --- | --- | --- |
| Actualización de 2 aserciones en `backend/test/unit/scraping/scraping.service.spec.ts` (L207 y L224) | `spec.md` (FR-006, Edge Case 3, SC-004) exige diferenciar explícitamente el estado final `recuperada_atasco` al recuperar ejecuciones abandonadas; dichas 2 líneas asertaban el estado legado `'fallido'`. | Autorizada explícitamente por el usuario durante la planificación (`/speckit-plan`). Ningún otro test preexistente será modificado. |
