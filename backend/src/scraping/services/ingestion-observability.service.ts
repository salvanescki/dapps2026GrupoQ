import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import {
  IEjecucionScrapingRepository,
  I_EJECUCION_SCRAPING_REPOSITORY,
} from '../domain/ejecucion-scraping.repository.interface';
import {
  EvaluadorSaludIngestion,
  ResumenObservabilidadIngestion,
} from '../domain/estado-salud-ingestion.model';
import { AppMetricsService } from '../../observability/services/app-metrics.service';

const CACHE_TTL_MS = 5000;
const LIMITE_RECIENTES_FINALIZADAS = 50;

@Injectable()
export class IngestionObservabilityService implements OnModuleInit {
  private readonly logger = new Logger(IngestionObservabilityService.name);
  private ultimaSincronizacionMs = 0;
  private sincronizacionEnVuelo: Promise<void> | null = null;

  constructor(
    @Inject(I_EJECUCION_SCRAPING_REPOSITORY)
    private readonly ejecucionRepo: IEjecucionScrapingRepository,
    @Optional() private readonly appMetricsService?: AppMetricsService,
  ) {}

  onModuleInit(): void {
    this.appMetricsService?.registerPreScrapeHook(() =>
      this.sincronizarPrometheusConCache(),
    );
  }

  async obtenerResumenIngestion(
    ahora: Date = new Date(),
  ): Promise<ResumenObservabilidadIngestion> {
    const [
      contadoresPorEstado,
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
    ] = await Promise.all([
      this.ejecucionRepo.obtenerContadoresPorEstado(),
      this.ejecucionRepo.buscarUltima(),
      this.ejecucionRepo.buscarUltimaPorDisparador('programado'),
      this.ejecucionRepo.buscarUltimaPorEstado('exitoso'),
      this.ejecucionRepo.listarRecientesFinalizadas(LIMITE_RECIENTES_FINALIZADAS),
    ]);

    return EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado,
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
      ahora,
    });
  }

  async sincronizarPrometheusConCache(forzar = false): Promise<void> {
    if (!this.appMetricsService) {
      return;
    }

    const ahoraMs = Date.now();
    if (!forzar && ahoraMs - this.ultimaSincronizacionMs < CACHE_TTL_MS) {
      return;
    }

    if (this.sincronizacionEnVuelo !== null) {
      return this.sincronizacionEnVuelo;
    }

    this.sincronizacionEnVuelo = this.sincronizarPrometheusAhora()
      .then(() => {
        this.ultimaSincronizacionMs = Date.now();
      })
      .catch((error: any) => {
        this.logger.warn(
          `Error al sincronizar métricas de ingestión hacia Prometheus: ${error?.message ?? String(error)}`,
        );
      })
      .finally(() => {
        this.sincronizacionEnVuelo = null;
      });

    return this.sincronizacionEnVuelo;
  }

  private async sincronizarPrometheusAhora(): Promise<void> {
    if (!this.appMetricsService) {
      return;
    }

    const [
      contadoresPorEstado,
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
    ] = await Promise.all([
      this.ejecucionRepo.obtenerContadoresPorEstado(),
      this.ejecucionRepo.buscarUltima(),
      this.ejecucionRepo.buscarUltimaPorDisparador('programado'),
      this.ejecucionRepo.buscarUltimaPorEstado('exitoso'),
      this.ejecucionRepo.listarRecientesFinalizadas(LIMITE_RECIENTES_FINALIZADAS),
    ]);

    const resumen = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado,
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
    });

    const duracionesEjecucionesRecientes = ejecucionesRecientesFinalizadas
      .filter((ej) => ej.resumenLigas.length > 0)
      .map((ej) => ({
        ejecucionId: ej.id,
        ligas: ej.resumenLigas.map((l) => ({
          liga: l.liga,
          duracionSegundos: l.duracionSegundos,
        })),
      }));

    this.appMetricsService.sincronizarMetricasScrapingDesdePersistencia({
      contadoresPorEstado: {
        exitoso: resumen.contadores.exitosas,
        parcial: resumen.contadores.parciales,
        fallido: resumen.contadores.fallidas,
        recuperada_atasco: resumen.contadores.recuperadasAtasco,
      },
      incidentesPorLiga: resumen.incidentesPorLiga,
      resumenLigasUltimaEjecucion: resumen.resumenLigas.map((l) => ({
        liga: l.liga,
        tasaAsociacion: l.tasaAsociacion,
      })),
      duracionesEjecucionesRecientes,
      tieneEjecucionesPersistidas: resumen.ultimaEjecucion !== null,
    });
  }
}
