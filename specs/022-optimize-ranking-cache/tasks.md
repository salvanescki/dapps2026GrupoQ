---

description: "Task list for feature 022-optimize-ranking-cache implementation"
---

# Tasks: Optimización de Caché y Consulta de Ranking de Jugadores

**Input**: Design documents from `/specs/022-optimize-ranking-cache/`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/`

**Tests**: Se incluyen tareas explícitas de pruebas unitarias, de integración con Testcontainers, validación de paridad Postman/Swagger y benchmarking con `autocannon`, requeridas por `spec.md` (`FR-011`..`FR-014`, `SC-001`..`SC-007`) y los Principios III, IV y VI de la Constitución.

> **Restricción Constitucional Crítica (Principio IV - Inmutabilidad de Tests)**: Ningún test preexistente en `backend/test/` debe modificarse ni eliminarse. Dado que `backend/test/unit/services/marketplace-cache.service.spec.ts` ya existe en el repositorio, las nuevas pruebas unitarias de bloqueo distribuido Single-Flight y degradación controlada se crean en `backend/test/unit/services/marketplace-cache-single-flight.spec.ts`.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., `US1`, `US2`, `US3`, `US4`, `US5`)
- Include exact file paths in descriptions

## Path Conventions

- **Backend**: `backend/src/` (capas `controllers/`, `services/`, `domain/`, `data-access/`) y `backend/test/` (`unit/`, `integration/`, `e2e/`)
- **Documentación & Evidencia**: `specs/022-optimize-ranking-cache/` y `postman/collection.json`

---

## Phase 1: Setup (Shared Infrastructure & Baseline Measurement)

**Purpose**: Validar estado limpio del proyecto, dependencias, reglas arquitectónicas y capturar la línea base empírica ("Antes") antes de aplicar modificaciones.

- [ ] T001 Verificar rama activa `022-optimize-ranking-cache`, disponibilidad de Docker para Testcontainers/Redis y dependencias en `backend/package.json`
- [ ] T002 Ejecutar suite base (`npm run build`, `npm run test:arch`, `npm run test:unit`, `npm run test:integration`) desde `backend/package.json` para confirmar línea verde sin cambios previos
- [ ] T003 Capturar métricas empíricas de línea base ("Antes": latencia p95, throughput RPS y cantidad de consultas SQL por petición incluyendo N+1) sobre `GET http://localhost:3000/players/ranking?limite=20` mediante `npx autocannon` y registrar los valores iniciales en `specs/022-optimize-ranking-cache/quickstart.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Definir las estructuras base de caché desacopladas y asegurar la inmutabilidad del contrato REST/DTO y de las firmas públicas preexistentes antes de implementar las historias de usuario.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T004 Definir la interfaz `ElementoRankingBase` en `backend/src/services/quotes.service.ts` con los campos exactos no nulos de `data-model.md` (`posicionRanking: number` [1..100], `jugadorId: string`, `nombre: string`, `posicion: string`, `equipoNombre: string`, `score: number`, `cotizacionActual: number`, `variacionPorcentual: number`, `estrategiaId: string`, `estrategiaVersion: string`), omitiendo explícitamente `tokensDisponibles`
- [ ] T005 [P] Verificar que las firmas públicas preexistentes (`guardarRanking`, `obtenerRanking`, `invalidarRanking`) en `backend/src/services/marketplace-cache.service.ts` y los contratos HTTP/DTO (`GET /players/ranking`, `RankingQueryDto` con `limite` entre `1` y `100` y default `20`, `posicion` en `['Portero', 'Defensa', 'Mediocampista', 'Delantero']`, y `JugadorRankingDto`) en `backend/src/controllers/players.controller.ts` y `backend/src/controllers/dto/ranking-jugadores.dto.ts` permanecen 100% inalterados

**Checkpoint**: Foundation ready - user story implementation can now begin.

---

## Phase 3: User Story 1 - Consulta de Alta Frecuencia con Caché Unificada y Recorte Dinámico (Priority: P1) 🎯 MVP

