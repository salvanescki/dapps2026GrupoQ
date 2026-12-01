import { ValidationPipe, Logger } from '@nestjs/common';
import { GenericContainer, StartedTestContainer } from 'testcontainers';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { MarketplaceTestDatabaseHelper } from './marketplace-test-database.helper';
import { QuotesService, ElementoRankingBase } from '../../../src/services/quotes.service';
import { OmsService } from '../../../src/services/oms.service';
import { CotizacionTypeOrmRepository } from '../../../src/data-access/cotizacion.typeorm-repository';
import { CotizacionOrmEntity } from '../../../src/data-access/cotizacion.orm-entity';
import { JugadorTypeOrmRepository } from '../../../src/data-access/jugador.typeorm-repository';
import { JugadorOrmEntity } from '../../../src/data-access/jugador.orm-entity';
import { EstadisticaJugadorTypeOrmRepository } from '../../../src/scraping/data-access/estadistica-jugador.typeorm-repository';
import { EstadisticaJugadorOrmEntity } from '../../../src/scraping/data-access/estadistica-jugador.orm-entity';
import { ConfiguracionMercadoTypeOrmRepository } from '../../../src/data-access/configuracion-mercado.typeorm-repository';
import { ConfiguracionMercadoOrmEntity } from '../../../src/data-access/configuracion-mercado.orm-entity';
import { UsuarioTypeOrmRepository } from '../../../src/data-access/usuario.typeorm-repository';
import { UsuarioOrmEntity } from '../../../src/data-access/usuario.orm-entity';
import { BalanceTokenTypeOrmRepository } from '../../../src/data-access/balance-token.typeorm-repository';
import { BalanceTokenOrmEntity } from '../../../src/data-access/balance-token.orm-entity';
import { OrdenTypeOrmRepository } from '../../../src/data-access/orden.typeorm-repository';
import { OrdenOrmEntity } from '../../../src/data-access/orden.orm-entity';
import { TransaccionTypeOrmRepository } from '../../../src/data-access/transaccion.typeorm-repository';
import { TransaccionOrmEntity } from '../../../src/data-access/transaccion.orm-entity';
import { MarketplaceCacheService } from '../../../src/services/marketplace-cache.service';
import { TokensService } from '../../../src/services/tokens.service';
import { RankingQueryDto } from '../../../src/controllers/dto/ranking-jugadores.dto';

