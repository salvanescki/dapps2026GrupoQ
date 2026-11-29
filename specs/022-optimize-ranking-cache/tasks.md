---

description: "Task list for feature 022-optimize-ranking-cache implementation"
---

# Tasks: Optimización de Caché y Consulta de Ranking de Jugadores

**Input**: Design documents from `/specs/022-optimize-ranking-cache/`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/`

**Tests**: Se incluyen tareas explícitas de pruebas unitarias (dominio y caché), de integración con Testcontainers (PostgreSQL y Redis), validación de paridad Postman/Swagger y benchmarking con `autocannon`, requeridas por `spec.md` (`FR-011`..`FR-014`, `SC-001`..`SC-007`) y los Principios III, IV y VI de la Constitución.

> **Restricción Constitucional Crítica (Principio IV - Inmutabilidad de Tests)**: Ningún test preexistente en `backend/test/` debe modificarse ni eliminarse. Dado que `backend/test/unit/services/marketplace-cache.service.spec.ts` y `backend/test/unit/domain/cotizacion.entity.spec.ts` ya existen en el repositorio, las nuevas pruebas unitarias se crean en `backend/test/unit/services/marketplace-cache-single-flight.spec.ts` y `backend/test/unit/domain/cotizacion-variacion.spec.ts`.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., `US1`, `US2`, `US3`, `US4`, `US5`)
- Include exact file paths in descriptions

## Path Conventions

- **Backend**: `backend/src/` (capas `controllers/`, `services/`, `domain/`, `data-access/`, `marketplace/`) y `backend/test/` (`unit/`, `integration/`, `e2e/`)
- **Documentación & Evidencia**: `specs/022-optimize-ranking-cache/` y `postman/collection.json`

---

## Phase 1: Setup (Shared Infrastructure & Baseline Measurement)

**Purpose**: Validar estado limpio del proyecto, dependencias, reglas arquitectónicas, asegurar rutas reproducibles en `quickstart.md` y capturar la línea base empírica ("Antes") antes de aplicar modificaciones.

- [ ] T001 Verificar rama activa `022-optimize-ranking-cache`, disponibilidad de Docker para Testcontainers (PostgreSQL + Redis `redis:7-alpine`) y dependencias en `backend/package.json`
- [ ] T002 Ejecutar suite base (`npm run build`, `npm run test:arch`, `npm run test:unit`, `npm run test:integration`) desde `backend/package.json` para confirmar línea verde sin cambios previos
- [ ] T003 Verificar y confirmar que `specs/022-optimize-ranking-cache/quickstart.md` apunta al endpoint real `http://localhost:3000/players/ranking`, a `marketplace-cache-single-flight.spec.ts` y contiene la instrumentación SQL reproducible antes de medir línea base
- [ ] T004 Capturar métricas empíricas de línea base ("Antes": latencia p95, throughput RPS y cantidad de consultas SQL por petición incluyendo N+1) sobre `GET http://localhost:3000/players/ranking?limite=20` mediante `npx autocannon` y registrar los valores iniciales en `specs/022-optimize-ranking-cache/quickstart.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Definir las estructuras base de caché desacopladas, extraer la regla de variación al modelo de dominio (Principios I y II) y asegurar la inmutabilidad del contrato REST/DTO y firmas públicas preexistentes antes de implementar las historias de usuario.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T005 Definir la interfaz `ElementoRankingBase` en `backend/src/services/quotes.service.ts` con los campos exactos no nulos de `data-model.md` (`posicionRanking: number` [1..100], `jugadorId: string`, `nombre: string`, `posicion: string`, `equipoNombre: string`, `score: number`, `cotizacionActual: number`, `variacionPorcentual: number`, `estrategiaId: string`, `estrategiaVersion: string`), omitiendo explícitamente `tokensDisponibles`
- [ ] T006 [P] Verificar que las firmas públicas preexistentes (`guardarRanking`, `obtenerRanking`, `invalidarRanking`) en `backend/src/services/marketplace-cache.service.ts` y los contratos HTTP/DTO (`GET /players/ranking`, `RankingQueryDto` con `limite` entre `1` y `100` y default `20`, `posicion` en `['Portero', 'Defensa', 'Mediocampista', 'Delantero']`, y `JugadorRankingDto`) en `backend/src/controllers/players.controller.ts` y `backend/src/controllers/dto/ranking-jugadores.dto.ts` permanecen 100% inalterados
- [ ] T007 [P] Implementar el método puro de dominio `Cotizacion.calcularVariacionPorcentual(valorActual: number, valorPrevio: number | null): number` en `backend/src/domain/cotizacion.entity.ts` (retornando `0.0` si `valorPrevio === null || valorPrevio <= 0`, y `Math.round((((valorActual - valorPrevio) / valorPrevio) * 100 + Number.EPSILON) * 100) / 100` en otro caso) y crear sus pruebas unitarias aisladas en `backend/test/unit/domain/cotizacion-variacion.spec.ts` (preservando `cotizacion.entity.spec.ts` intacto)

**Checkpoint**: Foundation ready - user story implementation can now begin.

---

## Phase 3: User Story 1 - Consulta de Alta Frecuencia con Caché Unificada y Recorte Dinámico (Priority: P1) 🎯 MVP

**Goal**: Almacenar en Redis L1 exactamente una clave por posición táctica (`marketplace:ranking:{posicion|TODOS}`) con el top 100 de `ElementoRankingBase` filtrado por la estrategia activa vigente y resolver el parámetro `limite` (`1` a `100`, default `20`) mediante recorte en memoria sin fragmentar claves.

**Independent Test**: Realizar consultas consecutivas con diferentes límites (`limite=10`, `limite=20`, `limite=50`) para la misma posición verificando que se reutiliza la entrada única `marketplace:ranking:{posicion|TODOS}` sin recalcular, que el endpoint HTTP valida `limite` vía `RankingQueryDto` (`400 Bad Request` fuera de `[1, 100]`) mientras invocaciones programáticas a `QuotesService.obtenerRanking` acotan `<= 0` / `> 100` a `1` y `100`, que posiciones con menos jugadores devuelven el conjunto exacto sin nulos y que posiciones sin jugadores/cotizaciones de la estrategia vigente retornan `[]` sin almacenar arrays vacíos en caché.

### Implementation for User Story 1

- [ ] T008 [US1] Agregar el parámetro opcional `estrategiaId?: EstrategiaId` a `obtenerUltimasPorJugadores(jugadorIds, estrategiaId?)` en `backend/src/domain/cotizacion.repository.interface.ts` y aplicarlo opcionalmente (`AND c.estrategia_id = :estrategiaId`) en `backend/src/data-access/cotizacion.typeorm-repository.ts` preservando compatibilidad con llamadores previos
- [ ] T009 [US1] Modificar `QuotesService.obtenerRanking` en `backend/src/services/quotes.service.ts` para usar la clave `posicion || 'TODOS'` (generando únicamente `marketplace:ranking:TODOS`, `Portero`, `Defensa`, `Mediocampista`, `Delantero`), acotar `limite` al rango `[1, 100]` con default `20` en invocaciones programáticas (manteniendo `400 Bad Request` en HTTP vía `RankingQueryDto`) y extraer `calcularTop100Base(posicion?: PosicionJugador): Promise<ElementoRankingBase[]>` consultando la estrategia vigente (`configRepo.obtenerConfiguracion().estrategiaActivaId`), ordenando determinísticamente (`cotizacion.valor DESC`, `cotizacion.score DESC`, `jugador.nombre.localeCompare(..., 'es')`), recortando a máximo `100` con `posicionRanking` `1..100` y persistiendo en caché solo si el arreglo no es vacío
- [ ] T010 [US1] Aplicar recorte en memoria `.slice(0, limiteNormalizado)` sobre el `ElementoRankingBase[]` recuperado de caché o recién calculado en `backend/src/services/quotes.service.ts`
- [ ] T011 [US1] Crear `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` usando `MarketplaceTestDatabaseHelper` (PostgreSQL) y `GenericContainer('redis:7-alpine')` vía `testcontainers` (Redis real) e implementar escenarios US1: clave única por posición, recorte dinámico para `limite` 5/10/20/50 reutilizando caché, acotamiento programático (`0 -> 1`, `150 -> 100`) y rechazo HTTP `400` vía `RankingQueryDto`, posición con menos jugadores que `limite`, desempate determinista y retorno de `[]` sin cachear listas vacías (incluyendo ausencia de cotizaciones para la estrategia vigente)

**Checkpoint**: User Story 1 is functional and independently testable (MVP).

---

## Phase 4: User Story 2 - Precisión en Tiempo Real de Tokens Disponibles sin Invalidar Ranking (Priority: P1)

**Goal**: Hidratar `tokensDisponibles` en tiempo real tras el recorte en memoria mediante repositorios del dominio consultando únicamente los `jugadorIds` seleccionados (`jugador_id = ANY($...)`), y eliminar las invalidaciones innecesarias del ranking en las operaciones de compra del OMS.

**Independent Test**: Ejecutar compras primarias, publicaciones de venta secundaria, compras secundarias y cancelaciones verificando que `tokensDisponibles` refleja inmediatamente la liquidez real (incluyendo `0` cuando el stock se agota o cuando ocurre fallo transitorio de liquidez) mientras las entradas `marketplace:ranking:*` permanecen intactas y la cotización/score/variación continúan sirviéndose desde caché.

### Implementation for User Story 2

- [ ] T012 [P] [US2] Eliminar las dos llamadas a `await this.cacheService.invalidarRanking();` en `ejecutarCompraPrimaria` y `ejecutarCompraSecundaria` dentro de `backend/src/services/oms.service.ts`, conservando la firma del constructor para mantener retrocompatibilidad con la suite de pruebas existente
- [ ] T013 [P] [US2] Agregar `obtenerBalancesDisponiblesPorJugadores(usuarioId: string, jugadorIds: string[]): Promise<Map<string, number>>` en `IBalanceTokenRepository` (`backend/src/domain/balance-token.repository.interface.ts`) e implementarlo en `backend/src/data-access/balance-token.typeorm-repository.ts`, y agregar `obtenerTotalesVentaSecundariaPorJugadores(jugadorIds: string[]): Promise<Map<string, number>>` en `IOrdenRepository` (`backend/src/domain/orden.repository.interface.ts`) e implementarlo en `backend/src/data-access/orden.typeorm-repository.ts` (filtrando con `jugador_id = ANY($...)` y retornando `new Map()` sin SQL si `jugadorIds.length === 0`)
- [ ] T014 [US2] Inyectar `@Optional() @Inject(BALANCE_TOKEN_REPOSITORY)` y `@Optional() @Inject(ORDEN_REPOSITORY)` al final del constructor de `QuotesService` en `backend/src/services/quotes.service.ts` (cableados automáticamente por `backend/src/marketplace/marketplace.module.ts`, manteniendo compatibilidad con tests manuales preexistentes) e implementar `hidratarTokensDisponibles(topRecortado: ElementoRankingBase[]): Promise<JugadorRankingDto[]>` ejecutando en paralelo los repositorios de liquidez y degradando a `0` con log `WARN` ante fallo transitorio o ausencia de `ADMIN`
- [ ] T015 [US2] Agregar escenarios de integración US2 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` verificando actualización inmediata de `tokensDisponibles` tras compra primaria, publicación de venta secundaria, compra secundaria, agotamiento a `0` tokens sin invalidar `marketplace:ranking:*` y degradación controlada a `tokensDisponibles: 0` (sin nulos y con log `WARN`) ante fallo simulado en la consulta de liquidez

