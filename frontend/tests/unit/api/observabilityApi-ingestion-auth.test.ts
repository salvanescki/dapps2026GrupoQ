import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { observabilityApiClient } from '../../../src/api/observabilityApi';

describe('observabilityApi ingestion & Bearer auth (Unit)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('envía Authorization Bearer en obtenerMetrics cuando se pasa tokenDeAcceso', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: vi.fn().mockResolvedValue('scraping_executions_total{estado="exitoso"} 1\n'),
    } as any);

    await observabilityApiClient.obtenerMetrics(undefined, 'jwt-admin-123');

    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/metrics$/),
      expect.objectContaining({
        headers: {
          Accept: 'text/plain',
          Authorization: 'Bearer jwt-admin-123',
        },
      })
    );
  });

  it('preserva exactamente { Accept: text/plain } cuando tokenDeAcceso se omite o está vacío', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: vi.fn().mockResolvedValue('test_metric 1\n'),
    } as any);

    await observabilityApiClient.obtenerMetrics(undefined, '   ');

    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/metrics$/),
      expect.objectContaining({
        headers: { Accept: 'text/plain' },
      })
    );
  });

  it('devuelve errores localizados en español para HTTP 401 y 403', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
    } as any);

    await expect(observabilityApiClient.obtenerMetrics(undefined, 'expired')).rejects.toThrow(
      /401.*administrador/i
    );

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
    } as any);

    await expect(observabilityApiClient.obtenerResumenIngestion(undefined, 'user-jwt')).rejects.toThrow(
      /403.*rol de administrador/i
    );
  });

  it('obtenerResumenIngestion solicita /observability/ingestion con Bearer y valida el payload', async () => {
    const payload = {
      contadores: {
        exitosas: 2,
        parciales: 1,
        fallidas: 0,
        recuperadasAtasco: 0,
        enProgreso: 0,
        incidentesTotales: 1,
      },
      ultimaEjecucion: null,
      saludProgramacion: {
        estado: 'degradado',
        cicloDias: 7,
        toleranciaDias: 1,
        umbralVencimientoDias: 8,
        diasDesdeUltimaExitosa: 2,
        ultimaEjecucionProgramada: null,
        mensaje: 'Última ejecución parcial',
      },
      resumenLigas: [],
      incidentesPorLiga: {},
      ultimaEjecucionConLigasId: null,
      generadoEn: '2026-12-01T03:00:00.000Z',
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue(payload),
    } as any);

    const res = await observabilityApiClient.obtenerResumenIngestion(undefined, 'admin-jwt');
    expect(res.contadores.parciales).toBe(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/observability\/ingestion$/),
      expect.objectContaining({
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer admin-jwt',
        },
      })
    );
  });

  it('rechaza payloads malformados de /observability/ingestion', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({ invalid: true }),
    } as any);

    await expect(
      observabilityApiClient.obtenerResumenIngestion(undefined, 'admin-jwt')
    ).rejects.toThrow(/incompleta o malformada/i);
  });
});
