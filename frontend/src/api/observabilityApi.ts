import {
  SondaReadinessData,
  SondaLivenessData,
  ResumenIngestionApiResponse,
  UMBRAL_HEAP_BYTES,
  UMBRAL_RSS_BYTES,
} from '../types/observability.types';

const BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

function esObjetoPlano(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function construirHeadersObservabilidad(
  accept: string,
  tokenDeAcceso?: string | null
): Record<string, string> {
  const token = typeof tokenDeAcceso === 'string' ? tokenDeAcceso.trim() : '';
  if (token.length > 0) {
    return {
      Accept: accept,
      Authorization: `Bearer ${token}`,
    };
  }
  return { Accept: accept };
}

function lanzarErrorHttpObservabilidad(status: number, recurso: string): never {
  if (status === 401) {
    throw new Error(
      'Sesión expirada o no autorizada (401). Iniciá sesión nuevamente como administrador.'
    );
  }
  if (status === 403) {
    throw new Error(
      'Acceso denegado (403). Se requiere rol de administrador para consultar la telemetría.'
    );
  }
  throw new Error(`Error ${status} al obtener ${recurso}`);
}

export function esPayloadTerminusValido(data: unknown): boolean {
  if (!esObjetoPlano(data)) {
    return false;
  }
  const details = esObjetoPlano(data.details) ? data.details : {};
  const info = esObjetoPlano(data.info) ? data.info : {};
  const error = esObjetoPlano(data.error) ? data.error : {};
  return Object.keys({ ...info, ...error, ...details }).length > 0;
}

export function esPayloadResumenIngestionValido(
  data: unknown
): data is ResumenIngestionApiResponse {
  if (!esObjetoPlano(data)) {
    return false;
  }
  return (
    esObjetoPlano(data.contadores) &&
    esObjetoPlano(data.saludProgramacion) &&
    Array.isArray(data.resumenLigas)
  );
}

export function resolverDetallesLiveness(data: any): Record<string, any> {
  if (data?.details && Object.keys(data.details).length > 0) {
    return data.details;
  }
  return { ...data?.info, ...data?.error };
}

const REGEX_MEMORIA_MB = /\b(\d{1,12}(?:\.\d{1,6})?)\s{0,4}MB\b/i;
const REGEX_MEMORIA_MB_GB = /\b(\d{1,12}(?:\.\d{1,6})?)\s{0,4}(MB|GB)\b/i;

export function extraerBytesDesdeMensajeMemoria(mensaje: unknown, permiteGb: boolean): number {
  if (typeof mensaje !== 'string') {
    return 0;
  }
  const regex = permiteGb ? REGEX_MEMORIA_MB_GB : REGEX_MEMORIA_MB;
  const match = regex.exec(mensaje);
  if (!match) {
    return 0;
  }
  const valor = Number.parseFloat(match[1]);
  const multiplicador =
    permiteGb && match[2]?.toUpperCase() === 'GB' ? 1024 * 1024 * 1024 : 1024 * 1024;
  return Math.round(valor * multiplicador);
}

export function resolverBytesMemoria(
  info: any,
  fallbackBytes: number | undefined,
  permiteGb: boolean
): number {
  const bytesDirectos = info?.bytes || 0;
  if (bytesDirectos) {
    return bytesDirectos;
  }
  const bytesMensaje = extraerBytesDesdeMensajeMemoria(info?.message, permiteGb);
  if (bytesMensaje) {
    return bytesMensaje;
  }
  return fallbackBytes || 0;
}

export interface ObservabilityApi {
  obtenerMetrics(signal?: AbortSignal, tokenDeAcceso?: string | null): Promise<string>;
  obtenerHealthReady(signal?: AbortSignal): Promise<SondaReadinessData>;
  obtenerHealthLive(signal?: AbortSignal): Promise<SondaLivenessData>;
  obtenerResumenIngestion?(
    signal?: AbortSignal,
    tokenDeAcceso?: string | null
  ): Promise<ResumenIngestionApiResponse>;
}

export class ObservabilityApiClient implements ObservabilityApi {
  async obtenerMetrics(signal?: AbortSignal, tokenDeAcceso?: string | null): Promise<string> {
    const url = `${BASE_URL}/metrics`;
    const response = await fetch(url, {
      signal,
      headers: construirHeadersObservabilidad('text/plain', tokenDeAcceso),
    });

    if (!response.ok) {
      lanzarErrorHttpObservabilidad(response.status, 'métricas de Prometheus');
    }

    return response.text();
  }

  async obtenerResumenIngestion(
    signal?: AbortSignal,
    tokenDeAcceso?: string | null
  ): Promise<ResumenIngestionApiResponse> {
    const url = `${BASE_URL}/observability/ingestion`;
    const response = await fetch(url, {
      signal,
      headers: construirHeadersObservabilidad('application/json', tokenDeAcceso),
    });

    if (!response.ok) {
      lanzarErrorHttpObservabilidad(response.status, 'el resumen de ingestión');
    }

    const data = await response.json().catch(() => null);
    if (!esPayloadResumenIngestionValido(data)) {
      throw new Error('Respuesta incompleta o malformada de /observability/ingestion');
    }

    return data;
  }

  async obtenerHealthReady(signal?: AbortSignal): Promise<SondaReadinessData> {
    const url = `${BASE_URL}/health/ready`;
    const response = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });

    if (response.status !== 200 && response.status !== 503) {
      throw new Error(`Error HTTP ${response.status} al consultar /health/ready`);
    }

    const data = await response.json().catch(() => null);
    if (!esPayloadTerminusValido(data)) {
      throw new Error('Respuesta incompleta o malformada de la sonda de salud /health/ready');
    }

    return this.mapearTerminusReadiness(data);
  }

  async obtenerHealthLive(signal?: AbortSignal): Promise<SondaLivenessData> {
    const url = `${BASE_URL}/health/live`;
    const response = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });

    if (response.status !== 200 && response.status !== 503) {
      throw new Error(`Error HTTP ${response.status} al consultar /health/live`);
    }

    const data = await response.json().catch(() => null);
    if (!esPayloadTerminusValido(data)) {
      throw new Error('Respuesta incompleta o malformada de la sonda de salud /health/live');
    }

    return this.mapearTerminusLiveness(data);
  }

  private mapearTerminusReadiness(data: any): SondaReadinessData {
    const details = data?.details || { ...data?.info, ...data?.error } || {};
    const db = details.database || {};
    const redis = details.redis || {};
    const football = details['football-data'] || details.footballData || {};

    const dbUp = db.status === 'up';
    const redisUp = redis.status === 'up';
    const footballUp = football.status === 'up';

    let estadoGlobal: 'ok' | 'error' | 'degradado' = 'ok';
    if (!dbUp && !redisUp && !footballUp) {
      estadoGlobal = 'error';
    } else if (!dbUp || !redisUp || !footballUp) {
      estadoGlobal = 'degradado';
    }

    return {
      estadoGlobal,
      baseDatos: {
        estado: dbUp ? 'up' : 'down',
        mensaje: db.message || (dbUp ? undefined : 'No disponible'),
      },
      redis: {
        estado: redisUp ? 'up' : 'down',
        mensaje: redis.message || (redisUp ? undefined : 'No disponible'),
      },
      footballData: {
        estado: footballUp ? 'up' : 'down',
        mensaje: football.message || (footballUp ? undefined : 'No disponible'),
      },
    };
  }

  mapearTerminusLiveness(
    data: any,
    fallbackMetrics?: { heapUsedBytes?: number; rssBytes?: number }
  ): SondaLivenessData {
    const details = resolverDetallesLiveness(data);
    const heapInfo = details.memory_heap || {};
    const rssInfo = details.memory_rss || {};

    const memoriaHeapBytes = resolverBytesMemoria(heapInfo, fallbackMetrics?.heapUsedBytes, false);
    const memoriaRssBytes = resolverBytesMemoria(rssInfo, fallbackMetrics?.rssBytes, true);

    const porcentajeHeap = Number(((memoriaHeapBytes / UMBRAL_HEAP_BYTES) * 100).toFixed(2));
    const porcentajeRss = Number(((memoriaRssBytes / UMBRAL_RSS_BYTES) * 100).toFixed(2));

    const estadoGlobal =
      data?.status === 'ok' || (heapInfo.status === 'up' && rssInfo.status === 'up') ? 'ok' : 'error';

    return {
      estadoGlobal,
      memoriaHeapBytes,
      umbralHeapBytes: UMBRAL_HEAP_BYTES,
      porcentajeHeap,
      memoriaRssBytes,
      umbralRssBytes: UMBRAL_RSS_BYTES,
      porcentajeRss,
    };
  }
}

export const observabilityApiClient = new ObservabilityApiClient();
