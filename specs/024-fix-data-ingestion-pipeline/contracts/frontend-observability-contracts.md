# Frontend Observability UI & Client Contracts

**Feature**: `024-fix-data-ingestion-pipeline`  
**Date**: 2026-12-01  
**Spec**: [spec.md](../spec.md) | **API Contract**: [openapi-ingestion-observability.yaml](./openapi-ingestion-observability.yaml)

---

## 1. Contrato de `ObservabilityApi` (`frontend/src/api/observabilityApi.ts`)

### Interfaz Retrocompatible

```ts
export interface ObservabilityApi {
  obtenerMetrics(signal?: AbortSignal, tokenDeAcceso?: string | null): Promise<string>;
  obtenerHealthReady(signal?: AbortSignal): Promise<SondaReadinessData>;
  obtenerHealthLive(signal?: AbortSignal): Promise<SondaLivenessData>;
  obtenerResumenIngestion?(
    signal?: AbortSignal,
    tokenDeAcceso?: string | null
  ): Promise<ResumenIngestionApiResponse>;
}
```

### Reglas de Comportamiento

1. **Encabezados de `obtenerMetrics`**:
   - Si `tokenDeAcceso` es un string no vacío: envía `{ Accept: 'text/plain', Authorization: \`Bearer ${tokenDeAcceso}\` }`.
   - Si `tokenDeAcceso` es `undefined`, `null` o vacío: envía **exactamente** `{ Accept: 'text/plain' }` (preserva compatibilidad estricta con el test inmutable `frontend/tests/unit/api/observabilityApi.test.ts`).
2. **Encabezados de `obtenerResumenIngestion`**:
   - Solicita `GET ${BASE_URL}/observability/ingestion` con `{ Accept: 'application/json' }` y, cuando `tokenDeAcceso` esté presente, `Authorization: \`Bearer ${tokenDeAcceso}\``.
   - Valida estructura básica del payload (`contadores` y `saludProgramacion`) antes de retornar.
3. **Manejo localizado de errores de autorización (`401` / `403`)**:
   - `401`: lanza error localizado `"Sesión expirada o no autorizada (401). Iniciá sesión nuevamente como administrador."` (sin filtrar métricas ni romper el resto del panel).
   - `403`: lanza error localizado `"Acceso denegado (403). Se requiere rol de administrador para consultar la telemetría."`
   - Otros HTTP `>= 400`: preserva el formato existente `"Error ${status} al obtener ..."`.

---

## 2. Contrato de `useObservability` (`frontend/src/hooks/useObservability.ts`)

### Resolución de Credenciales de Sesión

1. Lee `useContext(AuthContext)?.tokenDeAcceso` de forma segura (**sin llamar a `useAuth()`** para no lanzar excepción en los tests inmutables `useObservability.test.ts`, `useObservability-stability.test.ts` y `observability-remediation.test.ts` que renderizan el hook sin `AuthProvider`).
2. Permite opcionalmente `options.tokenDeAcceso` (precedencia: `options.tokenDeAcceso ?? authContext?.tokenDeAcceso ?? null`).
3. Pasa el `tokenDeAcceso` resuelto tanto a `api.obtenerMetrics(signal, token)` como a `api.obtenerResumenIngestion?.(signal, token)`.

### Fusión de Telemetría de Ingestión

- En cada refresco, consulta en paralelo:
  1. `api.obtenerHealthReady(signal)`
  2. `api.obtenerHealthLive(signal)`
  3. `api.obtenerMetrics(signal, token)`
  4. `api.obtenerResumenIngestion ? api.obtenerResumenIngestion(signal, token) : Promise.resolve(null)`
- Cuando `obtenerResumenIngestion` responde correctamente:
  - Fusiona el resumen persistido dentro de `metricas.ingestion` mediante el helper puro `fusionarMetricasIngestion(ingestionPrometheus, resumenPersistido)` en `frontend/src/utils/formato-observabilidad.ts`:
    - `ejecucionesExitosas = resumenPersistido.contadores.exitosas`
    - `ejecucionesParciales = resumenPersistido.contadores.parciales`
    - `ejecucionesFallidas = resumenPersistido.contadores.fallidas`
    - `ejecucionesRecuperadas = resumenPersistido.contadores.recuperadasAtasco`
    - `incidentesTotales = resumenPersistido.contadores.incidentesTotales`
    - `duracionPorLiga`, `tasaAsociacionPorLiga`, `incidentesPorLiga` poblados desde `resumenPersistido.resumenLigas` (y `resumenPersistido.incidentesPorLiga`), con respaldo de Prometheus si `resumenLigas` está vacío.
    - Adjunta `ultimaEjecucion`, `saludProgramacion` y `resumenLigas`.
- Si `obtenerResumenIngestion` falla pero `/metrics` funciona: conserva los datos parseados de Prometheus (degradación elegante) y registra `errorIngestion` sin ocultar las otras tarjetas.
- Si `/metrics` devuelve `401` o `403`, expone el mensaje de error de autorización localizado en `errorMetrics` sin destruir el layout ni filtrar datos.

