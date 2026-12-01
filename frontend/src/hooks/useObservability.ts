import { useState, useEffect, useCallback, useRef, useContext } from 'react';
import {
  IntervaloRefresco,
  EstadoConexion,
  PanelDeObservabilidadEstado,
  SondaLivenessData,
  MetricasCompletas,
  ResumenIngestionApiResponse,
} from '../types/observability.types';
import { AuthContext } from '../context/AuthContext';
import { observabilityApiClient, ObservabilityApi } from '../api/observabilityApi';
import { parsePrometheusText } from '../utils/prometheus-parser';
import {
  fusionarMetricasIngestion,
  procesarMetricasPrometheus,
} from '../utils/formato-observabilidad';

export interface UseObservabilityOptions {
  apiClient?: ObservabilityApi;
  intervaloInicial?: IntervaloRefresco;
  tokenDeAcceso?: string | null;
}

function estaNavegadorOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

export function resolverResultadoSonda<T>(
  result: PromiseSettledResult<T>,
  mensajeFallback: string
): { valor: T | null; error: string | null } {
  if (result.status === 'fulfilled') {
    return { valor: result.value, error: null };
  }
  const reason = result.reason as { message?: string } | undefined;
  return {
    valor: null,
    error: reason?.message || mensajeFallback,
  };
}

export function aplicarFallbackRuntimeALiveness(
  liveness: SondaLivenessData | null,
  metricas: MetricasCompletas | null
): SondaLivenessData | null {
  const runtime = metricas?.runtime;
  if (!liveness || !runtime) {
    return liveness;
  }

  const heapBytes =
    !liveness.memoriaHeapBytes && runtime.heapUsedBytes
      ? runtime.heapUsedBytes
      : liveness.memoriaHeapBytes;
  const rssBytes =
    !liveness.memoriaRssBytes && runtime.rssBytes
      ? runtime.rssBytes
      : liveness.memoriaRssBytes;

  if (heapBytes === liveness.memoriaHeapBytes && rssBytes === liveness.memoriaRssBytes) {
    return liveness;
  }

  return {
    ...liveness,
    memoriaHeapBytes: heapBytes,
    porcentajeHeap: Number(((heapBytes / liveness.umbralHeapBytes) * 100).toFixed(2)),
    memoriaRssBytes: rssBytes,
    porcentajeRss: Number(((rssBytes / liveness.umbralRssBytes) * 100).toFixed(2)),
  };
}

function crearMetricasVaciasParaIngestion(
  resumen: ResumenIngestionApiResponse
): MetricasCompletas {
  const base = procesarMetricasPrometheus([]);
  return {
    ...base,
    ingestion: fusionarMetricasIngestion(base.ingestion, resumen),
  };
}

