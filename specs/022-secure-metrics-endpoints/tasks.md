---

description: "Lista de tareas ejecutable y ordenada por dependencias para proteger los endpoints de métricas del backend"
---

# Tasks: Protección de Endpoints de Métricas del Backend

**Input**: Design documents from `/specs/022-secure-metrics-endpoints/`

**Prerequisites**: [plan.md](./plan.md) (required), [spec.md](./spec.md) (required), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/openapi-metrics-security.yaml](./contracts/openapi-metrics-security.yaml), [quickstart.md](./quickstart.md)

**Tests**: INCLUIDOS — La especificación ([spec.md](./spec.md): FR-012, US4, SC-007), el plan ([plan.md](./plan.md)) y la Constitución (Principios III y VI) exigen explícitamente pruebas unitarias aisladas, pruebas de integración con PostgreSQL Testcontainers y pruebas de regresión/contrato con cobertura >= 80% en líneas y branches.

**Autorización Principio IV (Inmutabilidad de Tests)**: Con autorización explícita previa del usuario otorgada durante `/speckit-plan`, se permite actualizar **únicamente** los 5 tests de integración preexistentes de `backend/test/integration/observability/` (`metrics.controller.spec.ts`, `infrastructure-metrics.integration.spec.ts`, `marketplace-metrics.integration.spec.ts`, `quotes-metrics.integration.spec.ts`, `scraping-metrics.integration.spec.ts`) para autenticarse como `ADMIN`, preservando intactas todas sus aserciones originales. Ningún otro test preexistente puede ser modificado o eliminado.

**Organization**: Las tareas están agrupadas por User Story en orden de prioridad (`US1` P1 -> `US2` P1 -> `US3` P2 -> `US4` P2) para habilitar implementación, prueba y entrega incremental independiente.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Puede ejecutarse en paralelo (archivos diferentes, sin dependencias sobre tareas incompletas)
- **[Story]**: User Story a la que pertenece la tarea (`[US1]`, `[US2]`, `[US3]`, `[US4]`) — omitido en fases Setup, Foundational y Polish
- Todas las tareas especifican rutas exactas de archivos desde la raíz del repositorio

## Path Conventions

- **Backend NestJS**: `backend/src/`, `backend/test/`
- **Colección Postman**: `postman/collection.json`
- **Artefactos de Especificación y Contratos**: `specs/022-secure-metrics-endpoints/`
- **Frontend**: `frontend/` queda explícitamente **fuera de alcance** en esta feature (ver `spec.md`, *Assumptions*)

---

## Phase 1: Setup (Preparación e Infraestructura Compartida de Pruebas)

**Purpose**: Verificar la línea base de endpoints/dependencias y crear el helper compartido de integración con Testcontainers PostgreSQL que utilizarán todas las pruebas de seguridad y observabilidad.

- [ ] T001 Auditar los controladores en `backend/src/` y las dependencias declaradas en `backend/package.json` para confirmar que `GET /metrics` en `backend/src/observability/controllers/metrics.controller.ts` es el único endpoint de métricas sin protección, que `GET /health/ready` y `GET /health/live` permanecen públicos en `backend/src/health/health.controller.ts` y que no se agregan dependencias externas (FR-001, FR-008, SC-004)
- [ ] T002 Crear el helper compartido de integración `backend/test/integration/observability/metrics-auth-test.helper.ts` reutilizando `@testcontainers/postgresql` (`postgres:16-alpine`, alineado con `backend/test/integration/test-database.helper.ts`), levantando `TypeOrmModule`, `AuthModule`, `ObservabilityModule` y `HttpExceptionFilter`, con utilidades para: registrar/persistir cuentas `Usuario` (`rol: 'USUARIO' | 'ADMIN'`, `activo: boolean`), emitir tokens JWT válidos/expirados/firma inválida/sin claim `sub`, y actualizar `rol` o `activo` directamente en PostgreSQL en tiempo real

