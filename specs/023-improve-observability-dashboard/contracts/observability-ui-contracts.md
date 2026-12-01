# Contratos de Interfaz y Procesamiento Frontend (Observability Dashboard)

**Feature Branch**: `023-improve-observability-dashboard` | **Date**: 2026-12-01

---

## 1. Contrato de Navegación (`Navbar`, `navegacion.ts`, `ObservabilityView`)

### `obtenerRutaActivaMasEspecifica(pathname: string, items: NavItem[]): string | null`
- **Entrada**: ruta actual (`location.pathname`) y arreglo de ítems visibles en la barra de navegación.
- **Salida**: `item.to` del único ítem que debe recibir `aria-current="page"` y la clase `.app-navbar-link-active`, o `null` si ninguno coincide.
- **Invariante**: Para cualquier conjunto de rutas anidadas (como `/admin` y `/admin/observability`), **como máximo un** enlace de la barra de navegación está marcado como activo.

### `ObservabilityView` + `AppLayout`
- Envuelve toda la vista (tanto en estado de carga inicial con `<Spinner />` como en vista cargada) en `<AppLayout className="observability-page" navbarProps={navbarProps}>`.
- `navbarProps`:
  - `titulo`: `'Football Token Marketplace'`
  - `items`: `construirItemsNavegacion(usuario?.rol)` (7 enlaces para `ADMIN`: Inicio, Marketplace, Catálogo de Jugadores, Portfolio, Equipo de la Semana, Gobernanza, Observabilidad)
  - `onLogout`: `logout` (de `useAuth()`)
  - `brandLink`: `'/'`
- Al navegar a otro enlace o cerrar sesión, `ObservabilityView` se desmonta y `useObservability` cancela el `setInterval` y aborta cualquier `AbortController` activo.

---

## 2. Contrato de Cliente de Telemetría (`observabilityApi.ts`) y Hook (`useObservability.ts`)

### `ObservabilityApiClient.obtenerHealthReady(signal?: AbortSignal)`
- **Éxito (`200` o `503` con JSON Terminus válido)**:
  - Un JSON es Terminus válido si es un objeto no nulo y contiene al menos una entrada en `details`, `info` o `error`.
  - Devuelve `SondaReadinessData` con:
    - `estadoGlobal`: `'ok'` si las 3 dependencias están `up`; `'degradado'` si 1 o 2 están `down`; `'error'` si las 3 están `down`.
    - Cada dependencia (`baseDatos`, `redis`, `footballData`) refleja exclusivamente su propio `status` y `message`.
- **Fallo de transporte o payload incompleto**:
  - Si `fetch` lanza error de red, si el status HTTP no es `200` ni `503`, si el body no es JSON o carece de estructura Terminus válida → **rechaza la promesa** con `Error` descriptivo en español.
  - Si la petición fue abortada (`AbortError`) → relanza el `AbortError`.
  - **Prohibido** fabricar un objeto `SondaReadinessData` sintético con todas las dependencias en `down`.

### `ObservabilityApiClient.obtenerHealthLive(signal?: AbortSignal)`
- Misma semántica: resuelve solo con `200`/`503` + payload Terminus válido; rechaza ante fallos de transporte o payload inválido para no sobrescribir `prev.liveness` con ceros falsos.

### `useObservability(options?: UseObservabilityOptions)`
- **Prevención de solapamiento**: si `enCursoRef.current === true`, un ciclo de polling automático retorna sin interrumpir la petición en curso.
- **Orden monótono**: un refresco manual (`refrescar()`) incrementa `solicitudIdRef`, aborta el controlador en curso y garantiza que ninguna respuesta con `solicitudId < solicitudIdRef.current` pueda escribir en el estado.
- **Preservación ante error de transporte**: si `obtenerHealthReady` rechaza, `estado.readiness` mantiene `prev.readiness` y `estado.errorReadiness` contiene el mensaje de error localizado para `HealthStatusCard`.

---

## 3. Contrato de Procesamiento y Visualización de Marketplace (`formato-observabilidad.ts`, `MarketplaceMetricsCard.tsx`)

### `esCombinacionOrdenValida(tipo: string, mercado: string): boolean`
- Retorna `false` cuando `tipo === 'venta' && mercado === 'primario'`.
- Retorna `true` para todas las combinaciones válidas del dominio (`compra/primario`, `compra/secundario`, `venta/secundario`).

### `construirDatosGraficoOrdenes(ordenesDesglose?: DesgloseOrdenes[]): DatoGraficoOrdenes[]`
- Filtra entradas con `esCombinacionOrdenValida`.
- Agrupa y suma `cantidad` por `(tipo, mercado)` para evitar barras duplicadas cuando Prometheus entrega múltiples etiquetas `estado`.
- Etiquetas emitidas:
  - `compra` + `primario` → `'Compra (primario)'`
  - `compra` + `secundario` → `'Compra (secundario)'`
  - `venta` + `secundario` → `'Venta (secundario)'`
- Nunca emite `'Venta (primario)'`.
- Si no quedan categorías válidas, retorna `[]` y `MarketplaceMetricsCard` renderiza `"No hay órdenes registradas en el período"`.

### Bloque de Transacciones (`MarketplaceMetricsCard.tsx`)
- Renderiza únicamente:
  - `.metric-stat-label`: `"Transacciones"`
  - `.metric-stat-value`: `{marketplace?.transaccionesTotales || 0}`
- **No renderiza** ningún elemento `<small>` ni desglose secundario por mercado debajo del valor.
