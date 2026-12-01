# Research: Protección de Endpoints de Métricas del Backend

**Feature**: `022-secure-metrics-endpoints` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

## Decisiones Técnicas y Resolución de Incógnitas

### 1. Inventario Definitivo de Endpoints de Métricas y Alcance de Protección

- **Decision**: Proteger exclusivamente `GET /metrics` (`MetricsController` en `backend/src/observability/controllers/metrics.controller.ts`), manteniendo públicos `GET /health/ready` y `GET /health/live` (`HealthController` en `backend/src/health/health.controller.ts`).
- **Rationale**: La auditoría de todos los decoradores `@Controller(...)` en `backend/src/` confirmó exactamente 10 controladores en toda la aplicación (`auth`, `admin`, `orders`, `players`, `users`, `quotes`, `team-of-the-week`, `scraping`, `health` y `MetricsController`). `GET /metrics` es el único endpoint de exposición de métricas del sistema y el único actualmente sin guards de autenticación/autorización. Las sondas `GET /health/ready` y `GET /health/live` son probes de infraestructura para orquestadores y balanceadores, explícitamente fuera de alcance (FR-009).
- **Alternatives considered**:
  - Aplicar un guard global a todo el módulo de observabilidad/salud: descartado porque rompería `GET /health/ready` y `GET /health/live` (viola FR-009) y no existe ningún otro endpoint de métricas que proteger.

---

### 2. Reutilización del Mecanismo de Autenticación y Autorización Existente

- **Decision**: Aplicar exactamente los mismos guards y decoradores ya utilizados en el resto de los endpoints administrativos (`GET /admin/transactions`, `PUT /quotes/strategy`, `POST /quotes/recalculate`, `POST /team-of-the-week/generate`): `@UseGuards(JwtAuthGuard, RolesGuard)` y `@Roles('ADMIN')` a nivel de clase en `MetricsController`.
- **Rationale**:
  - `JwtAuthGuard` (`backend/src/auth/jwt-auth.guard.ts`) valida la firma, estructura y expiración del JWT Bearer mediante `JwtStrategy` (`passport-jwt`) de forma completamente stateless (FR-002, FR-008, FR-010).
  - `RolesGuard` (`backend/src/common/guards/roles.guard.ts`) lee los metadatos `ROLES_KEY` mediante `Reflector`, consulta el estado persistido del usuario mediante `USUARIO_REPOSITORY.buscarPorId(user.id)`, rechaza cuentas inexistentes o inactivas con `HTTP 401 Unauthorized` (`'Cuenta inexistente o inactiva.'`) y rechaza usuarios sin rol `ADMIN` con `HTTP 403 Forbidden` (`'No posee los permisos necesarios para realizar esta acción.'`). Esto resuelve automáticamente los edge cases de degradación de rol en tiempo real y desactivación de cuenta con token vigente.
  - En el ciclo de vida de NestJS (`Middleware -> Guards -> Interceptors -> Pipes -> Handler -> Exception Filters`), los guards se ejecutan antes que `MetricsController.index()`, por lo que ninguna solicitud rechazada genera ni serializa contenido Prometheus (FR-006), independientemente del encabezado `Accept` enviado.
  - Cero dependencias nuevas y cero esquemas de autenticación paralelos (FR-008, SC-004).
- **Alternatives considered**:
  - Introducir un API Key estático o Basic Auth exclusivo para Prometheus: descartado explícitamente por FR-008 y SC-004.
  - Implementar un guard dedicado para métricas que lea el rol únicamente desde el payload JWT sin consultar la base de datos: descartado porque violaría la reutilización de mecanismos existentes (FR-008) y rompería los edge cases de cambio de rol o desactivación de cuenta en tiempo real (los tokens JWT actuales solo firman `{ sub, email }`, sin claim `rol`).

---

### 3. Mensajes de Error en Español para `HTTP 401 Unauthorized` en `JwtAuthGuard`

- **Decision**: Sobrescribir el método `handleRequest` en el `JwtAuthGuard` existente (`backend/src/auth/jwt-auth.guard.ts`) para lanzar `new UnauthorizedException('No autenticado. Debe proporcionar un token Bearer válido.')` cuando Passport no resuelva un usuario autenticado y no haya un error explícito previo.
- **Rationale**:
  - Por defecto, `AuthGuard('jwt')` de `@nestjs/passport` lanza `new UnauthorizedException()` sin mensaje, produciendo `"Unauthorized"` en inglés.
  - Tanto **FR-004** como el **Principio V de la Constitución** exigen que todos los mensajes de error orientados al cliente API estén redactados en español.
  - La inspección de toda la suite de tests del backend y del frontend confirmó que ningún test existente depende de la cadena literal `"Unauthorized"`.
  - Con `HttpExceptionFilter`, todas las respuestas `401` y `403` quedan normalizadas al contrato estándar `{ codigoEstado, mensaje, marcaDeTiempo }` en formato `application/json`, sin exponer datos de métricas ni trazas internas.
