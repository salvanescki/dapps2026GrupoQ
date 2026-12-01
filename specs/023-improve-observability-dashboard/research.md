# Phase 0 Research: Mejoras del Panel de Observabilidad

**Feature Branch**: `023-improve-observability-dashboard` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

Este documento consolida la investigación de causa raíz, decisiones arquitectónicas, alternativas evaluadas e impacto sobre pruebas preexistentes para los cuatro ejes de la feature.

---

## 1. Estabilidad y Consistencia de Estados de Servicios (US1 — P1)

### 1.1 Causa Raíz A: `HttpExceptionFilter` destruye el payload `503` de `@nestjs/terminus`

- **Hallazgo**:
  - `backend/src/main.ts` registra globalmente `app.useGlobalFilters(new HttpExceptionFilter())`.
  - Cuando al menos una dependencia falla en `GET /health/ready` o `GET /health/live`, `HealthCheckService` (`@nestjs/terminus`) lanza una `ServiceUnavailableException` (`HttpStatus.SERVICE_UNAVAILABLE = 503`) cuyo `exception.getResponse()` es un `HealthCheckResult` estructurado (`{ status: 'error', info: {...}, error: {...}, details: {...} }`).
  - `backend/src/common/filters/http-exception.filter.ts` (líneas 50-54) sobrescribe **toda** `HttpException` devolviendo únicamente `{ codigoEstado, mensaje, marcaDeTiempo }`, perdiendo `status`, `info`, `error` y `details`.
  - Como `frontend/src/api/observabilityApi.ts` acepta `response.status === 503` y llama a `mapearTerminusReadiness(data)`, ante la ausencia de `details`/`info`/`error` marca **las tres dependencias** (`PostgreSQL`, `Redis L1` y `Football-Data`) como `DOWN` simultáneamente. En el siguiente ciclo sano, las tres vuelven a `UP`, produciendo el parpadeo masivo observado.
  - Los tests de integración previos (`health-readiness.controller.spec.ts` y `health-liveness.controller.spec.ts`) no detectaron este defecto porque instanciaban `HealthModule` sin registrar `HttpExceptionFilter`.

- **Decision**:
  Preservar intacto el cuerpo JSON de respuestas Terminus en `HttpExceptionFilter` cuando `exception instanceof HttpException`, `status === HttpStatus.SERVICE_UNAVAILABLE` y `exceptionResponse` es un objeto con `typeof status === 'string'` y un objeto `details` no nulo (y opcionalmente `info`/`error`). Seguir poblando `response.locals.auditError` para no romper la auditoría HTTP. Además, documentar explícitamente en `@ApiResponse({ status: 503 })` de `HealthController` el esquema `HealthCheckResult` (Swagger) y validar paridad con `postman/collection.json` (que ya espera `status` y `details.{database,redis,footballData}` en `200` y `503`).

- **Rationale**:
  Restaura el contrato estándar de `@nestjs/terminus` sin afectar ningún otro endpoint de error (`400`, `401`, `403`, `404`, `409`, `500`), mantiene compatibilidad 100% con `domain-exception-filter.spec.ts` y con `postman/collection.json`, y resuelve la pérdida de desglose individual de raíz.

- **Alternatives considered**:
  - *Aplicar un `@UseFilters` exclusivo en `HealthController`*: NestJS evalúa filtros globales antes/después según orden de registro; dejar que `HttpExceptionFilter` reconozca `HealthCheckResult` es más seguro, auditable y evita desalineaciones si se añaden futuras sondas Terminus.
  - *Devolver HTTP 200 incluso ante fallos de dependencias*: Rechazado; viola la semántica estándar de Kubernetes/orquestadores para readiness/liveness probes y rompe los tests existentes `health-readiness.controller.spec.ts` y `health-liveness.controller.spec.ts`.

---

### 1.2 Causa Raíz B: Sondeo en vivo sin estabilización en `FootballDataHealthIndicator` y fuga de timers/carreras en `RedisHealthIndicator`

