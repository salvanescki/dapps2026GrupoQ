# Data Model & State Transitions: Mejoras del Panel de Observabilidad

**Feature Branch**: `023-improve-observability-dashboard` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

Esta feature no introduce nuevas tablas en PostgreSQL ni migraciones de esquema. Modela estructuras de estado operativo, resultados de sondas de salud, navegación activa y proyecciones de métricas en memoria (backend y frontend).

---

## 1. Backend — Estado de Estabilización de Sonda Externa (`FootballDataHealthIndicator`)

Estructura interna efímera de instancia (no es estado de negocio ni de sesión; solo memoización operativa de la sonda externa para proteger la cuota de 10 req/min de Football-Data.org):

### `ResultadoCacheSondaExterna`

| Campo | Tipo | Descripción | Reglas / Invariantes |
| --- | --- | --- | --- |
| `exitoso` | `boolean` | Indica si la última evaluación real alcanzó la API con HTTP `< 500`. | Determina si se retorna `resultado` o se lanza `HealthCheckError`. |
| `resultado` | `HealthIndicatorResult` | Payload exacto retornado por `getStatus(key, true/false, ...)`. | Mantiene forma canónica `{ [key]: { status: 'up', httpStatus } }` o `{ [key]: { status: 'down', message } }`. |
| `expiraEnMs` | `number` | Timestamp epoch (`Date.now() + ttlMs`) hasta el cual se reutiliza el resultado. | `ttlMs = cacheTtlMs` (default `30000` ms) si `exitoso === true`; `ttlMs = errorCacheTtlMs` (default `10000` ms) si `exitoso === false`. |

### `EstadoEnVuelo` (Singleflight — `FootballDataHealthIndicator` y `RedisHealthIndicator`)

| Campo | Tipo | Descripción | Reglas / Invariantes |
| --- | --- | --- | --- |
| `consultaEnVuelo` | `Promise<HealthIndicatorResult> \| null` | Promesa compartida cuando llegan peticiones concurrentes al mismo indicador. | Siempre se limpia a `null` en `finally` al finalizar la verificación. |

### Transiciones de Estado (`FootballDataHealthIndicator`)

```text
[SIN_CACHE]
   │ isHealthy(key)
   ▼
[CONSULTANDO_EN_VUELO] ──(llamada concurrente)──► reutiliza misma Promise
   │
   ├── HTTP < 500 ──► guarda cache (exitoso=true, expira en +30s) ──► retorna status='up'
   └── HTTP >= 500 / timeout / red ──► guarda cache (exitoso=false, expira en +10s) ──► lanza HealthCheckError (status='down')

[CACHE_VIGENTE (now < expiraEnMs)]
   ├── exitoso=true  ──► retorna resultado cacheado sin fetch externo
   └── exitoso=false ──► relanza HealthCheckError con resultado cacheado sin fetch externo

[CACHE_EXPIRADO (now >= expiraEnMs)]
   └── transiciona a [CONSULTANDO_EN_VUELO] y re-evalúa en vivo
```

---

## 2. Backend — Envoltorio HTTP de Sondas Terminus (`HttpExceptionFilter`)

### Regla de Discriminación de Respuesta

Al capturar una `HttpException`:

- **Si es respuesta Terminus** (`status === 503` y `exceptionResponse` es objeto no nulo con `typeof status === 'string'` y `details` objeto no nulo):
  - Registra `response.locals.auditError = { codigoEstado: 503, mensaje: sanitizarTexto(resumenErrorTerminus) }`.
  - Emite el JSON Terminus intacto:
    ```json
    {
      "status": "error",
      "info": { "database": { "status": "up" }, "footballData": { "status": "up", "httpStatus": 200 } },
      "error": { "redis": { "status": "down", "message": "Connection refused" } },
      "details": {
        "database": { "status": "up" },
        "redis": { "status": "down", "message": "Connection refused" },
        "footballData": { "status": "up", "httpStatus": 200 }
      }
    }
    ```
- **Para cualquier otra `HttpException` o excepción de dominio/sistema**:
  - Preserva exactamente el envoltorio estándar existente: `{ codigoEstado, mensaje, marcaDeTiempo }`.

---

## 3. Backend — Series Inicializadas de `marketplace_orders_total`

### Regla de Dominio para Combinaciones de Órdenes

| `tipo` | `mercado` | Válida en el Dominio | Pre-inicializada en `AppMetricsService` | Incluida en Gráfico |
| --- | --- | --- | --- | --- |
| `compra` | `primario` | Sí | Sí | Sí (`Compra (primario)`) |
| `compra` | `secundario` | Sí | Sí | Sí (`Compra (secundario)`) |
| `venta` | `secundario` | Sí | Sí | Sí (`Venta (secundario)`) |
| `venta` | `primario` | **No** | **No** (excluida) | **No** (filtrada defensivamente) |

---

