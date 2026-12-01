import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  observabilityApiClient,
  esPayloadTerminusValido,
} from '../../../src/api/observabilityApi';

describe('observabilityApi — Estabilidad y validación estricta de payloads Terminus (US1)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('esPayloadTerminusValido', () => {
    it('acepta payloads con al menos una entrada en details, info o error', () => {
      expect(
        esPayloadTerminusValido({
          status: 'ok',
          details: { database: { status: 'up' } },
        })
      ).toBe(true);
      expect(
        esPayloadTerminusValido({
          status: 'error',
          info: { database: { status: 'up' } },
          error: { redis: { status: 'down' } },
          details: {},
        })
      ).toBe(true);
    });

    it('rechaza null, primitivos, envoltorios sin estructura Terminus y objetos vacíos', () => {
      expect(esPayloadTerminusValido(null)).toBe(false);
      expect(esPayloadTerminusValido(undefined)).toBe(false);
      expect(esPayloadTerminusValido('<html>503</html>')).toBe(false);
      expect(esPayloadTerminusValido({})).toBe(false);
      expect(
        esPayloadTerminusValido({
          codigoEstado: 503,
          mensaje: 'Service Unavailable',
          marcaDeTiempo: '2026-12-01T00:00:00Z',
        })
      ).toBe(false);
      expect(
        esPayloadTerminusValido({ status: 'error', info: {}, error: {}, details: {} })
      ).toBe(false);
    });
  });

  describe('obtenerHealthReady', () => {
    it('acepta 503 con estructura Terminus válida reflejando degradación parcial aislada', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: vi.fn().mockResolvedValue({
          status: 'error',
          info: {
            database: { status: 'up' },
            footballData: { status: 'up', httpStatus: 200 },
          },
          error: {
            redis: { status: 'down', message: 'Connection timeout' },
          },
          details: {
            database: { status: 'up' },
            redis: { status: 'down', message: 'Connection timeout' },
            footballData: { status: 'up', httpStatus: 200 },
          },
        }),
      } as unknown as Response);

      const ready = await observabilityApiClient.obtenerHealthReady();
      expect(ready.estadoGlobal).toBe('degradado');
      expect(ready.baseDatos.estado).toBe('up');
      expect(ready.redis.estado).toBe('down');
      expect(ready.redis.mensaje).toBe('Connection timeout');
      expect(ready.footballData.estado).toBe('up');
    });

    it('rechaza con Error en español ante fallo de red en lugar de fabricar dependencias down', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(observabilityApiClient.obtenerHealthReady()).rejects.toThrow(/Failed to fetch/i);
    });

    it('rechaza con Error en español ante HTTP 500 o 502', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: vi.fn().mockRejectedValue(new Error('Invalid JSON')),
      } as unknown as Response);

      await expect(observabilityApiClient.obtenerHealthReady()).rejects.toThrow(/502/);
    });

    it('rechaza con Error en español ante HTTP 503 con JSON incompleto o malformado', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: vi.fn().mockResolvedValue({
          codigoEstado: 503,
          mensaje: 'Service Unavailable',
          marcaDeTiempo: '2026-12-01T00:00:00Z',
        }),
      } as unknown as Response);

      await expect(observabilityApiClient.obtenerHealthReady()).rejects.toThrow(
        /incompleta|malformada|sonda/i
      );
    });

    it('relanza AbortError intacto sin envolverlo', async () => {
      const abortError = new DOMException('Aborted', 'AbortError');
      globalThis.fetch = vi.fn().mockRejectedValue(abortError);

      await expect(observabilityApiClient.obtenerHealthReady()).rejects.toMatchObject({
        name: 'AbortError',
      });
    });
  });

  describe('obtenerHealthLive', () => {
    it('rechaza con Error en español ante fallo de red sin fabricar memoria en 0', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network down'));

      await expect(observabilityApiClient.obtenerHealthLive()).rejects.toThrow(/Network down/i);
    });

    it('rechaza con Error en español ante 503 con payload malformado o vacío', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: vi.fn().mockResolvedValue(null),
      } as unknown as Response);

      await expect(observabilityApiClient.obtenerHealthLive()).rejects.toThrow(
        /incompleta|malformada|sonda/i
      );
    });

    it('relanza AbortError intacto', async () => {
      const abortError = new DOMException('Aborted', 'AbortError');
      globalThis.fetch = vi.fn().mockRejectedValue(abortError);

      await expect(observabilityApiClient.obtenerHealthLive()).rejects.toMatchObject({
        name: 'AbortError',
      });
    });
  });
});
