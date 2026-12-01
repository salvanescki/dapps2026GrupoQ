# Implementation Plan: Mejoras del Panel de Observabilidad

**Branch**: `023-improve-observability-dashboard` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/023-improve-observability-dashboard/spec.md`

## Summary

Esta feature mejora el Panel de Observabilidad (`/admin/observability`) resolviendo cuatro requerimientos funcionales sin aplicar parches visuales superficiales:

1. **Estabilidad real de estados de servicios (US1 — P1)**: Ataca directamente las tres causas raíz diagnosticadas:
   - **Backend (`HttpExceptionFilter`)**: Preserva intacto el payload `HealthCheckResult` de `@nestjs/terminus` en respuestas HTTP `503` (en lugar de sobrescribirlo con `{ codigoEstado, mensaje, marcaDeTiempo }`), manteniendo el desglose individual por dependencia (`database`, `redis`, `footballData`) y la auditoría HTTP.
   - **Backend (`FootballDataHealthIndicator` & `RedisHealthIndicator`)**: Incorpora ventana de estabilización TTL efímera (default 30s para `up`, 10s para `down`, configurable por entorno) y deduplicación de consultas concurrentes (*singleflight*) en `FootballDataHealthIndicator` para proteger la cuota de 10 req/min de Football-Data.org; corrige la fuga de timers `setTimeout`, agrega *singleflight* y limpieza segura de sockets desconectados en `RedisHealthIndicator`.
   - **Frontend (`observabilityApi.ts` & `useObservability.ts`)**: Rechaza errores de transporte y payloads `503`/JSON sin estructura Terminus válida en lugar de fabricar un estado sintético all-`down`, permitiendo que `useObservability` preserve el último estado conocido válido y muestre el error localizado en `HealthStatusCard`; incorpora prevención de solapamiento de ciclos automáticos (`enCursoRef`) y secuenciación monótona (`solicitudIdRef`) para impedir condiciones de carrera.
2. **Barra de navegación integrada (US2 — P1)**: Envuelve `ObservabilityView` en `AppLayout` + `Navbar` usando `useAuth()` y `construirItemsNavegacion(usuario?.rol)` (idéntico a `AdminGovernanceView` y `HomeView`), importando `components.css` y `marketplace.css` para consistencia visual y responsiva; corrige el resaltado exclusivo de ruta activa en `Navbar.tsx` mediante `obtenerRutaActivaMasEspecifica()` en `navegacion.ts` para que `/admin/observability` marque únicamente "Observabilidad" y no "Gobernanza".
3. **Eliminación de "Venta Primario" del gráfico de distribución de órdenes (US3 — P2)**: Excluye `tipo="venta", mercado="primario"` en la pre-inicialización de `AppMetricsService` (`inicializarMetricasTrading()`), filtra defensivamente la combinación en `formato-observabilidad.ts` (`esCombinacionOrdenValida`), y agrega por `(tipo, mercado)` mediante `construirDatosGraficoOrdenes()` en `MarketplaceMetricsCard.tsx` (eliminando además barras duplicadas por etiqueta `estado` y manejando estado vacío de forma segura).
4. **Eliminación de contadores `<small>` bajo Transacciones (US4 — P2)**: Remueve el bloque `<small>` con `transaccionesDesglose` en `MarketplaceMetricsCard.tsx`, preservando intactos el contador principal consolidado, los demás indicadores y el procesamiento de telemetría.

## Technical Context

**Language/Version**: TypeScript 5.3.3 (Backend, Node.js 20+) y TypeScript ~5.6.0 (Frontend, React 18.3.1)

**Primary Dependencies**:
- **Backend**: NestJS 11.2.5, `@nestjs/terminus` 11.1.1, `@nestjs/swagger` 11.4.7, `prom-client` 15.1.3, `@willsoto/nestjs-prometheus` 7.0.0, `ioredis` 5.5.0, `typeorm` 0.3.20, `nestjs-pino` 4.6.1
- **Frontend**: React 18.3.1, `react-router-dom` 7.18.4, `recharts` 2.15.4, Vite 6.0.0

**Storage**: N/A para nuevas tablas (PostgreSQL 16 + Redis L1 preexistentes; sin cambios de esquema ni migraciones). Caché operativa efímera en memoria de instancia para memoización TTL de sonda externa en `FootballDataHealthIndicator`.

**Testing**:
- **Backend**: Jest 30.5.2 (`test:unit`, `test:integration` con `@testcontainers/postgresql` 10.7.1, `test:arch` con `dependency-cruiser` 16.10.4)
- **Frontend**: Vitest 4.1.11 (`test:unit`, `test:integration`, `test:e2e`, `test:coverage` con `@vitest/coverage-v8`), `@testing-library/react` 16.1.0, `jsdom` 25.0.1

**Target Platform**: Linux server (Docker + NestJS) y navegadores web modernos (escritorio ≥1024px y móvil 360px–768px)

**Project Type**: Full-stack web application (`backend/` NestJS API + `frontend/` React SPA)

**Performance Goals**:
- 0 peticiones redundantes a Football-Data.org dentro de la ventana de estabilización TTL (≤ 2 req/min por instancia vs. cuota externa de 10 req/min).
- 0 fugas de timers/handles en `RedisHealthIndicator` durante polling continuo de 5s/10s/30s.
- 0 superposiciones de ciclos de red ni renderizados parpadeantes en el frontend durante ≥ 20 ciclos consecutivos.

**Constraints**:
- Preservar intacta la autenticación JWT + RBAC `ADMIN` de `GET /metrics` (Feature `022-secure-metrics-endpoints`).
- Mantener cobertura ≥ 80% de líneas y branches por separado en backend y frontend (y ≥ 80% en todo código nuevo).
- **Principio IV (Inmutabilidad de Tests)**: No modificar ni eliminar tests preexistentes sin autorización explícita ("sí") del usuario.
- Mantener paridad verificable entre Swagger (`@ApiResponse`) y `postman/collection.json`.

**Scale/Scope**: 1 vista administrativa (`ObservabilityView`), 2 componentes compartidos/observabilidad (`Navbar`, `MarketplaceMetricsCard`), 2 módulos utilitarios/cliente (`navegacion.ts`, `formato-observabilidad.ts`, `observabilityApi.ts`), 1 hook (`useObservability.ts`), 1 filtro global (`HttpExceptionFilter`), 1 controlador de salud (`HealthController`), 2 indicadores Terminus (`FootballDataHealthIndicator`, `RedisHealthIndicator`), 1 servicio de métricas (`AppMetricsService`) y sincronización de `postman/collection.json`.

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated post-Phase 1 design.*

| Principio Constitucional | Evaluación Pre-Diseño | Evaluación Post-Diseño (Fase 1) | Estado |
| --- | --- | --- | --- |
| **I. Arquitectura en 5 Capas y Backend Stateless** | Cambios confinados a infraestructura/observabilidad (`common/filters`, `health/controllers`, `health/indicators`, `observability/services`) y capa Frontend (`views`, `components`, `hooks`, `api`, `utils`). Sin lógica de negocio en Controllers ni Services. | Verificado contra `.dependency-cruiser.cjs`. La memoización TTL + *singleflight* en `FootballDataHealthIndicator` es estrictamente estabilización operativa efímera de sonda externa (sin estado de sesión ni negocio, análoga al registro `prom-client` y pool de conexiones), manteniendo el backend completamente Stateless. | **PASS** |
| **II. Rich Domain Model y DDD** | No se agregan ni alteran entidades del dominio de negocio; la regla de exclusión de `venta` en mercado `primario` refleja fielmente la invariante ya existente en el dominio OMS. | Verificado: la exclusión se aplica consistentemente en inicialización de telemetría y proyección frontend sin introducir modelos anémicos. | **PASS** |
| **III. Estrategia de Testing Rigurosa y Testcontainers** | Se planifican tests unitarios aislados (backend y frontend) y tests de integración (HealthController con `HttpExceptionFilter` global, paridad Postman-Swagger con Testcontainers, componentes y hook frontend) cubriendo happy paths y edge cases. | Verificado en [quickstart.md](./quickstart.md): separación estricta entre unitarios puros (backend/frontend) e integración con Testcontainers/dobles controlados. | **PASS** |
| **IV. Política Estricta de Inmutabilidad de Tests (NON-NEGOTIABLE)** | Se identificaron exactamente **2 archivos de tests preexistentes** afectados por los requisitos de la feature: (1) `frontend/tests/integration/components/MarketplaceMetricsCard.test.tsx` (línea 72 afirma el `<small>` eliminado por FR-013); (2) `frontend/tests/integration/ObservabilityView.test.tsx` (líneas 80 y 117 renderizan `<ObservabilityView />` sin `<MemoryRouter>` ni `AuthProvider`, incompatibles con el `Navbar` + `useAuth` de FR-001/FR-002). | **GATE DE IMPLEMENTACIÓN**: El plan NO modifica ningún test existente por sí solo; en la fase de tareas e implementación se debe **solicitar y recibir un "sí" explícito del usuario** antes de tocar esos 2 archivos. Todos los demás tests preexistentes (backend y frontend) permanecen 100% intactos y retrocompatibles. Toda cobertura nueva se agrega en archivos de test nuevos dedicados. | **PASS CON CONDICIÓN EXPLÍCITA (Aprobación previa para 2 tests)** |
| **V. Convenciones de Idioma y Terminología Técnica** | Especificaciones, comentarios, mensajes al usuario y nombres de dominio en español sin acentos/ñ en identificadores (`esCombinacionOrdenValida`, `construirDatosGraficoOrdenes`, `obtenerRutaActivaMasEspecifica`, `solicitudIdRef`); términos técnicos en inglés (`Controller`, `Service`, `HealthCheckResult`, `TTL`, `Stateless`). | Verificado en todos los contratos y nombres propuestos en `data-model.md` y `contracts/`. | **PASS** |
| **VI. Calidad de Testing: Test Coverage Mínimo (≥ 80% líneas/branches)** | Todo código nuevo tendrá tests unitarios e integración dedicados que cubran ramas normales, degradación parcial, fallo total, transporte fallido, payloads malformados y estados vacíos. | Verificado: no se agrega código muerto ni branches inalcanzables; `npm run test:unit -- --coverage` (backend) y `npm run test:coverage` (frontend) validarán ≥ 80% independiente por stack. | **PASS** |
| **DoD #3 — OpenAPI (Swagger) & Postman** | `HealthController` debe documentar el esquema `HealthCheckResult` en HTTP 200 y 503; `postman/collection.json` ya tiene requests para `/health/ready` y `/health/live` y se validará/enriquecerá su aserción para el branch `503`. | Verificado contra [contracts/health-readiness-contract.yaml](./contracts/health-readiness-contract.yaml) y `postman-swagger-parity.spec.ts`. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/023-improve-observability-dashboard/
├── plan.md                                 # Este archivo (output de /speckit-plan)
├── research.md                             # Phase 0: diagnóstico de causas raíz, decisiones y auditoría de tests
├── data-model.md                           # Phase 1: modelos operativos, transiciones de estado y reglas
├── quickstart.md                           # Phase 1: guía ejecutable de validación backend, frontend y manual
├── contracts/
│   ├── health-readiness-contract.yaml      # Phase 1: contrato OpenAPI 3.0 de /health/ready y /health/live (200 & 503)
│   └── observability-ui-contracts.md       # Phase 1: contratos de Navbar, API client, hook y MarketplaceMetricsCard
└── tasks.md                                # Phase 2 (/speckit-tasks — NO creado por /speckit-plan)
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── common/
│   │   └── filters/
│   │       └── http-exception.filter.ts                       # [MODIFICAR] Preservar HealthCheckResult en 503 Terminus + auditoría
│   ├── health/
│   │   ├── health.controller.ts                               # [MODIFICAR] Documentar esquema HealthCheckResult en @ApiResponse 200/503
│   │   └── indicators/
│   │       ├── football-data-health.indicator.ts              # [MODIFICAR] Caché TTL efímera (up/down) + singleflight deduplication
│   │       └── redis-health.indicator.ts                      # [MODIFICAR] clearTimeout en finally + singleflight + reset de socket interno
│   └── observability/
│       └── services/
│           └── app-metrics.service.ts                         # [MODIFICAR] Omitir combinación venta/primario en inicializarMetricasTrading()
└── test/
    ├── unit/
    │   ├── filters/
    │   │   └── terminus-health-exception-filter.spec.ts       # [NUEVO] Preserva payload 503 Terminus y no altera otros HTTP errors
    │   └── observability/
    │       ├── health-indicators-stability.spec.ts            # [NUEVO] TTL cache, singleflight, recuperación real y no-leak de timers
    │       └── app-metrics-orders-domain.spec.ts              # [NUEVO] Ausencia de venta/primario al inicializar marketplace_orders_total
    └── integration/
        └── observability/
            └── health-probes-with-filter.integration.spec.ts  # [NUEVO] /health/ready y /health/live con HttpExceptionFilter global en 200 y 503

frontend/
├── src/
│   ├── api/
│   │   └── observabilityApi.ts                                # [MODIFICAR] Validar estructura Terminus; rechazar errores de transporte/payload incompleto
│   ├── components/
│   │   ├── admin/
│   │   │   └── observability/
│   │   │       └── MarketplaceMetricsCard.tsx                 # [MODIFICAR] Quitar <small> de Transacciones; usar construirDatosGraficoOrdenes()
│   │   └── layout/
│   │       └── Navbar.tsx                                     # [MODIFICAR] Usar obtenerRutaActivaMasEspecifica() para activo exclusivo
│   ├── hooks/
│   │   └── useObservability.ts                                # [MODIFICAR] enCursoRef (anti-solapamiento) + solicitudIdRef (orden monótono)
│   ├── utils/
│   │   ├── formato-observabilidad.ts                          # [MODIFICAR] esCombinacionOrdenValida() + filtro en construirMetricasMarketplace() + construirDatosGraficoOrdenes()
│   │   └── navegacion.ts                                      # [MODIFICAR] Exportar obtenerRutaActivaMasEspecifica() manteniendo esRutaActiva()
│   └── views/
│       └── ObservabilityView.tsx                              # [MODIFICAR] Integrar AppLayout + Navbar + useAuth() + estilos components.css y marketplace.css
└── tests/
    ├── unit/
    │   ├── api/
    │   │   └── observabilityApi-stability.test.ts             # [NUEVO] Rechazo en error de transporte/502/payload malformado sin fabricar DOWN
    │   └── utils/
    │       ├── navegacion-exclusiva.test.ts                   # [NUEVO] Coincidencia más específica para /admin vs /admin/observability
    │       └── formato-observabilidad-ordenes.test.ts         # [NUEVO] Exclusión venta/primario y agregación por (tipo, mercado)
    └── integration/
        ├── ObservabilityNavbar.test.tsx                       # [NUEVO] Navbar con 7 enlaces, activo único Observabilidad, navegación, logout y limpieza de polling
        ├── components/
        │   └── MarketplaceMetricsCard-clean.test.tsx          # [NUEVO] Sin <small> bajo Transacciones, sin Venta (primario) y estado vacío seguro
        ├── hooks/
        │   └── useObservability-stability.test.ts             # [NUEVO] Anti-solapamiento, orden monótono, preservación de estado previo ante fallo de transporte y 20 ciclos estables
        ├── ObservabilityView.test.tsx                         # [CONDICIONAL — Principio IV] Solo si el usuario aprueba explícitamente agregar wrapper MemoryRouter + mock useAuth
        └── components/
            └── MarketplaceMetricsCard.test.tsx                # [CONDICIONAL — Principio IV] Solo si el usuario aprueba explícitamente actualizar aserción línea 72 (/primario: 10/i)

postman/
└── collection.json                                            # [MODIFICAR] Reforzar pm.test de /health/ready y /health/live para validar branch 503 preservando details
```