**Checkpoint**: User Stories 1 AND 2 both work independently with real-time liquidity and zero trading cache invalidations.

---

## Phase 5: User Story 3 - Protección contra Avalancha de Consultas (Cache Stampede) y Recálculo en Lote (Priority: P2)

**Goal**: Erradicar las consultas SQL N+1 de variación mediante una única consulta en lote con `ROW_NUMBER()` y lógica en `Cotizacion`, y proteger los cache misses concurrentes mediante un lock distribuido Stateless en Redis (Single-Flight) con detección inmediata de Redis no disponible.

**Independent Test**: Lanzar 30-50 solicitudes concurrentes con caché vacía contra Redis real y verificar que solo se ejecuta 1 ciclo de recálculo mientras las demás esperan y obtienen el mismo resultado sin distorsionar métricas `miss`, y verificar que `obtenerVariacionesPorJugadores` ejecuta exactamente 1 consulta SQL con resultados idénticos a `obtenerVariacion`.

### Implementation for User Story 3

- [ ] T016 [P] [US3] Agregar la firma `obtenerVariacionesPorJugadores(jugadorIds: string[]): Promise<Map<string, number>>` en `ICotizacionRepository` dentro de `backend/src/domain/cotizacion.repository.interface.ts`
- [ ] T017 [US3] Implementar `obtenerVariacionesPorJugadores(jugadorIds: string[])` en `backend/src/data-access/cotizacion.typeorm-repository.ts` retornando `new Map()` sin ejecutar SQL si `jugadorIds.length === 0`, ejecutando una única consulta SQL con CTE `WITH ranked AS (... ROW_NUMBER() OVER (PARTITION BY jugador_id ORDER BY fecha_cotizacion DESC))` filtrada por `WHERE jugador_id = ANY($1)` y delegando el cálculo y redondeo a `Cotizacion.calcularVariacionPorcentual(valorActual, valorPrevio)` (reutilizando dicho método también en `obtenerVariacion`)
- [ ] T018 [P] [US3] Implementar en `backend/src/services/marketplace-cache.service.ts` los métodos Stateless de Single-Flight (`adquirirLockRanking` con `SET marketplace:ranking-lock:{clave} token NX PX 3000`, `liberarLockRanking` con script Lua `eval` atómico + fallback seguro sin excepciones, `esperarRanking` consultando `redisClient.get` directamente cada `50` ms hasta `1500` ms sin incrementar falsos `miss` en métricas, y `obtenerOCalcularRanking` discriminando `ADQUIRIDO` / `OCUPADO` / `NO_DISPONIBLE` — incluyendo `redisClient === null`, método `.set` ausente o error de conexión — con doble comprobación, guarda para no persistir arrays vacíos y liberación garantizada en `finally`)
- [ ] T019 [US3] Integrar `obtenerVariacionesPorJugadores` (invocado una sola vez para los `jugadorIds` del top 100 ordenado) y `this.cacheService.obtenerOCalcularRanking(cacheClave, ...)` en `backend/src/services/quotes.service.ts` eliminando el patrón N+1 (`Promise.all` con `obtenerVariacion`) y verificando que `quotes.service.spec.ts` sigue pasando en `< 200 ms`
- [ ] T020 [P] [US3] Crear `backend/test/unit/services/marketplace-cache-single-flight.spec.ts` (preservando `backend/test/unit/services/marketplace-cache.service.spec.ts` intacto) con pruebas unitarias de adquisición exitosa de lock (`SET NX PX`), espera activa cuando `OCUPADO` sin registrar falsos `miss`, fallback al expirar timeout de espera (`esperarRanking`), guarda de listas vacías y liberación garantizada en `finally`
- [ ] T021 [US3] Agregar escenarios de integración US3 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` verificando paridad exacta entre `obtenerVariacionesPorJugadores` y `obtenerVariacion` (incluyendo lista vacía, cotización única y valor previo 0), ejecución de exactamente 1 consulta SQL para variaciones en lote y coalescencia Single-Flight real ante ráfaga concurrente sobre Redis Testcontainer

**Checkpoint**: User Stories 1, 2 AND 3 work independently with batch SQL variations and distributed Single-Flight lock.

---

## Phase 6: User Story 4 - Ciclo de Vida e Invalidación Estricta Vinculada a Cotizaciones (Priority: P2)

**Goal**: Garantizar que las entradas `marketplace:ranking:*` se invalidan únicamente ante cambio de estrategia activa o recálculo masivo de cotizaciones, manteniendo 0% de invalidación durante el flujo transaccional de órdenes y coherencia estricta con la estrategia vigente.

**Independent Test**: Comprobar que crear órdenes de venta, comprar en mercado primario/secundario y cancelar órdenes dejan intactas las claves `marketplace:ranking:*`, mientras que ejecutar `cambiarEstrategiaActiva` invalida de inmediato (sin servir cotizaciones de la estrategia anterior) y `recalcularCotizacionesActivas` habilita el nuevo top vigente.

### Implementation for User Story 4

- [ ] T022 [US4] Auditar y confirmar que `invalidarRanking()` se invoca exclusivamente en `cambiarEstrategiaActiva` y `recalcularCotizacionesActivas` dentro de `backend/src/services/quotes.service.ts` y que ninguna operación de `backend/src/services/oms.service.ts` invoca invalidación de ranking
- [ ] T023 [US4] Agregar escenarios de integración US4 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` verificando `0` invalidaciones en `marketplace:ranking:*` durante compra primaria, creación de venta secundaria, compra secundaria y cancelación de venta, frente a invalidación total tras `cambiarEstrategiaActiva` (`GLOBAL` -> `POSICIONAL`: retorno `[]` sin cachear mientras no existan cotizaciones de la nueva estrategia) y población actualizada tras `recalcularCotizacionesActivas`

