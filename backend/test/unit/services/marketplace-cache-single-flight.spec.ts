import { MarketplaceCacheService } from '../../../src/services/marketplace-cache.service';

describe('MarketplaceCacheService - Single-Flight Lock & Controlled Degradation (Unit Tests)', () => {
  it('debe adquirir lock distribuido con SET PX NX y liberar atómicamente vía Lua eval', async () => {
    const mockRedis: any = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
      get: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
    };
    const service = new MarketplaceCacheService(mockRedis);

    const token = await service.adquirirLockRanking('TODOS', 3000);
    expect(typeof token).toBe('string');
    expect(token!.length).toBeGreaterThan(0);
    expect(mockRedis.set).toHaveBeenCalledWith(
      'marketplace:ranking-lock:TODOS',
      token,
      'PX',
      3000,
      'NX',
    );

    await service.liberarLockRanking('TODOS', token!);
    expect(mockRedis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('get', KEYS[1]) == ARGV[1]"),
      1,
      'marketplace:ranking-lock:TODOS',
      token,
    );
  });

  it('debe retornar null en adquirirLockRanking cuando el lock está ocupado o Redis no está disponible', async () => {
    const ocupadoRedis: any = { set: jest.fn().mockResolvedValue(null) };
    const ocupadoService = new MarketplaceCacheService(ocupadoRedis);
    await expect(ocupadoService.adquirirLockRanking('Delantero')).resolves.toBeNull();

    const sinSetService = new MarketplaceCacheService({ get: jest.fn() } as any);
    await expect(sinSetService.adquirirLockRanking('Delantero')).resolves.toBeNull();

    const nullService = new MarketplaceCacheService(null as any);
    await expect(nullService.adquirirLockRanking('Delantero')).resolves.toBeNull();
  });

  it('debe usar fallback get+del en liberarLockRanking cuando eval no existe y nunca lanzar excepciones', async () => {
    const mockRedis: any = {
      get: jest.fn().mockResolvedValue('token-123'),
      del: jest.fn().mockResolvedValue(1),
    };
    const service = new MarketplaceCacheService(mockRedis);

    await service.liberarLockRanking('TODOS', 'token-123');
    expect(mockRedis.del).toHaveBeenCalledWith('marketplace:ranking-lock:TODOS');

    // Token distinto no debe borrar el lock
    mockRedis.get.mockResolvedValueOnce('otro-token');
    await service.liberarLockRanking('TODOS', 'token-123');
    expect(mockRedis.del).toHaveBeenCalledTimes(1);

    // Fallos de Redis nunca propagan excepción
    mockRedis.get.mockRejectedValueOnce(new Error('Redis down'));
    await expect(service.liberarLockRanking('TODOS', 'token-123')).resolves.toBeUndefined();

    const evalErrorService = new MarketplaceCacheService({
      eval: jest.fn().mockRejectedValue(new Error('Lua fail')),
    } as any);
    await expect(evalErrorService.liberarLockRanking('TODOS', 'token-123')).resolves.toBeUndefined();

    const nullService = new MarketplaceCacheService(null as any);
    await expect(nullService.liberarLockRanking('TODOS', 'token-123')).resolves.toBeUndefined();
  });

  it('debe retornar HIT inmediatamente en obtenerOCalcularRanking sin adquirir lock ni recalcular', async () => {
    const cached = [{ jugadorId: 'j1', cotizacionActual: 2.0 }];
    const mockRedis: any = {
      get: jest.fn().mockResolvedValue(JSON.stringify(cached)),
      set: jest.fn(),
    };
    const mockMetrics: any = {
      recordCacheRequest: jest.fn(),
      recordCacheFallback: jest.fn(),
    };

    const service = new MarketplaceCacheService(mockRedis, mockMetrics);
    const calcularFn = jest.fn();

    const res = await service.obtenerOCalcularRanking('TODOS', calcularFn);
    expect(res).toEqual(cached);
    expect(calcularFn).not.toHaveBeenCalled();
    expect(mockRedis.set).not.toHaveBeenCalled();
    expect(mockMetrics.recordCacheRequest).toHaveBeenCalledWith('marketplace', 'hit');
  });

  it('debe ejecutar calcularFn una vez, guardar si no es vacío y liberar lock en finally aunque calcularFn falle', async () => {
    const store = new Map<string, string>();
    const mockRedis: any = {
      get: jest.fn().mockImplementation(async (k: string) => store.get(k) ?? null),
      set: jest.fn().mockResolvedValue('OK'),
      setex: jest.fn().mockImplementation(async (k: string, _ttl: number, v: string) => {
        store.set(k, v);
        return 'OK';
      }),
      eval: jest.fn().mockResolvedValue(1),
    };
    const service = new MarketplaceCacheService(mockRedis);

    // 1. Arreglo vacío no debe guardarse en Redis
    const vacio = await service.obtenerOCalcularRanking('Portero', async () => []);
    expect(vacio).toEqual([]);
    expect(mockRedis.setex).not.toHaveBeenCalled();
    expect(mockRedis.eval).toHaveBeenCalledTimes(1);

    // 2. Arreglo no vacío se persiste y libera lock
    const poblado = await service.obtenerOCalcularRanking('Delantero', async () => [{ jugadorId: 'j1' }]);
    expect(poblado).toEqual([{ jugadorId: 'j1' }]);
    expect(mockRedis.setex).toHaveBeenCalledWith(
      'marketplace:ranking:Delantero',
      300,
      JSON.stringify([{ jugadorId: 'j1' }]),
    );
    expect(mockRedis.eval).toHaveBeenCalledTimes(2);

    // 3. Si calcularFn lanza error, igualmente libera el lock en finally
    await expect(
      service.obtenerOCalcularRanking('Defensa', async () => {
        throw new Error('DB failure');
      }),
    ).rejects.toThrow('DB failure');
    expect(mockRedis.eval).toHaveBeenCalledTimes(3);
  });

  it('debe retornar dato del doble check dentro de ADQUIRIDO si otro proceso pobló caché justo antes', async () => {
    const cached = [{ jugadorId: 'j99' }];
    const mockRedis: any = {
      get: jest
        .fn()
        .mockResolvedValueOnce(null) // lectura inicial miss
        .mockResolvedValueOnce(JSON.stringify(cached)), // doble check hit
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    };
    const mockMetrics: any = {
      recordCacheRequest: jest.fn(),
      recordCacheFallback: jest.fn(),
    };

    const service = new MarketplaceCacheService(mockRedis, mockMetrics);
    const calcularFn = jest.fn();

    const res = await service.obtenerOCalcularRanking('TODOS', calcularFn);
    expect(res).toEqual(cached);
    expect(calcularFn).not.toHaveBeenCalled();
    expect(mockRedis.eval).toHaveBeenCalledTimes(1);
    expect(mockMetrics.recordCacheRequest).toHaveBeenCalledWith('marketplace', 'hit');
  });

  it('debe esperar activamente cuando el lock está OCUPADO sin emitir falsos miss en polling y retornar dato al poblarse', async () => {
    const cached = [{ jugadorId: 'j-esperado' }];
    let intentosGet = 0;
    const mockRedis: any = {
      get: jest.fn().mockImplementation(async () => {
        intentosGet++;
        // Primer get (lectura inicial): null -> miss
        // Segundo y tercer get (polling): null, luego dato poblado
        if (intentosGet >= 3) {
          return JSON.stringify(cached);
        }
        return null;
      }),
      set: jest.fn().mockResolvedValue(null), // OCUPADO
      setex: jest.fn(),
    };
    const mockMetrics: any = {
      recordCacheRequest: jest.fn(),
      recordCacheFallback: jest.fn(),
    };

    const service = new MarketplaceCacheService(mockRedis, mockMetrics);
    const calcularFn = jest.fn();

    const res = await service.obtenerOCalcularRanking('TODOS', calcularFn);
    expect(res).toEqual(cached);
    expect(calcularFn).not.toHaveBeenCalled();
    // Solo 1 miss inicial y 1 hit final (no falsos miss por cada iteración de polling)
    expect(mockMetrics.recordCacheRequest).toHaveBeenCalledTimes(2);
    expect(mockMetrics.recordCacheRequest).toHaveBeenNthCalledWith(1, 'marketplace', 'miss');
    expect(mockMetrics.recordCacheRequest).toHaveBeenNthCalledWith(2, 'marketplace', 'hit');
  });

  it('debe ejecutar fallback calcularFn cuando esperarRanking expira por timeout', async () => {
    const mockRedis: any = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
    };
    const service = new MarketplaceCacheService(mockRedis);

    const esperado = await service.esperarRanking('TODOS', 70, 20);
    expect(esperado).toBeNull();

    // Simular expiración en obtenerOCalcularRanking acelerando esperarRanking
    jest.spyOn(service, 'esperarRanking').mockResolvedValueOnce(null);
    const res = await service.obtenerOCalcularRanking('TODOS', async () => [{ jugadorId: 'fallback-1' }]);
    expect(res).toEqual([{ jugadorId: 'fallback-1' }]);
    expect(mockRedis.setex).toHaveBeenCalled();
  });

  it('debe degradar inmediatamente (< 200 ms) sin esperar 1500 ms ante redisClient null, método .set ausente, errores y timeouts colgados', async () => {
    const calcularMock = jest.fn().mockResolvedValue([{ jugadorId: 'pg-1' }]);
    const mockMetrics: any = {
      recordCacheRequest: jest.fn(),
      recordCacheFallback: jest.fn(),
    };

    // 1. redisClient = null
    const nullService = new MarketplaceCacheService(null as any, mockMetrics);
    const t0 = Date.now();
    const resNull = await nullService.obtenerOCalcularRanking('TODOS', calcularMock);
    expect(resNull).toEqual([{ jugadorId: 'pg-1' }]);
    expect(Date.now() - t0).toBeLessThan(200);
    expect(mockMetrics.recordCacheFallback).toHaveBeenCalledWith('marketplace');

    // 2. Método .set ausente (mock parcial)
    const partialRedis: any = {
      get: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
    };
    const partialService = new MarketplaceCacheService(partialRedis, mockMetrics);
    const t1 = Date.now();
    const resPartial = await partialService.obtenerOCalcularRanking('TODOS', calcularMock);
    expect(resPartial).toEqual([{ jugadorId: 'pg-1' }]);
    expect(Date.now() - t1).toBeLessThan(200);

    // 3. Fallos explícitos en get / set / setex / eval
    const errorRedis: any = {
      get: jest.fn().mockRejectedValue(new Error('GET fail')),
      set: jest.fn().mockRejectedValue(new Error('SET fail')),
      setex: jest.fn().mockRejectedValue(new Error('SETEX fail')),
      eval: jest.fn().mockRejectedValue(new Error('EVAL fail')),
    };
    const errorService = new MarketplaceCacheService(errorRedis, mockMetrics);
    const t2 = Date.now();
    await expect(
      errorService.obtenerOCalcularRanking('TODOS', calcularMock),
    ).resolves.toEqual([{ jugadorId: 'pg-1' }]);
    expect(Date.now() - t2).toBeLessThan(200);

    // 4. Promesa lenta / comando Redis colgado (timeout acotado < 200 ms, sin esperar 1500 ms)
    const slowRedis: any = {
      get: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            const t = setTimeout(() => resolve(null), 1500);
            if (typeof t.unref === 'function') t.unref();
          }),
      ),
      set: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            const t = setTimeout(() => resolve('OK'), 1500);
            if (typeof t.unref === 'function') t.unref();
          }),
      ),
    };
    const timeoutPrevio = process.env.REDIS_COMMAND_TIMEOUT_MS;
    process.env.REDIS_COMMAND_TIMEOUT_MS = '100';
    const slowService = new MarketplaceCacheService(slowRedis, mockMetrics);
    if (timeoutPrevio === undefined) {
      delete process.env.REDIS_COMMAND_TIMEOUT_MS;
    } else {
      process.env.REDIS_COMMAND_TIMEOUT_MS = timeoutPrevio;
    }
    const t3 = Date.now();
    const resSlow = await slowService.obtenerOCalcularRanking('TODOS', calcularMock);
    const elapsedSlow = Date.now() - t3;
    expect(resSlow).toEqual([{ jugadorId: 'pg-1' }]);
    expect(elapsedSlow).toBeLessThan(200);

    // 5. esperarRanking ante fallo de get o redis null
    await expect(nullService.esperarRanking('TODOS', 50, 10)).resolves.toBeNull();
    await expect(errorService.esperarRanking('TODOS', 100, 10)).resolves.toBeNull();
  });
});
