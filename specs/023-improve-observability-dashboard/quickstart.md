# Quickstart & Validation Guide: Mejoras del Panel de Observabilidad

**Feature Branch**: `023-improve-observability-dashboard` | **Date**: 2026-12-01

Guía de verificación ejecutable de punta a punta para validar los cuatro requerimientos funcionales sin duplicar código de implementación. Referencias de diseño: [data-model.md](./data-model.md), [health-readiness-contract.yaml](./contracts/health-readiness-contract.yaml) y [observability-ui-contracts.md](./contracts/observability-ui-contracts.md).

---

## Prerrequisitos

- Node.js 20+ y npm instalados.
- Docker activo (requerido para Testcontainers de integración en backend y para levantar PostgreSQL + Redis en validación manual).
- Variables de entorno configuradas en `backend/.env` (incluyendo `ADMIN_CORREO`, `ADMIN_CONTRASENA`, `JWT_SECRET`, `DB_*`, `REDIS_*`, `FOOTBALL_DATA_API_KEY`).

---

## 1. Validación Automatizada — Backend

Ejecutar desde `/home/nikkoros/dev/dapps2026GrupoQ/backend`:

```bash
# 1. Reglas de arquitectura en 5 capas
npm run test:arch

# 2. Tests unitarios (HttpExceptionFilter + Terminus 503, FootballDataHealthIndicator TTL/singleflight, RedisHealthIndicator, AppMetricsService sin venta/primario)
npm run test:unit -- --coverage

# 3. Tests de integración con Testcontainers (incluyendo HealthController con HttpExceptionFilter global, métricas y paridad Postman-Swagger)
npm run test:integration -- test/integration/observability/
npm run test:integration -- test/integration/marketplace/postman-swagger-parity.spec.ts

# 4. Compilación de producción
npm run build
```

**Resultados esperados**:
- `test:arch` pasa con 0 violaciones.
- `HttpExceptionFilter` preserva `{ status: 'error', info, error, details }` en HTTP `503` de Terminus y mantiene `{ codigoEstado, mensaje, marcaDeTiempo }` en todos los demás errores HTTP.
- `FootballDataHealthIndicator` ejecuta 1 solo `fetch` dentro de la ventana TTL y ante llamadas concurrentes.
- `AppMetricsService.onModuleInit()` no emite `marketplace_orders_total{tipo="venta",mercado="primario",...}`.
- Cobertura de líneas y branches ≥ 80% en backend (y ≥ 80% en código nuevo).

---

## 2. Validación Automatizada — Frontend

Ejecutar desde `/home/nikkoros/dev/dapps2026GrupoQ/frontend`:

```bash
# 1. Tests unitarios (navegacion.ts, formato-observabilidad.ts, observabilityApi.ts)
npm run test:unit

# 2. Tests de integración (Navbar ruta activa única, ObservabilityView con AppLayout, MarketplaceMetricsCard sin <small> ni Venta (primario), useObservability sin solapamientos ni falsos DOWN)
npm run test:integration

# 3. Suite completa con reporte de cobertura
npm run test:coverage

# 4. Compilación TypeScript + bundle Vite
npm run build
```

**Resultados esperados**:
- Todas las pruebas pasan con cobertura ≥ 80% en líneas y branches en frontend (y ≥ 80% en código nuevo).
- `tsc -b && vite build` compila con 0 errores.

---

## 3. Validación End-to-End Manual (Escenarios de Aceptación)

### Arranque local

```bash
# Terminal 1 — Infraestructura y Backend
docker compose up -d postgres redis
cd backend && npm run start:dev

# Terminal 2 — Frontend
cd frontend && npm run dev
```

### Escenario A — Barra de Navegación y Ruta Activa Exclusiva (US2 / SC-001)
1. Iniciar sesión en el frontend con la cuenta `ADMIN`.
2. Navegar a `/admin/observability`.
3. Verificar:
   - La barra de navegación superior aparece visible desde la carga inicial con logo, marca (`Football Token Marketplace`), los 7 enlaces de administrador (`Inicio`, `Marketplace`, `Catálogo de Jugadores`, `Portfolio`, `Equipo de la Semana`, `Gobernanza`, `Observabilidad`) y el botón `Cerrar Sesión`.
   - **Únicamente** `Observabilidad` tiene el estilo activo y `aria-current="page"`; `Gobernanza` NO aparece resaltado.
   - Redimensionar la ventana a ancho móvil (`375px` - `768px`) y confirmar que navbar, encabezado, toolbar y tarjetas no se superponen ni se recortan.
   - Hacer clic en `Gobernanza` (o `Inicio`) y verificar en la pestaña Network que dejan de emitirse consultas periódicas a `/health/ready`, `/health/live` y `/metrics`.
   - Volver a `/admin/observability` y accionar `Cerrar Sesión`; confirmar redirección a `/login`.

### Escenario B — Estabilidad de Estados de Servicios y Degradación Aislada (US1 / SC-002, SC-003)
1. En `/admin/observability`, configurar el selector de refresco en `Cada 5s`.
2. Observar al menos 20 ciclos consecutivos (~100 segundos) y disparar varios clics seguidos en `Refrescar`:
   - Confirmar **0 parpadeos** en `PostgreSQL`, `Redis L1`, `Football-Data` y el badge global (`OK`).
3. Detener temporalmente solo Redis (`docker compose stop redis`) y esperar un ciclo:
   - Confirmar respuesta `503` en `GET /health/ready` con `details.database.status = "up"`, `details.redis.status = "down"` y `details.footballData.status = "up"`.
   - Confirmar en UI que **únicamente** `Redis L1` cambia a `DOWN` con su mensaje descriptivo, el estado global muestra `DEGRADADO`, y `PostgreSQL` y `Football-Data` permanecen estables en `UP`.
4. Reactivar Redis (`docker compose start redis`) y confirmar transición limpia y única de `Redis L1` a `UP` y estado global a `OK`.
5. Simular caída momentánea de red en DevTools (o bloquear `/api/health/ready` temporalmente):
   - Confirmar que aparece el aviso de error localizado en `HealthStatusCard` sin sobrescribir los estados válidos previos de los servicios con un falso fallo total.

### Escenario C — Gráfico de Órdenes sin "Venta (primario)" y Transacciones sin `<small>` (US3, US4 / SC-004, SC-005)
1. En la tarjeta **Métricas de Trading y Marketplace**:
   - Confirmar que el bloque **Transacciones** muestra únicamente la etiqueta `Transacciones` y el número total consolidado, sin texto ni `<small>` debajo.
   - Confirmar que el gráfico **Distribución de Órdenes Creadas** nunca muestra `Venta (primario)` y representa únicamente las categorías válidas (`Compra (primario)`, `Compra (secundario)`, `Venta (secundario)`), con una sola barra agregada por categoría.
2. Verificar `GET /metrics` (con token Bearer `ADMIN`) y confirmar que no existen series inicializadas de `marketplace_orders_total{tipo="venta",mercado="primario",...}`.

---

## 4. Verificación de Paridad OpenAPI (Swagger) y Postman (DoD #3)

1. Abrir `http://localhost:3000/api/docs` y verificar que `GET /health/ready` y `GET /health/live` documentan el esquema `HealthCheckResult` tanto para `200` como para `503`.
2. Validar la carpeta `Observabilidad` de `postman/collection.json` (`GET /health/ready` y `GET /health/live`) contra el backend en estado nominal (`200`) y con Redis detenido (`503`), confirmando que todos los `pm.test` pasan en ambos estados.
