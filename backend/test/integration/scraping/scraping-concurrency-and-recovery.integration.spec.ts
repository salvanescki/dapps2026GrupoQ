import { ConflictException } from '@nestjs/common';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { CreateInitialCatalogAndUserTables1700000000000 } from '../../../src/migrations/1700000000000-create-initial-catalog-and-user-tables';
import { CreateScrapingTables1715000000000 } from '../../../src/migrations/1715000000000-create-scraping-tables';
import { AddWhoscoredExternalIdentitiesAndContextualUniqueness1729860000000 } from '../../../src/migrations/1729860000000-add-whoscored-external-identities-and-contextual-uniqueness';
import { EnhanceScrapingExecutionsObservability1731000000000 } from '../../../src/migrations/1731000000000-enhance-scraping-executions-observability';
import { UsuarioOrmEntity } from '../../../src/data-access/usuario.orm-entity';
import { LigaOrmEntity } from '../../../src/data-access/liga.orm-entity';
import { EquipoOrmEntity } from '../../../src/data-access/equipo.orm-entity';
import { JugadorOrmEntity } from '../../../src/data-access/jugador.orm-entity';
import { EstadisticaJugadorOrmEntity } from '../../../src/scraping/data-access/estadistica-jugador.orm-entity';
import { EjecucionScrapingOrmEntity } from '../../../src/scraping/data-access/ejecucion-scraping.orm-entity';
import { EjecucionScrapingTypeOrmRepository } from '../../../src/scraping/data-access/ejecucion-scraping.typeorm-repository';
import { EstadisticaJugadorTypeOrmRepository } from '../../../src/scraping/data-access/estadistica-jugador.typeorm-repository';
import { JugadorTypeOrmRepository } from '../../../src/data-access/jugador.typeorm-repository';
import { LigaTypeOrmRepository } from '../../../src/data-access/liga.typeorm-repository';
import { EquipoTypeOrmRepository } from '../../../src/data-access/equipo.typeorm-repository';
import { Liga } from '../../../src/domain/liga.entity';
import { Equipo } from '../../../src/domain/equipo.entity';
import { Jugador } from '../../../src/domain/jugador.entity';
import { EjecucionScraping } from '../../../src/scraping/domain/ejecucion-scraping.entity';
import { NormalizadorJugadorService } from '../../../src/scraping/services/normalizador-jugador.service';
import {
  SCRAPING_ADVISORY_LOCK_ID,
  ScrapingService,
} from '../../../src/scraping/services/scraping.service';
import {
  RawWhoScoredPlayerStats,
  WhoScoredPlaywrightService,
} from '../../../src/scraping/services/whoscored-playwright.service';