**Checkpoint**: Línea base verificada y helper Testcontainers listo para las suites de integración.

---

## Phase 2: Foundational (Prerrequisitos Bloqueantes de Seguridad y DI)

**Purpose**: Habilitar mensajes `401` en español en `JwtAuthGuard` y resolver la inyección de `USUARIO_REPOSITORY` dentro del contexto de DI de `PrometheusModule` para que `MetricsController` pueda ejecutar `@UseGuards(JwtAuthGuard, RolesGuard)`.

**⚠️ CRITICAL**: Ninguna User Story puede completarse hasta finalizar esta fase.

- [ ] T003 [P] Sobrescribir el método `handleRequest(err, user)` en `backend/src/auth/jwt-auth.guard.ts` para lanzar `new UnauthorizedException('No autenticado. Debe proporcionar un token Bearer válido.')` cuando no exista usuario autenticado y no haya error previo explícito, propagando `err` si ya existe (ej. `'Token inválido.'` desde `JwtStrategy.validate` cuando falta el claim obligatorio `sub`) conforme a FR-004, `data-model.md` y Principio V
- [ ] T004 [P] Migrar el registro de `PrometheusModule` en `backend/src/observability/observability.module.ts` de `PrometheusModule.register(...)` a `PrometheusModule.registerAsync({ imports: [AuthModule], controller: MetricsController, useFactory: () => ({ path: '/metrics', controller: MetricsController, defaultMetrics: { enabled: true } }) })` para exponer `USUARIO_REPOSITORY`, `JwtStrategy` y `PassportModule` dentro del contexto de DI de `MetricsController` sin volver `@Global()` a `AuthModule` ni generar ciclos de dependencias
- [ ] T005 Crear pruebas unitarias aisladas para `JwtAuthGuard.handleRequest()` en `backend/test/unit/auth/jwt-auth.guard.spec.ts` cubriendo retorno de usuario válido, propagación de error previo y lanzamiento exacto de `UnauthorizedException('No autenticado. Debe proporcionar un token Bearer válido.')` cuando `user` es nulo o indefinido (depende de T003)

**Checkpoint**: Infraestructura de autenticación en español y wiring de DI listos — las User Stories pueden implementarse en orden de prioridad.

---

## Phase 3: User Story 1 - Protección de Endpoints de Métricas y Bloqueo de Accesos No Autorizados (Priority: P1) 🎯 MVP

**Goal**: Proteger `GET /metrics` reutilizando estrictamente `JwtAuthGuard`, `RolesGuard` y `@Roles('ADMIN')` para bloquear el 100% de solicitudes sin credenciales, con credenciales malformadas/inválidas/expiradas/inactivas (`HTTP 401`) o provenientes de usuarios sin rol `ADMIN` (`HTTP 403`), siempre con respuesta JSON estándar en español y cero bytes de métricas.

**Independent Test**: Ejecutar `backend/test/unit/observability/metrics-controller-security.spec.ts` y los escenarios de rechazo `401`/`403` y edge cases de `backend/test/integration/observability/metrics-security.integration.spec.ts` contra PostgreSQL Testcontainers, confirmando códigos HTTP exactos, envoltorio `{ codigoEstado, mensaje, marcaDeTiempo }` en español y ausencia total de datos Prometheus en el cuerpo.

### Tests for User Story 1 ⚠️

> **NOTE**: Escribir estos tests PRIMERO y verificar que fallen antes de aplicar los guards en `MetricsController`.

