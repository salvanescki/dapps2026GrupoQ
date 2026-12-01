# Data Model: Corrección del Pipeline de Ingestión y Scraping para el Panel de Observabilidad

**Feature**: `024-fix-data-ingestion-pipeline`  
**Date**: 2026-12-01  
**Spec**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

---

## 1. Entidades y Value Objects de Dominio (`backend/src/scraping/domain/`)

Todas las entidades y reglas de negocio residen exclusivamente en la capa de dominio (`Model`), sin dependencias hacia `controllers`, `services`, `data-access` ni `config` (Constitución I y II; `Regla-1-Dominio-puro` en `.dependency-cruiser.cjs`).

### 1.1 `EjecucionScraping` (Aggregate Root — extendida)

Archivo: `backend/src/scraping/domain/ejecucion-scraping.entity.ts`

#### Tipos de Dominio

- **`EstadoEjecucion`**:
  `'en_progreso' | 'exitoso' | 'parcial' | 'fallido' | 'recuperada_atasco'`
- **`DisparadorEjecucion`**:
  `'programado' | 'manual' | 'independiente'`
- **`EstadoLigaEjecucion`**:
  `'aprobada' | 'rechazada' | 'fallida'`
- **`ResumenLigaEjecucion`** *(Value Object)*:
  | Campo | Tipo | Reglas de Validación |
  | --- | --- | --- |
  | `liga` | `string` | Obligatorio, no vacío (ej. `'PL'`, `'PD'`, `'SA'`, `'BL1'`, `'FL1'`) |
  | `estado` | `EstadoLigaEjecucion` | `'aprobada' \| 'rechazada' \| 'fallida'` |
  | `duracionSegundos` | `number` | Numérico finito `>= 0` (redondeado a 2 decimales) |
  | `descubiertos` | `number` | Entero `>= 0` |
  | `deduplicados` | `number` | Entero `>= 0` |
  | `asociados` | `number` | Entero `>= 0` |
  | `descartados` | `number` | Entero `>= 0` |
  | `tasaAsociacion` | `number` | Numérico en `[0, 100]` (redondeado a 2 decimales) |
  | `incidentes` | `number` | Entero `>= 0` |
  | `motivo` | `string \| null` | Obligatorio (texto descriptivo legible) cuando `estado !== 'aprobada'`; `null` si `'aprobada'` |

#### Campos de `EjecucionScraping`

| Campo | Tipo | Default / Obligatoriedad | Descripción |
| --- | --- | --- | --- |
| `id` | `string` (UUID v4) | Generado en `iniciar()` | Identificador único de ejecución |
| `inicio` | `Date` | `new Date()` | Marca temporal de inicio |
| `fin` | `Date \| null` | `null` | Marca temporal de cierre (obligatoria en estados finales) |
| `ultimoLatido` | `Date` | `inicio` | Marca temporal de última actividad (heartbeat) |
| `disparador` | `DisparadorEjecucion` | `'manual'` | Origen de disparo (`'programado'`, `'manual'`, `'independiente'`) |
| `jugadoresProcesados` | `number` | `0` | Total de estadísticas válidas de jugadores publicadas |
| `errores` | `number` | `0` | Total de errores/incidencias registrados |
| `estado` | `EstadoEjecucion` | `'en_progreso'` | Estado del ciclo de vida |
| `resumenLigas` | `ResumenLigaEjecucion[]` | `[]` | Resultado estructurado por cada liga evaluada |
| `detalle` | `ErrorScrapingDetalle[]` | `[]` | Lista auditable de incidencias y errores detallados |

#### Invariantes de Dominio (`validarInvariantes()`)

1. `id` obligatorio y no vacío.
2. `jugadoresProcesados >= 0` y `errores >= 0`.
3. `disparador` debe pertenecer a `['programado', 'manual', 'independiente']`.
4. `estado` debe pertenecer a `['en_progreso', 'exitoso', 'parcial', 'fallido', 'recuperada_atasco']`.
5. Todo estado terminal (`estado !== 'en_progreso'`) **MUST** tener `fin !== null` y `fin.getTime() >= inicio.getTime()`.
6. `ultimoLatido` **MUST** ser una fecha válida con `ultimoLatido.getTime() >= inicio.getTime()` (al reconstituir registros legados sin `ultimoLatido`, se normaliza a `fin ?? inicio`).
7. Cada elemento de `resumenLigas` debe cumplir las invariantes de `ResumenLigaEjecucion` (sin códigos de liga duplicados; reemplazo controlado al actualizar).

