# Quickstart & Validation Guide - Optimización de Caché y Consulta de Ranking de Jugadores

**Feature Branch**: `022-optimize-ranking-cache`  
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

### 2.1 Pruebas Unitarias del Caché y Lock Distribuido
Ejecuta las pruebas unitarias que validan la adquisición del lock, espera activa, expiración, degradación controlada y liberación en bloque `finally`:

```bash
cd backend
npm run test:unit -- test/unit/services/marketplace-cache.service.spec.ts
```

**Resultado esperado**: 100% de tests pasando exitosamente, cubriendo los 5 casos de lock y resiliencia.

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
npm run test:unit -- test/unit/services/base-redis-cache.service.spec.ts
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
3. Verificar que el servidor responde en `http://localhost:3000/api/v1/players/ranking`.

---

### 3.2 Escenario 1: Medición de Línea Base vs. Caché Caliente

#### A. Consulta sin Caché / Caché Fría (Línea Base)
Ejecutar una prueba de carga forzando invalidación previa para medir el rendimiento de la computación directa en base de datos:

```bash
# Invalida caché y ejecuta 20 conexiones concurrentes durante 10 segundos
npx autocannon -c 20 -d 10 -p 10 http://localhost:3000/api/v1/players/ranking?limite=20
```

**Métricas a registrar (Antes)**:
- Latencia p95 (ms)
- Requests por segundo (Throughput / RPS)
- Consultas SQL a base de datos emitidas por request (mediante logs de TypeORM / métricas de PostgreSQL)

#### B. Consulta con Caché L1 Poblada (Optimizado)
Ejecutar la misma carga sobre la caché caliente con recorte en memoria:

```bash
# Ejecutar con caché poblada
npx autocannon -c 50 -d 15 -p 10 http://localhost:3000/api/v1/players/ranking?limite=20
```

**Métricas a registrar (Después)**:
- Latencia p95 (esperado < 15 ms, reducción > 70%)
- Requests por segundo (esperado incremento > 200% / > 3x RPS)
- Consultas SQL por request (0 consultas de cotizaciones; únicamente lectura de balances del top 20 filtrado)

---

### 3.3 Escenario 2: Rendimiento con Órdenes Concurrentes

Este escenario demuestra que las transacciones comerciales continuas no invalidan la caché de ranking y que `tokensDisponibles` se actualiza de manera transparente.

1. Script de carga dual (ejecutado con script Node.js o dos terminales simultáneas):
   - **Terminal 1 (Tráfico de Ranking)**:
     ```bash
     npx autocannon -c 30 -d 20 http://localhost:3000/api/v1/players/ranking?limite=10
     ```
   - **Terminal 2 (Órdenes concurrentes de compra)**:
     Ejecutar transacciones de compra mediante llamadas periódicas con `curl` o script auxiliar:
     ```bash
     node -e '
     const http = require("http");
     // Realiza compras primarias periódicas cada 500 ms
     setInterval(async () => {
       // Envío de POST /orders/buy
     }, 500);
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