- **Hallazgo**:
  - `backend/src/health/indicators/football-data-health.indicator.ts` ejecuta `fetch('https://api.football-data.org/v4/competitions')` con timeout de `3000ms` en **cada** petición a `GET /health/ready`.
  - Football-Data.org impone un límite estricto de **10 peticiones por minuto** (plan gratuito). Con el panel refrescando cada 5s (12 req/min) o 10s (6 req/min + refrescos manuales), se satura la cuota externa y se multiplican timeouts transitorios, provocando oscilaciones continuas entre `200` y `503`.
  - Tampoco deduplica verificaciones concurrentes en vuelo (*singleflight*).
  - En `backend/src/health/indicators/redis-health.indicator.ts` (líneas 53-58), `setTimeout` en `Promise.race([pingPromise, timeoutPromise])` nunca ejecuta `clearTimeout`, filtrando un handle de timer por cada poll; además, ante un timeout o desconexión en cliente interno no inyectado no limpia el socket ni coalesce pings concurrentes.

- **Decision**:
  1. En `FootballDataHealthIndicator`:
     - Implementar ventana de estabilización (caché TTL efímera en memoria de instancia) + coalescing de consultas concurrentes (*singleflight*):
       - TTL por defecto configurable vía entorno: `HEALTH_FOOTBALL_DATA_CACHE_TTL_MS` (default `30000` ms para resultado saludable) y `HEALTH_FOOTBALL_DATA_ERROR_TTL_MS` (default `10000` ms para fallo, permitiendo detectar recuperación real con rapidez sin saturar durante un incidente).
       - Inyectable/configurable en constructor para pruebas unitarias deterministas sin afectar la firma por defecto (`new FootballDataHealthIndicator(customBaseUrl)`).
       - Mantener intacta la estructura exacta del resultado devuelto (`{ [key]: { status: 'up', httpStatus } }` / `{ [key]: { status: 'down', message } }`) para garantizar retrocompatibilidad total con `football-data-health.indicator.spec.ts`.
       - Cuando llega una respuesta `HTTP 429` (rate limit), considerarla conectividad alcanzable (`status < 500`) y respetarla durante el TTL (o al menos la ventana de caché) sin disparar sondeos adicionales.
  2. En `RedisHealthIndicator`:
     - Limpiar siempre el timer con `clearTimeout` en bloque `finally`.
     - Coalescer pings concurrentes en vuelo (*singleflight*) para evitar carreras sobre `getClient()` y sockets simultáneos.
     - Ante timeout o error de conexión en cliente interno (no inyectado), desconectar limpiamente el cliente degradado para que el siguiente ciclo abra una conexión limpia sin estados zombie.
     - Mantener 100% compatibilidad con `redis-health.indicator.spec.ts` y `modules-and-controllers.spec.ts`.

- **Rationale**:
  Reduce las peticiones salientes a Football-Data.org de hasta 12+ req/min a como máximo 2 req/min por instancia (protegiendo la cuota de negocio de 10 req/min), elimina timeouts espurios por ráfagas y corrige la fuga de timers en Redis manteniendo detección real e inmediata de caídas de infraestructura.

- **Alternatives considered**:
  - *Guardar el resultado del health check de Football-Data en Redis*: Rechazado como dependencia dura porque si Redis cae, el indicador de Football-Data no debe degradarse ni acoplarse a Redis (rompería el aislamiento por dependencia requerido en FR-008/SC-003).
  - *Omitir la verificación de Football-Data en `/health/ready`*: Rechazado; elimina una dependencia crítica exigida por la especificación y rompe tests existentes y el contrato de Postman.
  - *Histeresis visual artificial en frontend (ocultar fallos en UI)*: Rechazado explícitamente por la especificación ("Investigate the root cause... instead of applying superficial visual fixes").

---

### 1.3 Causa Raíz C: Sobrescritura sintética en `observabilityApi.ts` y condiciones de carrera en `useObservability.ts`