#### Métodos de Comportamiento (Rich Domain Model)

- `static iniciar(disparador: DisparadorEjecucion = 'manual', ahora = new Date()): EjecucionScraping`
- `static reconstituir(props: EjecucionScrapingProps): EjecucionScraping` *(retrocompatible: `disparador` default `'manual'`, `ultimoLatido` default `props.fin ?? props.inicio`, `resumenLigas` default `[]`)*
- `registrarLatido(ahora = new Date()): void` *(solo en `'en_progreso'`; actualiza `ultimoLatido`)*
- `registrarResumenLiga(resumen: ResumenLigaEjecucion): void` *(solo en `'en_progreso'`; valida invariantes del VO, inserta/actualiza entrada por código de liga y actualiza `ultimoLatido`)*
- `incrementarJugadoresProcesados(cantidad = 1): void` *(preservado)*
- `registrarError(error: ErrorScrapingDetalle): void` *(preservado)*
- `registrarDetalle(item: unknown): void` *(preservado para compatibilidad con auditoría/tests existentes)*
- `estaExpirada(umbralInactividadMs: number, ahora = new Date()): boolean` *(retorna `true` si `estado === 'en_progreso'` y `ahora.getTime() - ultimoLatido.getTime() > umbralInactividadMs`)*
- `finalizarExitoso(fin = new Date()): void` *(transición `'en_progreso' -> 'exitoso'`)*
- `finalizarParcial(fin = new Date()): void` *(transición `'en_progreso' -> 'parcial'`)*
- `finalizarFallido(errorGlobal?: ErrorScrapingDetalle, fin = new Date()): void` *(transición `'en_progreso' -> 'fallido'`)*
- `finalizarRecuperadaAtasco(errorGlobal?: ErrorScrapingDetalle, fin = new Date()): void` *(transición `'en_progreso' -> 'recuperada_atasco'`)*
- `clasificarYCerrar(params: { coberturaGlobalValida: boolean; minJugadoresGlobal?: number; totalConMinutosGlobal?: number; fin?: Date }): EstadoEjecucion`:
  - Evalúa `resumenLigas`:
    - `aprobadas = resumenLigas.filter(l => l.estado === 'aprobada').length`
    - `rechazadasOFallidas = resumenLigas.filter(l => l.estado !== 'aprobada').length`
  - Si `resumenLigas.length > 0 && aprobadas === 0`: registra error global de cobertura nula si corresponde y ejecuta `finalizarFallido(...)`.
  - Si `rechazadasOFallidas > 0 || !params.coberturaGlobalValida`: si `!params.coberturaGlobalValida` registra error `GLOBAL` descriptivo de cobertura global insuficiente y ejecuta `finalizarParcial(...)`.
  - En caso contrario: ejecuta `finalizarExitoso(...)`.

#### Diagrama de Transiciones de Estado (`EjecucionScraping`)

```text
                       ┌──────────────────────────► exitoso
                       │   (todas las ligas aprobadas + cobertura global >= min)
                       │
                       ├──────────────────────────► parcial
                       │   (>=1 liga aprobada, pero >=1 rechazada/fallida o cobertura global < min)
  en_progreso ─────────┤
   (con latido activo) ├──────────────────────────► fallido
                       │   (0 ligas aprobadas o excepción crítica global)
                       │
                       └──────────────────────────► recuperada_atasco
                           (sin advisory lock activo Y ultimoLatido expirado > umbral seguro)
```

---

### 1.2 `EvaluadorSaludIngestion` (Rich Domain Model / Policy — nuevo)

Archivo: `backend/src/scraping/domain/estado-salud-ingestion.model.ts`

Encapsula todas las reglas de negocio de agregación de observabilidad y evaluación de salud de la programación semanal (FR-001, FR-004, FR-005, FR-006, SC-006):

#### Constantes de Dominio

- `CICLO_SEMANAL_DIAS = 7`
- `TOLERANCIA_PROGRAMACION_DIAS = 1`
- `UMBRAL_VENCIMIENTO_DIAS = 8` (`7 + 1`)

#### Tipos de Salida de Dominio

- **`EstadoSaludProgramacion`**: `'al_dia' | 'degradado' | 'fallido' | 'vencido' | 'sin_ejecuciones'`
- **`ContadoresEjecucionesIngestion`**:
  - `exitosas: number`
  - `parciales: number`
  - `fallidas: number`
  - `recuperadasAtasco: number`
  - `enProgreso: number`
  - `incidentesTotales: number`
