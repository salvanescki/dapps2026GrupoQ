import { NestFactory } from '@nestjs/core';
import { ScrapingService } from '../../../src/scraping/services/scraping.service';
import {
  WhoScoredPlaywrightService,
  RawWhoScoredPlayerStats,
} from '../../../src/scraping/services/whoscored-playwright.service';
import { NormalizadorJugadorService } from '../../../src/scraping/services/normalizador-jugador.service';
import { IEstadisticaJugadorRepository } from '../../../src/scraping/domain/estadistica-jugador.repository.interface';
import { IEjecucionScrapingRepository } from '../../../src/scraping/domain/ejecucion-scraping.repository.interface';
import { IJugadorRepository } from '../../../src/domain/jugador.repository.interface';
import { Jugador } from '../../../src/domain/jugador.entity';
import { AppMetricsService } from '../../../src/observability/services/app-metrics.service';
import { EjecucionScraping } from '../../../src/scraping/domain/ejecucion-scraping.entity';
import { bootstrapScraper } from '../../../src/run-scraper';

function crearJugadoresYRawParaLiga(
  liga: string,
  cantidadLocales: number,
  cantidadRaw: number,
  cantidadCoincidentes: number,
): { locales: Jugador[]; rawMap: Map<string, RawWhoScoredPlayerStats> } {
  const locales: Jugador[] = [];
  for (let i = 1; i <= cantidadLocales; i++) {
    locales.push(
      Jugador.crear({
        id: `00000000-0000-4000-8000-${liga.padEnd(3, '0')}${String(i).padStart(9, '0')}`.slice(
          0,
          36,
        ),
        externalId: i + liga.charCodeAt(0) * 10000,
        nombre: `Jugador ${liga} ${i}`,
        posicionOriginal: 'Midfielder',
        equipoId: '22222222-2222-4222-8222-222222222222',
        ligaId: '33333333-3333-4333-8333-333333333333',
        whoScoredPlayerId: `${liga}-${i}`,
        activo: true,
      }),
    );
  }

  const rawMap = new Map<string, RawWhoScoredPlayerStats>();
  for (let i = 1; i <= cantidadRaw; i++) {
    const coincide = i <= cantidadCoincidentes;
    rawMap.set(`${liga}-${i}`, {
      whoScoredId: coincide ? `${liga}-${i}` : `unknown-${liga}-${i}`,
      nombre: coincide ? `Jugador ${liga} ${i}` : `Fantasma ${liga} ${i}`,
      equipoNombre: 'Club Test',
      partidosJugados: 10,
      minutosJugados: 900,
      goles: 2,
      asistencias: 1,
      rating: 7.2,
    });
  }

  return { locales, rawMap };
}

