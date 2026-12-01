# Data Model & Domain Invariants: Remediación Integral de Issues en SonarQube Cloud

**Feature**: `025-remediate-sonar-issues`  
**Fecha**: 2026-12-01  
**Impacto en esquema de base de datos**: **Ninguno** (0 migraciones TypeORM, 0 cambios de tablas o columnas en PostgreSQL, 0 cambios de claves Redis).

---

## 1. Principio Rector de Modelado

Esta remediación es una refactorización de calidad y confiabilidad interna sobre un sistema existente. De acuerdo con los Principios I y II de la Constitución (`Arquitectura en 5 Capas` y `Rich Domain Model`), **no se crean modelos anémicos ni se traslada lógica de negocio fuera de la capa de dominio**. Todas las entidades y modelos ricos existentes conservan íntegras sus invariantes, transiciones de estado y contratos de lectura/escritura.

---

## 2. Entidades y Modelos del Dominio Tocados

### 2.1 `EjecucionScraping` (`backend/src/scraping/domain/ejecucion-scraping.entity.ts`)

- **Rol**: Agregado raíz de una corrida del pipeline de ingesta/scraping.
- **Campos e invariantes relevantes**:
  - `_id: string` — Obligatorio y no vacío. Se inicializa mediante `props.id ?? generarId()` (`S6606`), preservando el comportamiento exacto cuando `props.id` es `''` (dispara `ReglaDeNegocioException` en `validarInvariantes()`).
  - `_inicio: Date`, `_fin: Date | null`, `_ultimoLatido: Date` — Invariantes temporales: `_fin >= _inicio`, `_ultimoLatido >= _inicio`, y si `_estado !== 'en_progreso'` entonces `_fin !== null`.
  - `_disparador: 'programado' | 'manual' | 'independiente'`
  - `_estado: 'en_progreso' | 'exitoso' | 'parcial' | 'fallido' | 'recuperada_atasco'`
  - `_resumenLigas: ResumenLigaEjecucion[]` — Sin ligas duplicadas; si `estado === 'aprobada'` entonces `motivo === null`, caso contrario `motivo` es obligatorio y no vacío.
  - `_detalle: ErrorScrapingDetalle[]`
- **Transiciones de estado preservadas**:
  - `en_progreso` → `exitoso` (`finalizarExitoso` / `clasificarYCerrar`)
  - `en_progreso` → `parcial` (`finalizarParcial` / `clasificarYCerrar`)
  - `en_progreso` → `fallido` (`finalizarFallido` / `clasificarYCerrar`)
  - `en_progreso` → `recuperada_atasco` (`finalizarRecuperadaAtasco`)

### 2.2 `EvaluadorSaludIngestion` (`backend/src/scraping/domain/estado-salud-ingestion.model.ts`)

- **Rol**: Servicio/modelo puro de dominio que evalúa la salud de la programación semanal (`CICLO_SEMANAL_DIAS = 7`, `TOLERANCIA_PROGRAMACION_DIAS = 1`, `UMBRAL_VENCIMIENTO_DIAS = 8`), proyecta resúmenes por liga y consolida incidentes.
- **Value Objects / Estructuras de salida preservadas**:
  - `SaludProgramacionSemanal`: `{ estado, cicloDias, toleranciaDias, umbralVencimientoDias, diasDesdeUltimaExitosa, ultimaEjecucionProgramada, mensaje }` donde `estado ∈ {'al_dia', 'degradado', 'fallido', 'vencido', 'sin_ejecuciones'}`.
  - `ResumenObservabilidadIngestion`: `{ contadores, ultimaEjecucion, saludProgramacion, resumenLigas, incidentesPorLiga, ultimaEjecucionConLigasId, generadoEn }`.
- **Descomposición interna dentro de la capa de dominio (`S3776`, `S3358`, `S6582`)**:
  - `normalizarClaveLigaIncidente(liga: unknown): string` — Normaliza valores faltantes o vacíos a `'GLOBAL'` y `'ALL'` a `'GLOBAL'`, conservando el código recortado para ligas válidas.
  - `acumularIncidentesDesdeResumenLigas(...)` y `acumularIncidentesGlobalesDetalle(...)` — Consolida incidentes estructurados por liga y eventos globales del detalle sin exceder complejidad cognitiva 10.
  - `acumularIncidentesDesdeDetalleLegado(...)` — Consolida incidentes de ejecuciones históricas sin `resumenLigas`.
  - `calcularMetricasVentanaSemanal(...)`, `evaluarEstadoCicloVencido(...)`, `evaluarEstadoEjecucionActual(...)` y `construirSaludProgramacion(...)` — Mantienen las mismas 5 salidas de `EstadoSaludProgramacion` y los mismos mensajes diagnósticos en español.