## 4. Frontend — Estado de Sincronización y Control de Concurrencia (`useObservability`)

### Control de Secuencia y Solapamiento

| Ref / Estado | Tipo | Propósito | Reglas |
| --- | --- | --- | --- |
| `solicitudIdRef` | `MutableRefObject<number>` | Secuencia monótona incremental por ciclo iniciado. | Solo la respuesta cuyo `solicitudId === solicitudIdRef.current` puede ejecutar `setEstado`. |
| `enCursoRef` | `MutableRefObject<boolean>` | Indica si existe una sincronización activa en curso. | Los ciclos automáticos de `setInterval` se omiten si `enCursoRef.current === true`; refrescos manuales e inicialización siempre ejecutan cancelando la solicitud previa. |
| `abortControllerRef` | `MutableRefObject<AbortController \| null>` | Cancela fetches pendientes al desmontar la vista o al ser reemplazados por un refresco manual. | Se aborta en el cleanup de desmontaje (`useEffect`) al navegar fuera de `/admin/observability`. |

### Transiciones de `readiness` y `errorReadiness`

| Evento en Ciclo Actual | `readiness` resultante | `errorReadiness` resultante | Comportamiento Visual en `HealthStatusCard` |
| --- | --- | --- | --- |
| `200 OK` con Terminus válido | Nuevo `SondaReadinessData` (`estadoGlobal: 'ok'`, 3 dependencias `up`) | `null` | Todos los badges en `UP`, sin banner de error |
| `503` con Terminus válido (1 o 2 caídas) | Nuevo `SondaReadinessData` (`estadoGlobal: 'degradado'`, solo afectada `down` con motivo, sanas en `up`) | `null` | Badge global `DEGRADADO`, solo la afectada en `DOWN` con mensaje, restantes estables en `UP` |
| `503` con Terminus válido (3 caídas) | Nuevo `SondaReadinessData` (`estadoGlobal: 'error'`, todas `down` con su motivo) | `null` | Badge global `ERROR`, cada dependencia en `DOWN` con su detalle |
| Error de red / HTTP != 200,503 / payload malformado (con estado previo válido) | **Preserva `prev.readiness` intacto** | Mensaje descriptivo del fallo de comunicación | Banner localizado `card-error-banner` visible; NO falsifica servicios previos como `DOWN` |
| Error de red en carga inicial (`prev.readiness === null`) | `null` | Mensaje descriptivo del fallo de comunicación | Banner localizado visible + defaults seguros |
| Solicitud cancelada / obsoleta (`solicitudId !== solicitudIdRef.current` o `signal.aborted`) | Sin cambios (descartada) | Sin cambios (descartada) | Cero parpadeos ni regresiones de estado |

---

## 5. Frontend — Entidades de Presentación Modificadas

### `DatoGraficoOrdenes` (proyección pura para `MarketplaceMetricsCard`)

```ts
export interface DatoGraficoOrdenes {
  etiqueta: 'Compra (primario)' | 'Compra (secundario)' | 'Venta (secundario)' | string;
  cantidad: number;
}
```

- **Validación**: Excluye toda entrada donde `tipo === 'venta' && mercado === 'primario'`.
- **Agregación**: Suma `cantidad` por clave `${tipo}:${mercado}` preservando un único punto por categoría válida del dominio (elimina barras duplicadas por `estado`).
- **Estado vacío**: Si la lista resultante tiene longitud `0`, `MarketplaceMetricsCard` renderiza `"No hay órdenes registradas en el período"`.

### Indicador de Transacciones (`MarketplaceMetricsCard`)

- **Campos visibles**:
  - Etiqueta: `"Transacciones"`
  - Valor principal: `marketplace?.transaccionesTotales || 0`
- **Elementos eliminados**: Elemento `<small>` con el desglose `marketplace.transaccionesDesglose` por mercado.
- **Compatibilidad de datos**: `MetricaDeMarketplace.transaccionesDesglose` permanece intacto en la capa de tipos y en `construirMetricasMarketplace()`.

### Resolución de Ruta Activa (`navegacion.ts` + `Navbar.tsx`)

- **Entrada**: `pathname: string` (de `useLocation()`) e `items: NavItem[]`.
- **Regla**: Entre todos los `item` que satisfacen `esRutaActiva(pathname, item.to)`, el único ítem activo es aquel cuyo `item.to` tenga la mayor longitud (`item.to.length`).
- **Casos clave**:
  - `pathname = '/admin/observability'` con `['/admin', '/admin/observability']` → activo único: `'/admin/observability'` (`Observabilidad`).
  - `pathname = '/admin'` con `['/admin', '/admin/observability']` → activo único: `'/admin'` (`Gobernanza`).
  - `pathname = '/team-of-the-week/2026/45'` → activo único: `'/team-of-the-week'` (`Equipo de la Semana`).
  - `pathname = '/'` → activo único: `'/'` (`Inicio`).