**Checkpoint**: Strict cache invalidation lifecycle verified end-to-end against real PostgreSQL and Redis.

---

## Phase 7: User Story 5 - Continuidad Operativa con Degradación Controlada ante Caída o Timeout de Caché L1 (Priority: P3)

**Goal**: Garantizar que ante desconexión, timeout acotado de comando o ausencia de Redis, `GET /players/ranking` responde inmediatamente desde PostgreSQL en `< 200 ms` sin demoras de polling de `1500 ms` ni errores 5xx, y reanuda el uso de L1 Cache automáticamente cuando Redis se restablece.

**Independent Test**: Simular `redisClient = null`, ausencia de `.set`, errores rechazados y comandos Redis colgados por timeout en `get`/`set`/`setex`/`eval`, verificando respuesta HTTP 200 idéntica desde PostgreSQL en `< 200 ms` y recuperación transparente al restaurarse Redis.

### Implementation for User Story 5

- [ ] T024 [US5] Configurar `commandTimeout` acotado (ej. `150 ms`) en `BaseRedisCacheService` (`backend/src/services/base-redis-cache.service.ts`) y asegurar que en `MarketplaceCacheService` (`backend/src/services/marketplace-cache.service.ts`) cualquier timeout o fallo en operaciones de lock/caché resuelva inmediatamente a `NO_DISPONIBLE` ejecutando `calcularFn()` sin esperar `1500` ms, registrando `recordCacheFallback('marketplace')` de forma segura
- [ ] T025 [US5] Validar y asegurar en `backend/src/services/quotes.service.ts` la recuperación automática tras restablecimiento de Redis y el manejo resiliente ante mocks parciales o desconexión total sin retornar campos nulos en `JugadorRankingDto`
- [ ] T026 [P] [US5] Agregar pruebas unitarias de degradación controlada y timeouts en `backend/test/unit/services/marketplace-cache-single-flight.spec.ts` cubriendo `redisClient = null`, método `.set` ausente, fallos en `get`/`set`/`setex`/`eval`, simulación de promesa lenta/timeout `< 200 ms` sin espera de `1500` ms y garantía de no lanzar excepciones
- [ ] T027 [US5] Agregar escenarios de integración US5 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` simulando desconexión/fallo de Redis y posterior restablecimiento durante `obtenerRanking`, verificando paridad de datos desde PostgreSQL y reanudación transparente de la caché L1

**Checkpoint**: All 5 user stories are complete, independently tested, and resilient to L1 Cache failures and timeouts.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Validación integral de arquitectura, inmutabilidad de tests, cobertura >= 80% por archivo modificado, paridad Postman/Swagger y evidencia empírica de rendimiento con `autocannon`.

- [ ] T028 Verificar inmutabilidad de todos los tests preexistentes (`git diff backend/test`) y ejecutar la suite completa (`npm run build`, `npm run test:arch`, `npm run test:unit`, `npm run test:integration`, `npm run test:e2e`) en `backend/`
- [ ] T029 Ejecutar `npm run test:cov` en `backend/` y verificar explícitamente (mediante reporte lcov/jest sobre los archivos nuevos y modificados: `cotizacion.entity.ts`, `base-redis-cache.service.ts`, `marketplace-cache.service.ts`, `quotes.service.ts`, `cotizacion.typeorm-repository.ts`, `balance-token.typeorm-repository.ts`, `orden.typeorm-repository.ts`, `oms.service.ts`) que alcanzan cobertura mínima `>= 80%` en líneas y branches sin reducir los umbrales globales en `jest.config.js`
- [ ] T030 Validar paridad Postman ↔ Swagger ↔ Contratos REST ejecutando `npm run test:integration -- test/integration/marketplace/postman-swagger-parity.spec.ts` en `backend/` y registrar explícitamente en `specs/022-optimize-ranking-cache/quickstart.md` que `postman/collection.json` y `GET /players/ranking` mantienen paridad 100% sin cambios de contrato (`FR-013`, DoD #3)
- [ ] T031 Ejecutar las pruebas de carga post-optimización ("Después") con `npx autocannon` (Escenario 1: caché fría vs. caliente; Escenario 2: consultas concurrentes de ranking con órdenes de compra simultáneas sobre `http://localhost:3000/players/ranking`) y completar la tabla comparativa Antes/Después en `specs/022-optimize-ranking-cache/quickstart.md` certificando `SC-001`..`SC-007` (reducción p95 `> 70%`, incremento RPS `> 200%`, `1` consulta SQL de variación, `0` invalidaciones por órdenes)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — actualiza `quickstart.md` (`T003`), verifica suite limpia (`T002`) y captura línea base "Antes" (`T004`).
- **Foundational (Phase 2)**: Depends on Setup completion — define `ElementoRankingBase` (`T005`), valida contratos (`T006`) y extrae `Cotizacion.calcularVariacionPorcentual` (`T007`) (`BLOCKING` for all stories).
- **User Story 1 (Phase 3 - P1 🎯 MVP)**: Depends on Foundational (Phase 2).
- **User Story 2 (Phase 4 - P1)**: Depends on US1 (`T009`, `T010` in `quotes.service.ts`), while `T012` (`oms.service.ts`) and `T013` (repositorios de liquidez) can run in parallel.
- **User Story 3 (Phase 5 - P2)**: Depends on Foundational (Phase 2) (`T007`) and integrates into `quotes.service.ts` (`T019`) after US1/US2 structure is in place. `T016`, `T018`, `T020` can start in parallel across separate files.
- **User Story 4 (Phase 6 - P2)**: Depends on US2 (`T012` removal of OMS invalidations) and US3 (`T019`).
- **User Story 5 (Phase 7 - P3)**: Depends on US3 (`T018`, `T019`) to add bounded `commandTimeout` and timeout tests.
- **Polish (Phase 8)**: Depends on all User Stories (Phases 3–7) being complete.

