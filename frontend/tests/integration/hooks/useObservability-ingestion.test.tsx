import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { AuthContext } from '../../../src/context/AuthContext';
import { useObservability } from '../../../src/hooks/useObservability';
import { ObservabilityApi } from '../../../src/api/observabilityApi';
import { ResumenIngestionApiResponse } from '../../../src/types/observability.types';

function crearWrapperAuth(tokenDeAcceso: string | null) {
  return ({ children }: { children: React.ReactNode }) => (
    <AuthContext.Provider
      value={{
        estaAutenticado: Boolean(tokenDeAcceso),
        cargando: false,
        usuario: tokenDeAcceso
          ? ({
              id: '1',
              nombre: 'Admin',
              correo: 'admin@test.com',
              rol: 'ADMIN',
              activo: true,
              saldo: 0,
            } as any)
          : null,
        tokenDeAcceso,
        error: null,
        login: vi.fn(),
        logout: vi.fn(),
        limpiarError: vi.fn(),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

describe('useObservability Auth & Ingestion Sync (Integration)', () => {
  let mockApi: ObservabilityApi;
  const resumenMock: ResumenIngestionApiResponse = {
    contadores: {
      exitosas: 3,
      parciales: 1,
      fallidas: 0,
      recuperadasAtasco: 0,
      enProgreso: 0,
      incidentesTotales: 1,
    },
    ultimaEjecucion: {
      id: '11111111-1111-4111-8111-111111111111',
      inicio: '2026-11-29T09:44:00.000Z',
      fin: '2026-11-29T10:03:00.000Z',
      ultimoLatido: '2026-11-29T10:03:00.000Z',
      disparador: 'programado',
      estado: 'parcial',
      jugadoresProcesados: 1774,
      errores: 1,
    },
    saludProgramacion: {
      estado: 'degradado',
      cicloDias: 7,
      toleranciaDias: 1,
      umbralVencimientoDias: 8,
      diasDesdeUltimaExitosa: 2,
      ultimaEjecucionProgramada: null,
      mensaje: 'La última ejecución programada finalizó en estado parcial (1 liga rechazada: FL1).',
    },
    resumenLigas: [
      {
        liga: 'FL1',
        estado: 'rechazada',
        duracionSegundos: 24,
        descubiertos: 0,
        deduplicados: 0,
        asociados: 0,
        descartados: 0,
        tasaAsociacion: 0,
        incidentes: 1,
        motivo: 'Bloqueo anti-bot persistente',
      },
    ],
    incidentesPorLiga: { FL1: 1 },
    ultimaEjecucionConLigasId: '11111111-1111-4111-8111-111111111111',
    generadoEn: '2026-12-01T03:00:00.000Z',
  };

  beforeEach(() => {
    mockApi = {
      obtenerMetrics: vi.fn().mockResolvedValue('marketplace_volume_cents_total 5000\n'),
      obtenerHealthReady: vi.fn().mockResolvedValue({
        estadoGlobal: 'ok',
        baseDatos: { estado: 'up' },
        redis: { estado: 'up' },
        footballData: { estado: 'up' },
      }),
      obtenerHealthLive: vi.fn().mockResolvedValue({
        estadoGlobal: 'ok',
        memoriaHeapBytes: 100,
        umbralHeapBytes: 300,
        porcentajeHeap: 33.3,
        memoriaRssBytes: 200,
        umbralRssBytes: 1000,
        porcentajeRss: 20,
      }),
      obtenerResumenIngestion: vi.fn().mockResolvedValue(resumenMock),
    };
  });

  it('lee el token desde AuthProvider, lo reenvía a /metrics y /observability/ingestion y fusiona telemetría persistida', async () => {
    const { result } = renderHook(
      () => useObservability({ apiClient: mockApi, intervaloInicial: 0 }),
      { wrapper: crearWrapperAuth('admin-token-xyz') }
    );

    await waitFor(() => {
      expect(result.current.cargando).toBe(false);
    });

    expect(mockApi.obtenerMetrics).toHaveBeenCalledWith(expect.any(AbortSignal), 'admin-token-xyz');
    expect(mockApi.obtenerResumenIngestion).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      'admin-token-xyz'
    );
    expect(result.current.metricas?.marketplace.volumenCentavosTotal).toBe(5000);
    expect(result.current.metricas?.ingestion.ejecucionesExitosas).toBe(3);
    expect(result.current.metricas?.ingestion.ejecucionesParciales).toBe(1);
    expect(result.current.metricas?.ingestion.ultimaEjecucion?.disparador).toBe('programado');
    expect(result.current.metricas?.ingestion.saludProgramacion?.estado).toBe('degradado');
    expect(result.current.errorIngestion).toBeNull();
  });

  it('degrada elegantemente si falla /observability/ingestion preservando Prometheus y las demás tarjetas', async () => {
    mockApi.obtenerResumenIngestion = vi
      .fn()
      .mockRejectedValue(new Error('Servicio de ingestión temporalmente no disponible'));
    mockApi.obtenerMetrics = vi
      .fn()
      .mockResolvedValue(
        'marketplace_volume_cents_total 9000\nscraping_executions_total{estado="exitoso"} 2\n'
      );

    const { result } = renderHook(
      () => useObservability({ apiClient: mockApi, intervaloInicial: 0 }),
      { wrapper: crearWrapperAuth('admin-token-xyz') }
    );

    await waitFor(() => {
      expect(result.current.cargando).toBe(false);
    });

    expect(result.current.errorIngestion).toContain('temporalmente no disponible');
    expect(result.current.metricas?.marketplace.volumenCentavosTotal).toBe(9000);
    expect(result.current.metricas?.ingestion.ejecucionesExitosas).toBe(2);
    expect(result.current.error).toBeNull();
  });
});