describe('Quotes Ranking Cache & Optimization (Integration with Testcontainers PostgreSQL + Redis)', () => {
  let dataSource: DataSource;
  let redisContainer: StartedTestContainer;
  let redisClient: Redis;
  let cacheService: MarketplaceCacheService;
  let quotesService: QuotesService;
  let omsService: OmsService;
  let cotizacionRepo: CotizacionTypeOrmRepository;
  let configRepo: ConfiguracionMercadoTypeOrmRepository;
  let balanceTokenRepo: BalanceTokenTypeOrmRepository;
  let ordenRepo: OrdenTypeOrmRepository;

  const ligaId = 'b9000000-0000-0000-0000-000000000001';
  const equipoId = 'c9000000-0000-0000-0000-000000000001';
  const adminId = 'a9000000-0000-0000-0000-000000000001';

  const makeUuid = (prefix: string, num: number) =>
    `${prefix}000000-0000-4000-8000-${String(num).padStart(12, '0')}`;

  async function sembrarBaseCatalogo(cantidadJugadores: number): Promise<string[]> {
    await dataSource.query(
      `INSERT INTO usuarios (id, nombre, correo, contrasena_hash, rol, saldo) VALUES ($1, 'Admin Test', 'admin-rc@test.com', 'hash', 'ADMIN', 10000)`,
      [adminId],
    );
    await dataSource.query(
      `INSERT INTO ligas (id, nombre, codigo, pais) VALUES ($1, 'Premier League', 'PL', 'Inglaterra')`,
      [ligaId],
    );
    await dataSource.query(
      `INSERT INTO equipos (id, external_id, nombre, liga_id) VALUES ($1, 9001, 'Arsenal FC', $2)`,
      [equipoId, ligaId],
    );

    const posiciones = ['Portero', 'Defensa', 'Mediocampista', 'Delantero'] as const;
    const jugadorIds: string[] = [];

    for (let i = 1; i <= cantidadJugadores; i++) {
      const jId = makeUuid('d9', i);
      jugadorIds.push(jId);
      const pos = i <= 60 ? 'Delantero' : posiciones[i % posiciones.length];
      await dataSource.query(
        `INSERT INTO jugadores (id, external_id, nombre, posicion, equipo_id, liga_id, activo)
         VALUES ($1, $2, $3, $4, $5, $6, true)`,
        [jId, 10000 + i, `Jugador ${String(i).padStart(3, '0')}`, pos, equipoId, ligaId],
      );
      await dataSource.query(
        `INSERT INTO balances_tokens (id, usuario_id, jugador_id, cantidad_disponible, cantidad_bloqueada)
         VALUES ($1, $2, $3, $4, 0)`,
        [makeUuid('f9', i), adminId, jId, 100 + i],
      );
      const valorBase = Number((1.0 + i * 0.05).toFixed(2));
      const valorPrevio = Number((valorBase - 0.1).toFixed(2));
      await dataSource.query(
        `INSERT INTO cotizaciones (id, jugador_id, score, valor, estrategia_id, estrategia_version, sin_estadisticas, fecha_cotizacion) VALUES
         ($1, $2, $3, $4, 'GLOBAL', 'GLOBAL_v1', false, now() - interval '2 days'),
         ($5, $2, $6, $7, 'GLOBAL', 'GLOBAL_v1', false, now())`,
        [
          makeUuid('e1', i),
          jId,
          Number((0.1 + (i % 80) * 0.01).toFixed(4)),
          Math.max(1.0, valorPrevio),
          makeUuid('e2', i),
          Number((0.2 + (i % 75) * 0.01).toFixed(4)),
          valorBase,
        ],
      );
    }

    return jugadorIds;
  }

  beforeAll(async () => {
    const started = await MarketplaceTestDatabaseHelper.start();
    dataSource = started.dataSource;

    redisContainer = await new GenericContainer('redis:7-alpine')
      .withExposedPorts(6379)
      .start();

    redisClient = new Redis({
      host: redisContainer.getHost(),
      port: redisContainer.getMappedPort(6379),
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    });
    await redisClient.connect();

    cotizacionRepo = new CotizacionTypeOrmRepository(
      dataSource.getRepository(CotizacionOrmEntity),
    );
    const jugadorRepo = new JugadorTypeOrmRepository(
      dataSource.getRepository(JugadorOrmEntity),
    );
    const estadisticaRepo = new EstadisticaJugadorTypeOrmRepository(
      dataSource.getRepository(EstadisticaJugadorOrmEntity),
    );
    configRepo = new ConfiguracionMercadoTypeOrmRepository(
      dataSource.getRepository(ConfiguracionMercadoOrmEntity),
    );
    const usuarioRepo = new UsuarioTypeOrmRepository(
      dataSource.getRepository(UsuarioOrmEntity),
    );
    balanceTokenRepo = new BalanceTokenTypeOrmRepository(
      dataSource.getRepository(BalanceTokenOrmEntity),
    );
    ordenRepo = new OrdenTypeOrmRepository(
      dataSource.getRepository(OrdenOrmEntity),
    );
    const transaccionRepo = new TransaccionTypeOrmRepository(
      dataSource.getRepository(TransaccionOrmEntity),
    );

    cacheService = new MarketplaceCacheService(redisClient);
    const tokensService = new TokensService(
      dataSource,
      usuarioRepo,
      jugadorRepo,
      configRepo,
    );

    quotesService = new QuotesService(
      dataSource,
      cotizacionRepo,
      jugadorRepo,
      estadisticaRepo,
      configRepo,
      usuarioRepo,
      cacheService,
      tokensService,
      undefined,
      balanceTokenRepo,
      ordenRepo,
    );

    omsService = new OmsService(
      dataSource,
      ordenRepo,
      transaccionRepo,
      balanceTokenRepo,
      cotizacionRepo,
      jugadorRepo,
      usuarioRepo,
      cacheService,
    );
  }, 120000);

  afterAll(async () => {
    await cacheService?.onModuleDestroy();
    await redisContainer?.stop();
    await MarketplaceTestDatabaseHelper.stop();
  });

  beforeEach(async () => {
    await MarketplaceTestDatabaseHelper.cleanDatabase();
    await redisClient.flushdb();
    jest.restoreAllMocks();
  });

  describe('US1: Caché Unificada por Posición y Recorte Dinámico', () => {
    it('debe almacenar una única clave por posición con top 100 y resolver diferentes límites (5, 10, 20, 50) reutilizando caché sin recalcular', async () => {
      await sembrarBaseCatalogo(110);

      const spyCotizaciones = jest.spyOn(cotizacionRepo, 'obtenerUltimasPorJugadores');

      const top20 = await quotesService.obtenerRanking(20);
      expect(top20).toHaveLength(20);
      expect(spyCotizaciones).toHaveBeenCalledTimes(1);

      const clavesEnRedis = await redisClient.keys('marketplace:ranking:*');
      expect(clavesEnRedis).toEqual(['marketplace:ranking:TODOS']);

      const rawCached = await redisClient.get('marketplace:ranking:TODOS');
      expect(rawCached).not.toBeNull();
      const parsedCached = JSON.parse(rawCached!) as ElementoRankingBase[];
      expect(parsedCached).toHaveLength(100);
      expect((parsedCached[0] as any).tokensDisponibles).toBeUndefined();

      const top5 = await quotesService.obtenerRanking(5);
      const top10 = await quotesService.obtenerRanking(10);
      const top50 = await quotesService.obtenerRanking(50);

      expect(top5).toHaveLength(5);
      expect(top10).toHaveLength(10);
      expect(top50).toHaveLength(50);
      expect(top5.map((j) => j.jugadorId)).toEqual(top20.slice(0, 5).map((j) => j.jugadorId));
      expect(top50.slice(0, 20).map((j) => j.jugadorId)).toEqual(top20.map((j) => j.jugadorId));

      // No se debe haber vuelto a recalcular ni haber creado más claves
      expect(spyCotizaciones).toHaveBeenCalledTimes(1);
      expect(await redisClient.keys('marketplace:ranking:*')).toEqual(['marketplace:ranking:TODOS']);

      // Consulta por posición específica genera exactamente su propia clave única
      const delanteros10 = await quotesService.obtenerRanking(10, 'Delantero');
      const delanteros30 = await quotesService.obtenerRanking(30, 'Delantero');
      expect(delanteros10).toHaveLength(10);
      expect(delanteros30).toHaveLength(30);
      expect(spyCotizaciones).toHaveBeenCalledTimes(2);
      const clavesFinales = (await redisClient.keys('marketplace:ranking:*')).sort();
      expect(clavesFinales).toEqual(['marketplace:ranking:Delantero', 'marketplace:ranking:TODOS']);
    });

    it('debe acotar limite <= 0 a 1 y > 100 a 100 en invocaciones programáticas, mientras RankingQueryDto rechaza fuera de [1, 100] con 400 Bad Request', async () => {
      await sembrarBaseCatalogo(105);

      const resCero = await quotesService.obtenerRanking(0);
      expect(resCero).toHaveLength(1);

      const resExceso = await quotesService.obtenerRanking(150);
      expect(resExceso).toHaveLength(100);

      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      await expect(
        pipe.transform({ limite: '0' }, { type: 'query', metatype: RankingQueryDto }),
      ).rejects.toMatchObject({ status: 400 });

      await expect(
        pipe.transform({ limite: '101' }, { type: 'query', metatype: RankingQueryDto }),
      ).rejects.toMatchObject({ status: 400 });

      await expect(
        pipe.transform({ posicion: 'Invalida' }, { type: 'query', metatype: RankingQueryDto }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it('debe retornar el conjunto exacto sin nulos cuando una posición tiene menos jugadores que el límite solicitado', async () => {
      await sembrarBaseCatalogo(70); // Portero aparece solo en posiciones > 60 (cada 4)

      const porteros = await quotesService.obtenerRanking(20, 'Portero');
      expect(porteros.length).toBeGreaterThan(0);
      expect(porteros.length).toBeLessThan(20);
      for (const p of porteros) {
        expect(p.posicion).toBe('Portero');
        expect(p.tokensDisponibles).toBeGreaterThanOrEqual(0);
      }

      // Posición sin jugadores activos debe retornar [] sin cachear
      await dataSource.query(`UPDATE jugadores SET activo = false WHERE posicion = 'Portero'`);
      await redisClient.flushdb();
      const sinPorteros = await quotesService.obtenerRanking(20, 'Portero');
      expect(sinPorteros).toEqual([]);
      expect(await redisClient.keys('marketplace:ranking:*')).toEqual([]);

      // Limite no finito normaliza al default 20
      const limiteNaN = await quotesService.obtenerRanking(Number.NaN as any);
      expect(limiteNaN).toHaveLength(20);
    });

    it('debe aplicar desempate determinista por cotizacion DESC, score DESC y nombre ASC locale es', async () => {
      await dataSource.query(
        `INSERT INTO ligas (id, nombre, codigo, pais) VALUES ($1, 'La Liga', 'PD', 'España')`,
        [ligaId],
      );
      await dataSource.query(
        `INSERT INTO equipos (id, external_id, nombre, liga_id) VALUES ($1, 9002, 'Real Madrid', $2)`,
        [equipoId, ligaId],
      );

      const j1 = makeUuid('d8', 1);
      const j2 = makeUuid('d8', 2);
      const j3 = makeUuid('d8', 3);

      await dataSource.query(
        `INSERT INTO jugadores (id, external_id, nombre, posicion, equipo_id, liga_id, activo) VALUES
         ($1, 2001, 'Zinedine', 'Mediocampista', $4, $5, true),
         ($2, 2002, 'Alvaro', 'Mediocampista', $4, $5, true),
         ($3, 2003, 'Bernardo', 'Mediocampista', $4, $5, true)`,
        [j1, j2, j3, equipoId, ligaId],
      );

      await dataSource.query(
        `INSERT INTO cotizaciones (id, jugador_id, score, valor, estrategia_id, estrategia_version, sin_estadisticas, fecha_cotizacion) VALUES
         ($1, $4, 0.5000, 1.50, 'GLOBAL', 'GLOBAL_v1', false, now()),
         ($2, $5, 0.5000, 1.50, 'GLOBAL', 'GLOBAL_v1', false, now()),
         ($3, $6, 0.7000, 1.50, 'GLOBAL', 'GLOBAL_v1', false, now())`,
        [makeUuid('e8', 1), makeUuid('e8', 2), makeUuid('e8', 3), j1, j2, j3],
      );

      const ranking = await quotesService.obtenerRanking(10);
      expect(ranking.map((r) => r.nombre)).toEqual(['Bernardo', 'Alvaro', 'Zinedine']);
      expect(ranking.map((r) => r.posicionRanking)).toEqual([1, 2, 3]);
    });

    it('debe retornar [] sin almacenar listas vacías en Redis cuando no existen cotizaciones para la estrategia vigente', async () => {
      await sembrarBaseCatalogo(5); // Sembrado con estrategia GLOBAL

      // Cambiar directamente estrategia activa en BD a POSICIONAL (sin cotizaciones POSICIONAL)
      await dataSource.query(
        `UPDATE configuraciones_mercado SET estrategia_activa_id = 'POSICIONAL', estrategia_activa_version = 'POSICIONAL_v1' WHERE id = 1`,
      );

      const ranking = await quotesService.obtenerRanking(20);
      expect(ranking).toEqual([]);

      const keys = await redisClient.keys('marketplace:ranking:*');
      expect(keys).toEqual([]);
    });
  });

  describe('US2: Precisión en Tiempo Real de Tokens Disponibles sin Invalidar Ranking', () => {
    it('debe reflejar tokensDisponibles tras compra primaria, venta secundaria, compra secundaria y agotamiento a 0 sin invalidar caché', async () => {
      const jugadorIds = await sembrarBaseCatalogo(3);
      const topJugadorId = jugadorIds[2]; // mayor valor (1.15), balance inicial ADMIN = 103
      const comprador1Id = makeUuid('a1', 1);
      const comprador2Id = makeUuid('a1', 2);

      await dataSource.query(
        `INSERT INTO usuarios (id, nombre, correo, contrasena_hash, rol, saldo) VALUES
         ($1, 'Trader Uno', 'trader1-rc@test.com', 'hash', 'USUARIO', 10000),
         ($2, 'Trader Dos', 'trader2-rc@test.com', 'hash', 'USUARIO', 10000)`,
        [comprador1Id, comprador2Id],
      );

      // Poblar caché
      const inicial = await quotesService.obtenerRanking(10);
      expect(inicial[0].jugadorId).toBe(topJugadorId);
      expect(inicial[0].tokensDisponibles).toBe(103);

      const spyInvalidar = jest.spyOn(cacheService, 'invalidarRanking');

      // 1. Compra primaria de 50 tokens
      await omsService.comprarTokens(comprador1Id, {
        jugadorId: topJugadorId,
        cantidad: 50,
      });
      expect(spyInvalidar).not.toHaveBeenCalled();
      expect(await redisClient.get('marketplace:ranking:TODOS')).not.toBeNull();

      const trasCompraPrimaria = await quotesService.obtenerRanking(10);
      expect(trasCompraPrimaria[0].tokensDisponibles).toBe(53);
      expect(trasCompraPrimaria[0].cotizacionActual).toBe(inicial[0].cotizacionActual);

      // 2. Publicar orden de venta secundaria de 20 tokens (aumenta liquidez total a 53 + 20 = 73)
      const ordenVenta = await omsService.crearOrdenVenta(comprador1Id, {
        jugadorId: topJugadorId,
        cantidad: 20,
        precioUnitario: 2.0,
      });
      expect(spyInvalidar).not.toHaveBeenCalled();

      const trasVentaSecundaria = await quotesService.obtenerRanking(10);
      expect(trasVentaSecundaria[0].tokensDisponibles).toBe(73);

      // 3. Compra secundaria de 15 tokens (baja liquidez a 53 + 5 = 58)
      await omsService.comprarTokens(comprador2Id, {
        jugadorId: topJugadorId,
        ordenVentaId: ordenVenta.ordenId,
        cantidad: 15,
      });
      expect(spyInvalidar).not.toHaveBeenCalled();

      const trasCompraSecundaria = await quotesService.obtenerRanking(10);
      expect(trasCompraSecundaria[0].tokensDisponibles).toBe(58);

      // 4. Agotar todo el inventario restante (53 primarios + 5 secundarios) hasta 0
      await omsService.comprarTokens(comprador1Id, {
        jugadorId: topJugadorId,
        cantidad: 53,
      });
      await omsService.comprarTokens(comprador2Id, {
        jugadorId: topJugadorId,
        ordenVentaId: ordenVenta.ordenId,
        cantidad: 5,
      });

      const agotado = await quotesService.obtenerRanking(10);
      expect(agotado[0].jugadorId).toBe(topJugadorId);
      expect(agotado[0].tokensDisponibles).toBe(0);
      expect(spyInvalidar).not.toHaveBeenCalled();
      expect(await redisClient.get('marketplace:ranking:TODOS')).not.toBeNull();
    });

    it('debe degradar tokensDisponibles a 0 y emitir WARN sin nulos ante fallo transitorio en consulta de liquidez', async () => {
      await sembrarBaseCatalogo(3);

      // Poblar caché primero
      const inicial = await quotesService.obtenerRanking(10);
      expect(inicial[0].tokensDisponibles).toBeGreaterThan(0);

      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      jest
        .spyOn(balanceTokenRepo, 'obtenerBalancesDisponiblesPorJugadores')
        .mockRejectedValueOnce(new Error('Fallo transitorio de liquidez'));

      const degradado = await quotesService.obtenerRanking(10);
      expect(degradado).toHaveLength(3);
      for (const item of degradado) {
        expect(item.tokensDisponibles).toBe(0);
      }
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Degradación controlada al consultar liquidez'),
      );
    });

    it('debe retornar Map vacío sin SQL cuando los repositorios de liquidez reciben jugadorIds vacío', async () => {
      expect((await balanceTokenRepo.obtenerBalancesDisponiblesPorJugadores(adminId, [])).size).toBe(0);
      expect((await ordenRepo.obtenerTotalesVentaSecundariaPorJugadores([])).size).toBe(0);

      // Verificar también el fallback de QuotesService cuando no se inyectan repositorios opcionales con órdenes secundarias activas
      const jugadorIds = await sembrarBaseCatalogo(2);
      const vendedorId = makeUuid('a2', 1);
      await dataSource.query(
        `INSERT INTO usuarios (id, nombre, correo, contrasena_hash, rol, saldo) VALUES ($1, 'Vendedor Fallback', 'vf@test.com', 'hash', 'USUARIO', 5000)`,
        [vendedorId],
      );
      await omsService.comprarTokens(vendedorId, { jugadorId: jugadorIds[1], cantidad: 10 });
      await omsService.crearOrdenVenta(vendedorId, { jugadorId: jugadorIds[1], cantidad: 4, precioUnitario: 2.0 });

      const legacyQuotesService = new QuotesService(
        dataSource,
        cotizacionRepo,
        new JugadorTypeOrmRepository(dataSource.getRepository(JugadorOrmEntity)),
        new EstadisticaJugadorTypeOrmRepository(dataSource.getRepository(EstadisticaJugadorOrmEntity)),
        configRepo,
        new UsuarioTypeOrmRepository(dataSource.getRepository(UsuarioOrmEntity)),
        cacheService,
        new TokensService(
          dataSource,
          new UsuarioTypeOrmRepository(dataSource.getRepository(UsuarioOrmEntity)),
          new JugadorTypeOrmRepository(dataSource.getRepository(JugadorOrmEntity)),
          configRepo,
        ),
      );
      const resLegacy = await legacyQuotesService.obtenerRanking(10);
      expect(resLegacy[0].tokensDisponibles).toBe(102 - 10 + 4);
    });
  });

  describe('US3: Variaciones en Lote (Anti N+1) y Single-Flight contra Cache Stampede', () => {
    it('debe mantener paridad exacta entre obtenerVariacionesPorJugadores y obtenerVariacion ejecutando exactamente 1 consulta SQL', async () => {
      const jugadorIds = await sembrarBaseCatalogo(5);
      // Agregar un jugador con una sola cotización y otro con variación negativa
      const jUnico = makeUuid('d7', 1);
      const jNegativo = makeUuid('d7', 2);
      await dataSource.query(
        `INSERT INTO jugadores (id, external_id, nombre, posicion, equipo_id, liga_id, activo) VALUES
         ($1, 30001, 'Unica Cotizacion', 'Portero', $3, $4, true),
         ($2, 30002, 'Variacion Negativa', 'Defensa', $3, $4, true)`,
        [jUnico, jNegativo, equipoId, ligaId],
      );
      await dataSource.query(
        `INSERT INTO cotizaciones (id, jugador_id, score, valor, estrategia_id, estrategia_version, sin_estadisticas, fecha_cotizacion) VALUES
         ($1, $3, 0.4000, 1.40, 'GLOBAL', 'GLOBAL_v1', false, now()),
         ($2, $4, 0.5000, 1.50, 'GLOBAL', 'GLOBAL_v1', false, now() - interval '2 days'),
         ($5, $4, 0.2500, 1.25, 'GLOBAL', 'GLOBAL_v1', false, now())`,
        [makeUuid('e7', 1), makeUuid('e7', 2), jUnico, jNegativo, makeUuid('e7', 3)],
      );

      // Lista vacía no ejecuta SQL
      const manager = (cotizacionRepo as any).ormRepository.manager;
      const querySpy = jest.spyOn(manager, 'query');
      const vacio = await cotizacionRepo.obtenerVariacionesPorJugadores([]);
      expect(vacio.size).toBe(0);
      expect(querySpy).not.toHaveBeenCalled();

      const todosIds = [...jugadorIds, jUnico, jNegativo];
      const mapaLote = await cotizacionRepo.obtenerVariacionesPorJugadores(todosIds);
      expect(querySpy).toHaveBeenCalledTimes(1);

      for (const jId of todosIds) {
        const individual = await cotizacionRepo.obtenerVariacion(jId);
        expect(mapaLote.get(jId)).toBe(individual?.variacionPorcentual);
      }
      expect(mapaLote.get(jUnico)).toBe(0.0);
      expect(mapaLote.get(jNegativo)).toBe(-16.67);
    });

    it('debe coalescer ráfaga de 30 consultas concurrentes en frío ejecutando un único recálculo (Single-Flight) sobre Redis real', async () => {
      await sembrarBaseCatalogo(25);

      const spyCotizaciones = jest.spyOn(cotizacionRepo, 'obtenerUltimasPorJugadores');
      const spyVariacionesLote = jest.spyOn(cotizacionRepo, 'obtenerVariacionesPorJugadores');

      const respuestas = await Promise.all(
        Array.from({ length: 30 }, () => quotesService.obtenerRanking(20)),
      );

      expect(spyCotizaciones).toHaveBeenCalledTimes(1);
      expect(spyVariacionesLote).toHaveBeenCalledTimes(1);

      for (const resp of respuestas) {
        expect(resp).toHaveLength(20);
        expect(resp).toEqual(respuestas[0]);
      }

      // Lock liberado al finalizar
      expect(await redisClient.get('marketplace:ranking-lock:TODOS')).toBeNull();
      expect(await redisClient.get('marketplace:ranking:TODOS')).not.toBeNull();
    });
  });

  describe('US4: Ciclo de Vida e Invalidación Estricta', () => {
    it('debe mantener 0 invalidaciones en órdenes de compra/venta/cancelación e invalidar exclusivamente al cambiar estrategia o recalcular cotizaciones', async () => {
      const jugadorIds = await sembrarBaseCatalogo(4);
      const topJugadorId = jugadorIds[3];
      const trader1Id = makeUuid('a4', 1);
      const trader2Id = makeUuid('a4', 2);

      await dataSource.query(
        `INSERT INTO usuarios (id, nombre, correo, contrasena_hash, rol, saldo) VALUES
         ($1, 'Trader Lifecycle 1', 'tl1@test.com', 'hash', 'USUARIO', 10000),
         ($2, 'Trader Lifecycle 2', 'tl2@test.com', 'hash', 'USUARIO', 10000)`,
        [trader1Id, trader2Id],
      );

      // Poblar caché bajo estrategia GLOBAL
      const inicial = await quotesService.obtenerRanking(10);
      expect(inicial).toHaveLength(4);
      expect(inicial[0].estrategiaId).toBe('GLOBAL');

      const spyInvalidar = jest.spyOn(cacheService, 'invalidarRanking');

      // Compra primaria
      await omsService.comprarTokens(trader1Id, { jugadorId: topJugadorId, cantidad: 10 });
      // Publicación venta secundaria
      const venta = await omsService.crearOrdenVenta(trader1Id, {
        jugadorId: topJugadorId,
        cantidad: 6,
        precioUnitario: 2.0,
      });
      // Compra secundaria parcial
      await omsService.comprarTokens(trader2Id, {
        jugadorId: topJugadorId,
        ordenVentaId: venta.ordenId,
        cantidad: 2,
      });
      // Cancelación del remanente de venta
      await omsService.cancelarOrdenVenta(trader1Id, venta.ordenId);

      expect(spyInvalidar).not.toHaveBeenCalled();
      expect(await redisClient.get('marketplace:ranking:TODOS')).not.toBeNull();

      // Cambio de estrategia GLOBAL -> POSICIONAL invalida caché y retorna [] sin cachear hasta recalcular
      await quotesService.cambiarEstrategiaActiva('POSICIONAL', adminId);
      expect(spyInvalidar).toHaveBeenCalledTimes(1);
      expect(await redisClient.get('marketplace:ranking:TODOS')).toBeNull();

      const sinCotizacionesPosicional = await quotesService.obtenerRanking(10);
      expect(sinCotizacionesPosicional).toEqual([]);
      expect(await redisClient.get('marketplace:ranking:TODOS')).toBeNull();

      // Recálculo oficial genera cotizaciones POSICIONAL e invalida caché
      await quotesService.recalcularCotizacionesActivas({ origen: 'MANUAL', usuarioId: adminId });
      expect(spyInvalidar).toHaveBeenCalledTimes(2);

      const rankingPosicional = await quotesService.obtenerRanking(10);
      expect(rankingPosicional).toHaveLength(4);
      expect(rankingPosicional[0].estrategiaId).toBe('POSICIONAL');
      expect(rankingPosicional[0].estrategiaVersion).toBe('POSICIONAL_v1');
      expect(await redisClient.get('marketplace:ranking:TODOS')).not.toBeNull();
    });
  });

  describe('US5: Continuidad Operativa con Degradación Controlada y Recuperación', () => {
    it('debe servir datos idénticos desde PostgreSQL cuando Redis falla o no está disponible y reanudar L1 al restablecerse', async () => {
      await sembrarBaseCatalogo(6);

      // Baseline con Redis operativo
      const esperado = await quotesService.obtenerRanking(5);
      expect(esperado).toHaveLength(5);

      // Limpiar Redis y simular caída temporal de conexión en el cliente Redis
      await redisClient.flushdb();
      const getSpy = jest
        .spyOn(redisClient, 'get')
        .mockRejectedValue(new Error('ECONNREFUSED Redis down'));
      const setSpy = jest
        .spyOn(redisClient, 'set')
        .mockRejectedValue(new Error('ECONNREFUSED Redis down'));

      const t0 = Date.now();
      const degradado = await quotesService.obtenerRanking(5);
      expect(Date.now() - t0).toBeLessThan(200);
      expect(degradado).toEqual(esperado);
      for (const item of degradado) {
        expect(item.tokensDisponibles).not.toBeNull();
        expect(item.variacionPorcentual).not.toBeNull();
      }
      expect(await redisClient.keys('marketplace:ranking:*')).toEqual([]);

      // Restablecer Redis y verificar reanudación transparente de L1 Cache
      getSpy.mockRestore();
      setSpy.mockRestore();

      const recuperado = await quotesService.obtenerRanking(5);
      expect(recuperado).toEqual(esperado);
      expect(await redisClient.get('marketplace:ranking:TODOS')).not.toBeNull();
    });
  });
});