### Within Each User Story

- Domain entities & repository interfaces (`cotizacion.entity.ts`, `cotizacion.repository.interface.ts`, `balance-token.repository.interface.ts`, `orden.repository.interface.ts`) before Data Access implementations (`*.typeorm-repository.ts`).
- Cache/Repository primitives before Service orchestration (`quotes.service.ts`).
- Service/Repository implementation before integration assertions (`quotes-ranking-cache.spec.ts`).
- Story-level verification before moving to the next priority or polish phase.

### Parallel Opportunities

- **Phase 2**: `T005`, `T006` y `T007` operan sobre archivos independientes (`quotes.service.ts`, verificación de contratos, `cotizacion.entity.ts` + `cotizacion-variacion.spec.ts`).
- **Phase 4 (US2)**: `T012` (`oms.service.ts`) y `T013` (`balance-token` / `orden` repositories) pueden ejecutarse en paralelo antes de `T014`.
- **Phase 5 (US3)**: `T016` (`cotizacion.repository.interface.ts`), `T018` (`marketplace-cache.service.ts`) y `T020` (`marketplace-cache-single-flight.spec.ts`) operan sobre archivos independientes antes de cablear `T019` en `quotes.service.ts`.
- **Phase 7 (US5)**: `T026` (`marketplace-cache-single-flight.spec.ts`) puede ejecutarse en paralelo con `T025` (`quotes.service.ts`) tras `T024`.

