import { describe, it, expect } from 'vitest';
import {
  formatearDisparadorIngestion,
  formatearEstadoEjecucionIngestion,
  formatearEstadoLigaIngestion,
  formatearEstadoSaludProgramacion,
  fusionarMetricasIngestion,
} from '../../../src/utils/formato-observabilidad';
import {
  MetricaDeIngestion,
  ResumenIngestionApiResponse,
} from '../../../src/types/observability.types';

describe('formato-observabilidad ingestion helpers (Unit)', () => {
  const resumenPersistido: ResumenIngestionApiResponse = {
    contadores: {
      exitosas: 4,
      parciales: 1,
      fallidas: 0,
      recuperadasAtasco: 1,
      enProgreso: 0,
      incidentesTotales: 2,
    },
    ultimaEjecucion: {
      id: '11111111-1111-4111-8111-111111111111',
      inicio: '2026-11-29T09:44:00.000Z',
      fin: '2026-11-29T10:03:00.000Z',
      ultimoLatido: '2026-11-29T10:03:00.000Z',
      disparador: 'programado',
      estado: 'parcial',
      jugadoresProcesados: 1774,
      errores: 2,
    },
    saludProgramacion: {
      estado: 'degradado',
      cicloDias: 7,
      toleranciaDias: 1,
      umbralVencimientoDias: 8,
      diasDesdeUltimaExitosa: 1.5,
      ultimaEjecucionProgramada: null,
      mensaje: '1 liga rechazada: FL1',
    },
    resumenLigas: [
      {
        liga: 'PL',
        estado: 'aprobada',
        duracionSegundos: 120.5,
        descubiertos: 460,
        deduplicados: 455,
        asociados: 450,
        descartados: 5,
        tasaAsociacion: 98.9,
        incidentes: 0,
        motivo: null,
      },
      {
        liga: 'FL1',
        estado: 'rechazada',
        duracionSegundos: 35,
        descubiertos: 0,
        deduplicados: 0,
        asociados: 0,
        descartados: 0,
        tasaAsociacion: 0,
        incidentes: 1,
        motivo: 'Bloqueo anti-bot persistente',
      },
    ],
    incidentesPorLiga: { PL: 0, FL1: 1, GLOBAL: 1 },
    ultimaEjecucionConLigasId: '11111111-1111-4111-8111-111111111111',
    generadoEn: '2026-12-01T03:00:00.000Z',
  };

  it('fusionarMetricasIngestion prioriza datos persistidos sobre Prometheus', () => {
    const promBase: MetricaDeIngestion = {
      ejecucionesExitosas: 0,
      ejecucionesFallidas: 0,
      ejecucionesRecuperadas: 0,
      duracionPorLiga: { PL: 10 },
      tasaAsociacionPorLiga: { PL: 50 },
      incidentesTotales: 0,
    };

    const fusionada = fusionarMetricasIngestion(promBase, resumenPersistido);
    expect(fusionada.ejecucionesExitosas).toBe(4);
    expect(fusionada.ejecucionesParciales).toBe(1);
    expect(fusionada.ejecucionesRecuperadas).toBe(1);
    expect(fusionada.incidentesTotales).toBe(2);
    expect(fusionada.duracionPorLiga).toEqual({ PL: 120.5, FL1: 35 });
    expect(fusionada.tasaAsociacionPorLiga).toEqual({ PL: 98.9, FL1: 0 });
    expect(fusionada.ultimaEjecucion?.disparador).toBe('programado');
    expect(fusionada.saludProgramacion?.estado).toBe('degradado');
  });

  it('usa respaldo de Prometheus cuando resumenLigas viene vacío y tolera entradas nulas', () => {
    const promBase: MetricaDeIngestion = {
      ejecucionesExitosas: 1,
      ejecucionesFallidas: 0,
      ejecucionesRecuperadas: 0,
      duracionPorLiga: { PL: 42 },
      tasaAsociacionPorLiga: { PL: 96 },
      incidentesTotales: 0,
      incidentesPorLiga: { PL: 0 },
    };

    const sinLigas: ResumenIngestionApiResponse = {
      ...resumenPersistido,
      resumenLigas: [],
      incidentesPorLiga: {},
    };

    const fusionada = fusionarMetricasIngestion(promBase, sinLigas);
    expect(fusionada.duracionPorLiga).toEqual({ PL: 42 });
    expect(fusionada.tasaAsociacionPorLiga).toEqual({ PL: 96 });
    expect(fusionarMetricasIngestion(null, null).ejecucionesExitosas).toBe(0);
  });

  it('formatea correctamente disparadores, estados de ejecución, salud y liga', () => {
    expect(formatearDisparadorIngestion('programado')).toBe('Programado');
    expect(formatearDisparadorIngestion('manual')).toBe('Manual');
    expect(formatearDisparadorIngestion('independiente')).toBe('Independiente');

    expect(formatearEstadoEjecucionIngestion('en_progreso')).toBe('En progreso');
    expect(formatearEstadoEjecucionIngestion('exitoso')).toBe('Exitoso');
    expect(formatearEstadoEjecucionIngestion('parcial')).toBe('Parcial');
    expect(formatearEstadoEjecucionIngestion('fallido')).toBe('Fallido');
    expect(formatearEstadoEjecucionIngestion('recuperada_atasco')).toBe('Recuperada por atasco');

    expect(formatearEstadoSaludProgramacion('al_dia')).toEqual({
      etiqueta: 'Al día',
      claseBadge: 'ok',
      esAlerta: false,
    });
    expect(formatearEstadoSaludProgramacion('degradado').esAlerta).toBe(true);
    expect(formatearEstadoSaludProgramacion('fallido').esAlerta).toBe(true);
    expect(formatearEstadoSaludProgramacion('vencido').etiqueta).toBe('Vencido');
    expect(formatearEstadoSaludProgramacion('sin_ejecuciones').esAlerta).toBe(false);

    expect(formatearEstadoLigaIngestion('aprobada')).toBe('Aprobada');
    expect(formatearEstadoLigaIngestion('rechazada')).toBe('Rechazada');
    expect(formatearEstadoLigaIngestion('fallida')).toBe('Fallida');
  });
});