- **Hallazgo**:
  - En `frontend/src/api/observabilityApi.ts` (`obtenerHealthReady` líneas 87-96 y `obtenerHealthLive` líneas 114-126), ante cualquier error de red, timeout o HTTP no-200/503, los métodos **capturan la excepción y devuelven un objeto resuelto** con todas las dependencias en `down` (o memoria en `0`).
  - Al resolverse la promesa en lugar de rechazarse, `useObservability.ts` (`Promise.allSettled`) considera la consulta exitosa (`ready.error === null`) y **sobrescribe** `prev.readiness` válido con ese estado sintético de fallo total.
  - Además, `mapearTerminusReadiness(data)` no valida si `data` contiene efectivamente estructura Terminus (`details`/`info`/`error` con al menos una dependencia): una respuesta `503` HTML de proxy o un JSON malformado se mapea silenciosamente a las 3 dependencias `down`.
  - En `frontend/src/hooks/useObservability.ts` (líneas 93-160):
    - No lleva un contador secuencial monótono (`solicitudIdRef`) para descartar respuestas obsoletas si concurren ciclos manuales y automáticos.
    - Un ciclo automático del `setInterval` aborta incondicionalmente (`abortControllerRef.current?.abort()`) una consulta previa aún en vuelo en lugar de evitar el solapamiento.

- **Decision**:
  1. En `observabilityApi.ts`:
     - Validar que la respuesta JSON de `/health/ready` y `/health/live` tenga estructura Terminus válida (`tieneEstructuraTerminus(data)`): objeto no nulo con al menos una entrada en `details`, `info` o `error`. Si falta o el cuerpo no es JSON válido, lanzar `Error` descriptivo en español.
     - En `obtenerHealthReady` y `obtenerHealthLive`, **propagar (rechazar)** errores de red, códigos HTTP distintos de `200`/`503` y payloads incompletos/malformados en lugar de fabricar un objeto `SondaReadinessData` / `SondaLivenessData` con todo caído. (Mantener `AbortError` propagándose sin transformación).
  2. En `useObservability.ts`:
     - Incorporar `enCursoRef` (bandera de sincronización activa) y `solicitudIdRef` (secuencia monótona incremental).
     - Los ciclos automáticos de polling omiten dispararse si ya hay una consulta en vuelo (`if (!esInicial && !esManual && enCursoRef.current) return;`), evitando interrumpir consultas lentas en curso.
     - Los refrescos manuales (y el evento `online`) incrementan `solicitudIdRef`, cancelan de forma controlada cualquier solicitud anterior y garantizan que **únicamente** la solicitud más reciente (`solicitudId === solicitudIdRef.current`) pueda actualizar el estado.
     - Al fallar `obtenerHealthReady` o `obtenerHealthLive` por transporte/payload inválido, `useObservability` preserva `prev.readiness` / `prev.liveness` intactos y expone el mensaje en `errorReadiness` / `errorLiveness` para que `HealthStatusCard` muestre el aviso localizado (`card-error-banner`) sin falsificar servicios como caídos.
     - Un fallo en una sola sonda ya no marca `error` global ni resetea `ultimaSincronizacion` previa; solo `fallaronTodas` activa el error general.

- **Rationale**:
  Aprovecha el mecanismo de aislamiento ya existente en `useObservability.ts` (`ready.valor ?? prev.readiness` y `errorReadiness`), separa semánticamente fallo de transporte vs. indisponibilidad real reportada por la sonda, y elimina condiciones de carrera entre polling y refresco manual.

- **Alternatives considered**:
  - *Mantener el retorno de objeto con `error` dentro de `SondaReadinessData` y chequear `valor.error` en `useObservability`*: Rechazado; mezcla dos contratos incompatibles (dato válido vs. fallo de transporte) y complica innecesariamente la inferencia en el hook.

---

## 2. Barra de Navegación Integrada y Ruta Activa Exclusiva (US2 — P1)

- **Hallazgo**:
  - `frontend/src/views/ObservabilityView.tsx` renderiza `<div className="observability-page">` directamente, sin usar `AppLayout` ni `Navbar` (a diferencia de `HomeView.tsx`, `AdminGovernanceView.tsx`, `MarketplaceView.tsx`, `PortfolioView.tsx`, `PlayersCatalogView.tsx` y `TeamOfTheWeekView.tsx`).
  - `ObservabilityView.tsx` solo importa `../styles/observability.css`; los estilos de `.app-navbar` están en `../styles/components.css` y los de `.app-navbar-link.app-navbar-link-active` + responsive móvil en `../styles/marketplace.css`.
  - En `frontend/src/utils/navegacion.ts`:
    ```ts
    export function esRutaActiva(pathname: string, itemTo: string): boolean {
      if (itemTo === '/') {
        return pathname === '/';
      }
      return pathname === itemTo || pathname.startsWith(`${itemTo}/`);
    }
    ```
    Cuando `pathname === '/admin/observability'`, `esRutaActiva('/admin/observability', '/admin')` devuelve `true` porque `'/admin/observability'.startsWith('/admin/')`, activando simultáneamente "Gobernanza" y "Observabilidad".