---

## Parallel Example: User Story 3

```bash
# Launch independent US3 contract, cache lock, and unit test tasks in parallel:
Task: "T016 [P] [US3] Add obtenerVariacionesPorJugadores signature in backend/src/domain/cotizacion.repository.interface.ts"
Task: "T018 [P] [US3] Implement Stateless Single-Flight lock methods with NO_DISPONIBLE guard in backend/src/services/marketplace-cache.service.ts"
Task: "T020 [P] [US3] Create unit test suite in backend/test/unit/services/marketplace-cache-single-flight.spec.ts"

# Then implement repository SQL query and wire into QuotesService sequentially:
Task: "T017 [US3] Implement obtenerVariacionesPorJugadores CTE query using Cotizacion.calcularVariacionPorcentual in backend/src/data-access/cotizacion.typeorm-repository.ts"
Task: "T019 [US3] Integrate batch variations and obtenerOCalcularRanking in backend/src/services/quotes.service.ts"
Task: "T021 [US3] Add US3 batch SQL and stampede integration tests against real Redis in backend/test/integration/marketplace/quotes-ranking-cache.spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 + User Story 2 — Both P1)

1. Complete **Phase 1: Setup** (verify clean suite, `quickstart.md` routes + capture baseline `autocannon` metrics).
2. Complete **Phase 2: Foundational** (`ElementoRankingBase`, contract check, domain `Cotizacion.calcularVariacionPorcentual`).
3. Complete **Phase 3: User Story 1** (unified top-100 key per position & active strategy + in-memory `limite` slicing).
4. Complete **Phase 4: User Story 2** (live `tokensDisponibles` hydration via domain repositories + remove OMS invalidations).
5. **STOP and VALIDATE**: Run unit/integration tests and verify P1 end-to-end hit reuse and real-time token accuracy.

### Incremental Delivery

1. Deliver **US1 + US2** (P1) → Unified caching + live token liquidity via repositories without order invalidations.
2. Add **US3** (P2) → Eliminate N+1 SQL variation queries and protect cold cache with Stateless Single-Flight lock.
3. Add **US4** (P2) → Lock down strict invalidation lifecycle tied exclusively to strategy changes and quote recalculations.
4. Add **US5** (P3) → Harden controlled degradation with bounded `commandTimeout` and automatic recovery.
5. Complete **Phase 8: Polish** → Architecture checks (`depcruise`), `>= 80%` per-file coverage verification, Postman/Swagger parity record, and final "Después" `autocannon` benchmark comparison.

---

## Notes

- `[P]` tasks operate on separate files with no unmet dependencies.
- `[Story]` labels map every feature task to its specification story (`US1`–`US5`) for full traceability.
- **No modificar tests existentes**: `backend/test/unit/services/marketplace-cache.service.spec.ts`, `backend/test/unit/domain/cotizacion.entity.spec.ts` y `backend/test/integration/marketplace/quotes.service.spec.ts` deben permanecer 100% intactos; las nuevas pruebas van en `cotizacion-variacion.spec.ts`, `marketplace-cache-single-flight.spec.ts` y `quotes-ranking-cache.spec.ts`.
- **Stateless obligatorio**: Todo estado de bloqueo Single-Flight reside en Redis (`SET NX PX`); prohibido usar `Map`, `Set` o promesas compartidas en memoria de Node.js para sincronizar peticiones.
- **Arquitectura 5 capas**: Mantener `npm run test:arch` (`depcruise`) en verde sin introducir dependencias circulares ni imports prohibidos entre capas.