**Structure Decision**: Se adopta la estructura monorepo existente `backend/` (NestJS en 5 capas) + `frontend/` (React + Vite) + `postman/collection.json`, ubicando todas las pruebas nuevas en archivos dedicados para cumplir con el Principio IV y mantener intacta la organización de suites (`unit` e `integration`).

## Architectural Design & Key Decisions

### 1. Preservación del Contrato Terminus 503 y Estabilización de Sondas (Backend)

1. **`HttpExceptionFilter` (`backend/src/common/filters/http-exception.filter.ts`)**:
   - Agregar helper privado `esRespuestaHealthTerminus(status: number, body: unknown): body is Record<string, unknown>` que valida `status === HttpStatus.SERVICE_UNAVAILABLE`, `body !== null && typeof body === 'object'`, `typeof body.status === 'string'` y `body.details !== null && typeof body.details === 'object'`.
   - Cuando coincide, poblar `response.locals.auditError` con resumen sanitizado del fallo de salud y responder `response.status(status).json(body)` sin alterar las claves `status`, `info`, `error`, `details`.
2. **`FootballDataHealthIndicator` (`backend/src/health/indicators/football-data-health.indicator.ts`)**:
   - Agregar opciones de TTL configurables (env `HEALTH_FOOTBALL_DATA_CACHE_TTL_MS` default `30000`, `HEALTH_FOOTBALL_DATA_ERROR_TTL_MS` default `10000`) y parámetros opcionales al final del constructor (preservando `new FootballDataHealthIndicator(customBaseUrl)`).
   - En `isHealthy(key = 'footballData')`:
     - Si existe caché vigente para `key` (`Date.now() < cache.expiraEnMs`), retornar inmediatamente `cache.resultado` (si `exitoso`) o lanzar `HealthCheckError('Fallo en health check de Football-Data', cache.resultado)`.
     - Si ya existe una verificación `consultaEnVuelo`, esperar esa misma promesa (deduplicación *singleflight*) y retornar/relanzar su resultado.
     - Ejecutar `fetch` con `AbortController` y limpiar siempre el `timeoutId` en `finally`; persistir el resultado en la caché efímera con el TTL correspondiente (`30s` si `up`, `10s` si `down`).