**Goal**: Almacenar en Redis L1 exactamente una clave por posición táctica (`marketplace:ranking:{posicion|TODOS}`) con el top 100 de `ElementoRankingBase` y resolver el parámetro `limite` (`1` a `100`, default `20`) mediante recorte en memoria sin fragmentar claves.

**Independent Test**: Realizar consultas consecutivas con diferentes límites (`limite=10`, `limite=20`, `limite=50`) para la misma posición verificando que se reutiliza la entrada única `marketplace:ranking:{posicion|TODOS}` sin recalcular, que límites fuera de rango (`<= 0` / `> 100`) se normalizan a `1` y `100`, que posiciones con menos jugadores devuelven el conjunto exacto sin nulos y que posiciones sin jugadores/cotizaciones retornan `[]` sin almacenar arrays vacíos en caché.

### Implementation for User Story 1

- [ ] T006 [US1] Modificar la resolución de clave en `QuotesService.obtenerRanking` dentro de `backend/src/services/quotes.service.ts` de `${limite}:${posicion || 'TODOS'}` a `posicion || 'TODOS'` (generando únicamente `marketplace:ranking:TODOS`, `marketplace:ranking:Portero`, `marketplace:ranking:Defensa`, `marketplace:ranking:Mediocampista`, `marketplace:ranking:Delantero`) y normalizar `limite` al rango `[1, 100]` con valor por defecto `20`
- [ ] T007 [US1] Extraer el método privado `calcularTop100Base(posicion?: PosicionJugador): Promise<ElementoRankingBase[]>` en `backend/src/services/quotes.service.ts` filtrando jugadores activos con cotización vigente, ordenando determinísticamente por `cotizacion.valor DESC`, `cotizacion.score DESC` y `jugador.nombre ASC`, recortando a un máximo de `100` elementos con `posicionRanking` secuencial (`1..100`), y persistiendo vía `cacheService.guardarRanking` solo cuando el arreglo resultante no sea vacío
- [ ] T008 [US1] Aplicar recorte en memoria `.slice(0, limiteNormalizado)` sobre el `ElementoRankingBase[]` recuperado de caché o recién calculado en `backend/src/services/quotes.service.ts`
- [ ] T009 [US1] Crear `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` usando `MarketplaceTestDatabaseHelper` e implementar escenarios US1: clave única por posición, recorte dinámico para `limite` 5/10/20/50 reutilizando caché, normalización de límites extremos (`0` -> `1`, `150` -> `100`), posición con menos jugadores que `limite`, desempate determinista y retorno de `[]` sin cachear listas vacías

**Checkpoint**: User Story 1 is functional and independently testable (MVP).

---

## Phase 4: User Story 2 - Precisión en Tiempo Real de Tokens Disponibles sin Invalidar Ranking (Priority: P1)

**Goal**: Hidratar `tokensDisponibles` en tiempo real tras el recorte en memoria consultando únicamente los `jugadorIds` seleccionados (`jugador_id = ANY($...)`), y eliminar las invalidaciones innecesarias del ranking en las operaciones de compra del OMS.

**Independent Test**: Ejecutar compras primarias, publicaciones de venta secundaria, compras secundarias y cancelaciones verificando que `tokensDisponibles` refleja inmediatamente la liquidez real (incluyendo `0` cuando el stock se agota sin excluir al jugador) mientras las entradas `marketplace:ranking:*` permanecen intactas y la cotización/score/variación continúan sirviéndose desde caché.

### Implementation for User Story 2

