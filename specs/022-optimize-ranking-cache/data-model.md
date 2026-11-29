# Phase 1: Data Model - Optimización de Caché y Consulta de Ranking de Jugadores

**Feature Branch**: `022-optimize-ranking-cache`  
**Feature Spec**: [spec.md](./spec.md)  
**Date**: 2026-11-29  

---

## 1. Entidades y Modelos de Datos

### 1.1 ElementoRankingBase (Estructura de Caché L1 en Redis)

Estructura persistida en la capa de acceso rápido (Redis) bajo la clave `marketplace:ranking:{posicion|TODOS}`. Representa los datos del ranking dependientes exclusivamente de las cotizaciones oficiales de los futbolistas.

> **Importante**: No contiene `tokensDisponibles` para desacoplar el ciclo de vida del ranking de las transacciones comerciales.

| Campo | Tipo | Nullable | Descripción |
|---|---|---|---|
| `posicionRanking` | `number` | No | Posición ordinal en el ranking (1 a 100) |
| `jugadorId` | `string` (UUID v4) | No | Identificador único del futbolista |
| `nombre` | `string` | No | Nombre del futbolista |
| `posicion` | `string` | No | Posición táctica ('Portero', 'Defensa', 'Mediocampista', 'Delantero') |
| `equipoNombre` | `string` | No | Nombre oficial del club o equipo |
| `score` | `number` | No | Score de rendimiento calculado por la estrategia activa (4 decimales) |
| `cotizacionActual` | `number` | No | Valor económico de la cotización oficial vigente (2 decimales) |
| `variacionPorcentual` | `number` | No | Variación porcentual calculada frente a la cotización previa (2 decimales) |
| `estrategiaId` | `string` | No | Identificador de la estrategia con la que se cotizó ('GLOBAL' o 'POSICIONAL') |
| `estrategiaVersion` | `string` | No | Versión específica de la estrategia (ej. 'GLOBAL_v1', 'POSICIONAL_v1') |

**Invariantes y Reglas de Validación**:
- El array cacheado contiene hasta 100 elementos ordenados descendentemente por:
  1. `cotizacionActual` DESC
  2. `score` DESC
  3. `nombre` ASC (desempate alfabético determinista)
- `posicionRanking` es un entero secuencial de 1 a N.
- `variacionPorcentual` es `0.0` si el jugador posee una única cotización histórica o si el valor previo fue 0.

---

### 1.2 JugadorRankingDto (Contrato de Respuesta HTTP)

DTO de respuesta entregado por el endpoint `GET /players/ranking`. Resulta de la hidratación en vivo del atributo `tokensDisponibles` sobre el recorte de `ElementoRankingBase`.

```typescript
export class JugadorRankingDto {
  posicionRanking: number;
  jugadorId: string;
  nombre: string;
  posicion: string;
  equipoNombre: string;
  score: number;
  cotizacionActual: number;
  variacionPorcentual: number;
  estrategiaId: string;
  estrategiaVersion: string;
  tokensDisponibles: number; // Hidratado en tiempo real
}
```

| Campo | Tipo | Validación | Descripción |
|---|---|---|---|
| `tokensDisponibles` | `number` | Entero >= 0 | Suma del inventario primario no vendido (en posesión del ADMIN) + remanentes en órdenes de venta activas (`PENDIENTE` o `PARCIAL`) en el mercado secundario. |

---

### 1.3 RegistroVariacionCotizacion (Modelo Intermedio de Data Access)

Estructura devuelta por la consulta de ventana SQL en `CotizacionTypeOrmRepository.obtenerVariacionesPorJugadores(jugadorIds: string[])`.

```typescript
export interface RegistroVariacionRaw {
  jugadorId: string;
  valorActual: string | number;
  valorPrevio: string | number | null;
}
```

**Mapeo de Dominio**:
- Calculado exclusivamente mediante `Cotizacion.calcularVariacionPorcentual(valorActual, valorPrevio)` en `backend/src/domain/cotizacion.entity.ts`:
  - Si `valorPrevio === null` o `Number(valorPrevio) <= 0`: `variacion = 0.0`.
  - En otro caso:
    $$\text{diff} = \text{valorActual} - \text{valorPrevio}$$
    $$\text{variacion} = \frac{\text{diff}}{\text{valorPrevio}} \times 100$$
    $$\text{variacionPorcentual} = \frac{\text{round}((\text{variacion} + \epsilon) \times 100)}{100}$$
- Se almacena en un `Map<string, number>` donde la clave es el `jugadorId`.

