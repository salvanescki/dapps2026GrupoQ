# Data Model & Security Flow: Protección de Endpoints de Métricas del Backend

**Feature**: `022-secure-metrics-endpoints` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

> **Nota de persistencia**: Esta feature **no introduce nuevas tablas, columnas ni migraciones de base de datos**. Reutiliza íntegramente el modelo de dominio existente (`Usuario`, `RolUsuario`), el repositorio `UsuarioRepository` (`USUARIO_REPOSITORY`), las credenciales JWT emitidas por `AuthService` y el registro de métricas Prometheus existente (`AppMetricsService` + `PrometheusController`).

---

## 1. Entidades Existentes Reutilizadas

### 1.1 `Usuario` (Dominio — `backend/src/domain/usuario.entity.ts`)

| Campo | Tipo | Reglas / Invariantes Relevantes para Autorización |
| --- | --- | --- |
| `id` | `string` (UUID) | Identificador persistido; corresponde al claim `sub` del JWT. |
| `correo` | `string` | Correo normalizado; corresponde al claim `email` del JWT. |
| `activo` | `boolean` | **Invariante de acceso**: debe ser `true` en el estado persistido al momento de la solicitud. Si es `false` (o el registro no existe), `RolesGuard` rechaza con `HTTP 401 Unauthorized` (`"Cuenta inexistente o inactiva."`). |
| `rol` | `RolUsuario` (`'USUARIO' \| 'ADMIN'`) | **Invariante de autorización**: debe ser `'ADMIN'` para acceder a `GET /metrics`. Cualquier otro valor (ej. `'USUARIO'`) es rechazado por `RolesGuard` con `HTTP 403 Forbidden` (`"No posee los permisos necesarios para realizar esta acción."`). |

---

### 1.2 `CredencialSesionJwt` (Token Bearer Stateless — `backend/src/auth/jwt.strategy.ts`)

| Atributo / Claim | Tipo | Validación |
| --- | --- | --- |
| Header HTTP | `Authorization: Bearer <token>` | Extraído por `ExtractJwt.fromAuthHeaderAsBearerToken()`. Ausencia, esquema distinto (`Basic`, etc.) o token malformado provoca `HTTP 401 Unauthorized` con mensaje en español desde `JwtAuthGuard`. |
| Firma & Expiración | HS256 (`JWT_SECRET`), `ignoreExpiration: false` | Validados por `passport-jwt`. Firma inválida o token expirado provocan `HTTP 401 Unauthorized`. |
| `sub` | `string` | Obligatorio (`JwtStrategy.validate`). Si falta, lanza `UnauthorizedException('Token inválido.')`. |
| `email` | `string` | Mapeado al objeto intermedio `request.user = { id: payload.sub, email: payload.email }`. |

> **Consistencia en tiempo real**: El token JWT intencionalmente no transporta `rol` ni `activo` como fuente de verdad. `RolesGuard` siempre resuelve el estado vigente desde PostgreSQL mediante `USUARIO_REPOSITORY.buscarPorId(user.id)` y reemplaza `request.user` por la entidad `Usuario` actualizada.

---

### 1.3 `EndpointMetricas` (Superficie HTTP — `backend/src/observability/controllers/metrics.controller.ts`)

| Atributo | Valor | Regla |
| --- | --- | --- |
| Ruta | `GET /metrics` (incluye `/metrics/` y `/metrics?...` por enrutamiento Express) | Único endpoint de métricas expuesto por el backend (FR-001). |
| Control de Acceso | `@UseGuards(JwtAuthGuard, RolesGuard)` + `@Roles('ADMIN')` a nivel de clase | Evaluación stateless obligatoria previa al handler (FR-002, FR-003, FR-010). |
| Respuesta Autorizada (`200`) | `Content-Type: text/plain; version=0.0.4; charset=utf-8` | Payload Prometheus íntegro (métricas default de Node.js + métricas de dominio de `AppMetricsService`), sin cambios respecto al comportamiento previo (FR-007). |
| Respuesta Rechazada (`401` / `403`) | `Content-Type: application/json; charset=utf-8` | Envoltorio estándar de `HttpExceptionFilter`: `{ codigoEstado, mensaje, marcaDeTiempo }` en español y cero bytes de métricas (FR-004, FR-005, FR-006). |

---

### 1.4 `ErrorRespuestaHttp` (Contrato de Error Estándar — `backend/src/common/filters/http-exception.filter.ts`)

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `codigoEstado` | `number` (`401` \| `403`) | Código HTTP exacto del rechazo. |
| `mensaje` | `string` | Mensaje claro en español, sanitizado y sin exposición de credenciales, métricas ni stack traces. |
| `marcaDeTiempo` | `string` (ISO-8601 UTC) | Marca de tiempo de generación de la respuesta de error. |

---

## 2. Flujo de Decisión y Transiciones de Acceso en `GET /metrics`

```text
Solicitud HTTP GET /metrics (o /metrics/, /metrics?...)
        │
        ▼
[1] JwtAuthGuard (AuthGuard('jwt'))
        ├── Sin header Authorization / esquema != Bearer / JWT malformado / firma inválida / expirado
        │       └──► UnauthorizedException('No autenticado. Debe proporcionar un token Bearer válido.')
        │            └──► HttpExceptionFilter ─► HTTP 401 (JSON, 0 bytes de métricas)
        ├── Payload sin claim `sub` (JwtStrategy.validate)
        │       └──► UnauthorizedException('Token inválido.')
        │            └──► HttpExceptionFilter ─► HTTP 401 (JSON, 0 bytes de métricas)
        └── Token válido ─► request.user = { id: sub, email }
                │
                ▼
[2] RolesGuard (Reflector -> ROLES_KEY = ['ADMIN'])
        ├── Consulta persistida: usuarioRepository.buscarPorId(request.user.id)
        ├── Usuario inexistente o usuario.activo === false
        │       └──► UnauthorizedException('Cuenta inexistente o inactiva.')
        │            └──► HttpExceptionFilter ─► HTTP 401 (JSON, 0 bytes de métricas)
        ├── usuario.rol !== 'ADMIN' (ej. 'USUARIO' o degradado en tiempo real)
        │       └──► ForbiddenException('No posee los permisos necesarios para realizar esta acción.')
        │            └──► HttpExceptionFilter ─► HTTP 403 (JSON, 0 bytes de métricas)
        └── usuario.activo === true && usuario.rol === 'ADMIN'
                │  request.user = usuarioDb
                ▼
[3] MetricsController.index(response) -> super.index(response)
        └──► HTTP 200 OK
             Content-Type: text/plain; version=0.0.4; charset=utf-8
             Body: Métricas runtime Node.js + métricas personalizadas de dominio
```

---

## 3. Frontera con Endpoints Fuera de Alcance (Sin Cambios)

| Endpoint | Controlador | Autenticación | Motivo |
| --- | --- | --- | --- |
| `GET /health/ready` | `HealthController` | Pública (sin guards) | Sonda de preparación para balanceadores/orquestadores (FR-009). |
| `GET /health/live` | `HealthController` | Pública (sin guards) | Sonda de vivacidad para orquestadores (FR-009). |