- [ ] T010 [P] [US2] Eliminar las dos llamadas a `await this.cacheService.invalidarRanking();` en `ejecutarCompraPrimaria` y `ejecutarCompraSecundaria` dentro de `backend/src/services/oms.service.ts`, conservando la firma del constructor para mantener retrocompatibilidad con la suite de pruebas existente
- [ ] T011 [US2] Implementar el método privado `hidratarTokensDisponibles(topRecortado: ElementoRankingBase[]): Promise<JugadorRankingDto[]>` en `backend/src/services/quotes.service.ts` ejecutando en paralelo la búsqueda de `ADMIN` + balance filtrado (`SELECT jugador_id, cantidad_disponible FROM balances_tokens WHERE usuario_id = $1 AND jugador_id = ANY($2)`) y la suma secundaria filtrada (`SELECT jugador_id, COALESCE(SUM(cantidad_restante), 0) AS total_secundario FROM ordenes WHERE tipo = 'VENTA' AND estado IN ('PENDIENTE', 'PARCIAL') AND jugador_id = ANY($1) GROUP BY jugador_id`), garantizando entero `>= 0` (con fallback a `0` y warning log ante fallo transitorio de liquidez o ausencia de `ADMIN`)
- [ ] T012 [US2] Agregar escenarios de integración US2 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` verificando actualización inmediata de `tokensDisponibles` tras compra primaria, publicación de venta secundaria, compra secundaria y agotamiento a `0` tokens sin invalidar `marketplace:ranking:*` ni recalcular cotizaciones

**Checkpoint**: User Stories 1 AND 2 both work independently with real-time liquidity and zero trading cache invalidations.

---

## Phase 5: User Story 3 - Protección contra Avalancha de Consultas (Cache Stampede) y Recálculo en Lote (Priority: P2)

**Goal**: Erradicar las consultas SQL N+1 de variación mediante una única consulta en lote con `ROW_NUMBER()` y proteger los cache misses concurrentes mediante un lock distribuido Stateless en Redis (Single-Flight).

**Independent Test**: Lanzar 30-50 solicitudes concurrentes con caché vacía y verificar que solo se ejecuta 1 ciclo de recálculo mientras las demás esperan y obtienen el mismo resultado, y verificar que `obtenerVariacionesPorJugadores` ejecuta exactamente 1 consulta SQL con resultados idénticos a `obtenerVariacion`.

### Implementation for User Story 3

- [ ] T013 [P] [US3] Agregar la firma `obtenerVariacionesPorJugadores(jugadorIds: string[]): Promise<Map<string, number>>` en `ICotizacionRepository` dentro de `backend/src/domain/cotizacion.repository.interface.ts`
- [ ] T014 [US3] Implementar `obtenerVariacionesPorJugadores(jugadorIds: string[])` en `backend/src/data-access/cotizacion.typeorm-repository.ts` retornando `new Map()` sin ejecutar SQL si `jugadorIds.length === 0`, ejecutando una única consulta SQL con CTE `WITH ranked AS (... ROW_NUMBER() OVER (PARTITION BY jugador_id ORDER BY fecha_cotizacion DESC))` filtrada por `WHERE jugador_id = ANY($1)`, y calculando `Math.round((((valorActual - valorPrevio) / valorPrevio) * 100 + Number.EPSILON) * 100) / 100` (`0.0` cuando `valorPrevio` es `null` o `<= 0`)
- [ ] T015 [P] [US3] Implementar en `backend/src/services/marketplace-cache.service.ts` los métodos Stateless de Single-Flight (`adquirirLockRanking` con `SET marketplace:ranking-lock:{clave} token NX PX 3000`, `liberarLockRanking` con script Lua atómico de verificación de token + fallback seguro sin excepciones, `esperarRanking` con polling cada `50` ms hasta `1500` ms y `obtenerOCalcularRanking` con doble comprobación de caché, guarda para no persistir arrays vacíos y liberación garantizada en `finally`)
- [ ] T016 [US3] Integrar `obtenerVariacionesPorJugadores` (invocado una sola vez para los `jugadorIds` del top 100 ordenado) y `this.cacheService.obtenerOCalcularRanking(cacheClave, ...)` en `backend/src/services/quotes.service.ts` eliminando el patrón N+1 (`Promise.all` con `obtenerVariacion`)
- [ ] T017 [P] [US3] Crear `backend/test/unit/services/marketplace-cache-single-flight.spec.ts` (preservando `backend/test/unit/services/marketplace-cache.service.spec.ts` intacto) con pruebas unitarias de adquisición exitosa de lock (`SET NX PX`), espera activa cuando el lock está ocupado, fallback al expirar timeout de espera (`esperarRanking`) y liberación garantizada en `finally`
- [ ] T018 [US3] Agregar escenarios de integración US3 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` verificando paridad exacta entre `obtenerVariacionesPorJugadores` y `obtenerVariacion` (incluyendo lista vacía, cotización única y valor previo 0), ejecución de exactamente 1 consulta SQL para variaciones en lote y coalescencia Single-Flight ante ráfaga de solicitudes concurrentes con caché fría

