import { describe, it, expect } from 'vitest';
import { fusionarMetricasIngestion } from '../../../src/utils/formato-observabilidad';
import {
  MetricaDeIngestion,
  ResumenIngestionApiResponse,
} from '../../../src/types/observability.types';

function crearResumenBase(
  overrides: Partial<ResumenIngestionApiResponse> = {}
): ResumenIngestionApiResponse {
  return {
    contadores: {
      exitosas: 2,
      parciales: 1,
      fallidas: 0,
      recuperadasAtasco: 0,
      enProgreso: 0,
      incidentesTotales: 3,
    },
    ultimaEjecucion: null,
    saludProgramacion: {
      estado: 'degradado',
      cicloDias: 7,
      toleranciaDias: 1,
      umbralVencimientoDias: 8,
      diasDesdeUltimaExitosa: 1,
      ultimaEjecucionProgramada: null,
      mensaje: 'Estado degradado',
    },
    resumenLigas: [
      {
        liga: 'PL',
        estado: 'aprobada',
        duracionSegundos: 60,
        descubiertos: 400,
        deduplicados: 390,
        asociados: 380,
        descartados: 10,
        tasaAsociacion: 97.44,
        incidentes: 1,
        motivo: null,
      },
      {
        liga: 'FL1',
        estado: 'rechazada',
        duracionSegundos: 15,
        descubiertos: 0,
        deduplicados: 0,
        asociados: 0,
        descartados: 0,
        tasaAsociacion: 0,
        incidentes: 2,
        motivo: 'Bloqueo anti-bot',
      },
    ],
    incidentesPorLiga: {},
    ultimaEjecucionConLigasId: 'exec-1',
    generadoEn: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('fusionarMetricasIngestion — resolución de incidentesPorLiga', () => {
  it('prioriza resumenPersistido.incidentesPorLiga cuando contiene claves y retorna copia superficial', () => {
    const incidentesOriginales = { PL: 1, GLOBAL: 2 };
    const resumen = crearResumenBase({ incidentesPorLiga: incidentesOriginales });

    const resultado = fusionarMetricasIngestion(null, resumen);

    expect(resultado.incidentesPorLiga).toEqual({ PL: 1, GLOBAL: 2 });
    expect(resultado.incidentesPorLiga).not.toBe(incidentesOriginales);
  });

  it('deriva incidentesPorLiga desde resumenLigas cuando incidentesPorLiga persistido está vacío', () => {
    const resumen = crearResumenBase({ incidentesPorLiga: {} });
    const promBase: MetricaDeIngestion = {
      ejecucionesExitosas: 1,
      ejecucionesFallidas: 0,
      ejecucionesRecuperadas: 0,
      duracionPorLiga: {},
      tasaAsociacionPorLiga: {},
      incidentesTotales: 0,
      incidentesPorLiga: { SA: 9 },
    };

    const resultado = fusionarMetricasIngestion(promBase, resumen);

    expect(resultado.incidentesPorLiga).toEqual({ PL: 1, FL1: 2 });
  });

  it('usa copia superficial de base.incidentesPorLiga cuando existe y {} cuando es undefined', () => {
    const resumenSinLigas = crearResumenBase({
      resumenLigas: [],
      incidentesPorLiga: {},
    });

    const incidentesProm = { BL1: 3 };
    const promConIncidentes: MetricaDeIngestion = {
      ejecucionesExitosas: 1,
      ejecucionesFallidas: 0,
      ejecucionesRecuperadas: 0,
      duracionPorLiga: {},
      tasaAsociacionPorLiga: {},
      incidentesTotales: 3,
      incidentesPorLiga: incidentesProm,
    };

    const conBaseDefinida = fusionarMetricasIngestion(promConIncidentes, resumenSinLigas);
    expect(conBaseDefinida.incidentesPorLiga).toEqual({ BL1: 3 });
    expect(conBaseDefinida.incidentesPorLiga).not.toBe(incidentesProm);

    const promSinIncidentes: MetricaDeIngestion = {
      ejecucionesExitosas: 1,
      ejecucionesFallidas: 0,
      ejecucionesRecuperadas: 0,
      duracionPorLiga: {},
      tasaAsociacionPorLiga: {},
      incidentesTotales: 0,
    };

    const conBaseIndefinida = fusionarMetricasIngestion(promSinIncidentes, resumenSinLigas);
    expect(conBaseIndefinida.incidentesPorLiga).toEqual({});
  });
});
