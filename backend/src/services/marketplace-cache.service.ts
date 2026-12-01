import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { BaseRedisCacheService } from './base-redis-cache.service';
import { AppMetricsService } from '../observability/services/app-metrics.service';

export type ResultadoAdquisicionLock =
  | { estado: 'ADQUIRIDO'; token: string }
  | { estado: 'OCUPADO' }
  | { estado: 'NO_DISPONIBLE' };

@Injectable()
export class MarketplaceCacheService extends BaseRedisCacheService {
  private readonly defaultTTL = 300; // 5 minutos en segundos

  constructor(
    @Optional() injectedRedis?: Redis,
    @Optional() metricsService?: AppMetricsService,
  ) {
    super(MarketplaceCacheService.name, injectedRedis, metricsService);
  }

  public async guardarRanking(
    clave: string,
    datos: any,
    ttlSegundos: number = this.defaultTTL,
  ): Promise<void> {
    await this.guardarJson(
      `marketplace:ranking:${clave}`,
      datos,
      ttlSegundos,
      'ranking',
    );
  }

  public async obtenerRanking<T>(clave: string): Promise<T | null> {
    return this.obtenerJson<T>(`marketplace:ranking:${clave}`, 'ranking');
  }

  public async invalidarRanking(): Promise<void> {
    await this.eliminarPorPatron('marketplace:ranking:*', 'ranking');
  }

  public async adquirirLockRanking(
    clave: string,
    ttlMs: number = 3000,
  ): Promise<string | null> {
    const resultado = await this.intentarAdquirirLockRanking(clave, ttlMs);
    return resultado.estado === 'ADQUIRIDO' ? resultado.token : null;
  }

  public async liberarLockRanking(clave: string, token: string): Promise<void> {
    if (!this.redisClient) {
      return;
    }

    const lockKey = `marketplace:ranking-lock:${clave}`;
    const luaScript =
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

    try {
      if (typeof (this.redisClient as any).eval === 'function') {
        await this.ejecutarConTimeout(
          (this.redisClient as any).eval(luaScript, 1, lockKey, token),
        );
        return;
      }

      const valorActual = await this.ejecutarConTimeout(
        this.redisClient.get(lockKey),
      );
      if (
        valorActual === token &&
        typeof (this.redisClient as any).del === 'function'
      ) {
        await this.ejecutarConTimeout(this.redisClient.del(lockKey));
      }
    } catch (err) {
      this.logger.warn(
        `Degradación controlada al liberar lock de ranking (${lockKey}): ${(err as Error).message}`,
      );
    }
  }