- **Decision**:
  1. En `frontend/src/utils/navegacion.ts`:
     - Añadir función pura exportada `obtenerRutaActivaMasEspecifica(pathname: string, items: NavItem[]): string | null` que selecciona el `item.to` más largo (más específico) entre los ítems que coinciden con `esRutaActiva(pathname, item.to)`.
     - Mantener `esRutaActiva(pathname, itemTo)` 100% compatible con todos los casos existentes de `navegacion.test.ts` (`/`, `/marketplace`, `/marketplace/detalle`, `/team-of-the-week/2026/45`).
  2. En `frontend/src/components/layout/Navbar.tsx`:
     - Calcular `const rutaActiva = obtenerRutaActivaMasEspecifica(location.pathname, items);` y evaluar `const activa = rutaActiva === item.to;`. Así, en `/admin/observability` **solo** `Observabilidad` (`/admin/observability`) queda activo (`aria-current="page"` y clase `.app-navbar-link-active`), mientras que en `/admin` solo `Gobernanza` (`/admin`) queda activo, y en `/team-of-the-week/2026/45` solo `Equipo de la Semana` queda activo.
  3. En `frontend/src/views/ObservabilityView.tsx`:
     - Seguir exactamente la convención de `AdminGovernanceView.tsx`: consumir `useAuth()`, construir `navItems = construirItemsNavegacion(usuario?.rol)` y `navbarProps = { titulo: 'Football Token Marketplace', items: navItems, onLogout: logout, brandLink: '/' }` con `useMemo`, y envolver el contenido en `<AppLayout className="observability-page" navbarProps={navbarProps}>`.
     - Importar `../styles/components.css` y `../styles/marketplace.css` antes de `../styles/observability.css` para heredar estilos exactos de barra, resaltado activo y responsividad móvil sin duplicar reglas CSS.
     - Mantener la barra visible tanto en estado `cargando === true` como con datos cargados (porque `AppLayout` envuelve todo el contenido, incluido el `<Spinner />`).
     - La navegación fuera de `/admin/observability` desmonta `ObservabilityView`, disparando automáticamente los `useEffect` de limpieza en `useObservability` (`clearInterval` + `abortControllerRef.current?.abort()`).

- **Rationale**:
  Reutiliza exactamente el mismo patrón de layout y navegación del resto de la aplicación, resuelve el conflicto de subrutas de manera genérica (no hardcodeada a `/admin`), y mantiene coherencia visual total en escritorio y móvil.

- **Alternatives considered**:
  - *Hardcodear `if (itemTo === '/admin') return pathname === '/admin'` en `esRutaActiva`*: Funciona para `/admin`, pero falla si en el futuro se agregan otras subrutas administrativas o navegables. Usar coincidencia más específica (`obtenerRutaActivaMasEspecifica`) en `Navbar` es general, limpio y 100% retrocompatible con los unit tests existentes de `esRutaActiva`.
  - *Agregar un prop opcional o fallback de contexto en `ObservabilityView` para esquivar `AuthProvider`/`Router`*: Evaluado frente a la actualización autorizada de `ObservabilityView.test.tsx`; ver Sección 5.

---

## 3. Eliminación de "Venta Primario" del Gráfico de Distribución de Órdenes (US3 — P2)

- **Hallazgo**:
  - **Backend (`backend/src/observability/services/app-metrics.service.ts`, líneas 239-246)**: `inicializarMetricasTrading()` itera el producto cartesiano completo `TipoOrdenMetrica × MercadoMetrica × EstadoOrdenMetrica`, pre-inicializando series inválidas del dominio (`tipo="venta", mercado="primario"`) con valor `0`.
  - **Frontend (`frontend/src/utils/formato-observabilidad.ts`, líneas 94-103)**: `construirMetricasMarketplace()` mapea todas las muestras de `marketplace_orders_total` sin filtrar `venta` + `primario`.
  - **Frontend (`frontend/src/components/admin/observability/MarketplaceMetricsCard.tsx`, líneas 22-25)**: mapea directamente `ordenesDesglose` a `chartData` sin filtrar `venta` + `primario` ni agrupar cantidades por `(tipo, mercado)` (cuando existen múltiples `estado` para el mismo par `(tipo, mercado)`, generaba etiquetas repetidas en el eje X de Recharts).