- [ ] T006 [P] [US1] Crear pruebas unitarias aisladas en `backend/test/unit/observability/metrics-controller-security.spec.ts` verificando vía `Reflect` los metadatos de clase de `MetricsController`: ruta `'metrics'` (`@Controller('metrics')`), orden exacto de guards `[JwtAuthGuard, RolesGuard]` (`@UseGuards`), metadato `ROLES_KEY` igual a `['ADMIN']` (`@Roles('ADMIN')`) y delegación intacta de `index(response)` a `PrometheusController.prototype.index`
- [ ] T007 [P] [US1] Crear la suite de integración `backend/test/integration/observability/metrics-security.integration.spec.ts` usando `backend/test/integration/observability/metrics-auth-test.helper.ts` para cubrir todos los escenarios de rechazo y edge cases de US1: sin header `Authorization`, header `Authorization` vacío o esquema `Basic`, JWT malformado, JWT con firma inválida, JWT expirado y JWT sin claim `sub` -> `HTTP 401` (`'No autenticado. Debe proporcionar un token Bearer válido.'` o `'Token inválido.'`); token estructuralmente válido de cuenta inexistente o cuenta `ADMIN` desactivada en tiempo real (`activo === false`) -> `HTTP 401` (`'Cuenta inexistente o inactiva.'`); usuario activo con rol `'USUARIO'` y cuenta degradada en tiempo real de `'ADMIN'` a `'USUARIO'` con token vigente -> `HTTP 403` (`'No posee los permisos necesarios para realizar esta acción.'`); variantes de ruta `/metrics/`, `/metrics?foo=bar` y headers `Accept` alternativos; aserción estricta en todos los rechazos de `Content-Type: application/json`, contrato `ErrorRespuestaHttp` (`codigoEstado`, `mensaje`, `marcaDeTiempo`) y cero fragmentos de métricas (`process_cpu`, `# HELP`, `# TYPE`, `marketplace_orders_total`)

### Implementation for User Story 1

- [ ] T008 [US1] Proteger `MetricsController` en `backend/src/observability/controllers/metrics.controller.ts` reemplazando `@Controller()` por `@Controller('metrics')` y añadiendo a nivel de clase `@UseGuards(JwtAuthGuard, RolesGuard)` y `@Roles('ADMIN')` (reutilizando `backend/src/auth/jwt-auth.guard.ts`, `backend/src/common/guards/roles.guard.ts` y `backend/src/common/decorators/roles.decorator.ts`) sin alterar `index(response)` ni introducir nuevos mecanismos de autenticación (FR-002, FR-003, FR-006, FR-008, FR-010; depende de T003, T004, T006, T007)

**Checkpoint**: User Story 1 (MVP de seguridad) completamente funcional y verificable de forma independiente: ningún cliente anónimo, inválido, inactivo o `USUARIO` puede acceder a `GET /metrics`.

---

## Phase 4: User Story 2 - Acceso Autorizado Preservando Comportamiento y Formato de Métricas (Priority: P1)

**Goal**: Garantizar que clientes autenticados y activos con rol `ADMIN` continúen recibiendo `HTTP 200 OK`, `Content-Type: text/plain; version=0.0.4; charset=utf-8` y la totalidad de métricas de runtime y negocio actualizadas en peticiones secuenciales y concurrentes stateless, actualizando los 5 tests preexistentes autorizados de observabilidad.

**Independent Test**: Ejecutar los escenarios `200 OK` en `backend/test/integration/observability/metrics-security.integration.spec.ts` junto con las 5 suites actualizadas de `backend/test/integration/observability/`, verificando encabezados Prometheus y valores actualizados tras operaciones reales de dominio.

