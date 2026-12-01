import { NestFactory } from '@nestjs/core';
import { EjecucionScrapingMapper } from '../../../src/scraping/data-access/ejecucion-scraping.mapper';
import { EjecucionScrapingOrmEntity } from '../../../src/scraping/data-access/ejecucion-scraping.orm-entity';
import { EjecucionScraping } from '../../../src/scraping/domain/ejecucion-scraping.entity';
import { EvaluadorSaludIngestion } from '../../../src/scraping/domain/estado-salud-ingestion.model';
import { ReglaDeNegocioException } from '../../../src/domain/exceptions/regla-de-negocio.exception';
import { ScrapingService } from '../../../src/scraping/services/scraping.service';
import { WhoScoredPlaywrightService } from '../../../src/scraping/services/whoscored-playwright.service';
import { NormalizadorJugadorService } from '../../../src/scraping/services/normalizador-jugador.service';
import { IEstadisticaJugadorRepository } from '../../../src/scraping/domain/estadistica-jugador.repository.interface';
import { IEjecucionScrapingRepository } from '../../../src/scraping/domain/ejecucion-scraping.repository.interface';
import { IJugadorRepository } from '../../../src/domain/jugador.repository.interface';
import { bootstrapScraper } from '../../../src/run-scraper';
import { bootstrapSyncPlayers } from '../../../src/run-sync-players';
import { SincronizacionJugadoresService } from '../../../src/services/sincronizacion-jugadores.service';

jest.mock('@nestjs/core', () => ({
  NestFactory: {
    createApplicationContext: jest.fn(),
  },
}));