- **Decision**:
  Aplicar defensa en profundidad en backend y frontend:
  1. **Backend (`app-metrics.service.ts`)**: En `inicializarMetricasTrading()`, omitir la combinación `tipo === TipoOrdenMetrica.VENTA && mercado === MercadoMetrica.PRIMARIO` al pre-inicializar `marketplace_orders_total`. (Los tests backend existentes solo validan `compra/primario`, `compra/secundario` y `venta/secundario`, por lo que es 100% retrocompatible).
  2. **Frontend (`formato-observabilidad.ts`)**:
     - Exportar helper puro `esCombinacionOrdenValida(tipo: string, mercado: string): boolean` que retorna `!(tipo === 'venta' && mercado === 'primario')`.
     - Filtrar muestras con `esCombinacionOrdenValida` en `construirMetricasMarketplace()` antes de construir `ordenesDesglose` y sumar `ordenesTotales`.
     - Exportar helper puro `construirDatosGraficoOrdenes(ordenesDesglose?: DesgloseOrdenes[])` que:
       1. Filtra con `esCombinacionOrdenValida(o.tipo, o.mercado)` (protege incluso si un caller o test pasa `venta/primario` directamente como prop a `MarketplaceMetricsCard`).
       2. Agrupa y suma `cantidad` por clave `(tipo, mercado)` en orden consistente, produciendo etiquetas legibles (`Compra (primario)`, `Compra (secundario)`, `Venta (secundario)`), eliminando barras duplicadas por `estado`.
  3. **Frontend (`MarketplaceMetricsCard.tsx`)**:
     - Usar `construirDatosGraficoOrdenes(marketplace?.ordenesDesglose)`.
     - Si `chartData.length === 0` (telemetría vacía o solo entradas residuales de `venta/primario`), renderizar el estado vacío `"No hay órdenes registradas en el período"`.
     - Calcular el total del encabezado del gráfico de forma coherente cuando existen entradas filtradas residuales pasadas por prop, sin romper el valor nominal `marketplace?.ordenesTotales || 0`.

- **Rationale**:
  Elimina la categoría inexistente desde su origen en Prometheus y garantiza consistencia en la capa de transformación y en la capa de presentación aunque ingresen datos históricos o simulados con `venta/primario`. Además corrige la duplicación de barras por `estado` en Recharts.

- **Alternatives considered**:
  - *Filtrar solo en `MarketplaceMetricsCard.tsx` sin tocar `app-metrics.service.ts` ni `formato-observabilidad.ts`*: Rechazado; dejaría series imposibles en `/metrics` y desalinearía `ordenesTotales` respecto de la suma de las barras del gráfico cuando existan registros residuales.

---

## 4. Eliminación de Contadores `<small>` bajo el Indicador de Transacciones (US4 — P2)

- **Hallazgo**:
  - En `frontend/src/components/admin/observability/MarketplaceMetricsCard.tsx` (líneas 50-61), el bloque `metric-stat-item` de `Transacciones` renderiza un `<small>` con `marketplace.transaccionesDesglose.map((t) => `${t.mercado}: ${t.cantidad}`).join(' · ')`.
  - El procesamiento en `formato-observabilidad.ts` y la interfaz `MetricaDeMarketplace` (`transaccionesDesglose?: DesgloseTransacciones[]`) siguen siendo válidos y no necesitan eliminarse para evitar romper consumidores o tests unitarios.

- **Decision**:
  Eliminar únicamente el bloque `<small>...</small>` condicional en `MarketplaceMetricsCard.tsx`, dejando el ítem `Transacciones` con su etiqueta (`Transacciones`) y su valor numérico consolidado (`{marketplace?.transaccionesTotales || 0}`), idéntico en estructura al resto de los `.metric-stat-item` de la grilla. Preservar `transaccionesDesglose` en los tipos y en `construirMetricasMarketplace()`.