export function useObservability(options?: UseObservabilityOptions) {
  const authContext = useContext(AuthContext);
  const api = options?.apiClient || observabilityApiClient;
  const intervaloInicial = options?.intervaloInicial ?? 10000;
  const tokenDeAcceso =
    options?.tokenDeAcceso !== undefined
      ? options.tokenDeAcceso
      : (authContext?.tokenDeAcceso ?? null);

  const [intervaloRefresco, setIntervaloRefresco] = useState<IntervaloRefresco>(intervaloInicial);
  const [estadoConexion, setEstadoConexion] = useState<EstadoConexion>(
    estaNavegadorOffline() ? 'offline' : 'online'
  );

  const [estado, setEstado] = useState<PanelDeObservabilidadEstado>({
    intervaloRefresco: intervaloInicial,
    ultimaSincronizacion: null,
    estadoConexion: estaNavegadorOffline() ? 'offline' : 'online',
    cargando: true,
    actualizando: false,
    error: null,
    errorReadiness: null,
    errorLiveness: null,
    errorMetrics: null,
    errorIngestion: null,
    readiness: null,
    liveness: null,
    metricas: null,
  });

  const abortControllerRef = useRef<AbortController | null>(null);
  const solicitudIdRef = useRef(0);
  const enCursoRef = useRef(false);

  const sincronizar = useCallback(
    async (esInicial = false, esManual = false) => {
      if (estaNavegadorOffline()) {
        setEstadoConexion('offline');
        setEstado((prev) => ({
          ...prev,
          cargando: false,
          actualizando: false,
          estadoConexion: 'offline',
        }));
        return;
      }

      if (!esInicial && !esManual && enCursoRef.current) {
        return;
      }

      const solicitudId = ++solicitudIdRef.current;
      enCursoRef.current = true;

      abortControllerRef.current?.abort();
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;

      setEstado((prev) => ({
        ...prev,
        cargando: esInicial,
        actualizando: !esInicial,
      }));

      try {
        const tieneResumenIngestion = typeof api.obtenerResumenIngestion === 'function';
        const metricsPromise = tokenDeAcceso
          ? api.obtenerMetrics(signal, tokenDeAcceso)
          : api.obtenerMetrics(signal);
        const ingestionPromise: Promise<ResumenIngestionApiResponse | null> = tieneResumenIngestion
          ? api.obtenerResumenIngestion!(signal, tokenDeAcceso)
          : Promise.resolve(null);

        const [readyResult, liveResult, metricsResult, ingestionResult] = await Promise.allSettled([
          api.obtenerHealthReady(signal),
          api.obtenerHealthLive(signal),
          metricsPromise,
          ingestionPromise,
        ]);

        if (signal.aborted || solicitudId !== solicitudIdRef.current) {
          return;
        }

        const ready = resolverResultadoSonda(readyResult, 'Error al consultar /health/ready');
        const live = resolverResultadoSonda(liveResult, 'Error al consultar /health/live');
        const metricsRes = resolverResultadoSonda(metricsResult, 'Error al consultar /metrics');
        const ingestionRes = resolverResultadoSonda(
          ingestionResult,
          'Error al consultar /observability/ingestion'
        );

        const metricasPrometheus =
          metricsRes.valor !== null
            ? procesarMetricasPrometheus(parsePrometheusText(metricsRes.valor))
            : null;

        let metricasCombinadas: MetricasCompletas | null = metricasPrometheus;
        if (ingestionRes.valor !== null) {
          if (metricasPrometheus !== null) {
            metricasCombinadas = {
              ...metricasPrometheus,
              ingestion: fusionarMetricasIngestion(
                metricasPrometheus.ingestion,
                ingestionRes.valor
              ),
            };
          } else {
            metricasCombinadas = crearMetricasVaciasParaIngestion(ingestionRes.valor);
          }
        }

        const liveness = aplicarFallbackRuntimeALiveness(live.valor, metricasCombinadas);

        const fallaronTodas =
          readyResult.status === 'rejected' &&
          liveResult.status === 'rejected' &&
          metricsResult.status === 'rejected' &&
          (!tieneResumenIngestion || ingestionResult.status === 'rejected');

        const errorGeneral = fallaronTodas
          ? 'No fue posible sincronizar ninguna fuente de telemetría del servidor.'
          : null;
        const fechaSincronizacion = fallaronTodas ? null : new Date();

        setEstado((prev) => {
          let metricasFinales = metricasCombinadas ?? prev.metricas;
          if (metricasPrometheus === null && ingestionRes.valor !== null && prev.metricas) {
            metricasFinales = {
              ...prev.metricas,
              ingestion: fusionarMetricasIngestion(
                prev.metricas.ingestion,
                ingestionRes.valor
              ),
            };
          }

          return {
            ...prev,
            cargando: false,
            actualizando: false,
            ultimaSincronizacion: fechaSincronizacion ?? prev.ultimaSincronizacion,
            error: errorGeneral,
            errorReadiness: ready.error,
            errorLiveness: live.error,
            errorMetrics: metricsRes.error,
            errorIngestion: tieneResumenIngestion ? ingestionRes.error : null,
            readiness: ready.valor ?? prev.readiness,
            liveness: liveness ?? prev.liveness,
            metricas: metricasFinales,
            estadoConexion: 'online',
          };
        });
      } finally {
        if (solicitudId === solicitudIdRef.current) {
          enCursoRef.current = false;
        }
      }
    },
    [api, tokenDeAcceso]
  );

  // Escucha de eventos de red
  useEffect(() => {
    const handleOnline = () => {
      setEstadoConexion('online');
      void sincronizar(false, true);
    };
    const handleOffline = () => {
      setEstadoConexion('offline');
      setEstado((prev) => ({ ...prev, estadoConexion: 'offline' }));
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [sincronizar]);

  // Ejecución inicial y polling
  useEffect(() => {
    void sincronizar(true, false);
  }, [sincronizar]);

  useEffect(() => {
    if (intervaloRefresco === 0 || estadoConexion === 'offline') {
      return;
    }

    const timer = setInterval(() => {
      void sincronizar(false, false);
    }, intervaloRefresco);

    return () => {
      clearInterval(timer);
    };
  }, [intervaloRefresco, estadoConexion, sincronizar]);

  // Limpieza al desmontar
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      enCursoRef.current = false;
    };
  }, []);

  return {
    ...estado,
    intervaloRefresco,
    setIntervaloRefresco,
    refrescar: () => sincronizar(false, true),
  };
}