3. **`RedisHealthIndicator` (`backend/src/health/indicators/redis-health.indicator.ts`)**:
   - Extraer timer de timeout a una variable y ejecutar siempre `clearTimeout(timeoutId)` en `finally` para eliminar la fuga de handles.
   - Deduplicar pings concurrentes con `pingEnVuelo`.
   - Si ocurre timeout o error en un cliente interno (no inyectado), invocar desconexión limpia (`this.client.disconnect()`) para que la próxima verificación cree un cliente nuevo sin sockets colgantes.
4. **`HealthController` (`backend/src/health/health.controller.ts`) & `postman/collection.json`**:
   - Declarar esquemas explícitos en `@ApiResponse({ status: 200 })` y `@ApiResponse({ status: 503 })` acordes a [contracts/health-readiness-contract.yaml](./contracts/health-readiness-contract.yaml).
   - En `postman/collection.json`, mantener los requests existentes y complementar el script `pm.test` de `/health/ready` y `/health/live` para verificar que ante `503` el payload sigue conteniendo `status === "error"` y el detalle por dependencia.

### 2. Sincronización Determinista sin Sobrescritura Sintética (Frontend)

1. **`ObservabilityApiClient` (`frontend/src/api/observabilityApi.ts`)**:
   - Crear validación pura `esPayloadTerminusValido(data: unknown): boolean` que verifica que `data` sea objeto no nulo y que la fusión de `details`, `info` y `error` contenga al menos una clave.
   - En `obtenerHealthReady` y `obtenerHealthLive`:
     - Para `status === 200 || status === 503`: si `!esPayloadTerminusValido(data)`, lanzar `Error('Respuesta incompleta o malformada de la sonda de salud')`.
     - Para otros códigos HTTP o errores de red: lanzar `Error` descriptivo (manteniendo `AbortError` intacto). **Eliminar** el bloque `catch` que devolvía objetos falsos con todas las dependencias en `down` o memoria en `0`.