- [ ] T009 [P] [US2] Agregar en `backend/test/integration/observability/metrics-security.integration.spec.ts` los escenarios de integración para acceso autorizado `ADMIN` (`activo === true` y `rol === 'ADMIN'`): respuesta `HTTP 200 OK`, `Content-Type` coincidente con `text/plain; version=0.0.4`, presencia de métricas de runtime (`process_cpu`) y métricas de dominio actualizadas tras invocar `AppMetricsService`, solicitudes consecutivas y concurrentes (`Promise.all`) evaluadas de forma stateless, y acceso `200 OK` válido para `/metrics/` y `/metrics?foo=bar` con token `ADMIN` (FR-007, FR-010, SC-003)
- [ ] T010 [P] [US2] Actualizar (autorizado bajo Principio IV) `backend/test/integration/observability/metrics.controller.spec.ts` para inicializar el contexto con `backend/test/integration/observability/metrics-auth-test.helper.ts` y enviar `Authorization: Bearer <adminToken>` en cada `GET /metrics`, preservando intactas todas las aserciones originales
- [ ] T011 [P] [US2] Actualizar (autorizado bajo Principio IV) `backend/test/integration/observability/infrastructure-metrics.integration.spec.ts` para inicializar el contexto con `backend/test/integration/observability/metrics-auth-test.helper.ts` y enviar `Authorization: Bearer <adminToken>` en `GET /metrics`, preservando intactas todas las aserciones originales
- [ ] T012 [P] [US2] Actualizar (autorizado bajo Principio IV) `backend/test/integration/observability/marketplace-metrics.integration.spec.ts` para inicializar el contexto con `backend/test/integration/observability/metrics-auth-test.helper.ts` y enviar `Authorization: Bearer <adminToken>` en `GET /metrics`, preservando intactas todas las aserciones originales
- [ ] T013 [P] [US2] Actualizar (autorizado bajo Principio IV) `backend/test/integration/observability/quotes-metrics.integration.spec.ts` para inicializar el contexto con `backend/test/integration/observability/metrics-auth-test.helper.ts` y enviar `Authorization: Bearer <adminToken>` en `GET /metrics`, preservando intactas todas las aserciones originales
- [ ] T014 [P] [US2] Actualizar (autorizado bajo Principio IV) `backend/test/integration/observability/scraping-metrics.integration.spec.ts` para inicializar el contexto con `backend/test/integration/observability/metrics-auth-test.helper.ts` y enviar `Authorization: Bearer <adminToken>` en `GET /metrics`, preservando intactas todas las aserciones originales

**Checkpoint**: User Stories 1 y 2 completas — `GET /metrics` rechaza accesos no autorizados (`401`/`403`) y preserva el 100% del contrato Prometheus para administradores (`200 OK`).

---

## Phase 5: User Story 3 - Cobertura Completa de Protección, Reutilización de Seguridad y Consistencia de Contratos API (Priority: P2)