- **Alternatives considered**:
  - Traducir el mensaje únicamente dentro de `HttpExceptionFilter` detectando `mensaje === 'Unauthorized'`: descartado por ser acoplado e implícito frente a definir el mensaje explícitamente en el guard de autenticación correspondiente.
  - Dejar el mensaje por defecto en inglés: descartado por incumplir FR-004 y Principio V de la Constitución.

---

### 4. Resolución de Inyección de Dependencias entre `ObservabilityModule`, `PrometheusModule` y `AuthModule`

- **Decision**:
  1. Decorar explícitamente `MetricsController` con `@Controller('metrics')`, `@UseGuards(JwtAuthGuard, RolesGuard)`, `@Roles('ADMIN')` y `@ApiBearerAuth()`.
  2. Cambiar el registro de `PrometheusModule` en `ObservabilityModule` de `PrometheusModule.register(...)` a `PrometheusModule.registerAsync({ imports: [AuthModule], controller: MetricsController, useFactory: () => ({ path: '/metrics', controller: MetricsController, defaultMetrics: { enabled: true } }) })`.
- **Rationale**:
  - Se inspeccionó la implementación real de `@willsoto/nestjs-prometheus` (`node_modules/@willsoto/nestjs-prometheus/dist/module.js`):
    - `PrometheusModule.register()` retorna un `DynamicModule` con `controllers: [opts.controller]` y **sin `imports`**, por lo que `MetricsController` vive en el contexto de DI de `PrometheusModule` y NO puede resolver `USUARIO_REPOSITORY` (dependencia de `RolesGuard`), el cual es exportado por `AuthModule` (que no es `@Global()`).
    - `PrometheusModule.registerAsync()` acepta `imports: [AuthModule]`, exponiendo directamente `USUARIO_REPOSITORY`, `JwtStrategy` y `PassportModule` dentro del contenedor de `PrometheusModule` donde reside `MetricsController`.
    - En `registerAsync()`, `configureServer(opts)` se ejecuta dentro de un `useFactory` provider; pasar `controller: MetricsController` tanto en el nivel superior como dentro de `useFactory` y declarar `@Controller('metrics')` estáticamente en la clase garantiza que tanto el enrutador de NestJS como `SwaggerModule.createDocument()` reconozcan la ruta `/metrics` de forma determinista y sin condiciones de carrera.
  - Se verificó ausencia total de ciclos de dependencias: `ObservabilityModule` (`@Global()`) importa `PrometheusModule` -> `AuthModule`; `AuthModule` no importa `ObservabilityModule` (solo inyecta `@Optional() AppMetricsService` a través del scope global). Esto satisface todas las reglas de `backend/.dependency-cruiser.cjs` (`npm run test:arch`).
- **Alternatives considered**:
  - Marcar `AuthModule` como `@Global()`: descartado porque amplía implícitamente la visibilidad de `USUARIO_REPOSITORY` y `AuthService` a todos los módulos del backend, debilitando el encapsulamiento modular.
  - Reemplazar `PrometheusModule` por un controlador manual que invoque `prom-client` directamente: descartado porque `MetricsController extends PrometheusController` ya preserva el formato exacto `text/plain; version=0.0.4` y la recolección automática de métricas default sin reescribir infraestructura probada.

---

### 5. Variaciones de Ruta (`/metrics/`, `/metrics?foo=bar`) y Comportamiento de Express

- **Decision**: Mantener la configuración estándar de Express en NestJS (`strict routing` deshabilitado por defecto) con `@Controller('metrics')` y `@Get()`, y validar explícitamente en pruebas de integración las variantes `/metrics`, `/metrics/` y `/metrics?foo=bar` junto con encabezados `Accept` alternativos.
- **Rationale**: Express enruta `/metrics`, `/metrics/` y `/metrics?foo=bar` al mismo handler `MetricsController.index()`, por lo que los guards a nivel de clase interceptan el 100% de las variantes sin posibilidad de evasión. Adicionalmente, en `AuditLoggingInterceptor` y `esRutaTecnicaExcluida`, el uso de `pathname === '/metrics'` sigue intacto y no interfiere con los guards porque los guards preceden a los interceptores.
- **Alternatives considered**:
  - Añadir middleware manual de normalización de ruta para `/metrics`: innecesario porque Express ya normaliza el match al controlador decorado a nivel de clase.

---

### 6. Manejo de Tests Preexistentes Bajo el Principio IV de la Constitución (Inmutabilidad de Tests)

