# Phase 0: Research & Technical Decisions - Optimización de Caché y Consulta de Ranking de Jugadores

**Feature Branch**: `026-optimize-ranking-cache`  
**Feature Spec**: [spec.md](./spec.md)  
**Date**: 2026-11-29  

---

## 1. Contexto y Objetivos Técnicos

El endpoint `GET /players/ranking` es la ruta de más alta frecuencia del marketplace. La implementación previa adolecía de cuatro ineficiencias estructurales:
1. **Multiplicación de claves de caché**: Claves formadas como `${limite}:${posicion || 'TODOS'}`. Si diferentes clientes solicitaban `limite=10`, `limite=20` o `limite=50`, se generaban entradas separadas y recálculos duplicados para el mismo top posicional.
2. **Invalidaciones innecesarias en cada transacción comercial**: Cada orden de compra primaria o secundaria invalidaba todo el caché de rankings (`invalidarRanking`), a pesar de que el valor, score y variación de los futbolistas no cambian con las transacciones; únicamente cambia la cantidad de tokens disponibles.
3. **Consultas N+1 de variación en BD**: Durante el recálculo, se ejecutaba un `Promise.all` con llamadas individuales a `cotizacionRepo.obtenerVariacion(jugador.id)` por cada jugador activo.
4. **Cache Stampede (Avalancha de consultas)**: Ante un caché frío o invalidado, ráfagas concurrentes ejecutaban múltiples recálculos completos simultáneamente sobre la base de datos relacional.

A continuación se documentan las decisiones de arquitectura, algoritmos y patrones elegidos para resolver cada problemática respetando la Constitución del proyecto (Arquitectura en 5 capas, Backend Stateless, Inmutabilidad de tests preexistentes, umbral de cobertura >=80%).

---

## 2. Decisiones de Investigación y Diseño

### Decisión 1: Estructura de Claves y Partición de Caché por Posición

- **Decisión**:
  - Almacenar exactamente una única clave por posición táctica:
    - `marketplace:ranking:TODOS`
    - `marketplace:ranking:Portero`
    - `marketplace:ranking:Defensa`
    - `marketplace:ranking:Mediocampista`
    - `marketplace:ranking:Delantero`
  - Cada entrada almacena el top 100 precalculado para esa categoría.
  - El parámetro `limite` solicitado por el cliente (por defecto 20, entre 1 y 100) se resuelve en memoria en `QuotesService` aplicando `slice(0, limite)` sobre el top 100 obtenido.
  - La clave de caché no contiene el identificador ni la versión de la estrategia activa. La vigencia de la estrategia se garantiza mediante invalidación reactiva al cambiar la estrategia o al completar el recálculo masivo de cotizaciones.
  - La API pública de `MarketplaceCacheService` conserva exactamente `guardarRanking(clave, datos, ttlSegundos?)`, `obtenerRanking<T>(clave)` e `invalidarRanking()`. En `invalidarRanking()`, se mantiene el borrado por patrón `marketplace:ranking:*` utilizando `KEYS` + `DEL` para cumplir con las aserciones de `base-redis-cache.service.spec.ts`.
- **Rationale**:
  - El número de posiciones tácticas es finito y acotado (máximo 5 claves simultáneas). El costo de `KEYS` sobre 5 claves en Redis es del orden de microsegundos, asegurando máxima compatibilidad sin impacto de rendimiento.
  - El recorte en memoria de una lista de 100 elementos toma < 0.05 ms, eliminando completamente la fragmentación de memoria en Redis y aumentando la tasa de aciertos de caché (hit ratio) a más del 95% bajo tráfico mixto.
- **Alternativas consideradas**:
  - *Incluir estrategia en la clave (`marketplace:ranking:{estrategia}:{posicion}`)*: Descartada porque generaría claves huérfanas en Redis tras cada cambio de estrategia y complicaría la invalidación por patrón sin aportar valor, ya que solo existe una estrategia activa en el sistema a la vez.
  - *Migrar de KEYS a SCAN en `invalidarRanking`*: Descartada porque rompería las expectativas explícitas del test unitario existente `base-redis-cache.service.spec.ts`, violando el Principio Constitucional IV (Inmutabilidad de tests existentes).

