import React from 'react';
import {
  EstadoLigaIngestion,
  MetricaDeIngestion,
  ResumenLigaIngestion,
} from '../../../types/observability.types';
import {
  formatearDisparadorIngestion,
  formatearEstadoEjecucionIngestion,
  formatearEstadoLigaIngestion,
  formatearEstadoSaludProgramacion,
} from '../../../utils/formato-observabilidad';

export interface ScrapingMetricsCardProps {
  ingestion: MetricaDeIngestion | null;
  error?: string | null;
}

function formatearFechaHora(iso: string | null | undefined): string {
  if (!iso) {
    return 'En curso';
  }
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) {
    return iso;
  }
  return fecha.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

function obtenerColorEstadoLiga(estado: EstadoLigaIngestion): string {
  if (estado === 'aprobada') {
    return 'var(--color-emerald-400)';
  }
  if (estado === 'rechazada') {
    return 'var(--color-amber-400)';
  }
  return 'var(--color-red-400)';
}

export const ScrapingMetricsCard: React.FC<ScrapingMetricsCardProps> = ({ ingestion, error }) => {
  const resumenPorLiga = new Map<string, ResumenLigaIngestion>();
  for (const item of ingestion?.resumenLigas || []) {
    resumenPorLiga.set(item.liga, item);
  }

  const ligas = Array.from(
    new Set([
      ...(ingestion?.resumenLigas?.map((item) => item.liga) || []),
      ...Object.keys(ingestion?.duracionPorLiga || {}),
      ...Object.keys(ingestion?.tasaAsociacionPorLiga || {}),
    ])
  ).filter(
    (liga) =>
      liga !== 'GLOBAL' ||
      resumenPorLiga.has('GLOBAL') ||
      (ingestion?.duracionPorLiga?.GLOBAL !== undefined && ingestion.duracionPorLiga.GLOBAL > 0)
  );

  const saludProgramacion = ingestion?.saludProgramacion ?? null;
  const infoSalud = saludProgramacion
    ? formatearEstadoSaludProgramacion(saludProgramacion.estado)
    : null;
  const ultimaEjecucion = ingestion?.ultimaEjecucion ?? null;

  return (
    <div className="metric-card">
      <div className="metric-card-header">
        <h2 className="metric-card-title">Pipeline de Ingestión y Scraping</h2>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          {infoSalud && (
            <span
              className={`status-badge ${infoSalud.claseBadge}`}
              data-testid="ingestion-schedule-health-badge"
            >
              {infoSalud.etiqueta}
            </span>
          )}
          <span className="status-badge ok">WHOSCORED</span>
        </div>
      </div>

      {error && (
        <div className="card-error-banner">
          <span>{error}</span>
        </div>
      )}

      {saludProgramacion && infoSalud?.esAlerta && (
        <div
          className="card-error-banner"
          role="alert"
          data-testid="ingestion-schedule-alert"
          style={{
            borderColor:
              saludProgramacion.estado === 'degradado'
                ? 'var(--color-amber-400)'
                : 'var(--color-red-400)',
          }}
        >
          <span>{saludProgramacion.mensaje}</span>
        </div>
      )}

      {/* Resumen de ejecuciones e incidentes */}
      <div className="metric-stat-group">
        <div className="metric-stat-item">
          <div className="metric-stat-label">Ejecuciones Exitosas</div>
          <div className="metric-stat-value" style={{ color: 'var(--color-emerald-400)' }}>
            {ingestion?.ejecucionesExitosas || 0}
          </div>
        </div>

        {ingestion?.ejecucionesParciales !== undefined && (
          <div className="metric-stat-item">
            <div className="metric-stat-label">Ejecuciones Parciales</div>
            <div className="metric-stat-value" style={{ color: 'var(--color-amber-400)' }}>
              {ingestion.ejecucionesParciales}
            </div>
          </div>
        )}

        <div className="metric-stat-item">
          <div className="metric-stat-label">Ejecuciones Fallidas</div>
          <div className="metric-stat-value" style={{ color: 'var(--color-red-400)' }}>
            {ingestion?.ejecucionesFallidas || 0}
          </div>
        </div>

        <div className="metric-stat-item">
          <div className="metric-stat-label">Recuperadas Atasco</div>
          <div className="metric-stat-value" style={{ color: 'var(--color-amber-400)' }}>
            {ingestion?.ejecucionesRecuperadas || 0}
          </div>
        </div>

        <div className="metric-stat-item">
          <div className="metric-stat-label">Incidentes Totales</div>
          <div className="metric-stat-value">{ingestion?.incidentesTotales || 0}</div>
        </div>
      </div>

      {/* Resumen de la última ejecución */}
      {ultimaEjecucion && (
        <div
          className="metric-stat-item"
          data-testid="ingestion-last-execution"
          style={{ marginTop: '0.75rem', marginBottom: '0.75rem' }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '0.35rem',
            }}
          >
            <span className="metric-stat-label" style={{ marginBottom: 0 }}>
              Última Ejecución ({formatearDisparadorIngestion(ultimaEjecucion.disparador)})
            </span>
            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-primary)' }}>
              {formatearEstadoEjecucionIngestion(ultimaEjecucion.estado)}
            </span>
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.75rem',
              fontSize: '0.75rem',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Inicio: {formatearFechaHora(ultimaEjecucion.inicio)}</span>
            <span>Fin: {formatearFechaHora(ultimaEjecucion.fin)}</span>
            <span>Jugadores procesados: {ultimaEjecucion.jugadoresProcesados}</span>
          </div>
        </div>
      )}

      {/* Desglose por Ligas */}
      <div>
        <h3 className="metric-stat-label" style={{ marginBottom: '0.5rem' }}>
          Rendimiento y Asociación por Liga
        </h3>
        {ligas.length > 0 ? (
          <div
            className="metric-stat-group"
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))' }}
          >
            {ligas.map((liga) => {
              const detalleLiga = resumenPorLiga.get(liga);
              const duracion = detalleLiga?.duracionSegundos ?? ingestion?.duracionPorLiga[liga];
              const matchRate =
                detalleLiga?.tasaAsociacion ?? ingestion?.tasaAsociacionPorLiga[liga];
              const incidentes =
                detalleLiga !== undefined
                  ? detalleLiga.incidentes
                  : ingestion?.incidentesPorLiga?.[liga];

              return (
                <div
                  key={liga}
                  className="metric-stat-item"
                  style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.5rem',
                    }}
                  >
                    <span
                      style={{
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {liga === 'GLOBAL' ? 'Global' : `Liga ${liga}`}
                    </span>
                    {detalleLiga ? (
                      <span
                        style={{
                          fontSize: '0.7rem',
                          fontWeight: 600,
                          color: obtenerColorEstadoLiga(detalleLiga.estado),
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatearEstadoLigaIngestion(detalleLiga.estado)}
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: '0.75rem',
                          color: 'var(--text-secondary)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {duracion !== undefined ? `${duracion.toFixed(2)} s` : '-'}
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.5rem',
                      fontSize: '0.85rem',
                    }}
                  >
                    <div style={{ whiteSpace: 'nowrap' }}>
                      Match:{' '}
                      <strong
                        style={{
                          color:
                            matchRate !== undefined && matchRate >= 90
                              ? 'var(--color-emerald-400)'
                              : 'var(--color-amber-400)',
                        }}
                      >
                        {matchRate !== undefined ? `${matchRate.toFixed(2)}%` : '-'}
                      </strong>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        fontSize: '0.75rem',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {detalleLiga && (
                        <span style={{ color: 'var(--text-secondary)' }}>
                          {duracion !== undefined ? `${duracion.toFixed(2)} s` : '-'}
                        </span>
                      )}
                      {incidentes !== undefined && (
                        <span
                          style={{
                            color:
                              incidentes > 0 ? 'var(--color-red-400)' : 'var(--text-secondary)',
                          }}
                        >
                          {incidentes} inc.
                        </span>
                      )}
                    </div>
                  </div>
                  {detalleLiga?.motivo && (
                    <div
                      style={{
                        marginTop: '0.1rem',
                        fontSize: '0.75rem',
                        lineHeight: 1.35,
                        color: 'var(--color-amber-400)',
                      }}
                    >
                      {detalleLiga.motivo}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div
            style={{
              textAlign: 'center',
              padding: '1rem',
              color: 'var(--text-muted)',
              fontSize: '0.875rem',
            }}
          >
            Sin telemetría de ligas en el período
          </div>
        )}
      </div>
    </div>
  );
};
