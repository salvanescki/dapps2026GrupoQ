# Tasks: Mejoras del Panel de Observabilidad

**Input**: Documentos de diseño en `/specs/023-improve-observability-dashboard/`
**Prerequisites**: `plan.md` (requerido), `spec.md` (requerido), `research.md`, `data-model.md`, `contracts/health-readiness-contract.yaml`, `contracts/observability-ui-contracts.md`, `quickstart.md`

**Tests**: INCLUIDOS Y OBLIGATORIOS conforme a los Principios III y VI y el DoD #1 de la Constitución del proyecto (cobertura mínima independiente ≥ 80% en líneas y branches en `backend/` y `frontend/`, tests unitarios e integración con Testcontainers/dobles controlados). En cumplimiento estricto del **Principio IV (Política Estricta de Inmutabilidad de Tests)**, toda nueva cobertura se crea en archivos de test dedicados y los 2 únicos tests preexistentes impactados (`ObservabilityView.test.tsx` y `MarketplaceMetricsCard.test.tsx`) están protegidos por un gate obligatorio de autorización explícita (`T003`).

**Organization**: Las tareas están organizadas por historia de usuario (en orden de prioridad P1 → P2) para permitir implementación y verificación independiente de cada incremento.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Puede ejecutarse en paralelo (archivos distintos, sin dependencias sobre tareas incompletas)
- **[Story]**: Historia de usuario a la que pertenece la tarea (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- Todas las tareas incluyen rutas exactas de archivo y restricciones/invariantes de `data-model.md` y `contracts/`.

## Path Conventions

- **Backend (NestJS)**: `backend/src/`, `backend/test/unit/`, `backend/test/integration/`
- **Frontend (React + Vite)**: `frontend/src/`, `frontend/tests/unit/`, `frontend/tests/integration/`
- **Colección API**: `postman/collection.json`
- **Contratos y validación**: `specs/023-improve-observability-dashboard/`

---

## Phase 1: Setup (Configuración y Verificación Base)

**Purpose**: Documentar variables operativas opcionales y confirmar que la línea base de arquitectura y tests existentes parte en verde antes de introducir cambios.

- [ ] T001 Documentar las variables de entorno opcionales de estabilización de la sonda externa (`HEALTH_FOOTBALL_DATA_CACHE_TTL_MS=30000` para resultado saludable y `HEALTH_FOOTBALL_DATA_ERROR_TTL_MS=10000` para fallo, comentadas con sus valores por defecto) en `backend/.env.example`
- [ ] T002 [P] Verificar línea base preexistente sin modificar código ejecutando `npm run test:arch` y `npm run test:unit` en `backend/` (`backend/test/`) y `npm run test:unit` y `npm run test:integration` en `frontend/` (`frontend/tests/`)

---

## Phase 2: Foundational (Prerrequisitos de Gobernanza)

**Purpose**: Gate constitucional previo obligatorio antes de tocar cualquier archivo de prueba preexistente impactado por los requisitos funcionales.

**⚠️ CRITICAL**: Ninguna tarea condicional marcada `[CONDICIONAL — Principio IV]` puede ejecutarse hasta completar este gate con confirmación expresa del usuario.

- [ ] T003 **GATE OBLIGATORIO (Constitución — Principio IV)**: Solicitar y registrar autorización explícita ("sí") del usuario para modificar los 2 únicos tests preexistentes impactados por los requisitos funcionales: (1) `frontend/tests/integration/ObservabilityView.test.tsx` (líneas 80 y 117 requieren `<MemoryRouter>` + mock de `useAuth` por integración de `Navbar` en FR-001/FR-002) y (2) `frontend/tests/integration/components/MarketplaceMetricsCard.test.tsx` (línea 72 afirma el `<small>` eliminado por FR-013); garantizar que ningún otro test preexistente en `backend/test/` ni `frontend/tests/` sea alterado

**Checkpoint**: Línea base verificada y política de pruebas preexistentes resuelta; las historias de usuario pueden implementarse en paralelo o por prioridad.

---

## Phase 3: User Story 1 - Estabilidad y Consistencia Real en los Estados de Servicios (Priority: P1) 🎯 MVP

**Goal**: Eliminar de raíz los parpadeos y cambios inconsistentes de estado en las dependencias críticas (`PostgreSQL`, `Redis L1`, `Football-Data`) y en el estado global de salud atacando las tres causas raíz: preservación del payload Terminus `503` en `HttpExceptionFilter`, estabilización TTL + *singleflight* en `FootballDataHealthIndicator` y limpieza de timers/sockets en `RedisHealthIndicator`, y validación estricta de payloads + control de concurrencia sin sobrescritura sintética en `observabilityApi.ts` y `useObservability.ts`.

**Independent Test**: Observar el panel durante ≥20 ciclos consecutivos de actualización automática (5s, 10s y 30s) y refrescos manuales consecutivos bajo cuatro escenarios: todas las dependencias UP, fallo aislado de una sola dependencia (HTTP `503` con solo la dependencia afectada en `down` y las sanas en `up`), caída simultánea total y fallo temporal de red/payload malformado; comprobar 0 parpadeos falsos y estados aislados exactos.

### Tests for User Story 1 ⚠️

> **NOTE: Escribir estos tests PRIMERO y verificar que FALLEN antes de implementar**

- [ ] T004 [P] [US1] Crear pruebas unitarias de `HttpExceptionFilter` verificando preservación intacta de `{ status, info, error, details }` en HTTP `503` Terminus, registro sanitizado de `response.locals.auditError`, y preservación del envoltorio estándar `{ codigoEstado, mensaje, marcaDeTiempo }` para errores HTTP `400`, `401`, `403`, `404`, `500` y `503` sin estructura Terminus en `backend/test/unit/filters/terminus-health-exception-filter.spec.ts`
- [ ] T005 [P] [US1] Crear pruebas unitarias de estabilidad para `FootballDataHealthIndicator` (caché TTL de `30000` ms para `up` y `10000` ms para `down`, HTTP `429` tratado como conectividad `< 500`, deduplicación *singleflight* ante llamadas concurrentes, expiración y recuperación real) y `RedisHealthIndicator` (`clearTimeout` siempre en `finally`, *singleflight* de `ping`, desconexión limpia de cliente interno tras timeout/error) en `backend/test/unit/observability/health-indicators-stability.spec.ts`
- [ ] T006 [P] [US1] Crear pruebas de integración HTTP de `GET /health/ready` y `GET /health/live` con `HttpExceptionFilter` global registrado cubriendo `200 OK`, `503` por fallo aislado de Redis preservando `database: up` y `footballData: up`, `503` por fallo total con las 3 dependencias en `down` y sus mensajes, y `503` en liveness preservando `memory_heap` y `memory_rss` en `backend/test/integration/observability/health-probes-with-filter.integration.spec.ts`
- [ ] T007 [P] [US1] Crear pruebas unitarias de estabilidad del cliente HTTP verificando que `obtenerHealthReady` y `obtenerHealthLive` aceptan `200`/`503` con estructura Terminus válida (`details`, `info` o `error` con al menos 1 clave) y rechazan con `Error` en español (sin fabricar objetos `down` ni ceros sintéticos) ante fallos de red, HTTP `500`/`502`, JSON malformado o payload vacío, relanzando `AbortError` intacto en `frontend/tests/unit/api/observabilityApi-stability.test.ts`
- [ ] T008 [P] [US1] Crear pruebas de integración del hook `useObservability` cubriendo prevención de solapamiento de polling automático (`enCursoRef`), orden monótono con descartado de respuestas obsoletas (`solicitudIdRef`), preservación de `prev.readiness`/`prev.liveness` ante fallo de transporte exponiendo `errorReadiness`/`errorLiveness`, recuperación real sin rebotes y estabilidad durante 20 ciclos consecutivos en `frontend/tests/integration/hooks/useObservability-stability.test.ts`

### Implementation for User Story 1

- [ ] T009 [P] [US1] Actualizar `HttpExceptionFilter` en `backend/src/common/filters/http-exception.filter.ts` agregando el helper privado `esRespuestaHealthTerminus(status: number, body: unknown): body is Record<string, unknown>` (`status === HttpStatus.SERVICE_UNAVAILABLE`, `body !== null && typeof body === 'object'`, `typeof body.status === 'string'` y `body.details !== null && typeof body.details === 'object'`), registrando `response.locals.auditError` con resumen sanitizado del fallo y respondiendo `response.status(status).json(body)` sin modificar `status`, `info`, `error` ni `details`
- [ ] T010 [P] [US1] Implementar estabilización TTL efímera (`ResultadoCacheSondaExterna`: `exitoso`, `resultado`, `expiraEnMs`) y deduplicación *singleflight* (`consultaEnVuelo`, limpiada en `finally`) en `backend/src/health/indicators/football-data-health.indicator.ts`: leer `HEALTH_FOOTBALL_DATA_CACHE_TTL_MS` (default `30000` ms para `exitoso === true`) y `HEALTH_FOOTBALL_DATA_ERROR_TTL_MS` (default `10000` ms para `exitoso === false`), agregar parámetros opcionales al final del constructor preservando `new FootballDataHealthIndicator(customBaseUrl)`, ejecutar `clearTimeout(timeoutId)` en `finally`, tratar HTTP `< 500` (incluido `429`) como alcanzable y preservar la forma canónica `{ [key]: { status: 'up', httpStatus } }` / `{ [key]: { status: 'down', message } }`
- [ ] T011 [P] [US1] Corregir fugas y concurrencia en `backend/src/health/indicators/redis-health.indicator.ts`: extraer `timeoutId` y ejecutar siempre `clearTimeout(timeoutId)` en `finally`, coalescer pings concurrentes con `pingEnVuelo` limpiado en `finally`, y ante timeout o error en un cliente interno (`!this.isInjectedClient`) invocar `this.client.disconnect()` para evitar sockets colgantes
- [ ] T012 [P] [US1] Documentar explícitamente en `@ApiResponse({ status: 200 })` y `@ApiResponse({ status: 503 })` de `checkReadiness` y `checkLiveness` en `backend/src/health/health.controller.ts` los esquemas OpenAPI `ReadinessHealthCheckResult` (`status`, `info`, `error`, `details.{database,redis,footballData}`) y `LivenessHealthCheckResult` (`status`, `info`, `error`, `details.{memory_heap,memory_rss}`) acordes a `specs/023-improve-observability-dashboard/contracts/health-readiness-contract.yaml`
- [ ] T013 [P] [US1] Enriquecer los scripts `pm.test` de `GET Sonda de Preparación (/health/ready)` y `GET Sonda de Vivacidad (/health/live)` en `postman/collection.json` para validar explícitamente el branch `pm.response.code === 503` comprobando `json.status === "error"`, preservación del objeto `details` completo por dependencia y al menos una dependencia con `status === "down"`
- [ ] T014 [P] [US1] Refactorizar `obtenerHealthReady` y `obtenerHealthLive` en `frontend/src/api/observabilityApi.ts`: exportar validador puro `esPayloadTerminusValido(data: unknown): boolean` (objeto no nulo donde la fusión de `details`, `info` y `error` contiene al menos una clave), lanzar `Error` descriptivo en español cuando `status` no es `200`/`503`, falla la red o el JSON es incompleto/malformado, relanzar `AbortError` intacto y eliminar los bloques `catch` que devolvían objetos sintéticos all-`down` o memoria en `0`
- [ ] T015 [US1] Implementar control de concurrencia determinista en `frontend/src/hooks/useObservability.ts` (depende de T014): añadir `solicitudIdRef = useRef(0)` y `enCursoRef = useRef(false)`, actualizar `sincronizar(esInicial = false, esManual = false)` para omitir ciclos automáticos si `enCursoRef.current === true`, incrementar `solicitudIdRef`, descartar escrituras si `signal.aborted || solicitudId !== solicitudIdRef.current`, limpiar `enCursoRef.current = false` en `finally` solo para la solicitud vigente, invocar `sincronizar(false, true)` desde `refrescar()` y el evento `online`, y preservar `prev.readiness`/`prev.liveness` ante fallos de transporte mostrando el error localizado en `errorReadiness`/`errorLiveness`

**Checkpoint**: User Story 1 completamente funcional y verificable de forma independiente (MVP de estabilidad de monitoreo).

---

## Phase 4: User Story 2 - Barra de Navegación Integrada en el Panel de Observabilidad (Priority: P1)

**Goal**: Integrar la barra de navegación principal (`AppLayout` + `Navbar`) en `ObservabilityView` siguiendo exactamente el sistema de diseño y convenciones de `AdminGovernanceView`, garantizando que en `/admin/observability` únicamente "Observabilidad" aparezca como ruta activa (`aria-current="page"` y `.app-navbar-link-active`) y que navegar o cerrar sesión detenga limpiamente el polling.

**Independent Test**: Ingresar a `/admin/observability` como `ADMIN` y verificar: barra visible desde la carga inicial con logo y marca enlazados a `/`, los 7 destinos administrativos (`Inicio`, `Marketplace`, `Catálogo de Jugadores`, `Portfolio`, `Equipo de la Semana`, `Gobernanza`, `Observabilidad`), resaltado exclusivo en `Observabilidad` (sin marcar `Gobernanza`), botón `Cerrar Sesión` operativo, layout responsivo sin superposiciones y cancelación limpia de polling al salir de la vista.

### Tests for User Story 2 ⚠️

> **NOTE: Escribir estos tests PRIMERO y verificar que FALLEN antes de implementar**

- [ ] T016 [P] [US2] Crear pruebas unitarias de coincidencia de ruta más específica en `frontend/tests/unit/utils/navegacion-exclusiva.test.ts` cubriendo `obtenerRutaActivaMasEspecifica(pathname, items)` para `/admin/observability` (`'/admin/observability'`, nunca `'/admin'`), `/admin` (`'/admin'`), `/team-of-the-week/2026/45` (`'/team-of-the-week'`), `/` (`'/'`), rutas sin coincidencia (`null`) y retrocompatibilidad intacta de `esRutaActiva()`
- [ ] T017 [P] [US2] Crear pruebas de integración de la barra de navegación en `frontend/tests/integration/ObservabilityNavbar.test.tsx` verificando visibilidad de `Navbar` tanto durante `cargando === true` (`Spinner`) como en vista cargada, marca con enlace a `/`, los 7 enlaces de rol `ADMIN`, `aria-current="page"` y `.app-navbar-link-active` exclusivamente en `Observabilidad`, navegación a `/admin` deteniendo el `setInterval` y abortando peticiones activas al desmontar, y ejecución de `logout()` al pulsar `Cerrar Sesión`

### Implementation for User Story 2

- [ ] T018 [P] [US2] Exportar la función pura `obtenerRutaActivaMasEspecifica(pathname: string, items: NavItem[]): string | null` en `frontend/src/utils/navegacion.ts` seleccionando el `item.to` de mayor longitud (`item.to.length`) entre todos los ítems que cumplen `esRutaActiva(pathname, item.to)` (o `null` si ninguno coincide), preservando `esRutaActiva()` sin cambios de comportamiento
- [ ] T019 [US2] Actualizar `Navbar` en `frontend/src/components/layout/Navbar.tsx` (depende de T018) para calcular `const rutaActiva = obtenerRutaActivaMasEspecifica(location.pathname, items);` y asignar `const activa = rutaActiva === item.to;` en `aria-current={activa ? 'page' : undefined}` y `.app-navbar-link-active`
- [ ] T020 [US2] Integrar `AppLayout` + `Navbar` + `useAuth` en `frontend/src/views/ObservabilityView.tsx` (depende de T019): importar `../styles/components.css` y `../styles/marketplace.css` antes de `../styles/observability.css`, usar `const { usuario, logout } = useAuth()`, memoizar `navItems = construirItemsNavegacion(usuario?.rol)` y `navbarProps = { titulo: 'Football Token Marketplace', items: navItems, onLogout: logout, brandLink: '/' }`, y envolver toda la vista (incluyendo el `<Spinner />` de carga inicial) dentro de `<AppLayout className="observability-page" navbarProps={navbarProps}>`
- [ ] T021 [US2] **[CONDICIONAL — Principio IV: ejecutar SOLO con aprobación explícita "sí" obtenida en T003]** Actualizar únicamente el wrapper de renderizado (líneas 80 y 117) en `frontend/tests/integration/ObservabilityView.test.tsx` añadiendo `<MemoryRouter initialEntries={['/admin/observability']}>` y mock de `useAuth` con `rol: 'ADMIN'` (mismo patrón que `ObservabilityAccess.test.tsx`), preservando el 100% de las aserciones originales

**Checkpoint**: User Stories 1 y 2 funcionan y son verificables de forma independiente.

---

## Phase 5: User Story 3 - Eliminación de "Venta Primario" del Gráfico de Distribución de Órdenes Creadas (Priority: P2)

**Goal**: Excluir la combinación inválida del dominio `tipo="venta", mercado="primario"` de punta a punta (en la pre-inicialización Prometheus de `AppMetricsService`, en el procesamiento de `formato-observabilidad.ts` y en la proyección agregada del gráfico de `MarketplaceMetricsCard.tsx`), consolidando las cantidades por `(tipo, mercado)` y manejando de forma segura el estado vacío.

**Independent Test**: Comprobar que `GET /metrics` no emite series pre-inicializadas para `marketplace_orders_total{tipo="venta",mercado="primario",...}`, que `MarketplaceMetricsCard` nunca renderiza `Venta (primario)` (ni siquiera con datos simulados que incluyan registros residuales con valor `0` o `> 0`), que las categorías válidas (`Compra (primario)`, `Compra (secundario)`, `Venta (secundario)`) se muestran agregadas en una sola barra por categoría y que sin categorías válidas se muestra el estado vacío informativo.

### Tests for User Story 3 ⚠️

> **NOTE: Escribir estos tests PRIMERO y verificar que FALLEN antes de implementar**

- [ ] T022 [P] [US3] Crear pruebas unitarias de dominio de métricas en `backend/test/unit/observability/app-metrics-orders-domain.spec.ts` verificando que `AppMetricsService.onModuleInit()` pre-inicializa `marketplace_orders_total` para `compra/primario`, `compra/secundario` y `venta/secundario` y no registra ninguna serie con `tipo="venta", mercado="primario"` para ningún `EstadoOrdenMetrica`
- [ ] T023 [P] [US3] Crear pruebas unitarias en `frontend/tests/unit/utils/formato-observabilidad-ordenes.test.ts` verificando `esCombinacionOrdenValida(tipo, mercado)` (`false` solo para `venta`/`primario`), el filtrado defensivo de `venta/primario` en `construirMetricasMarketplace()` (excluyéndolo de `ordenesDesglose` y `ordenesTotales`), y `construirDatosGraficoOrdenes()` (agregación por clave `${tipo}:${mercado}` sumando múltiples `estado`, etiquetas `'Compra (primario)'`, `'Compra (secundario)'`, `'Venta (secundario)'`, y retorno `[]` cuando los datos están vacíos o contienen solo `venta/primario`)

### Implementation for User Story 3

- [ ] T024 [P] [US3] Actualizar `inicializarMetricasTrading()` en `backend/src/observability/services/app-metrics.service.ts` para omitir `tipo === TipoOrdenMetrica.VENTA && mercado === MercadoMetrica.PRIMARIO` al pre-inicializar `this.ordersTotal.inc({ tipo, mercado, estado }, 0)`
- [ ] T025 [P] [US3] Exportar `DatoGraficoOrdenes`, `esCombinacionOrdenValida(tipo: string, mercado: string): boolean` (`!(tipo === 'venta' && mercado === 'primario')`) y `construirDatosGraficoOrdenes(ordenesDesglose?: DesgloseOrdenes[]): DatoGraficoOrdenes[]` (filtra combinaciones inválidas y agrupa/suma `cantidad` por `${tipo}:${mercado}`) en `frontend/src/utils/formato-observabilidad.ts`, y aplicar `esCombinacionOrdenValida` en `construirMetricasMarketplace()` antes de construir `ordenesDesglose` y sumar `ordenesTotales`
- [ ] T026 [US3] Actualizar el gráfico de órdenes en `frontend/src/components/admin/observability/MarketplaceMetricsCard.tsx` (depende de T025) para consumir `construirDatosGraficoOrdenes(marketplace?.ordenesDesglose)`, mantener coherente el total del encabezado del gráfico ante entradas residuales filtradas pasadas por prop (sin alterar `marketplace?.ordenesTotales || 0` en el caso nominal), y mostrar `"No hay órdenes registradas en el período"` cuando `chartData.length === 0`

**Checkpoint**: User Story 3 funcional y verificable de forma independiente (backend + frontend).

---

## Phase 6: User Story 4 - Eliminación de Contadores Secundarios bajo el Indicador de Transacciones (Priority: P2)

**Goal**: Eliminar por completo el elemento `<small>` con el desglose secundario por mercado bajo el bloque indicador "Transacciones" en `MarketplaceMetricsCard.tsx`, manteniendo intactos el valor consolidado, la simetría visual de los `.metric-stat-item` y el procesamiento de `transaccionesDesglose` en los tipos y utilitarios de telemetría.

**Independent Test**: Renderizar `MarketplaceMetricsCard` con transacciones en varios mercados y con `0` transacciones, verificando que el bloque `Transacciones` presenta únicamente la etiqueta `Transacciones` y el número total consolidado sin ningún `<small>` ni texto secundario debajo, manteniendo intactos todos los demás indicadores y el gráfico.

### Tests for User Story 4 ⚠️

> **NOTE: Escribir estos tests PRIMERO y verificar que FALLEN antes de implementar**

- [ ] T027 [P] [US4] Crear pruebas de integración en `frontend/tests/integration/components/MarketplaceMetricsCard-clean.test.tsx` verificando que el bloque `Transacciones` no renderiza ningún `<small>` ni textos de desglose (`primario:`, `secundario:`) con múltiples mercados ni con `0` transacciones, que mantiene el valor consolidado y todos los demás indicadores (`Volumen Total`, `Órdenes Venta Activas`, `Rechazos Slippage`, `Latencia Liquidación`), que excluye `Venta (primario)` aun si se pasa por prop, y que renderiza `"No hay órdenes registradas en el período"` cuando solo llegan registros inválidos o vacíos

### Implementation for User Story 4

- [ ] T028 [US4] Eliminar el bloque condicional `<small>...</small>` de `marketplace?.transaccionesDesglose` dentro del `.metric-stat-item` de `Transacciones` en `frontend/src/components/admin/observability/MarketplaceMetricsCard.tsx` (depende de T026 por edición sobre el mismo archivo), conservando intactos `.metric-stat-label` (`Transacciones`), `.metric-stat-value` (`{marketplace?.transaccionesTotales || 0}`), el resto de indicadores y el campo `transaccionesDesglose` en `frontend/src/types/observability.types.ts` y `frontend/src/utils/formato-observabilidad.ts`
- [ ] T029 [US4] **[CONDICIONAL — Principio IV: ejecutar SOLO con aprobación explícita "sí" obtenida en T003]** Actualizar la aserción de la línea 72 (`expect(screen.getByText(/primario: 10/i)).toBeInTheDocument();`) en `frontend/tests/integration/components/MarketplaceMetricsCard.test.tsx` para reflejar FR-013 confirmando la presencia del total consolidado (`18`) y la ausencia del desglose `<small>` por mercado

**Checkpoint**: Todas las historias de usuario (US1, US2, US3 y US4) están completas y verificadas de forma independiente.

---

## Phase 7: Polish & Cross-Cutting Concerns (Validación Integral, Cobertura y DoD)

**Purpose**: Garantizar cumplimiento de arquitectura en 5 capas, umbrales independientes de cobertura ≥ 80% (líneas y branches), compilación limpia, paridad OpenAPI/Postman y verificación manual end-to-end de todos los criterios de éxito (`SC-001` a `SC-006`).

- [ ] T030 [P] Ejecutar validación integral de backend desde `backend/`: `npm run test:arch`, `npm run test:unit -- --coverage`, `npm run test:integration -- test/integration/observability/`, `npm run test:integration -- test/integration/marketplace/postman-swagger-parity.spec.ts` y `npm run build`, verificando 0 violaciones arquitectónicas, cobertura ≥ 80% de líneas y branches y 0 regresiones en la autenticación JWT/RBAC `ADMIN` de `GET /metrics`
- [ ] T031 [P] Ejecutar validación integral de frontend desde `frontend/`: `npm run test:unit`, `npm run test:integration`, `npm run test:coverage` y `npm run build`, verificando 0 errores de tipado/empaquetado y cobertura ≥ 80% de líneas y branches
- [ ] T032 Verificar paridad OpenAPI (Swagger `/api/docs`) contra `specs/023-improve-observability-dashboard/contracts/health-readiness-contract.yaml` y `postman/collection.json` (DoD #3), y ejecutar los Escenarios A, B y C de validación manual en `specs/023-improve-observability-dashboard/quickstart.md` confirmando `SC-001` a `SC-006` (incluyendo ≥20 ciclos a 5s sin parpadeos, parada/recuperación aislada de Redis, corte temporal de red y diseño responsivo escritorio/móvil)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1 — T001..T002)**: Sin dependencias; inicia de inmediato.
- **Foundational (Phase 2 — T003)**: Depende de Phase 1. Es prerrequisito bloqueante únicamente para las 2 tareas condicionales sobre tests preexistentes (`T021` en US2 y `T029` en US4); el código de producción y los tests nuevos de todas las historias pueden avanzar sin modificar tests preexistentes.
- **User Story 1 (Phase 3 — T004..T015, P1 🎯 MVP)**: Independiente del resto de las historias.
- **User Story 2 (Phase 4 — T016..T021, P1)**: Independiente de US1, US3 y US4.
- **User Story 3 (Phase 5 — T022..T026, P2)**: Independiente de US1 y US2; modifica `MarketplaceMetricsCard.tsx` antes de US4.
- **User Story 4 (Phase 6 — T027..T029, P2)**: Independiente a nivel funcional, pero secuenciada después de `T026` por editar el mismo archivo `frontend/src/components/admin/observability/MarketplaceMetricsCard.tsx`.
- **Polish (Phase 7 — T030..T032)**: Depende de la finalización de todas las historias de usuario deseadas.

### User Story Dependencies

```text
Phase 1 (Setup: T001, T002)
   │
   ▼
Phase 2 (Gate Principio IV: T003)
   ├──► Phase 3: US1 (P1 - Estabilidad de Servicios) ──────────────┐
   │      (T004..T008 [P] → T009..T014 [P] → T015)                 │
   ├──► Phase 4: US2 (P1 - Navbar Integrada) ──────────────────────┼──► Phase 7 (Polish: T030, T031 → T032)
   │      (T016..T017 [P] → T018 → T019 → T020 → T021*)            │
   └──► Phase 5: US3 (P2 - Sin Venta Primario) ──► Phase 6: US4 ───┘
          (T022..T023 [P] → T024..T025 [P] → T026)   (T027 [P] → T028 → T029*)

* T021 y T029 requieren aprobación explícita "sí" del usuario en T003 (Principio IV).
```

### Within Each User Story

- Los tests dedicados (`T004..T008`, `T016..T017`, `T022..T023`, `T027`) se escriben primero y deben fallar antes de implementar.
- Utilidades puras y filtros/indicadores antes de controladores/hooks/vistas que los consumen (`T014 → T015`, `T018 → T019 → T020`, `T025 → T026 → T028`).
- Cada historia se valida de forma independiente en su checkpoint antes de cerrar el incremento.

---

## Parallel Examples

### Parallel Example: User Story 1 (P1)

```bash
# 1. Escribir en paralelo los 5 archivos de tests nuevos de US1:
Task: "T004 [P] [US1] backend/test/unit/filters/terminus-health-exception-filter.spec.ts"
Task: "T005 [P] [US1] backend/test/unit/observability/health-indicators-stability.spec.ts"
Task: "T006 [P] [US1] backend/test/integration/observability/health-probes-with-filter.integration.spec.ts"
Task: "T007 [P] [US1] frontend/tests/unit/api/observabilityApi-stability.test.ts"
Task: "T008 [P] [US1] frontend/tests/integration/hooks/useObservability-stability.test.ts"

# 2. Implementar en paralelo las correcciones en archivos independientes:
Task: "T009 [P] [US1] backend/src/common/filters/http-exception.filter.ts"
Task: "T010 [P] [US1] backend/src/health/indicators/football-data-health.indicator.ts"
Task: "T011 [P] [US1] backend/src/health/indicators/redis-health.indicator.ts"
Task: "T012 [P] [US1] backend/src/health/health.controller.ts"
Task: "T013 [P] [US1] postman/collection.json"
Task: "T014 [P] [US1] frontend/src/api/observabilityApi.ts"

# 3. Finalizar secuencialmente el hook dependiente del cliente:
Task: "T015 [US1] frontend/src/hooks/useObservability.ts"
```

### Parallel Example: User Story 2 (P1)

```bash
# Escribir en paralelo los tests nuevos y el helper puro de navegación:
Task: "T016 [P] [US2] frontend/tests/unit/utils/navegacion-exclusiva.test.ts"
Task: "T017 [P] [US2] frontend/tests/integration/ObservabilityNavbar.test.tsx"
Task: "T018 [P] [US2] frontend/src/utils/navegacion.ts"
```

### Parallel Example: User Story 3 (P2)

```bash
# Ejecutar en paralelo backend y utilidades frontend de US3:
Task: "T022 [P] [US3] backend/test/unit/observability/app-metrics-orders-domain.spec.ts"
Task: "T023 [P] [US3] frontend/tests/unit/utils/formato-observabilidad-ordenes.test.ts"
Task: "T024 [P] [US3] backend/src/observability/services/app-metrics.service.ts"
Task: "T025 [P] [US3] frontend/src/utils/formato-observabilidad.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Completar **Phase 1: Setup** (`T001`–`T002`) y verificar la línea base.
2. Completar **Phase 3: User Story 1** (`T004`–`T015`) — no requiere modificar ningún test preexistente y resuelve el problema más crítico (parpadeo y falsos positivos de disponibilidad de servicios).
3. **STOP and VALIDATE**: Ejecutar las pruebas unitarias e integración de US1 y validar el Escenario B de `quickstart.md` (20 ciclos estables + degradación aislada de Redis).

### Incremental Delivery

1. Setup + Gate de Principio IV (`T001`–`T003`) → Base lista y autorización confirmada para `T021` y `T029`.
2. **US1 (P1)** (`T004`–`T015`) → Estabilidad real de estados de servicios (**MVP**).
3. **US2 (P1)** (`T016`–`T021`) → Barra de navegación integrada con ruta activa exclusiva.
4. **US3 (P2)** (`T022`–`T026`) → Eliminación de "Venta (primario)" y agregación limpia del gráfico de órdenes.
5. **US4 (P2)** (`T027`–`T029`) → Limpieza de contadores `<small>` bajo Transacciones.
6. **Phase 7: Polish & DoD** (`T030`–`T032`) → Cobertura ≥ 80% independiente, compilación, Swagger/Postman y validación E2E manual completa.

### Parallel Team Strategy

Con dos desarrolladores en paralelo tras `T001`–`T003`:
- **Desarrollador A (Backend + Estabilidad)**: Ejecuta `US1` (`T004`–`T015`) y el ajuste backend de `US3` (`T022`, `T024`).
- **Desarrollador B (Frontend UI + Navegación + Marketplace)**: Ejecuta `US2` (`T016`–`T021`), la parte frontend de `US3` (`T023`, `T025`, `T026`) y `US4` (`T027`–`T029`).
- Ambos convergen en **Phase 7** (`T030`–`T032`) para validación integral y DoD.

---

## Notes

- `[P]` = archivos distintos sin dependencias sobre tareas incompletas; seguro para ejecución paralela.
- `[US#]` = trazabilidad directa contra las historias de usuario de `specs/023-improve-observability-dashboard/spec.md`.
- **Principio IV (No negociable)**: Bajo ninguna circunstancia modificar `frontend/tests/integration/ObservabilityView.test.tsx` (`T021`) ni `frontend/tests/integration/components/MarketplaceMetricsCard.test.tsx` (`T029`) sin haber recibido un "sí" explícito del usuario en `T003`.
- **Principio VI (Cobertura)**: Verificar ≥ 80% de líneas y branches por separado en `backend/` y `frontend/`, sin compensación combinada.
- **Seguridad preservada**: No alterar la autenticación JWT ni el control de acceso `ADMIN` de `GET /metrics` establecidos en la feature `022-secure-metrics-endpoints`.