---

### Decisión 2: Desacoplamiento de Tokens Disponibles (Hidratación en Vivo)

- **Decisión**:
  - El payload persistido en la caché L1 (`ElementoRankingBase`) **NO** incluye `tokensDisponibles`. Contiene exclusivamente los atributos derivados de las cotizaciones y metadatos del jugador:
    - `posicionRanking`: número de posición (1..100)
    - `jugadorId`: UUID del futbolista
    - `nombre`: nombre del futbolista
    - `posicion`: posición táctica
    - `equipoNombre`: nombre del club o equipo
    - `score`: score de desempeño calculado
    - `cotizacionActual`: valor económico oficial vigente
    - `variacionPorcentual`: variación porcentual respecto a la cotización previa
    - `estrategiaId`: identificador de la estrategia ('GLOBAL' | 'POSICIONAL')
    - `estrategiaVersion`: versión de la estrategia ('GLOBAL_v1' | 'POSICIONAL_v1')
  - Tras obtener el top N (ya sea recuperado de la caché o calculado en frío y recortado por `limite`), `QuotesService` hidrata `tokensDisponibles` en vivo únicamente para los `jugadorIds` de ese top N.
  - Se encapsulan las dos consultas filtradas en la capa Data Access detrás de interfaces del dominio (Principio I):
    1. `IBalanceTokenRepository.obtenerBalancesDisponiblesPorJugadores(usuarioId, jugadorIds)` en `BalanceTokenTypeOrmRepository`: `SELECT jugador_id, cantidad_disponible FROM balances_tokens WHERE usuario_id = $1 AND jugador_id = ANY($2)`
    2. `IOrdenRepository.obtenerTotalesVentaSecundariaPorJugadores(jugadorIds)` en `OrdenTypeOrmRepository`: `SELECT jugador_id, COALESCE(SUM(cantidad_restante), 0) AS total_secundario FROM ordenes WHERE tipo = 'VENTA' AND estado IN ('PENDIENTE', 'PARCIAL') AND jugador_id = ANY($1) GROUP BY jugador_id`
  - Ambos repositorios se inyectan en `QuotesService` mediante `@Optional() @Inject(...)` al final del constructor (cableados en `MarketplaceModule`), manteniendo compatibilidad con invocaciones manuales previas en tests preexistentes y degradando `tokensDisponibles` a `0` con log `WARN` si ocurriese un fallo transitorio de consulta de liquidez.
  - Se eliminan las dos llamadas a `this.cacheService.invalidarRanking()` presentes en `oms.service.ts` (en `ejecutarCompraPrimaria` y en `ejecutarCompraSecundaria`).
- **Rationale**:
  - Las transacciones de compra y venta en el OMS modifican únicamente balances y órdenes activas; no alteran cotizaciones, scores, variaciones ni el orden relativo del ranking.
  - Al no invalidar el caché en cada orden, el ranking se mantiene en memoria L1 durante picos de transacciones comerciales.
  - Al consultar balances y órdenes secundarias filtrando con `jugador_id = ANY(...)` para solo 10 a 20 jugadores en vez de hacer escaneo completo de la tabla, la consulta SQL de hidratación toma < 2 ms.
- **Alternativas consideradas**:
  - *Calcular `tokensDisponibles` dentro del top cacheado y actualizar parcialmente la clave de Redis*: Descartada por complejidad operativa (requeriría atomicidad de lectura-modificación en Redis o locks distribuidos) y porque viola la pureza de la caché del ranking.
  - *Conservar la consulta global de todos los balances y órdenes de venta*: Descartada por ineficiente; a medida que crecen los balances y el historial de órdenes, el tiempo de agregación sin filtro degradaría el endpoint.

---

### Decisión 3: Consulta de Variaciones en Lote en Persistencia (Anti N+1)