- **`ResumenUltimaEjecucion`**:
  - `id: string`
  - `inicio: Date`
  - `fin: Date | null`
  - `ultimoLatido: Date`
  - `disparador: DisparadorEjecucion`
  - `estado: EstadoEjecucion`
  - `jugadoresProcesados: number`
  - `errores: number`
- **`SaludProgramacionSemanal`**:
  - `estado: EstadoSaludProgramacion`
  - `cicloDias: number` (`7`)
  - `toleranciaDias: number` (`1`)
  - `umbralVencimientoDias: number` (`8`)
  - `diasDesdeUltimaExitosa: number | null`
  - `ultimaEjecucionProgramada: ResumenUltimaEjecucion | null`
  - `mensaje: string` *(resumen legible en español para operadores)*
- **`ResumenObservabilidadIngestion`**:
  - `contadores: ContadoresEjecucionesIngestion`
  - `ultimaEjecucion: ResumenUltimaEjecucion | null`
  - `saludProgramacion: SaludProgramacionSemanal`
  - `resumenLigas: ResumenLigaEjecucion[]`
  - `incidentesPorLiga: Record<string, number>`
  - `ultimaEjecucionConLigasId: string | null`
  - `generadoEn: Date`

#### Reglas de Evaluación de Salud Semanal (`EvaluadorSaludIngestion.evaluarSaludProgramacion`)

Evaluada en orden estricto de prioridad usando la fecha `ahora` y el historial persistido:

1. Si no existe ninguna ejecución registrada (`ultimaEjecucion === null` y `ultimaProgramada === null`):
   - `estado = 'sin_ejecuciones'`, mensaje informativo indicando que aún no hay ejecuciones persistidas.
2. Se identifica la última ejecución finalizada relevante de programación (`ultimaProgramada` con `disparador === 'programado'` y `estado !== 'en_progreso'`, o como respaldo para registros legados la última ejecución finalizada si no existieran corridas etiquetadas `'programado'`) y la última ejecución `'exitoso'` (para medir frescura del ciclo de 8 días).
3. Si han transcurrido `> 8 días` (`UMBRAL_VENCIMIENTO_DIAS * 86_400_000` ms) desde la última ejecución `'exitoso'` (o nunca hubo una `'exitoso'` pero la última finalizada superó 8 días):
   - Si la última corrida programada finalizó en `'fallido'` o `'recuperada_atasco'` dentro de la última ventana, priorizar reporte `'fallido'` (o mencionar ambos en `mensaje`); si no hubo corrida reciente o ya venció el ciclo sin éxito -> `estado = 'vencido'`.
4. Si la última corrida programada (o la última finalizada) concluyó en `'fallido'` o `'recuperada_atasco'`:
   - `estado = 'fallido'`, con resumen del motivo/cantidad de errores.
5. Si la última corrida programada (o la última finalizada) concluyó en `'parcial'`:
   - `estado = 'degradado'`, indicando qué ligas fueron rechazadas/fallidas o si falló cobertura global.
6. En caso contrario (existe ejecución `'exitoso'` dentro de los últimos `<= 8` días y la última corrida no falló ni se degradó):
   - `estado = 'al_dia'`.

#### Regla de Compatibilidad Hacia Atrás (FR-005)

- Si una ejecución histórica persistida antes de esta migración posee `resumenLigas = []`, el evaluador inspecciona de forma segura `detalle`:
  - Extrae entradas legadas con forma `{ liga, descubiertos, deduplicados, asociados, descartados }` si existen y las proyecta como `ResumenLigaEjecucion` con `duracionSegundos: 0`, `tasaAsociacion` derivada (`asociados / deduplicados * 100` acotada a `[0, 100]`) y `estado: 'aprobada'`.
  - Si no existen entradas legadas por liga, devuelve `[]` sin lanzar excepciones ni producir `NaN`.

---

### 1.3 `EstadisticaJugador` *(existente, preservada sin cambios)*

Archivo: `backend/src/scraping/domain/estadistica-jugador.entity.ts`

- Mantiene intacta su clave contextual única (`jugador_id`, `fuente`, `competencia`, `liga`, `temporada`, `etapa`) mediante el índice funcional `uq_estadistica_jugador_contexto` y el upsert idempotente `ON CONFLICT DO UPDATE` en `EstadisticaJugadorTypeOrmRepository.guardarMuchos` (FR-016, FR-017).

---

## 2. Contrato del Repositorio (`IEjecucionScrapingRepository`)

