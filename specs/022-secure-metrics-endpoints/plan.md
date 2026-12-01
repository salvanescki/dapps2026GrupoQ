# Implementation Plan: Protección de Endpoints de Métricas del Backend

**Branch**: `022-secure-metrics-endpoints` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/022-secure-metrics-endpoints/spec.md`

## Summary

Proteger el único endpoint de métricas expuesto por el backend (`GET /metrics` en `MetricsController`) reutilizando estrictamente la infraestructura de autenticación y autorización existente (`JwtAuthGuard`, `RolesGuard` y `@Roles('ADMIN')`), sin introducir nuevos mecanismos de seguridad ni dependencias externas. Para garantizar la resolución de `USUARIO_REPOSITORY` dentro del contexto de DI del controlador registrado por `@willsoto/nestjs-prometheus`, `ObservabilityModule` migrará de `PrometheusModule.register(...)` a `PrometheusModule.registerAsync({ imports: [AuthModule], controller: MetricsController, ... })` y `MetricsController` declarará `@Controller('metrics')` junto con los decoradores de seguridad y Swagger (`@UseGuards(JwtAuthGuard, RolesGuard)`, `@Roles('ADMIN')`, `@ApiBearerAuth()`, respuestas `200`/`401`/`403`). Asimismo, `JwtAuthGuard` sobrescribirá `handleRequest` para emitir mensajes `401` claros en español conforme a FR-004 y al Principio V de la Constitución, se sincronizará `postman/collection.json` con escenarios `200`, `401` y `403`, se actualizarán (con autorización explícita del usuario bajo el Principio IV) los 5 tests preexistentes de `observability/` para autenticarse como `ADMIN` y se añadirá una suite exhaustiva de seguridad y no regresión respaldada por Testcontainers.

## Technical Context

**Language/Version**: TypeScript 5.3.3 sobre Node.js 20+ (NestJS 11.2.5)

**Primary Dependencies**: `@nestjs/common`, `@nestjs/core`, `@nestjs/passport`, `@nestjs/jwt`, `passport-jwt`, `@nestjs/swagger`, `@willsoto/nestjs-prometheus` (`^7.0.0`), `prom-client` (`^15.1.3`), `@nestjs/typeorm`, `typeorm` (cero dependencias nuevas)

**Storage**: PostgreSQL 16 (solo lectura de tabla existente `usuarios` a través de `USUARIO_REPOSITORY` en `RolesGuard`; sin nuevas tablas ni migraciones)

**Testing**: Jest 30 (`test:unit`, `test:integration`, `test:cov`), Supertest, `@testcontainers/postgresql` (`postgres:16-alpine`), `dependency-cruiser` (`test:arch`)

**Target Platform**: Linux server / Docker (backend NestJS HTTP API)

**Project Type**: web-service (backend de arquitectura en 5 capas dentro de monorepo `backend/` + `frontend/` + `postman/`)

**Performance Goals**: Overhead mínimo en `GET /metrics` equivalente al resto de endpoints `ADMIN` (validación JWT en memoria + 1 consulta por PK en `usuarios`); rechazo en guards antes de recolectar o serializar métricas Prometheus

**Constraints**: Backend 100% Stateless; cero dependencias o mecanismos de autenticación nuevos (FR-008/SC-004); preservación íntegra de `Content-Type: text/plain; version=0.0.4` y métricas Prometheus para `ADMIN` (FR-007); sondas `/health/ready` y `/health/live` inalteradas y públicas (FR-009); mensajes de error en español (Principio V); cobertura >= 80% en líneas y branches en código nuevo/modificado sin bajar cobertura global (Principio VI)

**Scale/Scope**: 1 endpoint de métricas protegido (`GET /metrics`), 3 archivos de producción backend a modificar (`metrics.controller.ts`, `observability.module.ts`, `jwt-auth.guard.ts`), 1 colección Postman (`postman/collection.json`), 1 contrato OpenAPI (`contracts/openapi-metrics-security.yaml`), 5 tests de integración preexistentes autorizados a actualizar + 3 archivos nuevos de tests/helpers (unitarios + integración con Testcontainers)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

### Evaluación Pre-Fase 0 y Re-evaluación Post-Diseño (Fase 1)

| Principio / Estándar | Estado | Verificación |
| --- | --- | --- |
| **I. Arquitectura en 5 Capas y Backend Stateless** | **PASS** | `MetricsController` sigue actuando exclusivamente como adaptador HTTP sin lógica de negocio; la autenticación JWT y la verificación RBAC en `RolesGuard` son 100% stateless. `dependency-cruiser` (`npm run test:arch`) no presenta ciclos ni violaciones entre capas (`ObservabilityModule -> PrometheusModule -> AuthModule` es un DAG). |
| **II. Rich Domain Model y DDD** | **PASS** | No se introducen modelos anémicos ni lógica de dominio en Controllers/Services; se reutiliza la entidad `Usuario` existente y sus invariantes (`activo`, `rol`). |
| **III. Estrategia de Testing Rigurosa y Testcontainers** | **PASS** | Tests unitarios aislados para `JwtAuthGuard` y metadatos/delegación de `MetricsController`; tests de integración HTTP reales contra PostgreSQL Testcontainers (`metrics-security.integration.spec.ts` y los 5 tests de observabilidad actualizados) cubriendo happy paths y edge cases (`401`, `403`, degradación de rol, desactivación en tiempo real, variantes de URL, sondas `/health/*`). |
| **IV. Política Estricta de Inmutabilidad de Tests (NON-NEGOTIABLE)** | **PASS (con autorización explícita)** | Se solicitó permiso previo al usuario durante `/speckit-plan` y se obtuvo un **"sí" explícito** para actualizar únicamente los 5 tests preexistentes de `backend/test/integration/observability/` que invocaban `GET /metrics` sin credenciales (`metrics.controller.spec.ts`, `infrastructure-metrics.integration.spec.ts`, `marketplace-metrics.integration.spec.ts`, `quotes-metrics.integration.spec.ts`, `scraping-metrics.integration.spec.ts`), preservando todas sus aserciones originales. Ningún otro test preexistente será modificado. |
| **V. Convenciones de Idioma y Terminología Técnica** | **PASS** | Mensajes de error `401`/`403`, descripciones OpenAPI/Swagger, comentarios y documentación redactados en español; términos técnicos (`Controller`, `Guard`, `Stateless`, `Testcontainers`, `Bearer`, `JWT`) en inglés. Sobrescribir `JwtAuthGuard.handleRequest` corrige el `"Unauthorized"` por defecto de Passport a español. |
| **VI. Calidad de Testing: Test Coverage Mínimo (>=80%)** | **PASS** | Las líneas y ramas modificadas/agregadas en `jwt-auth.guard.ts`, `metrics.controller.ts` y `observability.module.ts` alcanzan cobertura objetivo cercana al 100% (>= 80% requerido en líneas y branches) sin reducir la cobertura global. |
| **Documentación OpenAPI y Sincronización Postman (DoD #3)** | **PASS** | Swagger (`MetricsController`) actualizado con `@ApiBearerAuth()` y respuestas `200`/`401`/`403`; contrato versionado en `specs/022-secure-metrics-endpoints/contracts/openapi-metrics-security.yaml`; `postman/collection.json` actualizado con requests `200` (`ADMIN`), `401` (sin token) y `403` (`USUARIO`) con `pm.test(...)`, verificado mediante `postman-swagger-parity.spec.ts`. |

**Resultado del Gate**: **PASS** (0 violaciones sin justificar; permiso explícito del Principio IV documentado y aprobado).

## Project Structure

### Documentation (this feature)

```text
specs/022-secure-metrics-endpoints/
├── spec.md                                   # Especificación funcional aprobada
├── plan.md                                   # Este archivo (salida de /speckit-plan)
├── research.md                               # Decisiones técnicas y resolución de incógnitas (Fase 0)
├── data-model.md                             # Entidades reutilizadas y flujo de decisión HTTP (Fase 1)
├── quickstart.md                             # Guía de validación automatizada y manual (Fase 1)
├── contracts/
│   └── openapi-metrics-security.yaml         # Contrato OpenAPI 3.0.3 para GET /metrics y /health/*
└── tasks.md                                  # Salida de /speckit-tasks (NO creado en /speckit-plan)
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── auth/
│   │   ├── auth.module.ts                    # Reutilizado sin cambios (exporta USUARIO_REPOSITORY, JwtStrategy, PassportModule)
│   │   ├── jwt-auth.guard.ts                 # MODIFICAR: sobrescribir handleRequest() con mensaje 401 en español
│   │   └── jwt.strategy.ts                   # Reutilizado sin cambios
│   ├── common/
│   │   ├── decorators/
│   │   │   └── roles.decorator.ts            # Reutilizado sin cambios (@Roles('ADMIN'))
│   │   ├── filters/
│   │   │   └── http-exception.filter.ts      # Reutilizado sin cambios (envoltorio JSON estándar)
│   │   └── guards/
│   │       └── roles.guard.ts                # Reutilizado sin cambios (valida activo + rol ADMIN en BD)
│   ├── health/
│   │   └── health.controller.ts              # SIN CAMBIOS (/health/ready y /health/live siguen públicos)
│   └── observability/
│       ├── observability.module.ts           # MODIFICAR: PrometheusModule.registerAsync({ imports: [AuthModule], ... })
│       └── controllers/
│           └── metrics.controller.ts         # MODIFICAR: @Controller('metrics'), @UseGuards(JwtAuthGuard, RolesGuard), @Roles('ADMIN'), @ApiBearerAuth(), @ApiResponse(401/403)
└── test/
    ├── unit/
    │   ├── auth/
    │   │   └── jwt-auth.guard.spec.ts        # NUEVO: tests unitarios de handleRequest() (éxito, sin usuario, error previo)
    │   └── observability/
    │       ├── modules-and-controllers.spec.ts           # SIN CAMBIOS (sigue pasando)
    │       └── metrics-controller-security.spec.ts       # NUEVO: tests unitarios de metadatos (@UseGuards, @Roles, ruta y delegación)
    └── integration/
        ├── marketplace/
        │   └── postman-swagger-parity.spec.ts            # SIN CAMBIOS (verifica paridad Swagger <-> Postman)
        └── observability/
            ├── metrics-auth-test.helper.ts               # NUEVO: helper compartido con Testcontainers + usuario ADMIN JWT
            ├── metrics-security.integration.spec.ts      # NUEVO: suite integral 401/403/200, tiempo real, variantes URL, no regresión /health/* y contrato Swagger/Postman
            ├── metrics.controller.spec.ts                # ACTUALIZAR (autorizado): autenticar GET /metrics como ADMIN
            ├── infrastructure-metrics.integration.spec.ts # ACTUALIZAR (autorizado): autenticar GET /metrics como ADMIN
            ├── marketplace-metrics.integration.spec.ts   # ACTUALIZAR (autorizado): autenticar GET /metrics como ADMIN
            ├── quotes-metrics.integration.spec.ts        # ACTUALIZAR (autorizado): autenticar GET /metrics como ADMIN
            ├── scraping-metrics.integration.spec.ts      # ACTUALIZAR (autorizado): autenticar GET /metrics como ADMIN
            ├── health-liveness.controller.spec.ts        # SIN CAMBIOS (regresión)
            ├── health-readiness.controller.spec.ts       # SIN CAMBIOS (regresión)
            └── http-audit-logging.integration.spec.ts    # SIN CAMBIOS (regresión)

postman/
└── collection.json                           # MODIFICAR: carpeta "8. Observabilidad" (Bearer ADMIN en 200 + casos 401 y 403 con pm.test)
```

**Structure Decision**: Se mantiene íntegramente la arquitectura existente del repositorio (`backend/` en NestJS con módulos `auth/`, `common/`, `observability/`, `health/` y `postman/collection.json`). No se crean nuevos módulos de producción ni nuevas capas. El frontend (`frontend/src/api/observabilityApi.ts`) queda explícitamente fuera de alcance conforme a `spec.md` (registrado como dependencia de coordinación posterior).

## Complexity Tracking

> No existen violaciones a la Constitución que requieran justificación técnica adicional. La actualización de los 5 tests preexistentes de `backend/test/integration/observability/` fue consultada y aprobada explícitamente por el usuario conforme al Principio IV de la Constitución.