- **Decisión**:
  - Incorporar a `cotizacion.repository.interface.ts`:
    ```typescript
    obtenerVariacionesPorJugadores(jugadorIds: string[]): Promise<Map<string, number>>;
    ```
  - Implementar en `cotizacion.typeorm-repository.ts` utilizando una sola consulta SQL optimizada mediante Common Table Expression (CTE) y la función de ventana `ROW_NUMBER()` sobre las últimas dos cotizaciones de cada jugador:
    ```sql
    WITH ranked AS (
      SELECT
        jugador_id,
        valor,
        ROW_NUMBER() OVER (
          PARTITION BY jugador_id
          ORDER BY fecha_cotizacion DESC
        ) AS rn
      FROM cotizaciones
      WHERE jugador_id = ANY($1)
    )
    SELECT
      c1.jugador_id AS "jugadorId",
      c1.valor AS "valorActual",
      c2.valor AS "valorPrevio"
    FROM (SELECT jugador_id, valor FROM ranked WHERE rn = 1) c1
    LEFT JOIN (SELECT jugador_id, valor FROM ranked WHERE rn = 2) c2
      ON c1.jugador_id = c2.jugador_id;
    ```
  - Extraer la fórmula única de cálculo y redondeo al Model (`Cotizacion.calcularVariacionPorcentual(valorActual, valorPrevio)` en `backend/src/domain/cotizacion.entity.ts`) para cumplir estrictamente los Principios I y II de la Constitución y eliminar duplicación entre `obtenerVariacion` y `obtenerVariacionesPorJugadores`:
    ```typescript
    // En Cotizacion (domain/cotizacion.entity.ts):
    public static calcularVariacionPorcentual(
      valorActual: number,
      valorPrevio: number | null,
    ): number {
      if (valorPrevio === null || valorPrevio <= 0) return 0.0;
      const diff = valorActual - valorPrevio;
      const variacion = (diff / valorPrevio) * 100;
      return Math.round((variacion + Number.EPSILON) * 100) / 100;
    }
    ```
  - Si un jugador tiene solo 1 cotización registrada, `valorPrevio` es `null` y su variación es `0.0`.
  - Además, incorporar el parámetro opcional `estrategiaId?: EstrategiaId` en `obtenerUltimasPorJugadores(jugadorIds, estrategiaId?)` para que `QuotesService.calcularTop100Base` consulte exclusivamente cotizaciones de la estrategia activa vigente sin alterar el comportamiento de llamadores previos (`EquipoSemanalService`).
  - El método preexistente `obtenerVariacion(jugadorId: string)` conserva intacta su firma pública reutilizando el helper de `Cotizacion`, preservando la suite preexistente (`marketplace-repositories.spec.ts`).
  - En `QuotesService.obtenerRanking`, se reemplaza el bucle `Promise.all` con N consultas individuales por una única llamada a `obtenerVariacionesPorJugadores` sobre los `jugadorIds` del top 100 ordenado.
- **Rationale**:
  - Reduce la cantidad de consultas de variaciones de $N$ a exactamente 1, independientemente de la cantidad de jugadores evaluados.
  - El uso de índices existentes en `cotizaciones (jugador_id, fecha_cotizacion DESC)` hace que el CTE ejecute una búsqueda de índice extremadamente rápida en PostgreSQL.
- **Alternativas consideradas**:
  - *Usar la función de ventana `LAG()`*: Evaluada pero descartada en favor de `ROW_NUMBER()` particionado, ya que `ROW_NUMBER() <= 2` permite limitar el conjunto de datos de forma más predecible y evita escanear el historial completo de cotizaciones de cada jugador cuando existen cientos de registros históricos.

---

### Decisión 4: Mecanismo Single-Flight contra Cache Stampede (Backend Stateless)