**Checkpoint**: User Stories 1, 2 AND 3 work independently with batch SQL variations and distributed Single-Flight lock.

---

## Phase 6: User Story 4 - Ciclo de Vida e Invalidación Estricta Vinculada a Cotizaciones (Priority: P2)

**Goal**: Garantizar que las entradas `marketplace:ranking:*` se invalidan únicamente ante cambio de estrategia activa o recálculo masivo de cotizaciones, manteniendo 0% de invalidación durante el flujo transaccional de órdenes.

**Independent Test**: Comprobar que crear órdenes de venta, comprar en mercado primario/secundario y cancelar órdenes dejan intactas las claves `marketplace:ranking:*`, mientras que ejecutar `cambiarEstrategiaActiva` o `recalcularCotizacionesActivas` elimina las entradas obsoletas y la siguiente consulta genera el nuevo top vigente.

### Implementation for User Story 4

- [ ] T019 [US4] Auditar y confirmar que `invalidarRanking()` se invoca exclusivamente en `cambiarEstrategiaActiva` y `recalcularCotizacionesActivas` dentro de `backend/src/services/quotes.service.ts` y que ninguna operación de `backend/src/services/oms.service.ts` invoca invalidación de ranking
- [ ] T020 [US4] Agregar escenarios de integración US4 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` verificando `0` invalidaciones en `marketplace:ranking:*` durante compra primaria, creación de venta secundaria, compra secundaria y cancelación de venta, frente a invalidación total y recálculo efectivo tras `cambiarEstrategiaActiva` (`GLOBAL` -> `POSICIONAL`) y `recalcularCotizacionesActivas`

**Checkpoint**: Strict cache invalidation lifecycle verified end-to-end against real PostgreSQL.

---

## Phase 7: User Story 5 - Continuidad Operativa con Degradación Controlada ante Caída de Caché L1 (Priority: P3)

**Goal**: Garantizar que ante desconexión, timeout o ausencia de Redis, `GET /players/ranking` responde inmediatamente desde PostgreSQL sin demoras de polling ni errores 5xx, y reanuda el uso de L1 Cache automáticamente cuando Redis se restablece.

**Independent Test**: Simular `redisClient = null` y fallos/timeouts en comandos Redis (`get`, `set`, `setex`, `eval`), verificando respuesta HTTP 200 idéntica desde PostgreSQL en `< 200 ms` (sin bloqueo de 1500 ms) y recuperación transparente al restaurarse Redis.

### Implementation for User Story 5

- [ ] T021 [US5] Ajustar `MarketplaceCacheService` en `backend/src/services/marketplace-cache.service.ts` para distinguir contención real de lock (`OCUPADO` -> `esperarRanking`) de indisponibilidad/error de Redis (`redisClient === null`, método `set` ausente o error de conexión -> estado `NO_DISPONIBLE`), ejecutando `calcularFn()` de inmediato sin esperar `1500` ms, registrando `recordCacheFallback('marketplace')` de forma segura y protegiendo `liberarLockRanking` ante cualquier error
- [ ] T022 [US5] Validar y asegurar en `backend/src/services/quotes.service.ts` la recuperación automática tras restablecimiento de Redis y el manejo resiliente ante mocks parciales o desconexión total sin retornar campos nulos en `JugadorRankingDto`
- [ ] T023 [P] [US5] Agregar pruebas unitarias de degradación controlada en `backend/test/unit/services/marketplace-cache-single-flight.spec.ts` cubriendo `redisClient = null`, fallos en `get`/`set`/`setex`/`eval`, ausencia de espera de `1500` ms cuando Redis falla y garantía de no lanzar excepciones
- [ ] T024 [US5] Agregar escenarios de integración US5 en `backend/test/integration/marketplace/quotes-ranking-cache.spec.ts` simulando desconexión/fallo de Redis y posterior restablecimiento durante `obtenerRanking`, verificando paridad de datos desde PostgreSQL y reanudación transparente de la caché L1

**Checkpoint**: All 5 user stories are complete, independently tested, and resilient to L1 Cache failures.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Validación integral de arquitectura, inmutabilidad de tests, cobertura >= 80%, paridad Postman/Swagger y evidencia empírica de rendimiento con `autocannon`.

- [ ] T025 [P] Actualizar las referencias de comandos en `specs/022-optimize-ranking-cache/quickstart.md` para usar el endpoint real `http://localhost:3000/players/ranking` (sin prefijo inexistente `/api/v1`) y el nuevo archivo de test unitario `test/unit/services/marketplace-cache-single-flight.spec.ts`
- [ ] T026 Verificar inmutabilidad de todos los tests preexistentes (`git diff backend/test`) y ejecutar la suite completa (`npm run build`, `npm run test:arch`, `npm run test:unit`, `npm run test:integration`, `npm run test:e2e`) en `backend/`
- [ ] T027 Ejecutar `npm run test:cov` en `backend/` y verificar que todo el código nuevo/modificado (`marketplace-cache.service.ts`, `quotes.service.ts`, `cotizacion.typeorm-repository.ts`, `oms.service.ts`) cumple con cobertura mínima `>= 80%` en líneas y branches sin reducir el umbral global
- [ ] T028 Validar paridad Postman ↔ Swagger ↔ Contratos REST ejecutando `npm run test:integration -- test/integration/marketplace/postman-swagger-parity.spec.ts` en `backend/` y registrar explícitamente en `specs/022-optimize-ranking-cache/quickstart.md` que `postman/collection.json` y `GET /players/ranking` mantienen paridad 100% sin cambios de contrato (`FR-013`, DoD #3)
- [ ] T029 Ejecutar las pruebas de carga post-optimización ("Después") con `npx autocannon` (Escenario 1: caché fría vs. caliente; Escenario 2: consultas concurrentes de ranking con órdenes de compra simultáneas sobre `http://localhost:3000/players/ranking`) y completar la tabla comparativa Antes/Después en `specs/022-optimize-ranking-cache/quickstart.md` certificando `SC-001`..`SC-007` (reducción p95 `> 70%`, incremento RPS `> 200%`, `1` consulta SQL de variación, `0` invalidaciones por órdenes)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — captures baseline "Antes" performance and verifies clean test baseline first.
- **Foundational (Phase 2)**: Depends on Setup completion — defines `ElementoRankingBase` and validates contract immutability (`BLOCKING` for all stories).
- **User Story 1 (Phase 3 - P1 🎯 MVP)**: Depends on Foundational (Phase 2).
- **User Story 2 (Phase 4 - P1)**: Depends on US1 (`T007`, `T008` in `quotes.service.ts`), while `T010` (`oms.service.ts`) can run in parallel.
- **User Story 3 (Phase 5 - P2)**: Depends on Foundational (Phase 2) and integrates into `quotes.service.ts` (`T016`) after US1/US2 structure is in place. `T013`, `T015`, `T017` can start in parallel across separate files.
- **User Story 4 (Phase 6 - P2)**: Depends on US2 (`T010` removal of OMS invalidations) and US3 (`T016`).
- **User Story 5 (Phase 7 - P3)**: Depends on US3 (`T015`, `T016`) to refine and verify lock/fallback separation.
- **Polish (Phase 8)**: Depends on all User Stories (Phases 3–7) being complete.

### Within Each User Story

- Domain interfaces (`cotizacion.repository.interface.ts`) before Data Access implementations (`cotizacion.typeorm-repository.ts`).
- Cache/Repository primitives (`marketplace-cache.service.ts`, `cotizacion.typeorm-repository.ts`) before Service orchestration (`quotes.service.ts`).
- Service/Repository implementation before integration assertions (`quotes-ranking-cache.spec.ts`).
- Story-level verification before moving to the next priority or polish phase.

### Parallel Opportunities

- **Phase 2**: `T004` and `T005` touch different files (`quotes.service.ts` vs verification of `marketplace-cache.service.ts` / `players.controller.ts` / `ranking-jugadores.dto.ts`).
- **Phase 4 (US2)**: `T010` (`oms.service.ts`) can execute in parallel with `T011` (`quotes.service.ts`).
- **Phase 5 (US3)**: `T013` (`cotizacion.repository.interface.ts`), `T015` (`marketplace-cache.service.ts`), and `T017` (`marketplace-cache-single-flight.spec.ts`) touch completely independent files and can run in parallel before `T016` wires them into `quotes.service.ts`.
- **Phase 7 (US5)**: `T023` (`marketplace-cache-single-flight.spec.ts`) can run in parallel with `T022` (`quotes.service.ts`) once `T021` finishes.
- **Phase 8**: `T025` (`quickstart.md` path/URL fixes) can run in parallel with `T026` (full backend build & test verification).

---

## Parallel Example: User Story 3

```bash
# Launch independent US3 contract, cache lock, and unit test tasks in parallel:
Task: "T013 [P] [US3] Add obtenerVariacionesPorJugadores signature in backend/src/domain/cotizacion.repository.interface.ts"
Task: "T015 [P] [US3] Implement Stateless Single-Flight lock methods in backend/src/services/marketplace-cache.service.ts"
Task: "T017 [P] [US3] Create unit test suite in backend/test/unit/services/marketplace-cache-single-flight.spec.ts"

# Then implement repository SQL query and wire into QuotesService sequentially:
Task: "T014 [US3] Implement obtenerVariacionesPorJugadores CTE query in backend/src/data-access/cotizacion.typeorm-repository.ts"
Task: "T016 [US3] Integrate batch variations and obtenerOCalcularRanking in backend/src/services/quotes.service.ts"
Task: "T018 [US3] Add US3 batch SQL and stampede integration tests in backend/test/integration/marketplace/quotes-ranking-cache.spec.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 + User Story 2 — Both P1)

1. Complete **Phase 1: Setup** (verify clean suite + capture baseline `autocannon` metrics before edits).
2. Complete **Phase 2: Foundational** (`ElementoRankingBase` + contract immutability check).
3. Complete **Phase 3: User Story 1** (unified top-100 key per position + in-memory `limite` slicing).
4. Complete **Phase 4: User Story 2** (live `tokensDisponibles` hydration with `ANY($1)` + remove OMS invalidations).
5. **STOP and VALIDATE**: Run unit/integration tests and verify P1 end-to-end hit reuse and real-time token accuracy.

### Incremental Delivery

1. Deliver **US1 + US2** (P1) → Unified caching + live token liquidity without order invalidations.
2. Add **US3** (P2) → Eliminate N+1 SQL variation queries and protect cold cache with Stateless Single-Flight lock.
3. Add **US4** (P2) → Lock down strict invalidation lifecycle tied exclusively to strategy changes and quote recalculations.
4. Add **US5** (P3) → Harden controlled degradation on Redis outages and automatic recovery.
5. Complete **Phase 8: Polish** → Architecture checks (`depcruise`), `>= 80%` coverage verification, Postman/Swagger parity record, and final "Después" `autocannon` benchmark comparison.

---

## Notes

- `[P]` tasks operate on separate files with no unmet dependencies.
- `[Story]` labels map every feature task to its specification story (`US1`–`US5`) for full traceability.
- **No modificar tests existentes**: `backend/test/unit/services/marketplace-cache.service.spec.ts` y `backend/test/integration/marketplace/quotes.service.spec.ts` deben permanecer 100% intactos; las nuevas pruebas van en `marketplace-cache-single-flight.spec.ts` y `quotes-ranking-cache.spec.ts`.
- **Stateless obligatorio**: Todo estado de bloqueo Single-Flight reside en Redis (`SET NX PX`); prohibido usar `Map`, `Set` o promesas compartidas en memoria de Node.js para sincronizar peticiones.
- **Arquitectura 5 capas**: Mantener `npm run test:arch` (`depcruise`) en verde sin introducir dependencias circulares ni imports prohibidos entre capas.
