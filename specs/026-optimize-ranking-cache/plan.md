# Implementation Plan: Optimización de Caché y Consulta de Ranking de Jugadores

**Branch**: `026-optimize-ranking-cache` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/026-optimize-ranking-cache/spec.md`

---

## Summary

Optimización integral del endpoint `GET /players/ranking` para alta frecuencia de consultas mediante:
1. **Caché unificada por posición y estrategia vigente**: Almacenamiento en Redis L1 de exactamente una clave por posición táctica (`marketplace:ranking:{posicion|TODOS}`) con el top 100 de jugadores correspondiente a la estrategia activa (`config.estrategiaActivaId`), recortando el parámetro `limite` (1 a 100) en memoria en `QuotesService`.
2. **Desacoplamiento de tokens disponibles vía Repositorios**: El payload en caché no incluye `tokensDisponibles`; este atributo se hidrata en vivo tras el recorte en memoria consultando únicamente los balances y órdenes secundarias activas del top recortado mediante métodos en lote en `IBalanceTokenRepository` (`obtenerBalancesDisponiblesPorJugadores`) y `IOrdenRepository` (`obtenerTotalesVentaSecundariaPorJugadores`) inyectados con `@Optional()` en `QuotesService` y cableados en `MarketplaceModule`. Ante fallo transitorio de liquidez se degrada a `0` con log `WARN`. Se suprimen las 2 llamadas a `invalidarRanking()` en `OmsService`.
3. **Variaciones en lote con lógica en Dominio (Anti N+1)**: Nuevo método de dominio `Cotizacion.calcularVariacionPorcentual(valorActual, valorPrevio)` en `backend/src/domain/cotizacion.entity.ts` (reutilizado por `obtenerVariacion` y por el nuevo método `obtenerVariacionesPorJugadores(jugadorIds)` en `ICotizacionRepository` / `CotizacionTypeOrmRepository`, implementado con una sola consulta SQL `ROW_NUMBER()` sobre las últimas 2 cotizaciones). Adicionalmente, `obtenerUltimasPorJugadores(jugadorIds, estrategiaId?)` admite filtro opcional por estrategia activa.
4. **Protección anti-estampida (Single-Flight) y degradación rápida**: Mecanismo de exclusión mutua distribuido en `MarketplaceCacheService` utilizando `SET key token NX PX 3000`, diferenciando explícitamente contención (`OCUPADO` -> polling con `redisClient.get` directo cada 50 ms hasta 1500 ms sin distorsionar métricas `miss`) de indisponibilidad/timeout/mock sin `.set` (`NO_DISPONIBLE` -> ejecución inmediata de `calcularFn()` sin esperar 1500 ms), respaldado por `commandTimeout` acotado en `BaseRedisCacheService`. El backend permanece 100% Stateless.
5. **Testing e Inmutabilidad**: Suite de integración con Testcontainers (`quotes-ranking-cache.spec.ts` contra PostgreSQL y Redis reales) y nuevos unitarios aislados en `marketplace-cache-single-flight.spec.ts` y `cotizacion-variacion.spec.ts` sin modificar ni eliminar ninguna prueba preexistente, garantizando cobertura >= 80% en líneas y branches.
6. **Medición empírica**: Procedimiento de prueba de carga con `autocannon` para documentar latencia p95, RPS y consultas SQL antes y después del cambio en `quickstart.md`.

---

## Technical Context

**Language/Version**: TypeScript 5.3.3, Node.js v20+, NestJS 11  
**Primary Dependencies**: TypeORM 0.3.20, ioredis 5.5.0, class-validator 0.14.1, @nestjs/swagger 11.4.7  
**Storage**: PostgreSQL 16 (persistencia primaria A.C.I.D.), Redis 7 (L1 Cache)  
**Testing**: Jest 30.5.2, Testcontainers 10.7.1, autocannon (benchmarking / load testing)  
**Target Platform**: Linux server / Contenedor Docker  
**Project Type**: Web-service REST API en NestJS  
**Performance Goals**: Latencia p95 < 25 ms en caché caliente (reducción > 70%), Throughput > 1,000 req/s (incremento > 200%), 1 única consulta SQL de variaciones para el lote de jugadores  
**Constraints**: Arquitectura estricta en 5 capas, backend 100% Stateless (sin Maps ni semáforos en memoria de proceso), 0 modificaciones a tests existentes, cobertura mínima >= 80% en líneas y ramas  
**Scale/Scope**: 5 claves de caché (`TODOS`, `Portero`, `Defensa`, `Mediocampista`, `Delantero`), hasta 100 jugadores cacheados por posición, recorte dinámico de 1 a 100  

---

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio Constitucional | Estado | Justificación / Mecanismo de Cumplimiento |
|---|---|---|
| **I. Arquitectura en 5 Capas y Backend Stateless** | **PASS** | Responsabilidades desacopladas: Controller actúa como adaptador HTTP; `QuotesService` orquesta el flujo delegando persistencia a `ICotizacionRepository`, `IBalanceTokenRepository` y `IOrdenRepository` (con `@Optional()` para retrocompatibilidad con tests manuales previos) y cálculo de variación a `Cotizacion`. El backend es estrictamente Stateless: el lock reside en Redis (`SET NX PX`), no en memoria local. |
| **II. Rich Domain Model y DDD** | **PASS** | La lógica de variación porcentual y redondeo reside exclusivamente en `Cotizacion.calcularVariacionPorcentual` (`domain/cotizacion.entity.ts`), evitando duplicación y reglas de negocio en `data-access/`. Los DTOs permanecen como adaptadores HTTP. |
| **III. Estrategia de Testing y Testcontainers** | **PASS** | Tests unitarios aislados en `cotizacion-variacion.spec.ts` (Model) y `marketplace-cache-single-flight.spec.ts` (lock/timeouts/degradación). Tests de integración ejecutados sobre PostgreSQL (`MarketplaceTestDatabaseHelper`) y Redis reales mediante Testcontainers. |
| **IV. Inmutabilidad Estricta de Tests (NON-NEGOTIABLE)** | **PASS** | Ningún test preexistente en `backend/test/` (`marketplace-cache.service.spec.ts`, `cotizacion.entity.spec.ts`, `quotes.service.spec.ts`, `marketplace-repositories.spec.ts`) se modifica o elimina. La firma pública de `guardarRanking`, `obtenerRanking`, `invalidarRanking` y `obtenerVariacion` se mantiene inalterada. |
| **V. Convenciones de Idioma y Terminología Técnica** | **PASS** | Código fuente e identificadores de dominio en español sin acentos ni 'ñ' (`jugadorId`, `obtenerVariacionesPorJugadores`, `adquirirLockRanking`). Términos técnicos y patrones en inglés (`Service`, `Repository`, `Single-Flight`, `Testcontainers`). |
| **VI. Calidad de Testing: Test Coverage Mínimo** | **PASS** | Todo el código nuevo contará con una cobertura superior al 80% en líneas y branches, garantizando el mantenimiento del umbral y evitando regresiones en CI (*ratchet effect*). |
| **DoD: Compilación, Tests y Sincronización Postman** | **PASS** | La firma del endpoint y su DTO `JugadorRankingDto` son 100% retrocompatibles. Se registra explícitamente la paridad con la colección Postman sin requerir cambios de contrato de API. |

---

## Project Structure

### Documentation (this feature)

```text
specs/026-optimize-ranking-cache/
├── spec.md              # Especificación funcional de la feature
├── plan.md              # Este documento (Plan de Implementación)
├── research.md          # Fase 0: Decisiones técnicas y de investigación
├── data-model.md        # Fase 1: Entidades, modelos y sincronización de concurrencia
├── quickstart.md        # Fase 1: Guía de ejecución, validación y prueba de carga autocannon
├── contracts/           # Fase 1: Contratos de interfaces del sistema
│   ├── ranking-api.contract.md
│   ├── marketplace-cache.contract.md
│   └── cotizacion-repository.contract.md
└── tasks.md             # Fase 2: Tareas de implementación (generado por /speckit-tasks)
```

### Source Code (repository root)

```text
backend/
├── src/
│   ├── controllers/
│   │   ├── players.controller.ts            # GET /players/ranking (sin cambios de contrato)
│   │   └── dto/
│   │       └── ranking-jugadores.dto.ts     # JugadorRankingDto, RankingQueryDto
│   ├── marketplace/
│   │   └── marketplace.module.ts            # Inyección de repositorios de balance y orden en QuotesService
│   ├── services/
│   │   ├── base-redis-cache.service.ts      # commandTimeout acotado para degradación rápida ante Redis lento
│   │   ├── marketplace-cache.service.ts     # Lock distribuido single-flight (ADQUIRIDO/OCUPADO/NO_DISPONIBLE)
│   │   ├── quotes.service.ts                # Recorte en memoria, estrategia activa, variaciones en lote, tokens en vivo
│   │   └── oms.service.ts                   # Eliminación de invalidaciones de ranking en compras
│   ├── domain/
│   │   ├── cotizacion.entity.ts             # Método de dominio Cotizacion.calcularVariacionPorcentual
│   │   ├── cotizacion.repository.interface.ts # Firma de obtenerVariacionesPorJugadores y filtro estrategiaId opcional
│   │   ├── balance-token.repository.interface.ts # Firma obtenerBalancesDisponiblesPorJugadores
│   │   └── orden.repository.interface.ts    # Firma obtenerTotalesVentaSecundariaPorJugadores
│   └── data-access/
│       ├── cotizacion.typeorm-repository.ts # SQL en lote con ROW_NUMBER() + filtro estrategiaId opcional
│       ├── balance-token.typeorm-repository.ts # Balances ADMIN filtrados por jugador_id = ANY($2)
│       └── orden.typeorm-repository.ts      # Totales venta secundaria filtrados por jugador_id = ANY($1)
└── test/
    ├── unit/
    │   ├── domain/
    │   │   ├── cotizacion-variacion.spec.ts # Nuevos unitarios de variación en Model
    │   │   └── cotizacion.entity.spec.ts    # Preexistente (preservado intacto)
    │   └── services/
    │       ├── marketplace-cache-single-flight.spec.ts # Nuevos unitarios de lock, timeout y degradación
    │       └── marketplace-cache.service.spec.ts # Preexistente (preservado intacto)
    └── integration/
        └── marketplace/
            ├── quotes-ranking-cache.spec.ts # Nuevos tests de integración con Testcontainers (PostgreSQL + Redis)
            ├── quotes.service.spec.ts       # Tests preexistentes (preservados intactos)
            └── marketplace-repositories.spec.ts # Tests preexistentes (preservados intactos)
```

**Structure Decision**: Arquitectura web existente en `backend/` organizada en capas Controller, Service, Domain y Data Access, con suite de pruebas dividida en `test/unit/` y `test/integration/`.

---

## Complexity Tracking

*No se detectan violaciones a los principios constitucionales.*

| Violación | Por qué es necesaria | Alternativa más simple rechazada porque |
|---|---|---|
| *Ninguna* | N/A | N/A |