- **Rationale**:
  Cumple exactamente FR-013 y FR-014 con cambio mínimo, seguro y sin afectar el procesamiento de telemetría ni el resto de indicadores.

- **Alternatives considered**:
  - *Eliminar también `transaccionesDesglose` de `observability.types.ts` y `formato-observabilidad.ts`*: Rechazado; es innecesario, rompe retrocompatibilidad de tipos y viola FR-014 ("preservar intactos... el procesamiento de los datos de telemetría").

---

## 5. Análisis de Impacto en Tests Preexistentes (Constitución — Principio IV)

En cumplimiento estricto del **Principio IV (Política Estricta de Inmutabilidad de Tests — NON-NEGOTIABLE)**, se auditó toda la suite de tests preexistente del repositorio:

| Archivo de Test Preexistente | Impacto Detectado | Acción Requerida antes de Modificar |
| --- | --- | --- |
| `frontend/tests/integration/components/MarketplaceMetricsCard.test.tsx` (línea 72) | Contiene `expect(screen.getByText(/primario: 10/i)).toBeInTheDocument();`, lo cual contradice directamente FR-013 (eliminar `<small>` de desglose bajo Transacciones). | **Requiere autorización explícita ("sí") del usuario** antes de modificar esta aserción durante la fase de implementación. |
| `frontend/tests/integration/ObservabilityView.test.tsx` (líneas 80 y 117) | Invoca `render(<ObservabilityView />)` directamente sin `<MemoryRouter>` ni `<AuthProvider>`. Si `ObservabilityView` usa `useAuth()` + `<AppLayout navbarProps={...}>` (igual que `AdminGovernanceView`), estas dos pruebas fallarán por ausencia de contexto Router/Auth. | **Opción recomendada**: Solicitar autorización explícita ("sí") del usuario para envolver `ObservabilityView` con `<MemoryRouter initialEntries={['/admin/observability']}>` y mock de `useAuth` (mismo patrón que `ObservabilityAccess.test.tsx`). |
| Todos los demás tests preexistentes (backend y frontend) | **0 impactos / 100% retrocompatibles**: `domain-exception-filter.spec.ts`, `health-readiness.controller.spec.ts`, `health-liveness.controller.spec.ts`, `football-data-health.indicator.spec.ts`, `redis-health.indicator.spec.ts`, `app-metrics.service.spec.ts`, `marketplace-metrics.integration.spec.ts`, `postman-swagger-parity.spec.ts`, `ObservabilityAccess.test.tsx`, `HealthStatusCard.test.tsx`, `useObservability.test.ts`, `observabilityApi.test.ts`, `observability-remediation.test.ts`, `formato-observabilidad.test.ts`, `navegacion.test.ts`. | No modificar; agregar nuevos archivos de test dedicados para cubrir todos los escenarios nuevos y mantener coverage ≥ 80% en líneas y branches en backend y frontend. |

---

## 6. Verificación de Postman y OpenAPI (Swagger) — DoD #3

- `postman/collection.json` ya incluye:
  - `GET Sonda de Preparación (/health/ready)` (líneas 2104-2148): valida status `200` o `503` y estructura Terminus (`status`, `details.database`, `details.redis`, `details.footballData`). Con la corrección de `HttpExceptionFilter`, ahora **sí** pasará también en escenarios `503` reales; conviene añadir en el script `pm.test` la verificación explícita del branch `503` (`status === 'error'` y al menos una dependencia `down` preservando el detalle individual de las tres).
  - `GET Sonda de Vivacidad (/health/live)` (líneas 2150-2192): valida status `200` o `503` y estructura Terminus (`status`, `details.memory_heap`, `details.memory_rss`).
- `backend/src/health/health.controller.ts` debe enriquecer `@ApiResponse({ status: 200 })` y `@ApiResponse({ status: 503 })` con el esquema OpenAPI explícito de `HealthCheckResult` para garantizar paridad exacta entre Swagger y `postman/collection.json`.
- No se agregan ni renombran rutas REST ni se modifican las políticas de seguridad de `GET /metrics` (Feature 022).