---

## 3. Contrato de Tipos (`frontend/src/types/observability.types.ts`)

Todos los campos nuevos en `MetricaDeIngestion` son **opcionales** para preservar compatibilidad binaria/de tipos con los tests preexistentes:

```ts
export type EstadoEjecucionIngestion =
  | 'en_progreso'
  | 'exitoso'
  | 'parcial'
  | 'fallido'
  | 'recuperada_atasco';

export type DisparadorEjecucionIngestion = 'programado' | 'manual' | 'independiente';

export type EstadoLigaIngestion = 'aprobada' | 'rechazada' | 'fallida';

export type EstadoSaludProgramacionIngestion =
  | 'al_dia'
  | 'degradado'
  | 'fallido'
  | 'vencido'
  | 'sin_ejecuciones';

export interface ResumenLigaIngestion {
  liga: string;
  estado: EstadoLigaIngestion;
  duracionSegundos: number;
  descubiertos: number;
  deduplicados: number;
  asociados: number;
  descartados: number;
  tasaAsociacion: number;
  incidentes: number;
  motivo: string | null;
}

export interface ResumenUltimaEjecucionIngestion {
  id: string;
  inicio: string;
  fin: string | null;
  ultimoLatido: string;
  disparador: DisparadorEjecucionIngestion;
  estado: EstadoEjecucionIngestion;
  jugadoresProcesados: number;
  errores: number;
}

export interface SaludProgramacionIngestion {
  estado: EstadoSaludProgramacionIngestion;
  cicloDias: number;
  toleranciaDias: number;
  umbralVencimientoDias: number;
  diasDesdeUltimaExitosa: number | null;
  ultimaEjecucionProgramada: ResumenUltimaEjecucionIngestion | null;
  mensaje: string;
}

export interface MetricaDeIngestion {
  ejecucionesExitosas: number;
  ejecucionesParciales?: number;
  ejecucionesFallidas: number;
  ejecucionesRecuperadas: number;
  duracionPorLiga: Record<string, number>;
  tasaAsociacionPorLiga: Record<string, number>;
  incidentesTotales: number;
  incidentesPorLiga?: Record<string, number>;
  ultimaEjecucion?: ResumenUltimaEjecucionIngestion | null;
  saludProgramacion?: SaludProgramacionIngestion | null;
  resumenLigas?: ResumenLigaIngestion[];
}
```

---

## 4. Contrato Visual de `ScrapingMetricsCard` (`frontend/src/components/admin/observability/ScrapingMetricsCard.tsx`)

1. **Encabezado**:
   - Mantiene título exacto `"Pipeline de Ingestión y Scraping"` y badge `"WHOSCORED"`.
   - Cuando existe `ingestion.saludProgramacion`, muestra junto al badge el indicador visual de frescura/salud semanal:
     - `al_dia` -> `"Al día"` (verde)
     - `degradado` -> `"Degradado"` (ámbar)
     - `fallido` -> `"Fallido"` (rojo)
     - `vencido` -> `"Vencido"` (rojo/ámbar alerta)
     - `sin_ejecuciones` -> `"Sin ejecuciones"` (neutro)
2. **Banner de Alerta Operativa** (condicional):
   - Cuando `saludProgramacion.estado` es `'degradado' | 'fallido' | 'vencido'`, muestra un bloque de advertencia/error con `saludProgramacion.mensaje` claramente visible para el administrador (FR-004, SC-006).
3. **Contadores Acumulados**:
   - Mantiene etiquetas y valores existentes (`Ejecuciones Exitosas`, `Ejecuciones Fallidas`, `Recuperadas Atasco`, `Incidentes Totales`).
   - Agrega `Ejecuciones Parciales` cuando `ingestion?.ejecucionesParciales !== undefined` (evita alterar los assertions exactos de `ScrapingMetricsCard.test.tsx` cuando se pasa un mock legado sin ese campo).
4. **Resumen de Última Ejecución** (cuando `ingestion?.ultimaEjecucion` existe):
   - Muestra disparador traducido (`"Programado"`, `"Manual"`, `"Independiente"`), estado final (`"Exitoso"`, `"Parcial"`, `"Fallido"`, `"En progreso"`, `"Recuperada por atasco"`), fecha/hora de inicio y fin formateadas y `jugadoresProcesados`.
5. **Desglose por Ligas**:
   - Mantiene la renderización exacta (`Liga PL`, `45.20 s`, `97.50%`, `1 inc.`) y el filtro de `GLOBAL` inactivo.
   - Si existe entrada en `ingestion.resumenLigas` para una liga, muestra además el estado individual (`Aprobada`, `Rechazada`, `Fallida`) y, cuando `motivo` no es nulo, el motivo resumido legible del rechazo o fallo.
   - Incluye ligas presentes en `resumenLigas` incluso si su `duracionSegundos` o `tasaAsociacion` es `0` (ej. liga rechazada por bloqueo anti-bot), de modo que ninguna liga fallida quede oculta.