- **Decisión**:
  - Implementar en `MarketplaceCacheService` un mecanismo de exclusión mutua distribuido mediante Redis utilizando `SET key token NX PX ttlMs`:
    - Clave de lock: `marketplace:ranking-lock:{posicion|TODOS}`
    - TTL de lock: 3000 ms (tiempo suficiente para computar el ranking en frío sin riesgo de retención indefinida).
    - Token de lock: identificador unívoco aleatorio (ej. UUID v4 o timestamp + random).
  - Métodos provistos en `MarketplaceCacheService`:
    - `adquirirLockRanking(posicion: string, ttlMs?: number): Promise<string | null>`
    - `liberarLockRanking(posicion: string, token: string): Promise<void>`
    - `esperarRanking<T>(posicion: string, maxEsperaMs?: number, intervaloMs?: number): Promise<T | null>`
    - `obtenerOCalcularRanking<T>(posicion: string, calcularFn: () => Promise<T>, ttlSegundos?: number): Promise<T>`
  - Flujo de orquestación en `obtenerOCalcularRanking` diferenciando contención (`OCUPADO`) de falla/indisponibilidad (`NO_DISPONIBLE`):
    1. Intento de lectura de caché (`obtenerRanking`). Si hay *hit*, retornar de inmediato.
    2. Si hay *miss*, intentar adquirir lock atómico diferenciando 3 resultados internos (`ADQUIRIDO`, `OCUPADO`, `NO_DISPONIBLE`), exponiendo también `adquirirLockRanking` para compatibilidad contractual.
    3. Si el resultado es `NO_DISPONIBLE` (`redisClient === null`, método `.set` ausente como en mocks parciales de tests previos, error de conexión o `commandTimeout` acotado): registrar `recordCacheFallback('marketplace')` e invocar `calcularFn()` inmediatamente sin esperar `1500 ms`.
    4. Si el resultado es `ADQUIRIDO`:
       - Doble comprobación de caché (*double-checked locking*).
       - Invocar `calcularFn()`.
       - Persistir en caché mediante `guardarRanking` únicamente si el resultado no es un arreglo vacío.
       - En bloque `finally`, invocar `liberarLockRanking` con script Lua atómico (y fallback seguro sin lanzar excepciones).
    5. Si el resultado es `OCUPADO` (otra solicitud está recalculando):
       - Esperar activamente con reintentos cortos (`esperarRanking` leyendo `redisClient.get` directamente cada 50 ms hasta un máximo de 1500 ms, sin registrar falsos `miss` en Prometheus en cada tick).
       - Si aparece el resultado en caché dentro de la ventana de espera, retornarlo registrando `hit`.
       - Si vence el tiempo de espera, proceder a ejecutar `calcularFn()` directamente como fallback sin lanzar error al cliente.
    6. **Degradación controlada ante timeouts**: `BaseRedisCacheService` configura `commandTimeout` acotado (ej. `150 ms`) para garantizar que comandos colgados degraden dentro del presupuesto de `< 200 ms`.
    7. **Backend Stateless**: No se utilizan `Map` en memoria, variables globales ni estado persistente entre peticiones en el proceso de Node.js. Toda la sincronización se realiza en Redis.
- **Rationale**:
  - Bajo una ráfaga simultánea de 50 peticiones concurrentes con caché fría, exactamente 1 solicitud toma el lock y calcula contra la base de datos, mientras las otras 49 esperan y leen el resultado recién cacheado.
  - La liberación en `finally` y el TTL corto de 3 segundos garantizan que si un proceso falla o se reinicia durante el cálculo, el sistema se autorrecupera rápidamente.
- **Alternativas consideradas**:
  - *Usar promesas compartidas en memoria de Node.js (in-process single-flight)*: Descartada de plano porque viola el principio fundamental de la Constitución (I. Arquitectura en 5 Capas y Backend Stateless) y no funciona en entornos con múltiples instancias o réplicas de contenedores.
  - *Algoritmo Redlock completo*: Innecesario y sobrediseñado para una caché L1 con instancia única o cluster de Redis; `SET NX PX` con token y liberación segura es el estándar de la industria recomendado por Redis.

---

### Decisión 5: Estrategia de Testing (Testcontainers & Unitarios)

