import { Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { AppMetricsService } from '../observability/services/app-metrics.service';
import { esRedisHabilitado } from '../observability/utils/redis-policy.util';

export abstract class BaseRedisCacheService implements OnModuleDestroy {
  protected readonly logger: Logger;
  protected readonly redisClient: Redis | null = null;
  protected readonly dominio: 'marketplace' | 'scraping';
  protected readonly commandTimeoutMs = Number.parseInt(
    process.env.REDIS_COMMAND_TIMEOUT_MS || '500',
    10,
  );

  protected constructor(
    loggerContext: string,
    injectedRedis?: Redis | null,
    protected readonly metricsService?: AppMetricsService,
  ) {
    this.logger = new Logger(loggerContext);
    this.dominio = loggerContext.toLowerCase().includes('scraping') ? 'scraping' : 'marketplace';

    if (injectedRedis !== undefined) {
      this.redisClient = injectedRedis;
    } else if (!esRedisHabilitado()) {
      this.redisClient = null;
    } else {
      try {
        this.redisClient = this.crearInstanciaRedis(process.env.REDIS_URL);
        this.redisClient.on('error', () => {
          // Error de conexión manejado por degradación controlada
        });
      } catch (err) {
        this.logger.warn(
          `No se pudo inicializar cliente Redis (${loggerContext}): ${(err as Error).message}`,
        );
        this.redisClient = null;
      }
    }
  }

  protected crearInstanciaRedis(redisUrl?: string): Redis {
    if (redisUrl) {
      return new Redis(redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        connectTimeout: 2000,
        commandTimeout: this.commandTimeoutMs,
      });
    }
    return new Redis({
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number.parseInt(process.env.REDIS_PORT || '6379', 10),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: this.commandTimeoutMs,
    });
  }

  protected async ejecutarConTimeout<T>(
    operacion: Promise<T>,
    timeoutMs: number = this.commandTimeoutMs,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operacion,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Timeout de comando Redis (${timeoutMs} ms)`));
          }, timeoutMs);
          if (typeof timer.unref === 'function') {
            timer.unref();
          }
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  public async onModuleDestroy(): Promise<void> {
    if (!this.redisClient) return;
    try {
      await this.redisClient.quit();
    } catch {
      // Ignorar en shutdown
    }
  }

  protected async guardarJson(
    key: string,
    datos: unknown,
    ttlSegundos: number,
    etiquetaError: string,
  ): Promise<void> {
    if (!this.redisClient) {
      this.metricsService?.recordCacheFallback(this.dominio);
      return;
    }
    try {
      await this.ejecutarConTimeout(
        this.redisClient.setex(key, ttlSegundos, JSON.stringify(datos)),
      );
    } catch (err) {
      this.metricsService?.recordCacheFallback(this.dominio);
      this.logger.warn(
        `Degradación controlada: fallo al escribir ${etiquetaError} en caché (${key}): ${(err as Error).message}`,
      );
    }
  }

  protected async obtenerJson<T>(
    key: string,
    etiquetaError: string,
  ): Promise<T | null> {
    if (!this.redisClient) {
      this.metricsService?.recordCacheFallback(this.dominio);
      return null;
    }
    try {
      const data = await this.ejecutarConTimeout(this.redisClient.get(key));
      if (!data) {
        this.metricsService?.recordCacheRequest(this.dominio, 'miss');
        return null;
      }
      this.metricsService?.recordCacheRequest(this.dominio, 'hit');
      return JSON.parse(data) as T;
    } catch (err) {
      this.metricsService?.recordCacheFallback(this.dominio);
      this.logger.warn(
        `Degradación controlada: fallo al leer ${etiquetaError} de caché (${key}): ${(err as Error).message}`,
      );
      return null;
    }
  }

  protected async eliminarPorPatron(
    patron: string,
    etiquetaError: string,
  ): Promise<void> {
    if (!this.redisClient) {
      this.metricsService?.recordCacheFallback(this.dominio);
      return;
    }
    try {
      const keys = await this.ejecutarConTimeout(this.redisClient.keys(patron));
      if (keys && keys.length > 0) {
        await this.ejecutarConTimeout(this.redisClient.del(...keys));
      }
    } catch (err) {
      this.metricsService?.recordCacheFallback(this.dominio);
      this.logger.warn(
        `Degradación controlada: fallo al invalidar ${etiquetaError} en caché: ${(err as Error).message}`,
      );
    }
  }
}