### 2.3 Mapeo de Persistencia (`EjecucionScrapingMapper` — `backend/src/scraping/data-access/ejecucion-scraping.mapper.ts`)

- **Rol**: Adaptador puro de capa Data Access entre `EjecucionScrapingOrmEntity` y el agregado `EjecucionScraping`.
- **Regla de reconstitución preservada (`S3358`)**:
  - `resolverUltimoLatido(ultimoLatidoRaw, fin, inicio)` garantiza la invariante `_ultimoLatido >= _inicio` siguiendo el orden estricto de precedencia: `ultimoLatidoRaw` válido → `fin` válido → `inicio`.

---

## 3. Estructuras Operativas y Auxiliares

### 3.1 Estado en Vuelo (*Singleflight*) en Salud y Observabilidad (`S6544`)

- **`IngestionObservabilityService`**: `sincronizacionEnVuelo: Promise<void> | null` — Condición booleana explícita `!== null` para coalescer scrapes concurrentes de Prometheus dentro de la ventana de sincronización.
- **`FootballDataHealthIndicator`**: `consultasEnVuelo: Map<string, Promise<HealthIndicatorResult>>` — Condición booleana explícita `!== undefined` sobre `consultasEnVuelo.get(key)` para coalescer sondas HTTP concurrentes y compartir tanto éxitos como `HealthCheckError`.
- **`RedisHealthIndicator`**: `pingEnVuelo: Promise<HealthIndicatorResult> | null` — Condición booleana explícita `!== null` para coalescer pings concurrentes y propagar tanto `'PONG'` como errores/timeouts.

### 3.2 Serialización Segura de Valores de Error (`backend/src/common/utils/formatear-error.util.ts`, `S6551`)

- **Contrato interno**: `formatearValorError(valor: unknown, fallback?: string): string`
- **Reglas de transformación**:
  1. `null` / `undefined` → `fallback` (`'Error desconocido'` por defecto; `'down'` en `HttpExceptionFilter`).
  2. `string` → `valor` tal cual.
  3. `Error` → `valor.message`.
  4. `number | boolean | bigint` → representación literal (`${valor}`).
  5. `symbol` → `valor.description ?? fallback`.
  6. `function` → `valor.name || fallback`.
  7. `object` (objetos planos, arrays, estructuras anidadas) → `JSON.stringify(valor)` protegido con `try/catch` (si hay referencia circular o falla serialización, retorna `fallback`).
- **Garantía**: Nunca emite `'[object Object]'` ni lanza excepciones secundarias.

### 3.3 Modelo de Presentación de Observabilidad (`frontend/src/utils/formato-observabilidad.ts`, `S3358` + `S7744`)

- **Estructura**: `MetricasScraping` (propiedad `incidentesPorLiga: Record<string, number>`).
- **Regla de resolución (`resolverIncidentesPorLiga`)**:
  1. Si `resumenPersistido.incidentesPorLiga` tiene claves → copia superficial `{ ...incidentesPersistidos }`.
  2. Si no, y `resumenPersistido.resumenLigas` tiene elementos → mapa `[item.liga, item.incidentes]`.
  3. En caso contrario → copia superficial `{ ...baseIncidentesPorLiga }` (sin objeto vacío superfluo `?? {}`).

---

## 4. Trazabilidad con Entidades Clave de `spec.md`

| Entidad de `spec.md` | Artefactos de Código Involucrados |
| --- | --- |
| **Incidencia de Calidad (Quality Issue)** | 35 issues de las 10 reglas TypeScript rastreados en `research.md` |
| **Estado de Salud y Observabilidad** | `estado-salud-ingestion.model.ts`, `ingestion-observability.service.ts`, `football-data-health.indicator.ts`, `redis-health.indicator.ts`, `app-metrics.service.ts`, `http-exception.filter.ts` |
| **Proceso de Ingesta y Sincronización** | `ejecucion-scraping.entity.ts`, `ejecucion-scraping.mapper.ts`, `scraping.service.ts`, `whoscored-playwright.service.ts`, `sincronizacion-jugadores.service.ts`, `run-scraper.ts`, `run-sync-players.ts` |
| **Indicador Formateado de Observabilidad** | `frontend/src/utils/formato-observabilidad.ts` |