- **Decision**: Con **autorización explícita otorgada por el usuario durante la fase de planificación**, actualizar los 5 tests de integración preexistentes de `backend/test/integration/observability/` que invocan `GET /metrics` sin credenciales para que autentiquen sus solicitudes con un usuario `ADMIN` real (mediante un helper compartido con Testcontainers PostgreSQL + `AuthModule` + `ObservabilityModule`), preservando íntegramente el 100% de sus aserciones originales sobre métricas de runtime y dominio.
- **Archivos autorizados para actualización**:
  1. `backend/test/integration/observability/metrics.controller.spec.ts`
  2. `backend/test/integration/observability/infrastructure-metrics.integration.spec.ts`
  3. `backend/test/integration/observability/marketplace-metrics.integration.spec.ts`
  4. `backend/test/integration/observability/quotes-metrics.integration.spec.ts`
  5. `backend/test/integration/observability/scraping-metrics.integration.spec.ts`
- **Archivos que NO requieren modificación**:
  - `backend/test/integration/observability/http-audit-logging.integration.spec.ts` (usa un controlador local ficticio `DemoAuditController`).
  - `backend/test/unit/observability/modules-and-controllers.spec.ts` (instancia `new MetricsController()` directamente sin guards HTTP).
  - `backend/test/integration/observability/health-liveness.controller.spec.ts` y `health-readiness.controller.spec.ts` (prueban `HealthModule`, sin impacto).
- **Rationale**: Al requerir autenticación Bearer y rol `ADMIN` en `GET /metrics`, cualquier petición anónima debe devolver `401 Unauthorized` y `RolesGuard` requiere `USUARIO_REPOSITORY` conectado a PostgreSQL. Actualizar esos 5 tests con autorización expresa del usuario usando Testcontainers real alinea las pruebas tanto con el Principio III (Testcontainers real para integración backend) como con el Principio IV (modificación solo con "sí" explícito) y evita cualquier backdoor o bypass de seguridad en entorno de test.
- **Alternatives considered**:
  - Introducir un flag de entorno para desactivar guards en tests: **estrictamente rechazado** por crear una puerta trasera de seguridad e invalidar la garantía del endpoint protegido.
  - Dejar los 5 tests sin modificar: rechazado por el usuario porque rompería `npm run test:integration` y CI.

---

### 7. Sincronización de Contratos OpenAPI (Swagger) y Colección Postman

- **Decision**:
  1. Actualizar los decoradores Swagger en `MetricsController` (`@ApiBearerAuth()`, `@ApiResponse(401)`, `@ApiResponse(403)`, manteniendo `@ApiResponse(200)` y `@ApiProduces('text/plain; version=0.0.4; charset=utf-8')`).
  2. Crear el contrato OpenAPI actualizado en `specs/022-secure-metrics-endpoints/contracts/openapi-metrics-security.yaml`.
  3. Actualizar `postman/collection.json` (carpeta `8. Observabilidad`):
     - Agregar header `Authorization: Bearer {{admin_token}}` al request existente `GET Métricas Prometheus (/metrics)` conservando sus validaciones `200`, `Content-Type` y métricas de runtime/dominio.
     - Agregar request `GET Métricas Prometheus sin token (-> 401)` con script `pm.test(...)` validando status `401`, envoltorio de error estándar (`codigoEstado`, `mensaje`, `marcaDeTiempo`) y ausencia de métricas en el cuerpo.
     - Agregar request `GET Métricas Prometheus sin rol ADMIN (-> 403)` con `Authorization: Bearer {{trader1_token}}` y script `pm.test(...)` validando status `403`, envoltorio de error estándar y ausencia de métricas en el cuerpo.
  4. Verificar la paridad automática mediante `backend/test/integration/marketplace/postman-swagger-parity.spec.ts` (sin modificarlo) y la nueva suite de seguridad/contrato.
- **Rationale**: Cumple FR-011, SC-006 y DoD #3 de la Constitución. `postman-swagger-parity.spec.ts` valida automáticamente que todo request de `postman/collection.json` mapee a una ruta existente en Swagger y contenga scripts `pm.test(...)`.
- **Alternatives considered**:
  - Actualizar solo Swagger y no Postman: descartado por violar FR-011 y DoD #3.

---

### 8. Dependencia Conocida en Frontend (Fuera de Alcance)

- **Decision**: Mantener `frontend/src/api/observabilityApi.ts` fuera del alcance de modificación de esta feature, documentando explícitamente la dependencia de coordinación en el plan y quickstart.
- **Rationale**: `spec.md` (sección *Assumptions*) delimita el alcance al backend y los contratos de API (OpenAPI y Postman). El frontend actualmente consulta `GET /metrics` sin header `Authorization` en `frontend/src/api/observabilityApi.ts:59`, por lo que requerirá una actualización coordinada posterior para enviar el token Bearer del administrador autenticado.
