import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useObservability } from '../../../src/hooks/useObservability';
import { ObservabilityApi } from '../../../src/api/observabilityApi';
import {
  SondaReadinessData,
  SondaLivenessData,
  UMBRAL_HEAP_BYTES,
  UMBRAL_RSS_BYTES,
} from '../../../src/types/observability.types';

const readinessOk: SondaReadinessData = {
  estadoGlobal: 'ok',
  baseDatos: { estado: 'up' },
  redis: { estado: 'up' },
  footballData: { estado: 'up' },
};

const readinessDegradadoRedis: SondaReadinessData = {
  estadoGlobal: 'degradado',
  baseDatos: { estado: 'up' },
  redis: { estado: 'down', mensaje: 'Connection timeout' },
  footballData: { estado: 'up' },
};

const livenessOk: SondaLivenessData = {
  estadoGlobal: 'ok',
  memoriaHeapBytes: 100 * 1024 * 1024,
  umbralHeapBytes: UMBRAL_HEAP_BYTES,
  porcentajeHeap: 33.33,
  memoriaRssBytes: 256 * 1024 * 1024,
  umbralRssBytes: UMBRAL_RSS_BYTES,
  porcentajeRss: 25,
};

describe('useObservability — Estabilidad, anti-solapamiento y orden monótono (US1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('evita solapamiento de polling automático cuando una sincronización sigue en curso', async () => {
    let resolverReady!: (val: SondaReadinessData) => void;
    let llamada = 0;

    const mockApi: ObservabilityApi = {
      obtenerHealthReady: vi.fn(() => {
        llamada += 1;
        if (llamada === 2) {
          return new Promise<SondaReadinessData>((resolve) => {
            resolverReady = resolve;
          });
        }
        return Promise.resolve(readinessOk);
      }),
      obtenerHealthLive: vi.fn().mockResolvedValue(livenessOk),
      obtenerMetrics: vi.fn().mockResolvedValue('marketplace_active_sell_orders 1\n'),
    };

    const { result } = renderHook(() =>
      useObservability({ apiClient: mockApi, intervaloInicial: 5000 })
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(mockApi.obtenerHealthReady).toHaveBeenCalledTimes(1);

    // Ciclo 2: queda pendiente
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(mockApi.obtenerHealthReady).toHaveBeenCalledTimes(2);

    // Ciclo 3 y 4 disparan mientras ciclo 2 sigue en curso -> deben omitirse sin solapar ni abortar
    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });
    expect(mockApi.obtenerHealthReady).toHaveBeenCalledTimes(2);

    // Resuelve ciclo 2
    await act(async () => {
      resolverReady(readinessOk);
      await Promise.resolve();
    });
    expect(result.current.readiness?.estadoGlobal).toBe('ok');

    // Ahora el siguiente ciclo sí puede ejecutarse
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(mockApi.obtenerHealthReady).toHaveBeenCalledTimes(3);
  });

  it('garantiza orden monótono descartando una respuesta obsoleta que resuelve después de un refresco manual', async () => {
    let resolverLenta!: (val: SondaReadinessData) => void;
    let resolverRapida!: (val: SondaReadinessData) => void;
    let callIdx = 0;

    const mockApi: ObservabilityApi = {
      obtenerHealthReady: vi.fn(() => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise<SondaReadinessData>((resolve) => {
            resolverLenta = resolve;
          });
        }
        return new Promise<SondaReadinessData>((resolve) => {
          resolverRapida = resolve;
        });
      }),
      obtenerHealthLive: vi.fn().mockResolvedValue(livenessOk),
      obtenerMetrics: vi.fn().mockResolvedValue(''),
    };

    const { result } = renderHook(() =>
      useObservability({ apiClient: mockApi, intervaloInicial: 0 })
    );

    // Refresco manual antes de que termine la carga inicial
    let manualPromise!: Promise<void>;
    await act(async () => {
      manualPromise = result.current.refrescar();
      await Promise.resolve();
    });

    // Primero resuelve la solicitud más reciente (estado OK)
    await act(async () => {
      resolverRapida(readinessOk);
      await manualPromise;
    });
    expect(result.current.readiness?.estadoGlobal).toBe('ok');

    // Luego resuelve tarde la solicitud obsoleta con degradado -> debe descartarse sin sobrescribir
    await act(async () => {
      resolverLenta(readinessDegradadoRedis);
      await Promise.resolve();
    });
    expect(result.current.readiness?.estadoGlobal).toBe('ok');
    expect(result.current.readiness?.redis.estado).toBe('up');
  });

  it('preserva prev.readiness y prev.liveness ante error de transporte y expone errorReadiness/errorLiveness', async () => {
    const obtenerHealthReady = vi
      .fn()
      .mockResolvedValueOnce(readinessOk)
      .mockRejectedValueOnce(new Error('Fallo temporal de red en /health/ready'))
      .mockResolvedValueOnce(readinessDegradadoRedis)
      .mockResolvedValueOnce(readinessOk);

    const obtenerHealthLive = vi
      .fn()
      .mockResolvedValueOnce(livenessOk)
      .mockRejectedValueOnce(new Error('Fallo temporal de red en /health/live'))
      .mockResolvedValueOnce(livenessOk)
      .mockResolvedValueOnce(livenessOk);

    const mockApi: ObservabilityApi = {
      obtenerHealthReady,
      obtenerHealthLive,
      obtenerMetrics: vi.fn().mockResolvedValue('marketplace_active_sell_orders 2\n'),
    };

    const { result } = renderHook(() =>
      useObservability({ apiClient: mockApi, intervaloInicial: 0 })
    );

    // Ciclo 1: todo OK
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.readiness).toEqual(readinessOk);
    expect(result.current.liveness).toEqual(livenessOk);
    expect(result.current.errorReadiness).toBeNull();

    // Ciclo 2: fallo de transporte -> preserva estado previo válido y expone error localizado
    await act(async () => {
      await result.current.refrescar();
    });
    expect(result.current.readiness).toEqual(readinessOk);
    expect(result.current.liveness).toEqual(livenessOk);
    expect(result.current.errorReadiness).toContain('Fallo temporal de red en /health/ready');
    expect(result.current.errorLiveness).toContain('Fallo temporal de red en /health/live');

    // Ciclo 3: degradación real aislada de Redis
    await act(async () => {
      await result.current.refrescar();
    });
    expect(result.current.readiness).toEqual(readinessDegradadoRedis);
    expect(result.current.errorReadiness).toBeNull();

    // Ciclo 4: recuperación real limpia sin rebotes
    await act(async () => {
      await result.current.refrescar();
    });
    expect(result.current.readiness).toEqual(readinessOk);
    expect(result.current.errorReadiness).toBeNull();
  });

  it('mantiene 0 parpadeos durante 20 ciclos consecutivos de polling a 5s en infraestructura estable', async () => {
    const mockApi: ObservabilityApi = {
      obtenerHealthReady: vi.fn().mockResolvedValue(readinessOk),
      obtenerHealthLive: vi.fn().mockResolvedValue(livenessOk),
      obtenerMetrics: vi.fn().mockResolvedValue('marketplace_active_sell_orders 4\n'),
    };

    const { result } = renderHook(() =>
      useObservability({ apiClient: mockApi, intervaloInicial: 5000 })
    );

    await act(async () => {
      await Promise.resolve();
    });

    const historialEstados: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(5000);
        await Promise.resolve();
      });
      historialEstados.push(
        `${result.current.readiness?.estadoGlobal}|${result.current.readiness?.baseDatos.estado}|${result.current.readiness?.redis.estado}|${result.current.readiness?.footballData.estado}`
      );
    }

    expect(historialEstados).toHaveLength(20);
    expect(new Set(historialEstados)).toEqual(new Set(['ok|up|up|up']));
    expect(result.current.errorReadiness).toBeNull();
  });
});