2. **`useObservability` (`frontend/src/hooks/useObservability.ts`)**:
   - Añadir `solicitudIdRef = useRef(0)` y `enCursoRef = useRef(false)`.
   - Firma interna `sincronizar(esInicial = false, esManual = false)`:
     - Si `!esInicial && !esManual && enCursoRef.current`, retornar sin abortar ni disparar una petición superpuesta.
     - Incrementar `const solicitudId = ++solicitudIdRef.current`, marcar `enCursoRef.current = true`, abortar controlador previo si existiera y crear uno nuevo.
     - Al resolver `Promise.allSettled`, verificar `if (signal.aborted || solicitudId !== solicitudIdRef.current) return;` antes de mutar el estado, y resetear `enCursoRef.current = false` en `finally` (solo si sigue siendo la solicitud activa).
     - Mantener `readiness: ready.valor ?? prev.readiness` y `errorReadiness: ready.error`, logrando que un fallo de transporte muestre `card-error-banner` en `HealthStatusCard` sin sobrescribir estados saludables previos.

### 3. Navegación Integrada y Activo Exclusivo (Frontend)

1. **`navegacion.ts` & `Navbar.tsx`**:
   - Exportar `obtenerRutaActivaMasEspecifica(pathname: string, items: NavItem[]): string | null` que devuelve el `item.to` de mayor longitud entre los que cumplen `esRutaActiva(pathname, item.to)`.
   - Actualizar `Navbar.tsx` para usar `obtenerRutaActivaMasEspecifica(location.pathname, items)` al calcular `activa` (`aria-current="page"` y `.app-navbar-link-active`).