- **Decisión**:
  - Respetar de forma irrestricta la **Inmutabilidad de Tests Preexistentes** (Principio Constitucional IV): ninguna prueba existente en `backend/test/` será alterada ni eliminada.
  - **Nuevos Tests de Integración (`backend/test/integration/marketplace/quotes-ranking-cache.spec.ts`)**:
    - Ejecución sobre PostgreSQL (`MarketplaceTestDatabaseHelper`) y Redis (`GenericContainer('redis:7-alpine')` vía `testcontainers`) reales.
    - Escenario 1: Ranking cacheado por posición y validación del recorte dinámico según `limite` (ej. 5, 10, 20) sobre la misma entrada.
    - Escenario 2: Creación de órdenes de compra primarias y secundarias y verificación de que `tokensDisponibles` refleja la nueva liquidez en vivo mientras cotización, score y variación se sirven desde la caché sin invalidarla (incluyendo degradación a `0` ante fallo transitorio de liquidez).
    - Escenario 3: Equivalencia de resultados entre `obtenerVariacionesPorJugadores` y `obtenerVariacion`.
    - Escenario 4: Verificación de que la obtención de variaciones para múltiples jugadores ejecuta exactamente 1 consulta SQL.
    - Escenario 5: Criterios deterministas de ordenamiento y desempate (cotización DESC, score DESC, nombre ASC).
    - Escenario 6: Degradación controlada cuando Redis está caído o inaccesible (retorno íntegro desde BD) y recuperación automática al restablecerse.
  - **Nuevos Tests Unitarios (`backend/test/unit/services/marketplace-cache-single-flight.spec.ts` y `backend/test/unit/domain/cotizacion-variacion.spec.ts`)**:
    - `cotizacion-variacion.spec.ts`: Reglas puras de `Cotizacion.calcularVariacionPorcentual` (variación positiva, negativa, `valorPrevio = null`, `valorPrevio <= 0`, redondeo).
    - `marketplace-cache-single-flight.spec.ts`:
      - Prueba 1: Lock adquirido exitosamente cuando la clave no existe.
      - Prueba 2: Lock ocupado (`OCUPADO`) con reintentos de espera que recuperan el dato cuando el lock se libera y el caché se puebla.
      - Prueba 3: Lock vencido (timeout de espera) que degrada a cómputo directo.
      - Prueba 4: Estado `NO_DISPONIBLE` (`redisClient = null`, método `.set` ausente, error de conexión o comando lento por timeout) que degrada de inmediato sin esperar 1500 ms y sin arrojar excepciones.
      - Prueba 5: Garantía de liberación del lock en bloque `finally`.
  - Asegurar cobertura >= 80% en líneas y branches para todo el código nuevo.
- **Rationale**:
  - Cumple estrictamente con los Principios III, IV y VI de la Constitución.

---

### Decisión 6: Procedimiento de Medición y Evidencia de Rendimiento

- **Decisión**:
  - Diseñar un procedimiento automatizado de pruebas de carga con `autocannon` ejecutable mediante `npx autocannon`.
  - Evaluar dos escenarios de carga:
    1. Escenario A: `GET /players/ranking` con caché fría vs. caché caliente.
    2. Escenario B: `GET /players/ranking` con órdenes concurrentes de compra y venta.
  - Registrar métricas objetivas de:
    - Latencia p95 (ms).
    - Requests por segundo (RPS).
    - Cantidad de consultas a la base de datos por solicitud.
  - Documentar el instructivo paso a paso y los resultados en `quickstart.md`.
- **Rationale**:
  - Provee la evidencia cuantitativa requerida por los criterios de éxito (SC-001 a SC-007) y por la entrega del proyecto.

---

## 3. Estado de Clarificaciones

Todas las posibles dudas o incógnitas técnicas han sido investigadas y resueltas con base en la base de código actual y la Constitución:
- `NEEDS CLARIFICATION`: Ninguno pendiente. Todo el alcance técnico y las firmas de métodos están 100% determinados.
