# Quickstart Validation Guide: Protección de Endpoints de Métricas del Backend

**Feature**: `022-secure-metrics-endpoints` | **Contract**: [openapi-metrics-security.yaml](./contracts/openapi-metrics-security.yaml) | **Data Model**: [data-model.md](./data-model.md)

Esta guía documenta cómo validar de punta a punta la protección de `GET /metrics`, la preservación del formato Prometheus para clientes `ADMIN`, el rechazo de accesos no autorizados (`401`/`403`), la no regresión de sondas de salud y la sincronización de contratos OpenAPI/Postman.

---

## Prerrequisitos

- Node.js 20+ y npm instalados.
- Docker activo (requerido para PostgreSQL Testcontainers en pruebas de integración y para ejecución local con `docker compose`).
- Dependencias instaladas en `backend/` (`npm install`).

---

## 1. Validación Automatizada (Suites del Backend)

Ejecutar desde `backend/`:

```bash
# 1. Validación de compilación TypeScript y arquitectura por capas (dependency-cruiser)
npm run build
npm run test:arch

# 2. Pruebas unitarias (incluye JwtAuthGuard y metadatos/delegación de MetricsController)
npm run test:unit

# 3. Pruebas de integración (requiere Docker/Testcontainers: seguridad de /metrics,
#    regresión de observabilidad, sondas /health/* y paridad Postman <-> Swagger)
npm run test:integration

# 4. Cobertura de código (verificar >= 80% líneas y branches sin regresión)
npm run test:cov
```

### Resultados Esperados

- `npm run build` y `npm run test:arch` finalizan con código `0` y sin violaciones ni ciclos de dependencias.
- `metrics-security.integration.spec.ts` verifica todos los escenarios de [data-model.md](./data-model.md) y [openapi-metrics-security.yaml](./contracts/openapi-metrics-security.yaml):
  - `401 Unauthorized` (en español, sin texto de métricas): sin header `Authorization`, esquema no-Bearer, JWT malformado/firma inválida/expirado, cuenta inexistente y cuenta `ADMIN` desactivada en tiempo real.
  - `403 Forbidden` (en español, sin texto de métricas): usuario activo con rol `USUARIO` y degradación en tiempo real de `ADMIN` a `USUARIO` con token vigente.
  - `200 OK`: usuario activo con rol `ADMIN`, encabezado `Content-Type` Prometheus (`text/plain; version=0.0.4`), métricas de runtime y dominio actualizadas tras operaciones reales, solicitudes concurrentes stateless y variantes `/metrics/`, `/metrics?foo=bar` y headers `Accept` alternativos.
  - No regresión: `GET /health/live` y `GET /health/ready` siguen respondiendo sin credenciales (nunca `401` ni `403`).
- Los 5 tests preexistentes de `backend/test/integration/observability/` actualizados con autenticación `ADMIN` pasan preservando todas sus aserciones de métricas.
- `postman-swagger-parity.spec.ts` pasa al 100%, confirmando que todos los requests de `postman/collection.json` mapean a rutas reales de Swagger y contienen aserciones `pm.test(...)`.

---

## 2. Validación Manual contra el Backend en Ejecución

Con PostgreSQL y Redis levantados (por ejemplo `docker compose up -d`) y el backend ejecutándose en `http://localhost:3000`:

### Escenario A: Rechazo sin credenciales (`HTTP 401`)

```bash
curl -i http://localhost:3000/metrics
```

- **Esperado**: `HTTP/1.1 401 Unauthorized`, `Content-Type: application/json`, cuerpo `{ "codigoEstado": 401, "mensaje": "No autenticado. Debe proporcionar un token Bearer válido.", "marcaDeTiempo": "..." }` y **cero** líneas de métricas Prometheus.

### Escenario B: Rechazo con usuario estándar `USUARIO` (`HTTP 403`)

1. Obtener token mediante `POST /auth/register` o `POST /auth/login` con un usuario `USUARIO` (`USER_TOKEN`).
2. Consultar:

```bash
curl -i -H "Authorization: Bearer $USER_TOKEN" http://localhost:3000/metrics
```

- **Esperado**: `HTTP/1.1 403 Forbidden`, `Content-Type: application/json`, `mensaje` indicando permisos insuficientes en español y **cero** líneas de métricas Prometheus.

### Escenario C: Acceso autorizado como `ADMIN` (`HTTP 200`)

1. Obtener token mediante `POST /auth/login` con la cuenta administradora (`ADMIN_TOKEN`).
2. Consultar:

```bash
curl -i -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:3000/metrics
```

- **Esperado**: `HTTP/1.1 200 OK`, `Content-Type: text/plain; version=0.0.4; charset=utf-8`, métricas de runtime (`process_cpu...`) y métricas de negocio (`marketplace_orders_total`, `quotes_active_strategy`, `auth_attempts_total`, etc.).

### Escenario D: Variantes de ruta y sondas de salud

```bash
# Variantes de ruta deben seguir protegidas (401 sin token)
curl -i "http://localhost:3000/metrics?foo=bar"
curl -i "http://localhost:3000/metrics/"

# Sondas de salud siguen públicas (200 o 503 según estado de dependencias, nunca 401/403)
curl -i http://localhost:3000/health/live
curl -i http://localhost:3000/health/ready
```

---

## 3. Verificación de Swagger y Colección Postman

1. Abrir Swagger UI en `http://localhost:3000/api/docs` (o descargar `http://localhost:3000/api/docs-json`):
   - Verificar que `GET /metrics` bajo el tag `Observabilidad` exige esquema `bearer` y documenta respuestas `200`, `401` y `403`.
   - Verificar que `GET /health/ready` y `GET /health/live` no exigen autenticación.
2. Importar `postman/collection.json` y `postman/football_tokens.postman_environment.json` en Postman:
   - Ejecutar login de `ADMIN` y `trader1` desde la carpeta `1. Auth`.
   - Ejecutar los requests de `GET /metrics` en la carpeta `8. Observabilidad`: autorizado (`200`), sin token (`401`) y sin rol `ADMIN` (`403`), comprobando que todas las aserciones `pm.test(...)` pasen.

---

## Nota de Coordinación con Frontend

El cliente de observabilidad del frontend (`frontend/src/api/observabilityApi.ts`) queda fuera del alcance de esta feature backend (ver `spec.md`, sección *Assumptions*). Una vez desplegada esta protección, dicho cliente deberá adjuntar el encabezado `Authorization: Bearer <token>` de la sesión `ADMIN` en una tarea coordinada posterior.