describe('Scraping Concurrency, Migration, Safe Recovery & Idempotency (Integration Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let dataSource: DataSource;
  let ejecucionRepo: EjecucionScrapingTypeOrmRepository;
  let estadisticaRepo: EstadisticaJugadorTypeOrmRepository;
  let jugadorRepo: JugadorTypeOrmRepository;
  let ligaRepo: LigaTypeOrmRepository;
  let equipoRepo: EquipoTypeOrmRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('test_scraping_concurrency_db')
      .withUsername('test_user')
      .withPassword('test_password')
      .start();

    dataSource = new DataSource({
      type: 'postgres',
      host: container.getHost(),
      port: container.getPort(),
      username: container.getUsername(),
      password: container.getPassword(),
      database: container.getDatabase(),
      entities: [
        UsuarioOrmEntity,
        LigaOrmEntity,
        EquipoOrmEntity,
        JugadorOrmEntity,
        EstadisticaJugadorOrmEntity,
        EjecucionScrapingOrmEntity,
      ],
      migrations: [
        CreateInitialCatalogAndUserTables1700000000000,
        CreateScrapingTables1715000000000,
        AddWhoscoredExternalIdentitiesAndContextualUniqueness1729860000000,
      ],
      synchronize: false,
    });

    await dataSource.initialize();
    await dataSource.runMigrations();

    // Insertar filas legadas ANTES de aplicar migración 1731000000000 (incluyendo 2 filas 'en_progreso' huérfanas)
    const idLegadaExitosa = randomUUID();
    const idEnProgresoVieja = randomUUID();
    const idEnProgresoReciente = randomUUID();

    await dataSource.query(
      `INSERT INTO ejecuciones_scraping (id, inicio, fin, jugadores_procesados, errores, estado, detalle)
       VALUES
         ($1, '2026-11-01T02:00:00Z', '2026-11-01T02:20:00Z', 1800, 0, 'exitoso', '[]'::jsonb),
         ($2, '2026-11-10T02:00:00Z', NULL, 0, 0, 'en_progreso', '[]'::jsonb),
         ($3, '2026-11-20T02:00:00Z', NULL, 0, 0, 'en_progreso', '[]'::jsonb)`,
      [idLegadaExitosa, idEnProgresoVieja, idEnProgresoReciente],
    );

    // Ejecutar migración 1731000000000 sobre las filas legadas
    const qr = dataSource.createQueryRunner();
    const migracion = new EnhanceScrapingExecutionsObservability1731000000000();
    await migracion.up(qr);

    // Verificar backfill y normalización segura
    const filas = await dataSource.query(
      `SELECT id, estado, disparador, ultimo_latido, resumen_ligas
       FROM ejecuciones_scraping ORDER BY inicio ASC`,
    );
    expect(filas).toHaveLength(3);
    expect(filas[0].estado).toBe('exitoso');
    expect(filas[0].disparador).toBe('manual');
    expect(filas[0].ultimo_latido).toBeTruthy();
    expect(filas[1].estado).toBe('recuperada_atasco');
    expect(filas[2].estado).toBe('en_progreso');

    // Verificar reversibilidad (down -> up)
    await migracion.down(qr);
    await migracion.up(qr);
    await qr.release();

    ejecucionRepo = new EjecucionScrapingTypeOrmRepository(
      dataSource.getRepository(EjecucionScrapingOrmEntity),
    );
    estadisticaRepo = new EstadisticaJugadorTypeOrmRepository(
      dataSource.getRepository(EstadisticaJugadorOrmEntity),
    );
    jugadorRepo = new JugadorTypeOrmRepository(
      dataSource.getRepository(JugadorOrmEntity),
    );
    ligaRepo = new LigaTypeOrmRepository(
      dataSource.getRepository(LigaOrmEntity),
    );
    equipoRepo = new EquipoTypeOrmRepository(
      dataSource.getRepository(EquipoOrmEntity),
    );
  }, 90000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
    if (container) {
      await container.stop();
    }
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE TABLE estadisticas_jugadores, ejecuciones_scraping, jugadores, equipos, ligas CASCADE;',
    );
  });

  function crearScrapingService(
    playwrightMock: Partial<WhoScoredPlaywrightService>,
  ): ScrapingService {
    const svc = new ScrapingService(
      playwrightMock as WhoScoredPlaywrightService,
      new NormalizadorJugadorService(),
      estadisticaRepo,
      ejecucionRepo,
      jugadorRepo,
      dataSource,
    );
    (svc as any).config = {
      delayMinMs: 0,
      delayMaxMs: 0,
      seasonLabel: '2025/2026',
      minJugadoresPorLiga: 1,
      minJugadoresGlobal: 1,
      minTasaAsociacion: 85,
      staleTimeoutMs: 45 * 60 * 1000,
      discoveryMaxRetries: 1,
      leagueConfigs: [
        {
          liga: 'PL',
          regionId: 252,
          tournamentId: 2,
          seasonId: 1,
          stageId: 1,
          nombreTorneo: 'Premier League',
        },
      ],
    };
    return svc;
  }

  async function sembrarJugadorPL(): Promise<Jugador> {
    const liga = await ligaRepo.guardar(
      Liga.crear({
        codigo: 'PL',
        nombre: 'Premier League',
        pais: 'Inglaterra',
      }),
    );
    const equipo = await equipoRepo.guardar(
      Equipo.crear({
        externalId: 57,
        nombre: 'Arsenal FC',
        nombreCorto: 'Arsenal',
        tla: 'ARS',
        ligaId: liga.id,
      }),
    );
    return jugadorRepo.guardar(
      Jugador.crear({
        externalId: 3189,
        nombre: 'Bukayo Saka',
        posicion: 'Delantero',
        posicionOriginal: 'Right Winger',
        nacionalidad: 'England',
        dorsal: 7,
        equipoId: equipo.id,
        ligaId: liga.id,
        whoScoredPlayerId: '367185',
        activo: true,
      }),
    );
  }

  it('garantiza exclusión mutua atómica ante disparos concurrentes con ConflictException y 0 corridas superpuestas', async () => {
    await sembrarJugadorPL();

    let liberarPrimera!: () => void;
    const primeraEnCurso = new Promise<void>((resolve) => {
      liberarPrimera = resolve;
    });
    let primeraArranco!: () => void;
    const esperarArranque = new Promise<void>((resolve) => {
      primeraArranco = resolve;
    });

    const statsMap = new Map<string, RawWhoScoredPlayerStats>([
      [
        '367185',
        {
          whoScoredId: '367185',
          nombre: 'Bukayo Saka',
          equipoNombre: 'Arsenal',
          partidosJugados: 15,
          minutosJugados: 1300,
          goles: 7,
          asistencias: 8,
          rating: 7.7,
        },
      ],
    ]);

    const serviceA = crearScrapingService({
      extraerEstadisticasLiga: jest.fn().mockImplementation(async () => {
        primeraArranco();
        await primeraEnCurso;
        return statsMap;
      }),
    });
    const serviceB = crearScrapingService({
      extraerEstadisticasLiga: jest.fn().mockResolvedValue(statsMap),
    });

    const promesaA = serviceA.ejecutarPipeline('programado');
    await esperarArranque;

    // Disparo concurrente B debe ser rechazado con ConflictException
    await expect(serviceB.ejecutarPipeline('manual')).rejects.toThrow(
      ConflictException,
    );

    const enProgresoDurante = await ejecucionRepo.buscarTodasEnProgreso();
    expect(enProgresoDurante).toHaveLength(1);

    liberarPrimera();
    const resultadoA = await promesaA;
    expect(resultadoA.estado).toBe('exitoso');
  });

  it('onModuleInit preserva intacta una corrida activa con lock o latido vigente y recupera huérfanas expiradas como recuperada_atasco', async () => {
    // 1) Corrida activa con advisory lock tomado por otro proceso -> NO se marca atascada aunque tenga inicio antiguo
    const activaConLock = EjecucionScraping.reconstituir({
      id: randomUUID(),
      inicio: new Date(Date.now() - 90 * 60 * 1000),
      ultimoLatido: new Date(Date.now() - 60 * 60 * 1000),
      disparador: 'programado',
      estado: 'en_progreso',
    });
    await ejecucionRepo.guardar(activaConLock);

    const lockHolder = dataSource.createQueryRunner();
    await lockHolder.connect();
    await lockHolder.query('SELECT pg_try_advisory_lock($1)', [
      SCRAPING_ADVISORY_LOCK_ID,
    ]);

    const svc = crearScrapingService({
      extraerEstadisticasLiga: jest.fn().mockResolvedValue(new Map()),
    });

    await svc.onModuleInit();
    const trasInitConLock = await ejecucionRepo.buscarPorId(activaConLock.id);
    expect(trasInitConLock?.estado).toBe('en_progreso');

    // 2) Al liberarse el lock (simulando caída abrupta del proceso externo) y estando expirado el latido -> recuperada_atasco
    await lockHolder.query('SELECT pg_advisory_unlock($1)', [
      SCRAPING_ADVISORY_LOCK_ID,
    ]);
    await lockHolder.release();

    await svc.onModuleInit();
    const trasInitSinLock = await ejecucionRepo.buscarPorId(activaConLock.id);
    expect(trasInitSinLock?.estado).toBe('recuperada_atasco');
    expect(trasInitSinLock?.fin).not.toBeNull();
  });

  it('mantiene idempotencia total en estadisticas_jugadores ante doble ejecución consecutiva con datos idénticos', async () => {
    const jugador = await sembrarJugadorPL();
    const statsMap = new Map<string, RawWhoScoredPlayerStats>([
      [
        '367185',
        {
          whoScoredId: '367185',
          nombre: 'Bukayo Saka',
          equipoNombre: 'Arsenal',
          partidosJugados: 15,
          minutosJugados: 1300,
          goles: 7,
          asistencias: 8,
          rating: 7.7,
        },
      ],
    ]);

    const svc = crearScrapingService({
      extraerEstadisticasLiga: jest.fn().mockResolvedValue(statsMap),
    });

    const ej1 = await svc.ejecutarPipeline('programado');
    const ej2 = await svc.ejecutarPipeline('manual');

    expect(ej1.estado).toBe('exitoso');
    expect(ej2.estado).toBe('exitoso');

    const rows = await dataSource.query(
      'SELECT COUNT(*)::int AS total FROM estadisticas_jugadores WHERE jugador_id = $1',
      [jugador.id],
    );
    expect(rows[0].total).toBe(1);
  });
});
