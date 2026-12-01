import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ScrapingMetricsCard } from '../../../src/components/admin/observability/ScrapingMetricsCard';
import { MetricaDeIngestion } from '../../../src/types/observability.types';

describe('ScrapingMetricsCard Enriched Telemetry (Integration)', () => {
  const baseEnriched: MetricaDeIngestion = {
    ejecucionesExitosas: 4,
    ejecucionesParciales: 1,
    ejecucionesFallidas: 0,
    ejecucionesRecuperadas: 0,
    duracionPorLiga: { PL: 112.4, FL1: 0 },
    tasaAsociacionPorLiga: { PL: 97.5, FL1: 0 },
    incidentesTotales: 2,
    incidentesPorLiga: { PL: 0, FL1: 1, GLOBAL: 1 },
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
      diasDesdeUltimaExitosa: 1.8,
      ultimaEjecucionProgramada: null,
      mensaje: 'La última ejecución programada finalizó en estado parcial (1 liga rechazada: FL1).',
    },
    resumenLigas: [
      {
        liga: 'PL',
        estado: 'aprobada',
        duracionSegundos: 112.4,
        descubiertos: 460,
        deduplicados: 455,
        asociados: 444,
        descartados: 11,
        tasaAsociacion: 97.5,
        incidentes: 0,
        motivo: null,
      },
      {
        liga: 'FL1',
        estado: 'rechazada',
        duracionSegundos: 0,
        descubiertos: 0,
        deduplicados: 0,
        asociados: 0,
        descartados: 0,
        tasaAsociacion: 0,
        incidentes: 1,
        motivo: 'Bloqueo anti-bot persistente durante el descubrimiento de equipos',
      },
    ],
  };

  it('muestra Ejecuciones Parciales, origen Programado, banner degradado y motivo de rechazo en liga FL1 con 0%', () => {
    render(<ScrapingMetricsCard ingestion={baseEnriched} />);

    expect(screen.getByText('Ejecuciones Parciales')).toBeInTheDocument();
    expect(screen.getByTestId('ingestion-schedule-health-badge')).toHaveTextContent('Degradado');
    expect(screen.getByTestId('ingestion-schedule-alert')).toHaveTextContent(
      '1 liga rechazada: FL1'
    );
    expect(screen.getByTestId('ingestion-last-execution')).toHaveTextContent(
      'Última Ejecución (Programado)'
    );
    expect(screen.getByTestId('ingestion-last-execution')).toHaveTextContent(
      'Jugadores procesados: 1774'
    );

    expect(screen.getByText('Liga FL1')).toBeInTheDocument();
    expect(screen.getByText('Rechazada')).toBeInTheDocument();
    expect(screen.getByText('0.00%')).toBeInTheDocument();
    expect(
      screen.getByText('Bloqueo anti-bot persistente durante el descubrimiento de equipos')
    ).toBeInTheDocument();
  });

  it('muestra estado Al día sin banner de alerta y origen Manual', () => {
    render(
      <ScrapingMetricsCard
        ingestion={{
          ...baseEnriched,
          ultimaEjecucion: {
            ...baseEnriched.ultimaEjecucion!,
            disparador: 'manual',
            estado: 'exitoso',
          },
          saludProgramacion: {
            ...baseEnriched.saludProgramacion!,
            estado: 'al_dia',
            mensaje: 'Programación semanal al día.',
          },
        }}
      />
    );

    expect(screen.getByTestId('ingestion-schedule-health-badge')).toHaveTextContent('Al día');
    expect(screen.queryByTestId('ingestion-schedule-alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('ingestion-last-execution')).toHaveTextContent(
      'Última Ejecución (Manual)'
    );
  });

  it('muestra alertas para estados fallido y vencido', () => {
    const { rerender } = render(
      <ScrapingMetricsCard
        ingestion={{
          ...baseEnriched,
          saludProgramacion: {
            ...baseEnriched.saludProgramacion!,
            estado: 'fallido',
            mensaje: 'Todas las ligas fallaron en la última corrida.',
          },
        }}
      />
    );

    expect(screen.getByTestId('ingestion-schedule-health-badge')).toHaveTextContent('Fallido');
    expect(screen.getByTestId('ingestion-schedule-alert')).toHaveTextContent(
      'Todas las ligas fallaron'
    );

    rerender(
      <ScrapingMetricsCard
        ingestion={{
          ...baseEnriched,
          saludProgramacion: {
            ...baseEnriched.saludProgramacion!,
            estado: 'vencido',
            mensaje: 'La programación semanal está vencida (> 8 días).',
          },
        }}
      />
    );

    expect(screen.getByTestId('ingestion-schedule-health-badge')).toHaveTextContent('Vencido');
    expect(screen.getByTestId('ingestion-schedule-alert')).toHaveTextContent('vencida');
  });
});
