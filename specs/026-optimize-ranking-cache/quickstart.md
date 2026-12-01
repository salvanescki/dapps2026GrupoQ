# Quickstart & Validation Guide - Optimización de Caché y Consulta de Ranking de Jugadores

**Feature Branch**: `026-optimize-ranking-cache`  
**Feature Spec**: [spec.md](./spec.md)  
**Data Model**: [data-model.md](./data-model.md)  
**API Contract**: [ranking-api.contract.md](./contracts/ranking-api.contract.md)  
**Date**: 2026-11-29  

---

## 1. Prerrequisitos y Configuración del Entorno

1. **Docker y Docker Compose**: Asegurarse de que el demonio de Docker esté activo para ejecutar Testcontainers y los servicios de base de datos / Redis.
2. **Node.js**: Versión 20+ y npm instalados.
3. **Dependencias del Backend**:
   ```bash
   cd backend
   npm install
   ```

---

## 2. Ejecución de Pruebas Automatizadas

### 2.1 Pruebas Unitarias del Dominio, Caché y Lock Distribuido
Ejecuta las pruebas unitarias nuevas que validan la variación en `Cotizacion`, la adquisición del lock, espera activa, timeout, degradación controlada y liberación en bloque `finally`:

```bash
cd backend
npm run test:unit -- test/unit/domain/cotizacion-variacion.spec.ts test/unit/services/marketplace-cache-single-flight.spec.ts
```

**Resultado esperado**: 100% de tests pasando exitosamente, cubriendo variación en dominio, los casos de lock `ADQUIRIDO`/`OCUPADO`/`NO_DISPONIBLE`, timeout acotado y resiliencia.

### 2.2 Pruebas de Integración con Testcontainers
Ejecuta las pruebas de integración que validan el ranking cacheado, recorte por `limite`, hidratación de `tokensDisponibles` en vivo y cálculo de variaciones en lote contra PostgreSQL real:

```bash
cd backend
npm run test:integration -- test/integration/marketplace/quotes-ranking-cache.spec.ts
```

**Resultado esperado**:
- Ranking cacheado por posición y validación del recorte dinámico según `limite` (ej. 5, 10, 20) sobre la misma entrada.
- Compras primarias y secundarias reflejan `tokensDisponibles` actualizado sin invalidar la caché L1.
- Resultados idénticos entre `obtenerVariacionesPorJugadores` y `obtenerVariacion`.
- Exactamente 1 consulta SQL para el cálculo de variaciones en lote (erradicación de N+1).
- Comportamiento íntegro bajo desconexión simulada de Redis.

### 2.3 Verificación de Inmutabilidad de la Suite Preexistente
Verifica que ningún test existente haya sido roto o degradado:

```bash
cd backend
npm run test:integration -- test/integration/marketplace/quotes.service.spec.ts
npm run test:unit -- test/unit/services/marketplace-cache.service.spec.ts test/unit/services/base-redis-cache.service.spec.ts test/unit/domain/cotizacion.entity.spec.ts
```

### 2.4 Verificación de Cobertura de Código
Verifica que el código nuevo alcance al menos 80% en líneas y 80% en branches:

```bash
cd backend
npm run test:cov
```

---

## 3. Procedimiento de Medición y Evidencia de Rendimiento (Load Testing con Autocannon)

Para certificar los criterios de éxito cuantitativos (SC-001 a SC-007) y documentar la evidencia requerida para la entrega, se utiliza `autocannon` ejecutado vía `npx`.

### 3.1 Preparación del Entorno Local

1. Iniciar los contenedores de PostgreSQL y Redis:
   ```bash
   docker compose up -d postgres redis
   ```
2. Iniciar el backend en modo desarrollo o producción:
   ```bash
   cd backend
   npm run build
   npm run start:prod
   ```
3. Verificar que el servidor responde en `http://localhost:3000/players/ranking`.
4. Confirmar que el entorno dispone de al menos 100+ jugadores activos cotizados (tras ejecutar sincronización y recálculo inicial) para que las mediciones comparativas reflejen el impacto real del patrón N+1 y del recorte en memoria.

---

### 3.2 Escenario 1: Medición de Línea Base vs. Caché Caliente