---

### 1.4 Estado de Sincronización de Concurrencia (Redis Lock Model)

Mecanismo de exclusión mutua distribuido para evitar Cache Stampede en el recálculo de ranking.

| Atributo | Valor / Formato |
|---|---|
| **Clave de Lock** | `marketplace:ranking-lock:{posicion\|TODOS}` |
| **Comando de Adquisición** | `SET key token NX PX 3000` |
| **Valor (Token)** | UUID v4 generado por el proceso cliente |
| **TTL** | 3000 ms (auto-expiración de seguridad) |
| **Comando de Liberación** | Script Lua atómico de verificación de token (`eval`) + fallback seguro en bloque `finally` |
| **Estados de Adquisición** | `ADQUIRIDO` (ejecuta cálculo), `OCUPADO` (espera por polling), `NO_DISPONIBLE` (degradación inmediata sin polling) |
| **Reintentos de Espera** | Sondeo directo con `redisClient.get` cada 50 ms hasta un timeout máximo de 1500 ms (solo en estado `OCUPADO`) |
| **Timeout de Comando Redis** | Acotado (`150 ms` vía `commandTimeout` / `Promise.race`) para degradación rápida ante Redis lento |

---

## 2. Diagrama de Relaciones de Entidades y Flujo de Datos

```mermaid
flowchart TD
    subgraph Client["Cliente / Frontend"]
        Req["GET /players/ranking?limite=20&posicion=Delantero"]
    end

    subgraph Service["QuotesService"]
        CheckCache["MarketplaceCacheService.obtenerOCalcularRanking('Delantero')"]
        Slice["Recorte en Memoria: slice(0, 20)"]
        Hydrate["IBalanceTokenRepository & IOrdenRepository<br/>Filtrado por jugador_id = ANY(slicedIds)"]
        Resp["Retornar JugadorRankingDto[] con tokensDisponibles en vivo"]
    end

    subgraph CacheLayer["Redis L1 Cache"]
        Key["marketplace:ranking:Delantero<br/>(Top 100 ElementoRankingBase[])"]
        Lock["marketplace:ranking-lock:Delantero<br/>(SET NX PX 3000)"]
    end

    subgraph DB["PostgreSQL (Persistencia Primaria)"]
        Cotiz["cotizaciones (estrategia activa + obtenerVariacionesPorJugadores con ROW_NUMBER)"]
        Balances["balances_tokens (repositorio filtrado por ADMIN y jugador_id = ANY)"]
        Orders["ordenes (repositorio tipo='VENTA', estado IN ('PENDIENTE','PARCIAL'))"]
    end

    Req --> CheckCache
    CheckCache -- "Hit" --> Slice
    CheckCache -- "Miss" --> Lock
    Lock -- "ADQUIRIDO" --> Cotiz
    Lock -- "OCUPADO" --> Wait["Polling directo 50ms (max 1500ms)"]
    Lock -- "NO_DISPONIBLE" --> Cotiz
    Wait -- "Hit" --> Slice
    Wait -- "Timeout" --> Cotiz
    Cotiz --> Key
    Key --> Slice
    Slice --> Hydrate
    Hydrate --> Balances
    Hydrate --> Orders
    Balances --> Resp
    Orders --> Resp
```

---

## 3. Matriz de Estados e Invalidación

| Evento del Sistema | Efecto en Caché de Ranking | Motivo |
|---|---|---|
| **Creación de Orden de Compra Primaria** | **Sin efecto** (Caché preservado) | No altera cotizaciones ni scores. Los tokens disponibles se calculan en vivo. |
| **Creación de Orden de Compra Secundaria** | **Sin efecto** (Caché preservado) | No altera cotizaciones ni scores. |
| **Creación de Orden de Venta Secundaria** | **Sin efecto** (Caché preservado) | No altera cotizaciones ni scores. |
| **Cancelación de Orden de Venta** | **Sin efecto** (Caché preservado) | No altera cotizaciones ni scores. |
| **Cambio de Estrategia Activa (`PUT /quotes/strategy`)** | **Invalidación Total** (`invalidarRanking()`) | Altera las fórmulas de score y cotización de todos los jugadores. |
| **Recálculo Masivo de Cotizaciones (`POST /quotes/recalculate`)** | **Invalidación Total** (`invalidarRanking()`) | Publica nuevos precios, scores y variaciones de cotización. |
| **Falla / Caída de Conexión a Redis** | **Degradación Controlada** | Omite lectura/escritura de caché y genera la respuesta consultando PostgreSQL directamente. |
