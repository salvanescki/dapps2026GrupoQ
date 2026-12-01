import * as promClient from 'prom-client';
import { AppMetricsService } from '../../../src/observability/services/app-metrics.service';
import { MetricsController } from '../../../src/observability/controllers/metrics.controller';
import { IngestionObservabilityService } from '../../../src/scraping/services/ingestion-observability.service';
import { EjecucionScraping } from '../../../src/scraping/domain/ejecucion-scraping.entity';
import { IEjecucionScrapingRepository } from '../../../src/scraping/domain/ejecucion-scraping.repository.interface';
import { EstadoScrapingMetrica } from '../../../src/observability/constants/metric-names.constant';

describe('Ingestion Metrics Sync & Pre-Scrape Hooks (Unit)', () => {
  let registry: promClient.Registry;
  let metricsService: AppMetricsService;

  beforeEach(() => {
    registry = new promClient.Registry();
    metricsService = new AppMetricsService(registry);
    metricsService.onModuleInit();
  });

  it('inicializa el estado PARCIAL y reconcilia por delta sin doble conteo en múltiples scrapes', async () => {
    const ejecucionProgramada = EjecucionScraping.reconstituir({
      id: '11111111-1111-4111-8111-111111111111',
      inicio: new Date('2026-11-29T09:44:00.000Z'),
      fin: new Date('2026-11-29T10:03:00.000Z'),
      disparador: 'programado',
      estado: 'parcial',
      jugadoresProcesados: 1774,
      errores: 2,
      resumenLigas: [
        {
          liga: 'PL',
          estado: 'aprobada',
          duracionSegundos: 120,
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
          duracionSegundos: 40,
          descubiertos: 0,
          deduplicados: 0,
          asociados: 0,
          descartados: 0,
          tasaAsociacion: 0,
          incidentes: 1,
          motivo: 'Bloqueo anti-bot persistente',
        },
      ],
    });

    const repoMock: jest.Mocked<IEjecucionScrapingRepository> = {
      guardar: jest.fn(),
      buscarPorId: jest.fn(),
      buscarUltima: jest.fn().mockResolvedValue(ejecucionProgramada),
      buscarEnProgreso: jest.fn(),
      buscarTodasEnProgreso: jest.fn(),
      obtenerContadoresPorEstado: jest.fn().mockResolvedValue({
        en_progreso: 0,
        exitoso: 2,
        parcial: 1,
        fallido: 0,
        recuperada_atasco: 0,
      }),
      buscarUltimaPorDisparador: jest.fn().mockResolvedValue(ejecucionProgramada),
      buscarUltimaPorEstado: jest.fn().mockResolvedValue(null),
      listarRecientesFinalizadas: jest
        .fn()
        .mockResolvedValue([ejecucionProgramada]),
      listarPaginado: jest.fn(),
    };

    const obsService = new IngestionObservabilityService(
      repoMock,
      metricsService,
    );
    obsService.onModuleInit();

    // Primer scrape forzado + segundo scrape inmediato (no debe duplicar)
    await obsService.sincronizarPrometheusConCache(true);
    await obsService.sincronizarPrometheusConCache(true);

    const texto = await registry.metrics();
    expect(texto).toContain('scraping_executions_total{estado="exitoso"} 2');
    expect(texto).toContain('scraping_executions_total{estado="parcial"} 1');
    expect(texto).toContain('scraping_incidents_total{liga="FL1"} 1');
    expect(texto).toContain('scraping_player_match_rate{liga="PL"} 98.9');
    expect(texto).toContain(
      'scraping_execution_duration_seconds_count{liga="PL"} 1',
    );
    expect(texto).toContain(
      'scraping_execution_duration_seconds_count{liga="FL1"} 1',
    );
  });

  it('no duplica contadores ni histograma cuando una corrida manual local ya registró métricas en memoria', async () => {
    const ejecucionLocal = EjecucionScraping.reconstituir({
      id: '22222222-2222-4222-8222-222222222222',
      inicio: new Date('2026-12-01T01:00:00.000Z'),
      fin: new Date('2026-12-01T01:10:00.000Z'),
      disparador: 'manual',
      estado: 'exitoso',
      jugadoresProcesados: 2100,
      errores: 0,
      resumenLigas: [
        {
          liga: 'PL',
          estado: 'aprobada',
          duracionSegundos: 35,
          descubiertos: 400,
          deduplicados: 400,
          asociados: 390,
          descartados: 10,
          tasaAsociacion: 97.5,
          incidentes: 0,
          motivo: null,
        },
      ],
    });

    // Simular que ScrapingService ya emitió localmente para esta corrida
    metricsService.recordScrapingExecution(EstadoScrapingMetrica.EXITOSO);
    metricsService.recordScrapingDuration('PL', 35);
    metricsService.markScrapingExecutionObserved(ejecucionLocal.id);

    metricsService.sincronizarMetricasScrapingDesdePersistencia({
      contadoresPorEstado: {
        exitoso: 1,
        parcial: 0,
        fallido: 0,
        recuperada_atasco: 0,
      },
      incidentesPorLiga: { PL: 0 },
      resumenLigasUltimaEjecucion: [{ liga: 'PL', tasaAsociacion: 97.5 }],
      duracionesEjecucionesRecientes: [
        {
          ejecucionId: ejecucionLocal.id,
          ligas: [{ liga: 'PL', duracionSegundos: 35 }],
        },
      ],
      tieneEjecucionesPersistidas: true,
    });

    const texto = await registry.metrics();
    expect(texto).toContain('scraping_executions_total{estado="exitoso"} 1');
    expect(texto).toContain(
      'scraping_execution_duration_seconds_count{liga="PL"} 1',
    );
  });

  it('ejecuta pre-scrape hooks en MetricsController y preserva compatibilidad con constructor sin argumentos', async () => {
    const hook = jest.fn().mockResolvedValue(undefined);
    const hookFailing = jest.fn().mockRejectedValue(new Error('fallo transitorio'));
    metricsService.registerPreScrapeHook(hook);
    metricsService.registerPreScrapeHook(hookFailing);

    const controllerConServicio = new MetricsController(metricsService);
    const superIndexSpy = jest
      .spyOn(Object.getPrototypeOf(MetricsController.prototype), 'index')
      .mockResolvedValue('# metrics ok');

    const res = await controllerConServicio.index({} as never);
    expect(res).toBe('# metrics ok');
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hookFailing).toHaveBeenCalledTimes(1);

    // Instanciación legada sin argumentos
    const controllerSinArgs = new MetricsController();
    await expect(controllerSinArgs.index({} as never)).resolves.toBe(
      '# metrics ok',
    );

    superIndexSpy.mockRestore();
  });

  it('cubre caché TTL de 5s, singleflight concurrente, degradación ante error de repo y ausencia de AppMetricsService', async () => {
    let resolverContadores!: (val: any) => void;
    const repoLento: jest.Mocked<IEjecucionScrapingRepository> = {
      guardar: jest.fn(),
      buscarPorId: jest.fn(),
      buscarUltima: jest.fn().mockResolvedValue(null),
      buscarEnProgreso: jest.fn(),
      buscarTodasEnProgreso: jest.fn(),
      obtenerContadoresPorEstado: jest.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolverContadores = resolve;
          }),
      ),
      buscarUltimaPorDisparador: jest.fn().mockResolvedValue(null),
      buscarUltimaPorEstado: jest.fn().mockResolvedValue(null),
      listarRecientesFinalizadas: jest.fn().mockResolvedValue([]),
      listarPaginado: jest.fn(),
    };

    const obsConCache = new IngestionObservabilityService(
      repoLento,
      metricsService,
    );

    // Dos llamadas concurrentes comparten una sola promesa (singleflight)
    const p1 = obsConCache.sincronizarPrometheusConCache(false);
    const p2 = obsConCache.sincronizarPrometheusConCache(false);
    resolverContadores({
      en_progreso: 0,
      exitoso: 0,
      parcial: 0,
      fallido: 0,
      recuperada_atasco: 0,
    });
    await Promise.all([p1, p2]);
    expect(repoLento.obtenerContadoresPorEstado).toHaveBeenCalledTimes(1);

    // Tercera llamada inmediata dentro de la ventana TTL de 5s -> hit de caché
    await obsConCache.sincronizarPrometheusConCache(false);
    expect(repoLento.obtenerContadoresPorEstado).toHaveBeenCalledTimes(1);

    // Error del repositorio -> loguea advertencia sin romper
    repoLento.obtenerContadoresPorEstado.mockRejectedValueOnce(
      new Error('DB caída'),
    );
    await expect(
      obsConCache.sincronizarPrometheusConCache(true),
    ).resolves.toBeUndefined();

    // Sin AppMetricsService -> no falla
    const obsSinMetricas = new IngestionObservabilityService(repoLento);
    await expect(
      obsSinMetricas.sincronizarPrometheusConCache(true),
    ).resolves.toBeUndefined();
  });
});