Archivo: `backend/src/scraping/domain/ejecucion-scraping.repository.interface.ts`

Se preservan todos los métodos existentes (`guardar`, `buscarPorId`, `buscarUltima`, `buscarEnProgreso`, `listarPaginado`) y se añaden métodos de consulta orientados a observabilidad y recuperación segura:

| Método | Firma | Propósito |
| --- | --- | --- |
| `buscarTodasEnProgreso()` | `Promise<EjecucionScraping[]>` | Permite recuperar todas las filas huérfanas `'en_progreso'` (no solo 1) cuando no existe lock activo |
| `obtenerContadoresPorEstado()` | `Promise<Record<EstadoEjecucion, number>>` | Consulta agregada `GROUP BY estado` en PostgreSQL para contadores exactos O(1) |
| `buscarUltimaPorDisparador(disparador)` | `Promise<EjecucionScraping \| null>` | Última corrida `'programado'` para salud semanal |
| `buscarUltimaPorEstado(estado, disparador?)` | `Promise<EjecucionScraping \| null>` | Última corrida `'exitoso'` para calcular días transcurridos |
| `listarRecientesFinalizadas(limite)` | `Promise<EjecucionScraping[]>` | Últimas N ejecuciones finalizadas para incidentes acumulados y sincronización de histograma Prometheus sin cargar tablas masivas |

---

## 3. Esquema Relacional PostgreSQL y Migración

### Tabla `ejecuciones_scraping` (evolución retrocompatible)

Migración: `backend/src/migrations/1731000000000-enhance-scraping-executions-observability.ts`  
Clase: `EnhanceScrapingExecutionsObservability1731000000000` (registrada en `backend/src/config/database.config.ts`).

| Columna | Tipo SQL | Restricciones | Nuevo / Modificado |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY` | Existente |
| `inicio` | `TIMESTAMPTZ` | `NOT NULL` | Existente |
| `fin` | `TIMESTAMPTZ` | `NULL` | Existente |
| `jugadores_procesados` | `INTEGER` | `NOT NULL DEFAULT 0` | Existente |
| `errores` | `INTEGER` | `NOT NULL DEFAULT 0` | Existente |
| `estado` | `VARCHAR(30)` | `NOT NULL DEFAULT 'en_progreso'`, `CHECK (estado IN ('en_progreso','exitoso','parcial','fallido','recuperada_atasco'))` | **Ampliada** (`VARCHAR(20)` -> `VARCHAR(30)` + `CHECK`) |
| `detalle` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | Existente |
| `disparador` | `VARCHAR(20)` | `NOT NULL DEFAULT 'manual'`, `CHECK (disparador IN ('programado','manual','independiente'))` | **Nueva** |
| `ultimo_latido` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` (backfill `COALESCE(fin, inicio)` para filas previas) | **Nueva** |
| `resumen_ligas` | `JSONB` | `NOT NULL DEFAULT '[]'::jsonb` | **Nueva** |

#### Índices

- `idx_ejecuciones_estado` (`estado`) — existente.
- `idx_ejecuciones_inicio` (`inicio DESC`) — existente.
- `idx_ejecuciones_disparador_inicio` (`disparador, inicio DESC`) — **nuevo**, acelera consultas de salud semanal.
- `uq_ejecuciones_scraping_en_progreso` (`UNIQUE INDEX ON ejecuciones_scraping ((1)) WHERE estado = 'en_progreso'`) — **nuevo**, impide a nivel A.C.I.D. que coexistan dos ejecuciones simultáneas en estado `'en_progreso'` (previa normalización segura en la migración por si existiera más de una fila huérfana histórica en entornos desplegados).

#### Concurrencia y Exclusión Mutua

- **Advisory Lock PostgreSQL**: `SCRAPING_ADVISORY_LOCK_ID = 20261103` (siguiendo `20261101` en `QuotesSchedulerService` y `20261102` en `TeamOfTheWeekSchedulerService`).
- Adquirido en conexión dedicada (`QueryRunner`) mediante `SELECT pg_try_advisory_lock(20261103)` y liberado en `finally` mediante `SELECT pg_advisory_unlock(20261103)` + `queryRunner.release()`.
- En caso de muerte abrupta del proceso efímero (OOM, SIGKILL, timeout de GitHub Actions), PostgreSQL libera automáticamente el lock al cerrarse la sesión TCP, permitiendo que el siguiente arranque o consulta detecte la expiración de `ultimo_latido` sin intervención manual.