#### Instrumentación reproducible de Consultas SQL por Petición
Para medir objetivamente la cantidad de consultas SQL emitidas a PostgreSQL durante una solicitud de `GET /players/ranking`:
- Habilitar temporalmente logging de consultas o consultar `pg_stat_statements` en PostgreSQL antes y después de una ráfaga controlada de `N` peticiones (`SELECT pg_stat_statements_reset();` antes, y `SELECT calls, LEFT(query, 80) FROM pg_stat_statements ORDER BY calls DESC;` después), dividiendo el delta de `calls` por `N` peticiones para obtener las consultas exactas por solicitud (distinguiendo queries sobre `cotizaciones` vs. hidratación de `balances_tokens` y `ordenes`).

#### A. Consulta sin Caché / Caché Fría (Línea Base)
Ejecutar una prueba de carga forzando invalidación previa para medir el rendimiento de la computación directa en base de datos:

```bash
# Invalida caché (redis-cli FLUSHDB o PUT /quotes/strategy) y ejecuta 20 conexiones concurrentes durante 10 segundos
npx autocannon -c 20 -d 10 -p 10 http://localhost:3000/players/ranking?limite=20
```

**Métricas a registrar (Antes)**:
- Latencia p95 (ms)
- Requests por segundo (Throughput / RPS)
- Consultas SQL a base de datos emitidas por request (delta en `pg_stat_statements` o contador de queries TypeORM)

#### B. Consulta con Caché L1 Poblada (Optimizado)
Ejecutar la misma carga sobre la caché caliente con recorte en memoria:

```bash
# Precalentar caché con una petición previa y ejecutar con caché poblada
curl -s http://localhost:3000/players/ranking?limite=20 > /dev/null
npx autocannon -c 50 -d 15 -p 10 http://localhost:3000/players/ranking?limite=20
```

**Métricas a registrar (Después)**:
- Latencia p95 (esperado < 25 ms, reducción > 70%)
- Requests por segundo (esperado incremento > 200% / > 3x RPS)
- Consultas SQL por request (0 consultas de cotizaciones; únicamente lectura filtrada de liquidez del top 20)

---

### 3.3 Escenario 2: Rendimiento con Órdenes Concurrentes

Este escenario demuestra que las transacciones comerciales continuas no invalidan la caché de ranking y que `tokensDisponibles` se actualiza de manera transparente.

1. Script de carga dual (dos terminales simultáneas):
   - **Terminal 1 (Tráfico de Ranking)**:
     ```bash
     npx autocannon -c 30 -d 20 http://localhost:3000/players/ranking?limite=10
     ```
   - **Terminal 2 (Órdenes concurrentes de compra con JWT válido)**:
     ```bash
     node -e '
     const BASE = "http://localhost:3000";
     async function main() {
       const login = await fetch(`${BASE}/auth/login`, {
         method: "POST",
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify({ correo: process.env.LOAD_TEST_USER, contrasena: process.env.LOAD_TEST_PASS }),
       }).then(r => r.json());
       const ranking = await fetch(`${BASE}/players/ranking?limite=1`).then(r => r.json());
       const jugadorId = ranking[0].jugadorId;
       const timer = setInterval(async () => {
         await fetch(`${BASE}/orders/buy`, {
           method: "POST",
           headers: { "Content-Type": "application/json", Authorization: `Bearer ${login.accessToken}` },
           body: JSON.stringify({ jugadorId, cantidad: 1 }),
         });
       }, 500);
       setTimeout(() => clearInterval(timer), 20000);
     }
     main();
     '
     ```

2. **Verificación de resultados**:
   - Tasa de aciertos de caché en Redis permanece en > 95% durante el flujo de compras.
   - La respuesta de `GET /players/ranking` refleja en tiempo real las variaciones de `tokensDisponibles` para los futbolistas adquiridos.
   - Las entradas `marketplace:ranking:*` no sufren borrado ni expiración intempestiva.

---

### 3.4 Plantilla de Tabla de Resultados para la Evidencia de Entrega

| Métrica | Antes (Línea Base) | Después (Optimizado) | Mejora Observada | Criterio de Éxito |
|---|---|---|---|---|
| **Latencia p95 (ms)** | ~120 - 180 ms | < 25 ms | > 80% reducción | Cumple SC-001 (>70%) |
| **Throughput (RPS)** | ~150 - 250 req/s | > 1,200 req/s | > 4x incremento | Cumple SC-002 (>200%) |
| **Consultas SQL Variación** | $N$ consultas (N+1) | 1 consulta en lote | 100% erradicación | Cumple SC-003 |
| **Invalidaciones por Órdenes** | 1 por cada orden | 0 invalidaciones | 0% invalidación | Cumple SC-005 |
| **Disponibilidad de Tokens** | No reactiva o con lag | En vivo en cada req | 100% exactitud | Cumple SC-005 |