describe('Scraping Pipeline Reliability & Failure Detection (US2 Unit)', () => {
  let service: ScrapingService;
  let mockPlaywrightService: any;
  let normalizadorService: NormalizadorJugadorService;
  let mockEstadisticaRepo: jest.Mocked<Partial<IEstadisticaJugadorRepository>>;
  let mockEjecucionRepo: jest.Mocked<Partial<IEjecucionScrapingRepository>>;
  let mockJugadorRepo: jest.Mocked<Partial<IJugadorRepository>>;
  let mockMetricsService: jest.Mocked<Partial<AppMetricsService>>;

  beforeEach(() => {
    normalizadorService = new NormalizadorJugadorService();
    mockPlaywrightService = {
      extraerEstadisticasLiga: jest.fn(),
    };
    mockEstadisticaRepo = {
      guardarMuchos: jest.fn().mockResolvedValue(undefined),
    };
    mockEjecucionRepo = {
      guardar: jest.fn().mockImplementation(async (e) => e),
      buscarEnProgreso: jest.fn().mockResolvedValue(null),
      buscarTodasEnProgreso: jest.fn().mockResolvedValue([]),
    };
    mockJugadorRepo = {
      buscarConFiltros: jest.fn(),
      guardarMuchos: jest.fn().mockResolvedValue(undefined),
    };
    mockMetricsService = {
      recordScrapingExecution: jest.fn(),
      recordScrapingDuration: jest.fn(),
      setPlayerMatchRate: jest.fn(),
      recordScrapingIncident: jest.fn(),
      markScrapingExecutionObserved: jest.fn(),
    };

    service = new ScrapingService(
      mockPlaywrightService as WhoScoredPlaywrightService,
      normalizadorService,
      mockEstadisticaRepo as IEstadisticaJugadorRepository,
      mockEjecucionRepo as IEjecucionScrapingRepository,
      mockJugadorRepo as IJugadorRepository,
      undefined,
      mockMetricsService as unknown as AppMetricsService,
    );
  });

  it('clasifica como parcial cuando 4 ligas aprueban y 1 liga es rechazada por cobertura insuficiente', async () => {
    (service as any).config = {
      delayMinMs: 0,
      delayMaxMs: 0,
      seasonLabel: '2025/2026',
      minJugadoresPorLiga: 10,
      minJugadoresGlobal: 40,
      minTasaAsociacion: 85,
      staleTimeoutMs: 45 * 60 * 1000,
      discoveryMaxRetries: 3,
      leagueConfigs: ['PL', 'PD', 'SA', 'BL1', 'FL1'].map((liga, i) => ({
        liga,
        regionId: i + 1,
        tournamentId: i + 1,
        seasonId: 1,
        stageId: 1,
      })),
    };

    const datosPorLiga: Record<
      string,
      { locales: Jugador[]; rawMap: Map<string, RawWhoScoredPlayerStats> }
    > = {
      PL: crearJugadoresYRawParaLiga('PL', 10, 10, 10),
      PD: crearJugadoresYRawParaLiga('PD', 10, 10, 10),
      SA: crearJugadoresYRawParaLiga('SA', 10, 10, 10),
      BL1: crearJugadoresYRawParaLiga('BL1', 10, 10, 10),
      FL1: crearJugadoresYRawParaLiga('FL1', 10, 0, 0),
    };

    (mockJugadorRepo.buscarConFiltros as jest.Mock).mockImplementation(
      async (filtro) => ({
        items: datosPorLiga[filtro.ligaCodigo].locales,
        total: datosPorLiga[filtro.ligaCodigo].locales.length,
      }),
    );
    mockPlaywrightService.extraerEstadisticasLiga.mockImplementation(
      async (cfg: any) => datosPorLiga[cfg.liga].rawMap,
    );

    const ejecucion = await service.ejecutarPipeline('programado');

    expect(ejecucion.estado).toBe('parcial');
    expect(ejecucion.disparador).toBe('programado');
    expect(mockEstadisticaRepo.guardarMuchos).toHaveBeenCalledTimes(4);
    expect(ejecucion.resumenLigas).toHaveLength(5);

    const fl1 = ejecucion.resumenLigas.find((l) => l.liga === 'FL1')!;
    expect(fl1.estado).toBe('rechazada');
    expect(fl1.tasaAsociacion).toBe(0);
    expect(fl1.incidentes).toBeGreaterThanOrEqual(1);
    expect(fl1.motivo).toContain('cobertura insuficiente');
    expect(mockMetricsService.recordScrapingExecution).toHaveBeenCalledWith(
      'parcial',
    );
    expect(mockMetricsService.recordScrapingIncident).toHaveBeenCalledWith(
      'FL1',
    );
    expect(mockMetricsService.recordScrapingDuration).toHaveBeenCalledWith(
      'FL1',
      expect.any(Number),
    );
  });

  it('clasifica como fallido cuando 0 ligas superan las validaciones', async () => {
    (service as any).config = {
      delayMinMs: 0,
      delayMaxMs: 0,
      seasonLabel: '2025/2026',
      minJugadoresPorLiga: 10,
      minJugadoresGlobal: 20,
      minTasaAsociacion: 85,
      staleTimeoutMs: 45 * 60 * 1000,
      discoveryMaxRetries: 3,
      leagueConfigs: [
        { liga: 'PL', regionId: 1, tournamentId: 1, seasonId: 1, stageId: 1 },
        { liga: 'FL1', regionId: 2, tournamentId: 2, seasonId: 1, stageId: 1 },
      ],
    };

    (mockJugadorRepo.buscarConFiltros as jest.Mock).mockResolvedValue({
      items: [],
      total: 0,
    });
    mockPlaywrightService.extraerEstadisticasLiga.mockResolvedValue(new Map());

    const ejecucion = await service.ejecutarPipeline('programado');

    expect(ejecucion.estado).toBe('fallido');
    expect(ejecucion.jugadoresProcesados).toBe(0);
    expect(mockEstadisticaRepo.guardarMuchos).not.toHaveBeenCalled();
    expect(mockMetricsService.recordScrapingExecution).toHaveBeenCalledWith(
      'fallido',
    );
  });

  it('bloquea la publicación de una liga con tasa de asociación menor al 85% preservando datos previos', async () => {
    (service as any).config = {
      delayMinMs: 0,
      delayMaxMs: 0,
      seasonLabel: '2025/2026',
      minJugadoresPorLiga: 10,
      minJugadoresGlobal: 10,
      minTasaAsociacion: 85,
      staleTimeoutMs: 45 * 60 * 1000,
      discoveryMaxRetries: 3,
      leagueConfigs: [
        { liga: 'PL', regionId: 1, tournamentId: 1, seasonId: 1, stageId: 1 },
        { liga: 'PD', regionId: 2, tournamentId: 2, seasonId: 1, stageId: 1 },
      ],
    };

    const datosPl = crearJugadoresYRawParaLiga('PL', 10, 10, 10); // 100%
    const datosPd = crearJugadoresYRawParaLiga('PD', 10, 10, 5); // 50% < 85%

    (mockJugadorRepo.buscarConFiltros as jest.Mock).mockImplementation(
      async (filtro) => ({
        items: filtro.ligaCodigo === 'PL' ? datosPl.locales : datosPd.locales,
        total: 10,
      }),
    );
    mockPlaywrightService.extraerEstadisticasLiga.mockImplementation(
      async (cfg: any) =>
        cfg.liga === 'PL' ? datosPl.rawMap : datosPd.rawMap,
    );

    const ejecucion = await service.ejecutarPipeline('programado');

    expect(ejecucion.estado).toBe('parcial');
    expect(mockEstadisticaRepo.guardarMuchos).toHaveBeenCalledTimes(1);
    const pd = ejecucion.resumenLigas.find((l) => l.liga === 'PD')!;
    expect(pd.estado).toBe('rechazada');
    expect(pd.tasaAsociacion).toBe(50);
    expect(pd.motivo).toContain('tasa de asociación insuficiente');
    expect(mockMetricsService.recordScrapingIncident).toHaveBeenCalledWith('PD');
  });

  it('detecta incumplimiento de cobertura global (< 2000) registrando incidente GLOBAL y estado parcial', async () => {
    (service as any).config = {
      delayMinMs: 0,
      delayMaxMs: 0,
      seasonLabel: '2025/2026',
      minJugadoresPorLiga: 10,
      minJugadoresGlobal: 25, // 2 ligas x 10 = 20 < 25
      minTasaAsociacion: 85,
      staleTimeoutMs: 45 * 60 * 1000,
      discoveryMaxRetries: 3,
      leagueConfigs: [
        { liga: 'PL', regionId: 1, tournamentId: 1, seasonId: 1, stageId: 1 },
        { liga: 'PD', regionId: 2, tournamentId: 2, seasonId: 1, stageId: 1 },
      ],
    };

    const datosPl = crearJugadoresYRawParaLiga('PL', 10, 10, 10);
    const datosPd = crearJugadoresYRawParaLiga('PD', 10, 10, 10);

    (mockJugadorRepo.buscarConFiltros as jest.Mock).mockImplementation(
      async (filtro) => ({
        items: filtro.ligaCodigo === 'PL' ? datosPl.locales : datosPd.locales,
        total: 10,
      }),
    );
    mockPlaywrightService.extraerEstadisticasLiga.mockImplementation(
      async (cfg: any) =>
        cfg.liga === 'PL' ? datosPl.rawMap : datosPd.rawMap,
    );

    const ejecucion = await service.ejecutarPipeline('programado');

    expect(ejecucion.estado).toBe('parcial');
    expect(ejecucion.detalle.some((d) => d.liga === 'GLOBAL')).toBe(true);
    expect(mockMetricsService.recordScrapingIncident).toHaveBeenCalledWith(
      'GLOBAL',
    );
  });

  it('bootstrapScraper retorna código 1 en estado fallido, 0 con advertencia en parcial (1 si SCRAPING_FAIL_ON_PARTIAL=true) y siempre cierra app', async () => {
    const closeMock = jest.fn().mockResolvedValue(undefined);
    const mockScrapingService = {
      ejecutarPipeline: jest.fn(),
    };

    const createCtxSpy = jest
      .spyOn(NestFactory, 'createApplicationContext')
      .mockResolvedValue({
        get: jest.fn().mockImplementation((token) => {
          if (token === ScrapingService) return mockScrapingService;
          return null;
        }),
        close: closeMock,
      } as any);

    const origFailPartial = process.env.SCRAPING_FAIL_ON_PARTIAL;
    const origTrigger = process.env.SCRAPING_TRIGGER;

    try {
      // 1) Fallido -> exit code 1
      const fallida = EjecucionScraping.iniciar('programado');
      fallida.finalizarFallido({
        liga: 'GLOBAL',
        mensaje: '0 ligas aprobadas',
        timestamp: new Date(),
      });
      mockScrapingService.ejecutarPipeline.mockResolvedValueOnce(fallida);
      expect(await bootstrapScraper(false)).toBe(1);

      // 2) Parcial por defecto -> exit code 0
      delete process.env.SCRAPING_FAIL_ON_PARTIAL;
      const parcial = EjecucionScraping.iniciar('programado');
      parcial.finalizarParcial();
      mockScrapingService.ejecutarPipeline.mockResolvedValueOnce(parcial);
      expect(await bootstrapScraper(false)).toBe(0);

      // 3) Parcial con SCRAPING_FAIL_ON_PARTIAL=true -> exit code 1
      process.env.SCRAPING_FAIL_ON_PARTIAL = 'true';
      mockScrapingService.ejecutarPipeline.mockResolvedValueOnce(parcial);
      expect(await bootstrapScraper(false)).toBe(1);

      expect(closeMock).toHaveBeenCalledTimes(3);
    } finally {
      if (origFailPartial === undefined) {
        delete process.env.SCRAPING_FAIL_ON_PARTIAL;
      } else {
        process.env.SCRAPING_FAIL_ON_PARTIAL = origFailPartial;
      }
      if (origTrigger === undefined) {
        delete process.env.SCRAPING_TRIGGER;
      } else {
        process.env.SCRAPING_TRIGGER = origTrigger;
      }
      createCtxSpy.mockRestore();
    }
  });

  it('aísla excepciones inesperadas en la liga 2 de 5 permitiendo que las otras 4 completen y publiquen, actualizando ultimoLatido', async () => {
    (service as any).config = {
      delayMinMs: 0,
      delayMaxMs: 0,
      seasonLabel: '2025/2026',
      minJugadoresPorLiga: 5,
      minJugadoresGlobal: 20,
      minTasaAsociacion: 85,
      staleTimeoutMs: 45 * 60 * 1000,
      discoveryMaxRetries: 3,
      leagueConfigs: ['PL', 'PD', 'SA', 'BL1', 'FL1'].map((liga, i) => ({
        liga,
        regionId: i + 1,
        tournamentId: i + 1,
        seasonId: 1,
        stageId: 1,
      })),
    };

    const datos = {
      PL: crearJugadoresYRawParaLiga('PL', 5, 5, 5),
      PD: crearJugadoresYRawParaLiga('PD', 5, 5, 5),
      SA: crearJugadoresYRawParaLiga('SA', 5, 5, 5),
      BL1: crearJugadoresYRawParaLiga('BL1', 5, 5, 5),
      FL1: crearJugadoresYRawParaLiga('FL1', 5, 5, 5),
    };

    (mockJugadorRepo.buscarConFiltros as jest.Mock).mockImplementation(
      async (filtro) => ({
        items: datos[filtro.ligaCodigo as keyof typeof datos].locales,
        total: 5,
      }),
    );
    mockPlaywrightService.extraerEstadisticasLiga.mockImplementation(
      async (cfg: any) => {
        if (cfg.liga === 'PD') {
          throw new Error('Timeout de red irrecuperable en PD');
        }
        return datos[cfg.liga as keyof typeof datos].rawMap;
      },
    );

    const ejecucion = await service.ejecutarPipeline('programado');

    expect(ejecucion.estado).toBe('parcial');
    expect(mockEstadisticaRepo.guardarMuchos).toHaveBeenCalledTimes(4);
    expect(ejecucion.resumenLigas).toHaveLength(5);
    const pd = ejecucion.resumenLigas.find((l) => l.liga === 'PD')!;
    expect(pd.estado).toBe('fallida');
    expect(pd.motivo).toContain('Timeout de red irrecuperable');
    expect(ejecucion.ultimoLatido.getTime()).toBeGreaterThanOrEqual(
      ejecucion.inicio.getTime(),
    );
    // Se persiste al iniciar + 1 vez tras cada liga (5) + 1 al cerrar = 7
    expect(mockEjecucionRepo.guardar).toHaveBeenCalledTimes(7);
  });

  it('NO marca como atascada una ejecución activa con latido vigente durante onModuleInit()', async () => {
    const ejecucionActiva = EjecucionScraping.reconstituir({
      id: 'activa-en-curso-1',
      inicio: new Date(Date.now() - 12 * 60 * 1000), // 12 min (< 45 min)
      ultimoLatido: new Date(Date.now() - 2 * 60 * 1000), // latido hace 2 min
      disparador: 'programado',
      estado: 'en_progreso',
    });

    (mockEjecucionRepo.buscarTodasEnProgreso as jest.Mock).mockResolvedValueOnce(
      [ejecucionActiva],
    );

    await service.onModuleInit();

    expect(ejecucionActiva.estado).toBe('en_progreso');
    expect(ejecucionActiva.fin).toBeNull();
    expect(mockEjecucionRepo.guardar).not.toHaveBeenCalled();
    expect(mockMetricsService.recordScrapingExecution).not.toHaveBeenCalled();
  });
});
