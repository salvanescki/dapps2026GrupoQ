import { HealthCheckError } from '@nestjs/terminus';
import Redis from 'ioredis';
import { FootballDataHealthIndicator } from '../../../src/health/indicators/football-data-health.indicator';
import { RedisHealthIndicator } from '../../../src/health/indicators/redis-health.indicator';

describe('Health Indicators Stability — FootballData & Redis (US1)', () => {
  describe('FootballDataHealthIndicator (TTL + singleflight)', () => {
    const originalFetch = global.fetch;
    const originalCacheTtl = process.env.HEALTH_FOOTBALL_DATA_CACHE_TTL_MS;
    const originalErrorTtl = process.env.HEALTH_FOOTBALL_DATA_ERROR_TTL_MS;

    afterEach(() => {
      global.fetch = originalFetch;
      if (originalCacheTtl === undefined) {
        delete process.env.HEALTH_FOOTBALL_DATA_CACHE_TTL_MS;
      } else {
        process.env.HEALTH_FOOTBALL_DATA_CACHE_TTL_MS = originalCacheTtl;
      }
      if (originalErrorTtl === undefined) {
        delete process.env.HEALTH_FOOTBALL_DATA_ERROR_TTL_MS;
      } else {
        process.env.HEALTH_FOOTBALL_DATA_ERROR_TTL_MS = originalErrorTtl;
      }
      jest.restoreAllMocks();
    });

    it('reutiliza el resultado UP cacheado dentro del TTL de 30000ms sin ejecutar nuevos fetch', async () => {
      let now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const fetchMock = jest.fn().mockResolvedValue({ status: 200 });
      global.fetch = fetchMock as unknown as typeof fetch;

      const indicator = new FootballDataHealthIndicator('https://mock-api.test/v4');

      const r1 = await indicator.isHealthy('footballData');
      now += 15_000;
      const r2 = await indicator.isHealthy('footballData');
      now += 14_999;
      const r3 = await indicator.isHealthy('footballData');

      expect(r1).toEqual({ footballData: { status: 'up', httpStatus: 200 } });
      expect(r2).toEqual(r1);
      expect(r3).toEqual(r1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Al vencer el TTL de 30000ms re-evalúa en vivo
      now += 1;
      const r4 = await indicator.isHealthy('footballData');
      expect(r4).toEqual({ footballData: { status: 'up', httpStatus: 200 } });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('trata HTTP 429 como conectividad alcanzable (< 500) y respeta el TTL saludable', async () => {
      let now = 2_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const fetchMock = jest.fn().mockResolvedValue({ status: 429 });
      global.fetch = fetchMock as unknown as typeof fetch;

      const indicator = new FootballDataHealthIndicator('https://mock-api.test/v4');

      const r1 = await indicator.isHealthy('footballData');
      now += 5_000;
      const r2 = await indicator.isHealthy('footballData');

      expect(r1).toEqual({ footballData: { status: 'up', httpStatus: 429 } });
      expect(r2).toEqual(r1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('cachea fallos DOWN durante 10000ms y permite recuperación real al expirar', async () => {
      let now = 3_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce({ status: 503 })
        .mockResolvedValueOnce({ status: 200 });
      global.fetch = fetchMock as unknown as typeof fetch;

      const indicator = new FootballDataHealthIndicator('https://mock-api.test/v4');

      await expect(indicator.isHealthy('footballData')).rejects.toThrow(HealthCheckError);
      now += 5_000;
      await expect(indicator.isHealthy('footballData')).rejects.toThrow(HealthCheckError);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Al vencer los 10000ms re-evalúa y se recupera limpiamente
      now += 5_000;
      const recuperado = await indicator.isHealthy('footballData');
      expect(recuperado).toEqual({ footballData: { status: 'up', httpStatus: 200 } });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('coalesce llamadas concurrentes mediante singleflight ejecutando un único fetch', async () => {
      let resolverFetch!: (value: { status: number }) => void;
      const fetchMock = jest.fn(
        () =>
          new Promise<{ status: number }>((resolve) => {
            resolverFetch = resolve;
          }),
      );
      global.fetch = fetchMock as unknown as typeof fetch;

      const indicator = new FootballDataHealthIndicator('https://mock-api.test/v4');

      const p1 = indicator.isHealthy('footballData');
      const p2 = indicator.isHealthy('footballData');
      const p3 = indicator.isHealthy('footballData');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      resolverFetch({ status: 200 });

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
      expect(r1).toEqual({ footballData: { status: 'up', httpStatus: 200 } });
      expect(r2).toEqual(r1);
      expect(r3).toEqual(r1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('lee TTL personalizados desde variables de entorno y limpia el timeout en finally', async () => {
      process.env.HEALTH_FOOTBALL_DATA_CACHE_TTL_MS = '5000';
      process.env.HEALTH_FOOTBALL_DATA_ERROR_TTL_MS = '2000';
      let now = 4_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const fetchMock = jest.fn().mockResolvedValue({ status: 200 });
      global.fetch = fetchMock as unknown as typeof fetch;

      const indicator = new FootballDataHealthIndicator('https://mock-api.test/v4');

      await indicator.isHealthy('footballData');
      expect(clearTimeoutSpy).toHaveBeenCalled();

      now += 4_999;
      await indicator.isHealthy('footballData');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      now += 1;
      await indicator.isHealthy('footballData');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('RedisHealthIndicator (clearTimeout, singleflight y limpieza de socket interno)', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('ejecuta clearTimeout siempre en finally cuando Redis responde PONG', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const mockRedis = {
        ping: jest.fn().mockResolvedValue('PONG'),
        on: jest.fn(),
        disconnect: jest.fn(),
      } as unknown as jest.Mocked<Redis>;

      const indicator = new RedisHealthIndicator(mockRedis);
      const result = await indicator.isHealthy('redis');

      expect(result).toEqual({ redis: { status: 'up' } });
      expect(clearTimeoutSpy).toHaveBeenCalled();
      expect(mockRedis.disconnect).not.toHaveBeenCalled();
    });

    it('coalesce pings concurrentes en vuelo (singleflight) ejecutando un solo client.ping()', async () => {
      let resolvePing!: (val: string) => void;
      const mockRedis = {
        ping: jest.fn(
          () =>
            new Promise<string>((resolve) => {
              resolvePing = resolve;
            }),
        ),
        on: jest.fn(),
        disconnect: jest.fn(),
      } as unknown as jest.Mocked<Redis>;

      const indicator = new RedisHealthIndicator(mockRedis);
      const p1 = indicator.isHealthy('redis');
      const p2 = indicator.isHealthy('redis');
      const p3 = indicator.isHealthy('redis');

      expect(mockRedis.ping).toHaveBeenCalledTimes(1);
      resolvePing('PONG');

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
      expect(r1).toEqual({ redis: { status: 'up' } });
      expect(r2).toEqual(r1);
      expect(r3).toEqual(r1);
    });

    it('desconecta limpiamente un cliente interno tras timeout o error y limpia el timer', async () => {
      const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
      const internalClientMock = {
        status: 'ready',
        ping: jest.fn().mockRejectedValue(new Error('Connection reset')),
        disconnect: jest.fn(),
        on: jest.fn(),
      };

      const indicator = new RedisHealthIndicator();
      // Inyecta estado interno simulado para validar limpieza cuando !isInjectedClient
      (indicator as unknown as { client: typeof internalClientMock }).client = internalClientMock;

      await expect(indicator.isHealthy('redis')).rejects.toThrow(HealthCheckError);
      expect(clearTimeoutSpy).toHaveBeenCalled();
      expect(internalClientMock.disconnect).toHaveBeenCalledTimes(1);
    });
  });
});