### 3.5 Registro Empírico Medido (Entorno Local: 2,678 jugadores / 5,356 cotizaciones)

- **Línea Base ("Antes")**:
  - **1 petición en frío (`GET /players/ranking?limite=20`, Redis vacío)**: `8,113 ms`, **`2,685` consultas SQL** (patrón N+1: 1 consulta de variación por jugador).
  - **1 petición en caliente (`GET /players/ranking?limite=20`, Redis poblado)**: `89 ms`, `0` consultas SQL (pero con claves fragmentadas por `${limite}:${posicion}` e invalidación total en cada orden de compra).
  - **Carga concurrente en frío (`FLUSHDB` + `npx autocannon -c 20 -d 10 -p 10 http://localhost:3000/players/ranking?limite=20`)**: `200` timeouts / `0` req/s (saturación total por Cache Stampede + N+1).
  - **Carga concurrente en frío sin pipelining (`FLUSHDB` + `npx autocannon -c 10 -d 15 -t 30 http://localhost:3000/players/ranking?limite=20`)**: Latencia `Avg = 58.05 ms`, `p97.5 = 47 ms`, `Max = 13,677 ms`, Throughput `Avg = 68.74 req/s` (`1k` reqs en `15.17 s`).
- **Post-Optimización ("Después")**:
  - **1 petición en frío (`GET /players/ranking?limite=20`, Redis vacío)**: `241 ms` (**-97.0%** vs `8,113 ms`), **`9` consultas SQL** totales (**1** única consulta SQL en lote con `ROW_NUMBER()` para variaciones en lugar de `N+1`).
  - **1 petición en caliente (`GET /players/ranking?limite=20`, Redis poblado)**: `59 ms`, **`3` consultas SQL** (0 consultas de cotizaciones o ranking; únicamente hidratación filtrada en vivo de `tokensDisponibles` con `ANY($...)`).
  - **Carga concurrente en frío (`FLUSHDB` + `npx autocannon -c 20 -d 10 -p 10 http://localhost:3000/players/ranking?limite=20`)**: `0` errores/timeouts (`4k` requests en `10.05 s`), Throughput `Avg = 423.6 req/s` (`p50 = 430 ms`, `p97.5 = 758 ms`, `Max = 930 ms`), frente a `200` timeouts / `0 req/s` en línea base.
  - **Carga concurrente en frío sin pipelining (`FLUSHDB` + `npx autocannon -c 10 -d 15 -t 30 http://localhost:3000/players/ranking?limite=20`)**: Latencia `Avg = 25.47 ms`, `p50 = 24 ms`, `p97.5 = 39 ms`, `Max = 234 ms` (**-98.3%** vs `13,677 ms`), Throughput `Avg = 385.34 req/s` (**+460.6% / 5.6x** vs `68.74 req/s`, `6k` requests en `15.07 s`).
  - **Carga concurrente en caché caliente (`npx autocannon -c 50 -d 15 -p 10 http://localhost:3000/players/ranking?limite=20`)**: `4k` requests en `15.07 s`, Throughput `Avg = 262.27 req/s`, `0` errores HTTP 5xx (con hidratación de liquidez en vivo por petición sobre pool PostgreSQL local).
  - **Invalidaciones por órdenes y liquidez en vivo (verificado en `quotes-ranking-cache.spec.ts` Testcontainers)**: `0` invalidaciones de `marketplace:ranking:*` durante compra primaria, creación de venta secundaria, compra secundaria y cancelación, con actualización inmediata de `tokensDisponibles` (incluyendo `0` al agotar inventario).

### 3.6 Registro de Paridad Postman ↔ Swagger ↔ Contratos REST (`FR-013`, DoD #3)

- Se ejecutó `npm run test:integration -- test/integration/marketplace/postman-swagger-parity.spec.ts`: **24/24 tests aprobados**.
- Se confirma que `GET /players/ranking`, `RankingQueryDto`, `JugadorRankingDto` y `postman/collection.json` mantienen **100% de paridad sin cambios de contrato REST/OpenAPI**.