**Goal**: Mantener sincronizados los decoradores OpenAPI/Swagger en `MetricsController`, el contrato `specs/022-secure-metrics-endpoints/contracts/openapi-metrics-security.yaml` y la colección `postman/collection.json`, garantizando el 100% de cobertura de protección y paridad automatizada (DoD #3).

**Independent Test**: Inspeccionar el documento generado por `SwaggerModule.createDocument()` en `metrics-security.integration.spec.ts` y ejecutar `backend/test/integration/marketplace/postman-swagger-parity.spec.ts` sin modificarlo.

- [ ] T015 [P] [US3] Actualizar los decoradores Swagger/OpenAPI en `backend/src/observability/controllers/metrics.controller.ts` agregando `@ApiBearerAuth()` a nivel de clase, actualizando `@ApiOperation` en español para documentar el requisito de rol `ADMIN`, conservando `@ApiProduces('text/plain; version=0.0.4; charset=utf-8')` y `@ApiResponse(200)`, y declarando `@ApiResponse` para `401` y `403` con el esquema `ErrorRespuestaHttp` (`codigoEstado`, `mensaje`, `marcaDeTiempo`) alineado con `specs/022-secure-metrics-endpoints/contracts/openapi-metrics-security.yaml` (FR-011, SC-006)
- [ ] T016 [P] [US3] Actualizar la carpeta `"8. Observabilidad"` en `postman/collection.json`: añadir el header `Authorization: Bearer {{admin_token}}` al request existente `"GET Métricas Prometheus (/metrics)"` conservando sus aserciones `pm.test(...)` de status `200`, `Content-Type` y métricas; añadir el request `"GET Métricas Prometheus sin token (-> 401)"` sin header `Authorization` con scripts `pm.test(...)` que verifiquen status `401`, campos `{ codigoEstado, mensaje, marcaDeTiempo }` en español y ausencia de texto Prometheus; y añadir el request `"GET Métricas Prometheus sin rol ADMIN (-> 403)"` con `Authorization: Bearer {{trader1_token}}` y scripts `pm.test(...)` que verifiquen status `403`, `{ codigoEstado, mensaje, marcaDeTiempo }` en español y ausencia de texto Prometheus (FR-011, SC-006, DoD #3)
- [ ] T017 [US3] Agregar en `backend/test/integration/observability/metrics-security.integration.spec.ts` pruebas automatizadas de contrato que generen el documento OpenAPI con `SwaggerModule.createDocument()` y validen que `paths['/metrics'].get` declara `security: [{ bearer: [] }]`, respuestas `'200'`, `'401'` y `'403'`, y que los requests de `/metrics` en `postman/collection.json` coinciden con `specs/022-secure-metrics-endpoints/contracts/openapi-metrics-security.yaml` (depende de T015, T016)
- [ ] T018 [US3] Ejecutar `npx jest --config ./test/jest-integration.json test/integration/marketplace/postman-swagger-parity.spec.ts` desde `backend/` sin modificar dicho test para dejar evidencia de paridad 100% entre `postman/collection.json`, Swagger y los contratos REST versionados (DoD #3; depende de T015, T016)

**Checkpoint**: User Story 3 completa — documentación OpenAPI, contrato versionado y colección Postman 100% sincronizados y verificados automáticamente.

---

## Phase 6: User Story 4 - Pruebas de Regresión sobre Observabilidad, Sondas de Salud y Flujos de Negocio (Priority: P2)

**Goal**: Garantizar mediante pruebas automatizadas de regresión que la protección de `GET /metrics` no altera las sondas públicas (`GET /health/ready`, `GET /health/live`), la recolección interna de métricas ni las suites existentes de observabilidad y negocio.

**Independent Test**: Ejecutar las pruebas de regresión de sondas de salud en `metrics-security.integration.spec.ts` y todas las suites preexistentes no modificadas de `observability/`.

- [ ] T019 [US4] Agregar en `backend/test/integration/observability/metrics-security.integration.spec.ts` pruebas de no regresión verificando que, con `ObservabilityModule` y `HealthModule` activos simultáneamente bajo la protección de `GET /metrics`, las solicitudes sin credenciales a `GET /health/live` y `GET /health/ready` nunca devuelven `401` ni `403` y conservan su comportamiento público (FR-009, FR-012, SC-005)
- [ ] T020 [US4] Ejecutar sin modificar las suites de regresión preexistentes en `backend/`: `backend/test/unit/observability/modules-and-controllers.spec.ts`, `backend/test/integration/observability/health-liveness.controller.spec.ts`, `backend/test/integration/observability/health-readiness.controller.spec.ts`, `backend/test/integration/observability/http-audit-logging.integration.spec.ts` y `backend/test/integration/observability/business-audit-logging.integration.spec.ts`, confirmando 100% de éxito (FR-009, SC-005)

**Checkpoint**: User Story 4 completa — todas las sondas de salud, auditoría HTTP/negocio e instrumentación operan sin regresiones.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Verificación global de arquitectura, compilación, cobertura mínima (>= 80%), inmutabilidad de tests y validación end-to-end del `quickstart.md`.

- [ ] T021 [P] Verificar mediante `git status` y `git diff --stat` que: (a) ningún test preexistente fuera de los 5 archivos autorizados de `backend/test/integration/observability/` fue modificado (Principio IV), (b) `backend/package.json` y `backend/package-lock.json` no incorporan nuevas dependencias (FR-008, SC-004) y (c) `frontend/` no fue alterado fuera de alcance
- [ ] T022 Ejecutar `npm run build` y `npm run test:arch` en `backend/` confirmando compilación TypeScript sin errores y cero ciclos o violaciones de capas según `backend/.dependency-cruiser.cjs` (Principio I, DoD #2)
- [ ] T023 Ejecutar las suites completas `npm run test:unit`, `npm run test:integration` y `npm run test:cov` en `backend/` verificando 100% de tests en verde y cobertura >= 80% en líneas y branches para `backend/src/auth/jwt-auth.guard.ts`, `backend/src/observability/controllers/metrics.controller.ts` y `backend/src/observability/observability.module.ts` sin reducir la cobertura global del backend (Principio VI, SC-007, DoD #1)
- [ ] T024 Ejecutar la validación manual y de contratos descrita en `specs/022-secure-metrics-endpoints/quickstart.md` (escenarios `curl` `401`, `403`, `200`, variantes `/metrics/` y `/metrics?foo=bar`, `/health/live`, `/health/ready`, Swagger UI `/api/docs` y requests de carpeta `"8. Observabilidad"` en `postman/collection.json`)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Sin dependencias — inicia inmediatamente (`T001` -> `T002`, o en paralelo).
- **Phase 2 (Foundational)**: Puede iniciar inmediatamente en paralelo con `T002` para cambios de producción (`T003`, `T004`); **BLOQUEA** la ejecución exitosa de todas las User Stories (`Phase 3` a `Phase 6`).
- **Phase 3 (User Story 1 — P1 🎯 MVP)**: Depende de `Phase 1` (`T002`) y `Phase 2` (`T003`, `T004`, `T005`).
- **Phase 4 (User Story 2 — P1)**: Depende de `Phase 3` (`T008`, porque los tests actualizados y de acceso autorizado requieren los guards activos en `MetricsController` y el helper `T002`).
- **Phase 5 (User Story 3 — P2)**: Depende de `Phase 3` (`T008`, para los decoradores sobre `MetricsController`) y se integra con `metrics-security.integration.spec.ts` después de `T009` (para evitar conflictos de edición sobre el mismo archivo).
- **Phase 6 (User Story 4 — P2)**: Depende de `Phase 3` (`T008`); `T019` edita `metrics-security.integration.spec.ts` después de `T017`.
- **Phase 7 (Polish)**: Depende de la finalización de todas las User Stories (`Phase 3` a `Phase 6`).

### User Story Dependencies

- **User Story 1 (P1 — MVP)**: Bloqueante funcional base; instala los guards y valida todos los rechazos `401`/`403` y edge cases.
- **User Story 2 (P1)**: Verifica el acceso autorizado `ADMIN` (`200 OK`) y actualiza las 5 suites preexistentes autorizadas de observabilidad.
- **User Story 3 (P2)**: Sincroniza Swagger/OpenAPI y Postman; `T016` (`postman/collection.json`) es totalmente independiente de código backend y puede avanzarse en paralelo con `US2`.
- **User Story 4 (P2)**: Valida no regresión sobre `/health/*` y suites existentes tras activar la protección.

### Within Each User Story

- Tests primero (TDD) antes de aplicar la implementación en producción (`T006`/`T007` -> `T008`).
- Wiring de DI y guard base (`Phase 2`) antes de decorar el controlador (`T008`) y sus metadatos Swagger (`T015`).
- Sincronización de Swagger (`T015`) y Postman (`T016`) antes de validar contrato y paridad (`T017`, `T018`).

### Parallel Opportunities

- **Phase 2**: `T003` (`jwt-auth.guard.ts`) y `T004` (`observability.module.ts`) modifican archivos independientes y pueden ejecutarse en paralelo.
- **Phase 3 (US1)**: `T006` (`metrics-controller-security.spec.ts`) y `T007` (`metrics-security.integration.spec.ts`) son archivos nuevos distintos y pueden redactarse en paralelo antes de `T008`.
- **Phase 4 (US2)**: `T009`, `T010`, `T011`, `T012`, `T013` y `T014` modifican 6 archivos de test distintos y pueden ejecutarse completamente en paralelo una vez completados `T002` y `T008`.
- **Phase 5 (US3)**: `T015` (`metrics.controller.ts`) y `T016` (`postman/collection.json`) modifican archivos distintos y pueden ejecutarse en paralelo.

---

## Parallel Example: User Story 1 & User Story 2

```bash
# Phase 2 — Tareas fundacionales en paralelo:
Task T003: "Sobrescribir handleRequest() en backend/src/auth/jwt-auth.guard.ts"
Task T004: "Migrar PrometheusModule.registerAsync({ imports: [AuthModule], ... }) en backend/src/observability/observability.module.ts"

# Phase 3 (US1) — Tests TDD en paralelo antes de T008:
Task T006: "Pruebas unitarias de metadatos en backend/test/unit/observability/metrics-controller-security.spec.ts"
Task T007: "Pruebas de integración 401/403 y edge cases en backend/test/integration/observability/metrics-security.integration.spec.ts"

# Phase 4 (US2) — Acceso autorizado y 5 tests preexistentes autorizados en paralelo:
Task T009: "Escenarios 200 OK ADMIN en backend/test/integration/observability/metrics-security.integration.spec.ts"
Task T010: "Autenticar ADMIN en backend/test/integration/observability/metrics.controller.spec.ts"
Task T011: "Autenticar ADMIN en backend/test/integration/observability/infrastructure-metrics.integration.spec.ts"
Task T012: "Autenticar ADMIN en backend/test/integration/observability/marketplace-metrics.integration.spec.ts"
Task T013: "Autenticar ADMIN en backend/test/integration/observability/quotes-metrics.integration.spec.ts"
Task T014: "Autenticar ADMIN en backend/test/integration/observability/scraping-metrics.integration.spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 + User Story 2 — P1)

1. Completar **Phase 1 (Setup)** (`T001`–`T002`).
2. Completar **Phase 2 (Foundational)** (`T003`–`T005`) — bloqueante para todas las stories.
3. Completar **Phase 3 (User Story 1)** (`T006`–`T008`) y **STOP & VALIDATE**: confirmar que `GET /metrics` rechaza el 100% de solicitudes no autorizadas (`401`/`403`) en español y con cero bytes de métricas.
4. Completar **Phase 4 (User Story 2)** (`T009`–`T014`) y **VALIDATE**: confirmar que `ADMIN` recibe `200 OK` con el payload Prometheus íntegro y los 5 tests de observabilidad pasan en verde.

### Incremental Delivery

1. Setup + Foundational -> base de seguridad y DI operativa.
2. + User Story 1 -> brecha de seguridad cerrada (MVP mínimo de protección).
3. + User Story 2 -> continuidad garantizada para administradores y suites de métricas.
4. + User Story 3 -> Swagger, contrato OpenAPI y Postman sincronizados y verificados (DoD #3).
5. + User Story 4 + Polish -> regresión sobre `/health/*`, arquitectura `dependency-cruiser`, cobertura >= 80% y validación `quickstart.md` completados.

---

## Notes

- `[P]` indica tareas en archivos distintos sin dependencias sobre tareas incompletas.
- Respetar estrictamente el Principio IV de la Constitución: **no modificar ni eliminar ningún test preexistente** fuera de `T010`–`T014` (`metrics.controller.spec.ts`, `infrastructure-metrics.integration.spec.ts`, `marketplace-metrics.integration.spec.ts`, `quotes-metrics.integration.spec.ts`, `scraping-metrics.integration.spec.ts`).
- Ninguna tarea introduce nuevas dependencias npm ni mecanismos alternativos de autenticación (FR-008, SC-004).
- Recordatorio de coordinación posterior (fuera de alcance): `frontend/src/api/observabilityApi.ts` deberá enviar `Authorization: Bearer <token>` en una tarea separada del frontend.