describe('Remediación SonarQube — casos límite transversales (US2, US3, US4)', () => {
  afterEach(() => {
    delete process.env.GITHUB_ACTIONS;
    delete process.env.SCRAPING_FAIL_ON_PARTIAL;
    delete process.env.GITHUB_STEP_SUMMARY;
    jest.restoreAllMocks();
  });

  describe('EjecucionScrapingMapper.toDomain — precedencia de ultimoLatido', () => {
    const inicio = new Date('2026-11-20T10:00:00.000Z');
    const fin = new Date('2026-11-20T10:30:00.000Z');
    const latidoValido = new Date('2026-11-20T10:15:00.000Z');
    const anteriorAInicio = new Date('2026-11-20T09:00:00.000Z');

    const crearOrmBase = (
      overrides: Partial<EjecucionScrapingOrmEntity>,
    ): EjecucionScrapingOrmEntity =>
      Object.assign(new EjecucionScrapingOrmEntity(), {
        id: 'exec-mapper-1',
        inicio,
        fin,
        ultimoLatido: latidoValido,
        disparador: 'programado',
        jugadoresProcesados: 100,
        errores: 0,
        estado: 'exitoso',
        resumenLigas: [],
        detalle: [],
        ...overrides,
      });

    it('prioriza ultimoLatidoRaw cuando es >= inicio', () => {
      const domain = EjecucionScrapingMapper.toDomain(
        crearOrmBase({ ultimoLatido: latidoValido, fin }),
      );
      expect(domain?.ultimoLatido).toEqual(latidoValido);
    });

    it('recurre a fin cuando ultimoLatidoRaw es inválido o anterior a inicio', () => {
      const domain = EjecucionScrapingMapper.toDomain(
        crearOrmBase({ ultimoLatido: anteriorAInicio, fin }),
      );
      expect(domain?.ultimoLatido).toEqual(fin);
    });

    it('recurre a inicio cuando tanto ultimoLatidoRaw como fin son nulos o anteriores a inicio', () => {
      const domain = EjecucionScrapingMapper.toDomain(
        crearOrmBase({ ultimoLatido: null, fin: null, estado: 'en_progreso' }),
      );
      expect(domain?.ultimoLatido).toEqual(inicio);
    });
  });

  describe('EvaluadorSaludIngestion — normalización de ligas y estados límite semanales', () => {
    it('normaliza ALL, vacío y no-string a GLOBAL y conserva código recortado en detalle legado', () => {
      const inicio = new Date('2026-11-25T10:00:00.000Z');
      const fin = new Date('2026-11-25T10:05:00.000Z');
      const ejecucionLegada = EjecucionScraping.reconstituir({
        id: 'exec-legacy-1',
        inicio,
        fin,
        ultimoLatido: fin,
        disparador: 'programado',
        estado: 'parcial',
        errores: 4,
        resumenLigas: [],
        detalle: [
          { liga: 'ALL', mensaje: 'Fallo global 1', timestamp: fin },
          { liga: '   ', mensaje: 'Fallo sin liga', timestamp: fin },
          { liga: undefined as unknown as string, mensaje: 'Fallo indefinido', timestamp: fin },
          { liga: ' PL ', mensaje: 'Fallo en PL', timestamp: fin },
          { liga: 'SA', mensaje: '   ', timestamp: fin },
        ],
      });

      const incidentes = EvaluadorSaludIngestion.calcularIncidentesPorLiga([
        ejecucionLegada,
      ]);
      expect(incidentes).toEqual({ GLOBAL: 3, PL: 1 });
    });

    it('evalúa estado degradado con cobertura global insuficiente cuando ultimaRelevante es parcial sin ligas rechazadas', () => {
      const ahora = new Date('2026-11-29T12:00:00.000Z');
      const inicio = new Date('2026-11-29T10:00:00.000Z');
      const fin = new Date('2026-11-29T10:20:00.000Z');
      const parcial = EjecucionScraping.reconstituir({
        id: 'exec-parcial-global',
        inicio,
        fin,
        ultimoLatido: fin,
        disparador: 'programado',
        estado: 'parcial',
        resumenLigas: [
          {
            liga: 'PL',
            estado: 'aprobada',
            duracionSegundos: 20,
            descubiertos: 100,
            deduplicados: 100,
            asociados: 95,
            descartados: 5,
            tasaAsociacion: 95,
            incidentes: 0,
            motivo: null,
          },
        ],
      });

      const salud = EvaluadorSaludIngestion.evaluarSaludProgramacion({
        ultimaEjecucion: parcial,
        ultimaProgramada: parcial,
        ultimaExitosa: null,
        ejecucionesRecientesFinalizadas: [parcial],
        ahora,
      });

      expect(salud.estado).toBe('degradado');
      expect(salud.mensaje).toContain(
        'cobertura global por debajo del umbral configurado',
      );
    });
  });

  describe('EjecucionScraping — invariante de id vacío con operador ??', () => {
    it('lanza ReglaDeNegocioException cuando props.id es cadena vacía ""', () => {
      expect(() =>
        EjecucionScraping.reconstituir({
          id: '',
          inicio: new Date(),
          estado: 'en_progreso',
        }),
      ).toThrow(ReglaDeNegocioException);
    });
  });

  describe('ScrapingService — serialización segura de errores de liga y recuperación en lote', () => {
    const crearServicio = (
      playwrightMock: Partial<WhoScoredPlaywrightService>,
      ejecucionRepoMock: Partial<IEjecucionScrapingRepository>,
    ) => {
      const estadisticaRepo: Partial<IEstadisticaJugadorRepository> = {
        guardar: jest.fn(),
        guardarMuchos: jest.fn().mockResolvedValue(undefined),
        buscarPorJugadorYTemporada: jest.fn(),
        buscarPorJugador: jest.fn(),
      };
      const jugadorRepo: Partial<IJugadorRepository> = {
        buscarPorId: jest.fn(),
        buscarConFiltros: jest.fn().mockResolvedValue({ items: [], total: 0 }),
      };

      const service = new ScrapingService(
        playwrightMock as WhoScoredPlaywrightService,
        new NormalizadorJugadorService(),
        estadisticaRepo as IEstadisticaJugadorRepository,
        ejecucionRepoMock as IEjecucionScrapingRepository,
        jugadorRepo as IJugadorRepository,
      );

      (service as any).config = {
        delayMinMs: 0,
        delayMaxMs: 0,
        seasonLabel: '2025/2026',
        minJugadoresPorLiga: 10,
        minJugadoresGlobal: 10,
        staleTimeoutMs: 60_000,
        leagueConfigs: [
          { liga: 'PL', regionId: 252, tournamentId: 2, seasonId: 1, stageId: 1 },
          { liga: 'SA', regionId: 108, tournamentId: 5, seasonId: 2, stageId: 2 },
        ],
      };

      return service;
    };

    it('formatea errores estructurados de liga sin emitir [object Object] y preserva el aislamiento por liga', async () => {
      const errorEstructurado = { codigo: 'ANTIBOT_403', detalle: { liga: 'PL' } };
      const playwrightMock: Partial<WhoScoredPlaywrightService> = {
        extraerEstadisticasLiga: jest
          .fn()
          .mockRejectedValueOnce(errorEstructurado)
          .mockResolvedValueOnce(new Map()),
      };
      const guardadas: EjecucionScraping[] = [];
      const ejecucionRepoMock: Partial<IEjecucionScrapingRepository> = {
        guardar: jest.fn().mockImplementation(async (ej: EjecucionScraping) => {
          guardadas.push(ej);
          return ej;
        }),
        buscarEnProgreso: jest.fn().mockResolvedValue(null),
      };

      const service = crearServicio(playwrightMock, ejecucionRepoMock);

      await expect(service.ejecutarPipeline('manual')).rejects.toEqual(
        errorEstructurado,
      );

      const ultima = guardadas[guardadas.length - 1];
      const resumenPL = ultima.resumenLigas.find((l) => l.liga === 'PL');
      expect(resumenPL?.estado).toBe('fallida');
      expect(resumenPL?.motivo).toBe(JSON.stringify(errorEstructurado));
      expect(resumenPL?.motivo).not.toContain('[object Object]');
    });

    it('recupera en lote múltiples ejecuciones expiradas sin tocar ejecuciones con latido vigente', async () => {
      const ahora = Date.now();
      const vencida1 = EjecucionScraping.reconstituir({
        id: 'stale-1',
        inicio: new Date(ahora - 300_000),
        ultimoLatido: new Date(ahora - 200_000),
        estado: 'en_progreso',
      });
      const vencida2 = EjecucionScraping.reconstituir({
        id: 'stale-2',
        inicio: new Date(ahora - 300_000),
        ultimoLatido: new Date(ahora - 180_000),
        estado: 'en_progreso',
      });
      const vigente = EjecucionScraping.reconstituir({
        id: 'active-1',
        inicio: new Date(ahora - 10_000),
        ultimoLatido: new Date(ahora - 5_000),
        estado: 'en_progreso',
      });

      const guardarMock = jest.fn().mockImplementation(async (ej) => ej);
      const ejecucionRepoMock: Partial<IEjecucionScrapingRepository> = {
        guardar: guardarMock,
        buscarTodasEnProgreso: jest
          .fn()
          .mockResolvedValue([vencida1, vigente, vencida2]),
      };

      const service = crearServicio(
        { extraerEstadisticasLiga: jest.fn() },
        ejecucionRepoMock,
      );

      await service.recuperarEjecucionesAtascadas();

      expect(guardarMock).toHaveBeenCalledTimes(2);
      expect(vencida1.estado).toBe('recuperada_atasco');
      expect(vencida2.estado).toBe('recuperada_atasco');
      expect(vigente.estado).toBe('en_progreso');
    });
  });

  describe('Entrypoints CLI standalone — run-scraper y run-sync-players', () => {
    it('run-scraper retorna 1 en estado fallido y emite anotación ::error:: en GITHUB_ACTIONS', async () => {
      process.env.GITHUB_ACTIONS = 'true';
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      const ejecucionFallida = {
        id: 'scrape-fail-1',
        disparador: 'programado',
        estado: 'fallido',
        jugadoresProcesados: 0,
        errores: 2,
        resumenLigas: [
          { liga: 'PL', estado: 'fallida', motivo: 'Timeout', duracionSegundos: 5, descubiertos: 0, deduplicados: 0, asociados: 0, descartados: 0, tasaAsociacion: 0, incidentes: 1 },
        ],
      };

      const mockScrapingService = {
        ejecutarPipeline: jest.fn().mockResolvedValue(ejecucionFallida),
      };
      const mockApp = {
        get: jest.fn().mockImplementation((token) =>
          token === ScrapingService ? mockScrapingService : null,
        ),
        close: jest.fn().mockResolvedValue(undefined),
      };
      (NestFactory.createApplicationContext as jest.Mock).mockResolvedValueOnce(mockApp);

      const exitCode = await bootstrapScraper(false);

      expect(exitCode).toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('::error::Pipeline de scraping finalizado en estado FALLIDO'),
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining(', detalle=PL: Timeout'),
      );
    });

    it('run-scraper respeta SCRAPING_FAIL_ON_PARTIAL y emite ::warning:: en estado parcial', async () => {
      process.env.GITHUB_ACTIONS = 'true';
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

      const ejecucionParcial = {
        id: 'scrape-partial-1',
        disparador: 'programado',
        estado: 'parcial',
        jugadoresProcesados: 1200,
        errores: 1,
        resumenLigas: [
          { liga: 'FL1', estado: 'rechazada', motivo: 'Bloqueo', duracionSegundos: 4, descubiertos: 0, deduplicados: 0, asociados: 0, descartados: 0, tasaAsociacion: 0, incidentes: 1 },
        ],
      };

      const mockScrapingService = {
        ejecutarPipeline: jest.fn().mockResolvedValue(ejecucionParcial),
      };
      const mockApp = {
        get: jest.fn().mockImplementation((token) =>
          token === ScrapingService ? mockScrapingService : null,
        ),
        close: jest.fn().mockResolvedValue(undefined),
      };

      (NestFactory.createApplicationContext as jest.Mock).mockResolvedValueOnce(mockApp);
      const codeDefault = await bootstrapScraper(false);
      expect(codeDefault).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(', afectadas=FL1 (Bloqueo)'),
      );

      process.env.SCRAPING_FAIL_ON_PARTIAL = 'true';
      (NestFactory.createApplicationContext as jest.Mock).mockResolvedValueOnce(mockApp);
      const codeStrict = await bootstrapScraper(false);
      expect(codeStrict).toBe(1);
    });

    it('run-sync-players retorna 1 en estado fallido y 0 en estado parcial emitiendo anotaciones GitHub', async () => {
      process.env.GITHUB_ACTIONS = 'true';
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

      const mockSyncService = {
        sincronizarLigasYPlanteles: jest
          .fn()
          .mockResolvedValueOnce({
            mensaje: 'Falló',
            totalLigas: 0,
            totalEquipos: 0,
            totalJugadores: 0,
            estado: 'fallido',
          })
          .mockResolvedValueOnce({
            mensaje: 'Parcial',
            totalLigas: 4,
            totalEquipos: 80,
            totalJugadores: 2000,
            estado: 'parcial',
            ligasFallidas: [{ codigo: 'FL1', mensaje: 'Rate limit' }],
          }),
      };
      const mockApp = {
        get: jest.fn().mockImplementation((token) =>
          token === SincronizacionJugadoresService ? mockSyncService : null,
        ),
        close: jest.fn().mockResolvedValue(undefined),
      };

      (NestFactory.createApplicationContext as jest.Mock).mockResolvedValueOnce(mockApp);
      const codeFail = await bootstrapSyncPlayers(false);
      expect(codeFail).toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('::error::Sincronización de catálogo finalizada en estado FALLIDO.'),
      );

      (NestFactory.createApplicationContext as jest.Mock).mockResolvedValueOnce(mockApp);
      const codePartial = await bootstrapSyncPlayers(false);
      expect(codePartial).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('::warning::Sincronización parcial — fallo en liga FL1: Rate limit'),
      );
    });
  });
});