2. **`ObservabilityView.tsx`**:
   - Importar `../styles/components.css` y `../styles/marketplace.css` antes de `../styles/observability.css`.
   - Usar `useAuth()`, `useMemo(() => construirItemsNavegacion(usuario?.rol), [usuario?.rol])` y envolver la vista completa (incluyendo el estado `cargando`) dentro de `<AppLayout className="observability-page" navbarProps={navbarProps}>`.

### 4. Limpieza de Métricas y Tarjeta de Marketplace (Backend + Frontend)

1. **`AppMetricsService` (`backend/src/observability/services/app-metrics.service.ts`)**:
   - En `inicializarMetricasTrading()`, saltar `tipo === TipoOrdenMetrica.VENTA && mercado === MercadoMetrica.PRIMARIO`.
2. **`formato-observabilidad.ts` & `MarketplaceMetricsCard.tsx`**:
   - Exportar `esCombinacionOrdenValida(tipo: string, mercado: string): boolean` y aplicarla en `construirMetricasMarketplace()` al construir `ordenesDesglose` y `ordenesTotales`.
   - Exportar `construirDatosGraficoOrdenes(ordenesDesglose?: DesgloseOrdenes[]): DatoGraficoOrdenes[]` que filtra combinaciones inválidas y agrupa cantidades por `(tipo, mercado)`.
   - En `MarketplaceMetricsCard.tsx`:
     - Consumir `construirDatosGraficoOrdenes(marketplace?.ordenesDesglose)`.
     - Eliminar completamente el bloque `<small>...</small>` debajo del valor de `Transacciones`.

## Complexity Tracking

No existen violaciones a los principios arquitectónicos de la Constitución que requieran excepciones permanentes. La única condición de gobernanza operativa corresponde al **Principio IV** (autorización explícita del usuario antes de actualizar 2 archivos de tests frontend preexistentes durante la fase de implementación):

| Item de Gobernanza | Motivo | Estrategia Planificada |
| --- | --- | --- |
| Actualización de `MarketplaceMetricsCard.test.tsx` (línea 72) y `ObservabilityView.test.tsx` (líneas 80 y 117) | FR-013 elimina el `<small>` explícitamente asertado en la línea 72; FR-001/FR-002 integran `AppLayout`/`Navbar` + `useAuth()` en `ObservabilityView`, requiriendo contexto Router/Auth como el resto de las vistas autenticadas. | Registrar explícitamente en `tasks.md` un paso bloqueante de solicitud de permiso al usuario antes de tocar esos 2 archivos; no modificarlos hasta recibir un "sí" explícito. |
