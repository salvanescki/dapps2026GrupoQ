# Quickstart & Validation Guide: Corrección del Pipeline de Ingestión y Scraping

**Feature**: `024-fix-data-ingestion-pipeline`  
**Date**: 2026-12-01  
**References**: [spec.md](./spec.md) | [data-model.md](./data-model.md) | [openapi-ingestion-observability.yaml](./contracts/openapi-ingestion-observability.yaml) | [frontend-observability-contracts.md](./contracts/frontend-observability-contracts.md)

---

## Prerrequisitos

- Node.js 20+ y npm
- Docker en ejecución (requerido para PostgreSQL/Redis locales y para los tests de integración con Testcontainers)
- Variables de entorno configuradas en `backend/.env` (PostgreSQL, `JWT_SECRET`, `REDIS_*`, opcional `FOOTBALL_DATA_API_KEY`)

---

## 1. Preparación Local y Migraciones

```bash
# Levantar dependencias base (PostgreSQL 16 + Redis 7)
docker compose up -d postgres redis

# Instalar dependencias y compilar backend (ejecuta migraciones automáticamente al arrancar con migrationsRun: true)
cd backend && npm ci && npm run build

# Compilar frontend
cd ../frontend && npm ci && npm run build
```

**Resultado esperado**:
- La migración `1731000000000-enhance-scraping-executions-observability.ts` se aplica limpiamente sin pérdida de filas previas en `ejecuciones_scraping`.
- Tanto `backend` como `frontend` compilan sin errores de TypeScript ni bundler.

---

## 2. Verificación Automatizada por Capas

### 2.1 Arquitectura de 5 Capas (`dependency-cruiser`)

```bash
cd backend && npm run test:arch
```

**Resultado esperado**: `0 violations` (dominio puro, sin ciclos entre `ObservabilityModule` y `ScrapingModule`, sin acceso directo de controllers/services a `data-access`).

### 2.2 Backend — Tests Unitarios y de Integración (Testcontainers)

```bash
cd backend
npm run test:unit
npm run test:integration -- --runInBand --testTimeout=90000
npm run test:cov -- --runInBand --testTimeout=90000
```

**Escenarios validados**:
1. **Dominio (`EjecucionScraping` + `EvaluadorSaludIngestion`)**: estados `parcial` y `recuperada_atasco`, latido/expiración, `clasificarYCerrar`, salud semanal `al_dia`/`degradado`/`fallido`/`vencido`/`sin_ejecuciones`, compatibilidad con registros legados sin `resumen_ligas`.
2. **Detección de fallos y aislamiento (`ScrapingService`)**:
   - 4 ligas válidas + 1 rechazada por cobertura -> `estado = 'parcial'`, 4 ligas publicadas, 1 liga preservada intacta con incidente y motivo.
   - 0 ligas aprobadas -> `estado = 'fallido'`, `bootstrapScraper(false)` retorna código `1`.
   - Liga con asociación `< 85%` -> publicación bloqueada, datos previos intactos, incidente registrado.
   - Cobertura global `< 2000` -> `estado = 'parcial'` con incidente `GLOBAL`.
   - Excepción en liga 2 de 5 -> aislada a liga 2; ligas 1, 3, 4 y 5 completan normalmente.
   - Fallo total de sincronización previa (`SincronizacionJugadoresService`) -> lanza error explícito (`bootstrapSyncPlayers(false)` retorna `1`).
3. **Concurrencia, recuperación segura e idempotencia (PostgreSQL real vía Testcontainers)**:
   - Dos disparos concurrentes -> segundo rechazado con `409 ConflictException`, 0 registros duplicados.
   - Reinicio (`onModuleInit`) mientras existe advisory lock activo o latido vigente -> ejecución activa **no** se marca fallida.
   - Ejecución huérfana sin lock y con latido expirado -> recuperada como `'recuperada_atasco'`.
   - Doble ejecución consecutiva con los mismos datos -> `0` filas duplicadas en `estadisticas_jugadores`.
4. **Sincronización de observabilidad tras proceso efímero y reinicio**:
   - Inserción persistida en `ejecuciones_scraping` (simulando corrida dominical en proceso externo) -> `GET /observability/ingestion` y `GET /metrics` (con token `ADMIN`) reflejan la corrida sin reiniciar el servidor y la conservan tras recrear el contexto NestJS.
   - Solicitudes sin token (`401`) y con rol `USUARIO` (`403`) rechazadas en ambos endpoints.
5. **Paridad Postman <-> Swagger**:
   - `postman-swagger-parity.spec.ts` pasa al 100% validando `GET /observability/ingestion` y scripts `pm.test(...)`.
6. **Cobertura**: `>= 80%` en líneas y ramas sobre el código nuevo incorporado (Constitución VI).

### 2.3 Frontend — Tests Unitarios e Integración (Vitest + Testing Library)

```bash
cd frontend
npm run test:unit
npm run test:integration
npm run test:coverage
```

**Escenarios validados**:
1. `observabilityApi.ts`: envía `Authorization: Bearer <token>` a `/metrics` y `/observability/ingestion` cuando hay sesión activa; mantiene `{ Accept: 'text/plain' }` cuando se invoca sin token; muestra errores localizados en `401`/`403`.
2. `useObservability.ts`: obtiene token desde `AuthContext` de forma segura (sin romper tests sin `AuthProvider`), fusiona telemetría persistida de `/observability/ingestion` con `/metrics` y preserva el resto de tarjetas del panel.
3. `ScrapingMetricsCard.tsx`: visualiza contadores (incluyendo `parciales`), badge/alerta de salud semanal (`al_dia`, `degradado`, `fallido`, `vencido`), última ejecución con disparador `"Programado"`/`"Manual"`, y desglose por liga con estado y motivo de rechazo/fallo.
4. Cobertura `>= 80%` en líneas y ramas sobre código nuevo/modificado.

---

## 3. Validación End-to-End Manual (Escenario del Problema Reportado)

1. Iniciar el backend (`cd backend && npm run start:dev`) y el frontend (`cd frontend && npm run dev`).
2. En una terminal separada (simulando el proceso efímero de GitHub Actions), ejecutar una corrida independiente/programada:
   ```bash
   cd backend && SCRAPING_TRIGGER=programado npm run scraper:run
   ```
3. Iniciar sesión como usuario con rol `ADMIN` en el frontend y navegar a `/admin/observability`.
4. Verificar en la tarjeta **Pipeline de Ingestión y Scraping**:
   - No aparece error `401` ni tarjetas vacías (las solicitudes a `/metrics` y `/observability/ingestion` incluyen `Authorization: Bearer ...`).
   - Se reflejan automáticamente los contadores acumulados, el origen `"Programado"`, fecha/hora de última corrida, estado de salud semanal y desglose por liga (estado, duración, tasa de asociación, incidentes y motivo si alguna liga fue rechazada).
5. Reiniciar el proceso del backend y recargar `/admin/observability`:
   - Verificar que los contadores, la última ejecución y el desglose por liga permanecen intactos tras el reinicio.
6. Verificar las demás tarjetas del panel (Salud e Infraestructura, Marketplace y Trading, Cotizaciones, Integraciones/Caché/Seguridad) y el acceso denegado para usuarios sin rol `ADMIN`.
