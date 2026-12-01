import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import { HealthIndicator, HealthIndicatorResult, HealthCheckError } from '@nestjs/terminus';

interface ResultadoCacheSondaExterna {
  exitoso: boolean;
  resultado: HealthIndicatorResult;
  expiraEnMs: number;
}

const DEFAULT_CACHE_TTL_MS = 30000;
const DEFAULT_ERROR_CACHE_TTL_MS = 10000;

function resolverTtlMs(
  override: number | undefined,
  envValue: string | undefined,
  defaultMs: number,
): number {
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return override;
  }
  if (envValue !== undefined && envValue.trim() !== '') {
    const parsed = Number.parseInt(envValue, 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return defaultMs;
}

@Injectable()
export class FootballDataHealthIndicator extends HealthIndicator {
  private readonly logger = new Logger(FootballDataHealthIndicator.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly headerName: string;
  private readonly timeoutMs: number = 3000;
  private readonly cacheTtlMs: number;
  private readonly errorCacheTtlMs: number;
  private readonly cachePorClave = new Map<string, ResultadoCacheSondaExterna>();
  private readonly consultasEnVuelo = new Map<string, Promise<HealthIndicatorResult>>();

  constructor(
    @Optional() @Inject('FOOTBALL_DATA_BASE_URL') customBaseUrl?: string,
    @Optional() @Inject('HEALTH_FOOTBALL_DATA_CACHE_TTL_MS') cacheTtlMs?: number,
    @Optional() @Inject('HEALTH_FOOTBALL_DATA_ERROR_TTL_MS') errorCacheTtlMs?: number,
  ) {
    super();
    this.baseUrl = customBaseUrl || 'https://api.football-data.org/v4';
    this.apiKey = process.env.FOOTBALL_DATA_API_KEY || '';
    this.headerName = process.env.FOOTBALL_DATA_HEADER || 'X-Auth-Token';
    this.cacheTtlMs = resolverTtlMs(
      cacheTtlMs,
      process.env.HEALTH_FOOTBALL_DATA_CACHE_TTL_MS,
      DEFAULT_CACHE_TTL_MS,
    );
    this.errorCacheTtlMs = resolverTtlMs(
      errorCacheTtlMs,
      process.env.HEALTH_FOOTBALL_DATA_ERROR_TTL_MS,
      DEFAULT_ERROR_CACHE_TTL_MS,
    );
  }

  async isHealthy(key: string = 'footballData'): Promise<HealthIndicatorResult> {
    const cached = this.cachePorClave.get(key);
    if (cached && Date.now() < cached.expiraEnMs) {
      if (cached.exitoso) {
        return cached.resultado;
      }
      throw new HealthCheckError('Fallo en health check de Football-Data', cached.resultado);
    }

    const consultaExistente = this.consultasEnVuelo.get(key);
    if (consultaExistente !== undefined) {
      return consultaExistente;
    }

    const consultaActual = this.ejecutarVerificacionEnVivo(key).finally(() => {
      this.consultasEnVuelo.delete(key);
    });
    this.consultasEnVuelo.set(key, consultaActual);
    return consultaActual;
  }

  private async ejecutarVerificacionEnVivo(key: string): Promise<HealthIndicatorResult> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.apiKey && this.apiKey !== 'tu_api_key') {
        headers[this.headerName] = this.apiKey;
      }

      const response = await fetch(`${this.baseUrl}/competitions`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      // Football-Data devuelve 200, o 403/400/429 si falta api key o cuota alcanzada, pero la conectividad es exitosa
      // Un 5xx indicaría indisponibilidad del servicio externo
      if (response.status < 500) {
        const resultado = this.getStatus(key, true, { httpStatus: response.status });
        this.cachePorClave.set(key, {
          exitoso: true,
          resultado,
          expiraEnMs: Date.now() + this.cacheTtlMs,
        });
        return resultado;
      }

      throw new Error(`Servicio externo respondió con status ${response.status}`);
    } catch (error: any) {
      const isTimeout = error.name === 'AbortError' || error.message?.includes('aborted');
      const errorMsg = isTimeout
        ? `Timeout de conexión tras ${this.timeoutMs}ms al consultar Football-Data`
        : error.message;

      const resultado = this.getStatus(key, false, { message: errorMsg });
      this.cachePorClave.set(key, {
        exitoso: false,
        resultado,
        expiraEnMs: Date.now() + this.errorCacheTtlMs,
      });
      throw new HealthCheckError('Fallo en health check de Football-Data', resultado);
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