  public async esperarRanking<T>(
    clave: string,
    maxEsperaMs: number = 1500,
    intervaloMs: number = 50,
  ): Promise<T | null> {
    if (!this.redisClient) {
      return null;
    }

    const rankingKey = `marketplace:ranking:${clave}`;
    const inicio = Date.now();

    while (Date.now() - inicio < maxEsperaMs) {
      const restante = maxEsperaMs - (Date.now() - inicio);
      const pausa = Math.min(intervaloMs, Math.max(1, restante));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, pausa);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      });

      try {
        const data = await this.ejecutarConTimeout(
          this.redisClient.get(rankingKey),
        );
        if (data) {
          return JSON.parse(data) as T;
        }
      } catch (err) {
        this.logger.warn(
          `Degradación controlada durante espera de ranking en caché (${rankingKey}): ${(err as Error).message}`,
        );
        return null;
      }
    }

    return null;
  }

  public async obtenerOCalcularRanking<T>(
    clave: string,
    calcularFn: () => Promise<T>,
    ttlSegundos: number = this.defaultTTL,
  ): Promise<T> {
    const lecturaInicial = await this.leerRankingParaSingleFlight<T>(clave);
    if (lecturaInicial.estado === 'HIT') {
      return lecturaInicial.datos;
    }
    if (lecturaInicial.estado === 'ERROR') {
      return calcularFn();
    }

    const lock = await this.intentarAdquirirLockRanking(clave);

    if (lock.estado === 'NO_DISPONIBLE') {
      this.metricsService?.recordCacheFallback(this.dominio);
      const resultado = await calcularFn();
      const tieneSetex =
        this.redisClient !== null &&
        typeof (this.redisClient as any).set !== 'function' &&
        typeof (this.redisClient as any).setex === 'function';
      if (tieneSetex && (!Array.isArray(resultado) || resultado.length > 0)) {
        await this.guardarRanking(clave, resultado, ttlSegundos);
      }
      return resultado;
    }

    if (lock.estado === 'ADQUIRIDO') {
      try {
        const dobleCheck = await this.leerRankingDirecto<T>(clave);
        if (dobleCheck !== null) {
          this.metricsService?.recordCacheRequest(this.dominio, 'hit');
          return dobleCheck;
        }

        const resultado = await calcularFn();
        if (!Array.isArray(resultado) || resultado.length > 0) {
          await this.guardarRanking(clave, resultado, ttlSegundos);
        }
        return resultado;
      } finally {
        await this.liberarLockRanking(clave, lock.token);
      }
    }

    const esperado = await this.esperarRanking<T>(clave);
    if (esperado !== null) {
      this.metricsService?.recordCacheRequest(this.dominio, 'hit');
      return esperado;
    }

    const fallbackResultado = await calcularFn();
    if (!Array.isArray(fallbackResultado) || fallbackResultado.length > 0) {
      await this.guardarRanking(clave, fallbackResultado, ttlSegundos);
    }
    return fallbackResultado;
  }

  private async intentarAdquirirLockRanking(
    clave: string,
    ttlMs: number = 3000,
  ): Promise<ResultadoAdquisicionLock> {
    if (
      !this.redisClient ||
      typeof (this.redisClient as any).set !== 'function'
    ) {
      return { estado: 'NO_DISPONIBLE' };
    }

    const lockKey = `marketplace:ranking-lock:${clave}`;
    const token = randomUUID();

    try {
      const res = await this.ejecutarConTimeout(
        this.redisClient.set(lockKey, token, 'PX', ttlMs, 'NX'),
      );
      if (res === 'OK') {
        return { estado: 'ADQUIRIDO', token };
      }
      return { estado: 'OCUPADO' };
    } catch (err) {
      this.logger.warn(
        `Degradación controlada al adquirir lock de ranking (${lockKey}): ${(err as Error).message}`,
      );
      return { estado: 'NO_DISPONIBLE' };
    }
  }

  private async leerRankingParaSingleFlight<T>(
    clave: string,
  ): Promise<
    | { estado: 'HIT'; datos: T }
    | { estado: 'MISS' }
    | { estado: 'ERROR' }
  > {
    if (!this.redisClient) {
      this.metricsService?.recordCacheFallback(this.dominio);
      return { estado: 'ERROR' };
    }

    const rankingKey = `marketplace:ranking:${clave}`;
    try {
      const data = await this.ejecutarConTimeout(
        this.redisClient.get(rankingKey),
      );
      if (!data) {
        this.metricsService?.recordCacheRequest(this.dominio, 'miss');
        return { estado: 'MISS' };
      }
      this.metricsService?.recordCacheRequest(this.dominio, 'hit');
      return { estado: 'HIT', datos: JSON.parse(data) as T };
    } catch (err) {
      this.metricsService?.recordCacheFallback(this.dominio);
      this.logger.warn(
        `Degradación controlada: fallo al leer ranking de caché (${rankingKey}): ${(err as Error).message}`,
      );
      return { estado: 'ERROR' };
    }
  }

  private async leerRankingDirecto<T>(clave: string): Promise<T | null> {
    if (!this.redisClient) {
      return null;
    }
    try {
      const data = await this.ejecutarConTimeout(
        this.redisClient.get(`marketplace:ranking:${clave}`),
      );
      return data ? (JSON.parse(data) as T) : null;
    } catch {
      return null;
    }
  }

  public async guardarEquipoSemanal(
    clave: string,
    datos: any,
    ttlSegundos: number = 1800,
  ): Promise<void> {
    await this.guardarJson(
      `marketplace:team-of-the-week:${clave}`,
      datos,
      ttlSegundos,
      'equipo semanal',
    );
  }

  public async obtenerEquipoSemanal<T>(clave: string): Promise<T | null> {
    return this.obtenerJson<T>(
      `marketplace:team-of-the-week:${clave}`,
      'equipo semanal',
    );
  }

  public async invalidarEquipoSemanal(): Promise<void> {
    await this.eliminarPorPatron(
      'marketplace:team-of-the-week:*',
      'equipo semanal',
    );
  }
}
