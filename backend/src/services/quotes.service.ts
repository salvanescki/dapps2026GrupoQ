import { Injectable, Inject, Logger, NotFoundException, Optional } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AppMetricsService } from '../observability/services/app-metrics.service';
import { AuditAspectRegistry } from '../observability/aspects/audit-aspect.registry';
import { AuditarOperacion } from '../observability/aspects/auditar-operacion.decorator';
import { OrigenEventoNegocio } from '../observability/types/audit-log.types';
import {
  ICotizacionRepository,
  COTIZACION_REPOSITORY,
} from '../domain/cotizacion.repository.interface';
import {
  IJugadorRepository,
  I_JUGADOR_REPOSITORY,
} from '../domain/jugador.repository.interface';
import {
  IEstadisticaJugadorRepository,
  I_ESTADISTICA_JUGADOR_REPOSITORY,
} from '../scraping/domain/estadistica-jugador.repository.interface';
import {
  IConfiguracionMercadoRepository,
  CONFIGURACION_MERCADO_REPOSITORY,
} from '../domain/configuracion-mercado.repository.interface';
import {
  UsuarioRepository,
  USUARIO_REPOSITORY,
} from '../domain/usuario.repository.interface';
import {
  IBalanceTokenRepository,
  BALANCE_TOKEN_REPOSITORY,
} from '../domain/balance-token.repository.interface';
import {
  IOrdenRepository,
  ORDEN_REPOSITORY,
} from '../domain/orden.repository.interface';
import { MarketplaceCacheService } from './marketplace-cache.service';
import { TokensService } from './tokens.service';
import { EstrategiaGlobal } from '../domain/strategies/estrategia-global.strategy';
import { EstrategiaPosicional } from '../domain/strategies/estrategia-posicional.strategy';
import { EstrategiaCotizacion } from '../domain/strategies/estrategia-cotizacion.interface';
import { MetricasJugadorParaCotizacion } from '../domain/strategies/metricas-jugador-cotizacion.value-object';
import { Cotizacion } from '../domain/cotizacion.entity';
import { PosicionJugador } from '../domain/jugador.entity';
import { JugadorRankingDto } from '../controllers/dto/ranking-jugadores.dto';
import { CotizacionRespuestaDto } from '../controllers/dto/cotizacion.dto';
import { ReglaDeNegocioException } from '../domain/exceptions/regla-de-negocio.exception';

import {
  ConfiguracionEstrategiaRespuestaDto,
  EstrategiaDisponibleDto,
} from '../controllers/dto/configuracion-estrategia.dto';
import { ResumenRecalculoDto } from '../controllers/dto/recalculo-cotizaciones.dto';
import { EstrategiaId } from '../domain/configuracion-mercado.entity';

export interface ElementoRankingBase {
  posicionRanking: number;
  jugadorId: string;
  nombre: string;
  posicion: string;
  equipoNombre: string;
  score: number;
  cotizacionActual: number;
  variacionPorcentual: number;
  estrategiaId: string;
  estrategiaVersion: string;
}

@Injectable()
export class QuotesService {
  private readonly logger = new Logger(QuotesService.name);
  private readonly estrategiasMap: Map<string, EstrategiaCotizacion> = new Map();

  private static readonly DESCRIPCIONES_ESTRATEGIAS: Record<EstrategiaId, string> = {
    GLOBAL: 'Ponderación global estándar uniforme para todas las posiciones.',
    POSICIONAL:
      'Ponderaciones específicas por demarcación táctica (Portero, Defensa, Mediocampista, Delantero).',
  };

  constructor(
    private readonly dataSource: DataSource,
    @Inject(COTIZACION_REPOSITORY)
    private readonly cotizacionRepo: ICotizacionRepository,
    @Inject(I_JUGADOR_REPOSITORY)
    private readonly jugadorRepo: IJugadorRepository,
    @Inject(I_ESTADISTICA_JUGADOR_REPOSITORY)
    private readonly estadisticaRepo: IEstadisticaJugadorRepository,
    @Inject(CONFIGURACION_MERCADO_REPOSITORY)
    private readonly configRepo: IConfiguracionMercadoRepository,
    @Inject(USUARIO_REPOSITORY)
    private readonly usuarioRepo: UsuarioRepository,
    private readonly cacheService: MarketplaceCacheService,
    private readonly tokensService: TokensService,
    @Optional() private readonly metricsService?: AppMetricsService,
    @Optional()
    @Inject(BALANCE_TOKEN_REPOSITORY)
    private readonly balanceTokenRepo?: IBalanceTokenRepository,
    @Optional()
    @Inject(ORDEN_REPOSITORY)
    private readonly ordenRepo?: IOrdenRepository,
  ) {
    const global = new EstrategiaGlobal();
    const posicional = new EstrategiaPosicional();
    this.estrategiasMap.set(global.id, global);
    this.estrategiasMap.set(posicional.id, posicional);
  }

  public async obtenerConfiguracionEstrategia(): Promise<ConfiguracionEstrategiaRespuestaDto> {
    const config = await this.configRepo.obtenerConfiguracion();

    const estrategiasDisponibles: EstrategiaDisponibleDto[] = [
      {
        id: 'GLOBAL',
        version: 'GLOBAL_v1',
        descripcion: QuotesService.DESCRIPCIONES_ESTRATEGIAS['GLOBAL'],
      },
      {
        id: 'POSICIONAL',
        version: 'POSICIONAL_v1',
        descripcion: QuotesService.DESCRIPCIONES_ESTRATEGIAS['POSICIONAL'],
      },
    ];

    return {
      estrategiaActivaId: config.estrategiaActivaId,
      estrategiaActivaVersion: config.estrategiaActivaVersion,
      actualizadoEn: config.actualizadoEn.toISOString(),
      estrategiasDisponibles,
    };
  }

  @AuditarOperacion({
    evento: 'CAMBIO_ESTRATEGIA_COTIZACION',
    origen: 'HTTP',
    extraerUsuarioId: ([, adminId]) => adminId ?? null,
    extraerResultadoExito: (
      res: ConfiguracionEstrategiaRespuestaDto,
      [estrategiaId],
      meta,
    ) => ({
      resultado: 'EXITO',
      datos: {
        estrategiaAnterior: (meta.estrategiaAnterior as string) ?? null,
        estrategiaNueva: res?.estrategiaActivaId ?? estrategiaId,
        versionNueva:
          res?.estrategiaActivaVersion ?? (meta.versionNueva as string) ?? null,
      },
    }),
    extraerDatosError: (_err, [estrategiaId], meta) => ({
      estrategiaAnterior: (meta.estrategiaAnterior as string) ?? null,
      estrategiaNueva: String(estrategiaId ?? ''),
      versionNueva: (meta.versionNueva as string) ?? null,
    }),
  })
  public async cambiarEstrategiaActiva(
    estrategiaId: EstrategiaId,
    adminId: string,
  ): Promise<ConfiguracionEstrategiaRespuestaDto> {
    const estrategia = this.estrategiasMap.get(estrategiaId);
    if (!estrategia) {
      throw new ReglaDeNegocioException(
        `Estrategia no válida o no aprobada: ${estrategiaId}. Debe ser GLOBAL o POSICIONAL.`,
      );
    }

    const config = await this.configRepo.obtenerConfiguracion();
    AuditAspectRegistry.getContext()?.registrarMetadatos({
      estrategiaAnterior: config.estrategiaActivaId,
      versionNueva: estrategia.version,
    });
    config.cambiarEstrategia(estrategiaId, estrategia.version, adminId);
    await this.configRepo.guardar(config);

    // Al cambiar la estrategia, se invalida el ranking cacheado
    await this.cacheService.invalidarRanking();

    this.metricsService?.setActiveStrategy(estrategia.version);

    return this.obtenerConfiguracionEstrategia();
  }

  public async recalcularCotizacionesManual(
    adminId?: string,
  ): Promise<ResumenRecalculoDto> {
    const config = await this.configRepo.obtenerConfiguracion();
    const estrategia = this.estrategiasMap.get(config.estrategiaActivaId);
    const versionEstrategia = estrategia ? estrategia.version : `${config.estrategiaActivaId}_v1`;

    const resultado = await this.recalcularCotizacionesActivas({
      origen: 'MANUAL',
      usuarioId: adminId ?? null,
    });

    return {
      mensaje: 'Recálculo de cotizaciones finalizado exitosamente.',
      totalJugadoresProcesados: resultado.procesados + resultado.fallidos,
      exitosos: resultado.procesados,
      fallidos: resultado.fallidos,
      sinEstadisticas: resultado.sinEstadisticas ?? 0,
      estrategiaAplicada: config.estrategiaActivaId,
      versionEstrategia,
      duracionMs: resultado.duracionMs,
    };
  }

  public async obtenerHistorialCotizaciones(
    jugadorId: string,
    limite: number = 50,
  ): Promise<CotizacionRespuestaDto[]> {
    const jugador = await this.jugadorRepo.buscarPorId(jugadorId);
    if (!jugador) {
      throw new NotFoundException(`Jugador con id ${jugadorId} no encontrado.`);
    }

    const historial = await this.cotizacionRepo.obtenerHistorial(
      jugadorId,
      limite,
    );

    return historial.map((c) => ({
      id: c.id,
      jugadorId: c.jugadorId,
      score: c.score,
      valor: c.valor,
      estrategiaId: c.estrategiaId,
      estrategiaVersion: c.estrategiaVersion,
      sinEstadisticas: c.sinEstadisticas,
      metricas: (c.metricas as any) ?? null,
      fechaCotizacion: c.fechaCotizacion,
    }));
  }

  public async obtenerRanking(
    limite: number = 20,
    posicion?: PosicionJugador,
  ): Promise<JugadorRankingDto[]> {
    const limiteBruto = Number.isFinite(limite) ? Math.trunc(limite) : 20;
    const limiteNormalizado = Math.min(Math.max(limiteBruto, 1), 100);
    const cacheClave = posicion || 'TODOS';

    const topBase =
      await this.cacheService.obtenerOCalcularRanking<ElementoRankingBase[]>(
        cacheClave,
        () => this.calcularTop100Base(posicion),
      );

    if (!topBase || topBase.length === 0) {
      return [];
    }

    const topRecortado = topBase.slice(0, limiteNormalizado);
    return this.hidratarTokensDisponibles(topRecortado);
  }

  private async calcularTop100Base(
    posicion?: PosicionJugador,
  ): Promise<ElementoRankingBase[]> {
    const jugadoresActivos = await this.jugadorRepo.listarActivos();
    if (!jugadoresActivos || jugadoresActivos.length === 0) {
      return [];
    }

    const filtrados = posicion
      ? jugadoresActivos.filter((j) => j.posicion === posicion)
      : jugadoresActivos;

    if (filtrados.length === 0) {
      return [];
    }

    const configuracion = await this.configRepo.obtenerConfiguracion();
    const jugadorIds = filtrados.map((j) => j.id);
    const ultimasCotizaciones =
      await this.cotizacionRepo.obtenerUltimasPorJugadores(
        jugadorIds,
        configuracion.estrategiaActivaId,
      );

    const filtradosConCotizacion = filtrados.filter((j) =>
      ultimasCotizaciones.has(j.id),
    );
    if (filtradosConCotizacion.length === 0) {
      return [];
    }

    // Ordenar descendentemente por cotizacion.valor DESC, luego cotizacion.score DESC, luego nombre ASC
    filtradosConCotizacion.sort((a, b) => {
      const cotA = ultimasCotizaciones.get(a.id)!;
      const cotB = ultimasCotizaciones.get(b.id)!;
      if (cotB.valor !== cotA.valor) {
        return cotB.valor - cotA.valor;
      }
      if (cotB.score !== cotA.score) {
        return cotB.score - cotA.score;
      }
      return a.nombre.localeCompare(b.nombre, 'es');
    });

    const top100Jugadores = filtradosConCotizacion.slice(0, 100);
    const top100Ids = top100Jugadores.map((j) => j.id);
    const variacionesMap =
      await this.cotizacionRepo.obtenerVariacionesPorJugadores(top100Ids);

    return top100Jugadores.map((jugador, index) => {
      const cotizacion = ultimasCotizaciones.get(jugador.id)!;
      return {
        posicionRanking: index + 1,
        jugadorId: jugador.id,
        nombre: jugador.nombre,
        posicion: jugador.posicion,
        equipoNombre: jugador.equipo?.nombre || 'Equipo Desconocido',
        score: cotizacion.score,
        cotizacionActual: cotizacion.valor,
        variacionPorcentual: variacionesMap.get(jugador.id) ?? 0.0,
        estrategiaId: cotizacion.estrategiaId,
        estrategiaVersion: cotizacion.estrategiaVersion,
      };
    });
  }

  private async hidratarTokensDisponibles(
    topRecortado: ElementoRankingBase[],
  ): Promise<JugadorRankingDto[]> {
    const jugadorIds = topRecortado.map((item) => item.jugadorId);
    let adminBalancesMap = new Map<string, number>();
    let secundariasMap = new Map<string, number>();

    if (jugadorIds.length > 0) {
      try {
        const [adminBalances, secundarias] = await Promise.all([
          this.obtenerBalancesPrimariosPorJugadores(jugadorIds),
          this.obtenerTotalesSecundariosPorJugadores(jugadorIds),
        ]);
        adminBalancesMap = adminBalances;
        secundariasMap = secundarias;
      } catch (err) {
        this.logger.warn(
          `Degradación controlada al consultar liquidez en tiempo real del ranking: ${(err as Error).message}`,
        );
      }
    }

    return topRecortado.map((item) => {
      const disponiblePrimario = adminBalancesMap.get(item.jugadorId) ?? 0;
      const disponibleSecundario = secundariasMap.get(item.jugadorId) ?? 0;
      return {
        ...item,
        tokensDisponibles: disponiblePrimario + disponibleSecundario,
      };
    });
  }

  private async obtenerBalancesPrimariosPorJugadores(
    jugadorIds: string[],
  ): Promise<Map<string, number>> {
    const admin = await this.usuarioRepo.buscarAdmin();
    if (!admin) {
      return new Map<string, number>();
    }
    if (this.balanceTokenRepo) {
      return this.balanceTokenRepo.obtenerBalancesDisponiblesPorJugadores(
        admin.id,
        jugadorIds,
      );
    }
    const adminBalancesRaw = await this.dataSource.query(
      `SELECT jugador_id, cantidad_disponible FROM balances_tokens WHERE usuario_id = $1 AND jugador_id = ANY($2)`,
      [admin.id, jugadorIds],
    );
    const map = new Map<string, number>();
    for (const row of adminBalancesRaw) {
      map.set(row.jugador_id, Number(row.cantidad_disponible));
    }
    return map;
  }

  private async obtenerTotalesSecundariosPorJugadores(
    jugadorIds: string[],
  ): Promise<Map<string, number>> {
    if (this.ordenRepo) {
      return this.ordenRepo.obtenerTotalesVentaSecundariaPorJugadores(
        jugadorIds,
      );
    }
    const ordenesSecundariasRaw = await this.dataSource.query(
      `SELECT jugador_id, COALESCE(SUM(cantidad_restante), 0) AS total_secundario
       FROM ordenes
       WHERE tipo = 'VENTA' AND estado IN ('PENDIENTE', 'PARCIAL') AND jugador_id = ANY($1)
       GROUP BY jugador_id`,
      [jugadorIds],
    );
    const map = new Map<string, number>();
    for (const row of ordenesSecundariasRaw) {
      map.set(row.jugador_id, Number(row.total_secundario));
    }
    return map;
  }

  @AuditarOperacion({
    evento: 'CALCULO_COTIZACIONES',
    origen: ([contexto]) => contexto?.origen ?? 'SISTEMA',
    extraerUsuarioId: ([contexto]) => contexto?.usuarioId ?? null,
    extraerResultadoExito: (res, _args, meta) => ({
      resultado: 'EXITO',
      datos: {
        estrategiaId: (meta.estrategiaId as string) ?? null,
        estrategiaVersion: (meta.estrategiaVersion as string) ?? null,
        procesados: res?.procesados ?? 0,
        sinEstadisticas: res?.sinEstadisticas ?? 0,
        fallidos: res?.fallidos ?? 0,
      },
    }),
    extraerDatosError: (_err, _args, meta) => ({
      estrategiaId: (meta.estrategiaId as string) ?? null,
      estrategiaVersion: (meta.estrategiaVersion as string) ?? null,
      procesados: 0,
      sinEstadisticas: 0,
      fallidos: 0,
    }),
  })
  public async recalcularCotizacionesActivas(contexto?: {
    origen?: OrigenEventoNegocio;
    usuarioId?: string | null;
  }): Promise<{
    procesados: number;
    fallidos: number;
    sinEstadisticas: number;
    duracionMs: number;
  }> {
    const inicio = Date.now();

    // 1. Emitir faltantes si hay ADMIN
    try {
      await this.tokensService.emitirFaltantes();
    } catch (err) {
      this.logger.warn(`Aviso al emitir faltantes previo a recálculo: ${(err as Error).message}`);
    }

    // 2. Obtener estrategia activa
    const configuracion = await this.configRepo.obtenerConfiguracion();
    const estrategia = this.estrategiasMap.get(configuracion.estrategiaActivaId);
    AuditAspectRegistry.getContext()?.registrarMetadatos({
      estrategiaId: configuracion.estrategiaActivaId,
      estrategiaVersion:
        estrategia?.version ?? configuracion.estrategiaActivaVersion ?? null,
    });
    if (!estrategia) {
      throw new ReglaDeNegocioException(
        `Estrategia activa no soportada: ${configuracion.estrategiaActivaId}`,
      );
    }

    // 3. Listar jugadores activos
    const jugadoresActivos = await this.jugadorRepo.listarActivos();
    if (!jugadoresActivos || jugadoresActivos.length === 0) {
      return { procesados: 0, fallidos: 0, sinEstadisticas: 0, duracionMs: Date.now() - inicio };
    }

    // 4. Precargar estadísticas en lote para evitar consultas N+1
    const jugadorIds = jugadoresActivos.map((j) => j.id);
    let todasEstadisticas: any[] = [];
    if (this.estadisticaRepo.buscarPorJugadores) {
      todasEstadisticas = await this.estadisticaRepo.buscarPorJugadores(jugadorIds);
    }

    const estadisticasPorJugador = new Map<string, any[]>();
    for (const est of todasEstadisticas) {
      const list = estadisticasPorJugador.get(est.jugadorId) || [];
      list.push(est);
      estadisticasPorJugador.set(est.jugadorId, list);
    }

    // 5. Calcular nuevas cotizaciones
    const nuevasCotizaciones: Cotizacion[] = [];
    let fallidos = 0;

    for (const jugador of jugadoresActivos) {
      try {
        const ests = estadisticasPorJugador.get(jugador.id) || [];
        const metricasObj = MetricasJugadorParaCotizacion.desdeEstadisticas(ests);
        const resultadoCalculo = estrategia.calcular(
          metricasObj,
          jugador.posicion,
        );

        const nuevaCotizacion = Cotizacion.crearDesdeCalculo({
          jugadorId: jugador.id,
          score: resultadoCalculo.score,
          valor: resultadoCalculo.valor,
          estrategiaId: estrategia.id,
          estrategiaVersion: estrategia.version,
          sinEstadisticas: resultadoCalculo.sinEstadisticas,
          metricas: resultadoCalculo.metricasNormalizadas,
        });

        nuevasCotizaciones.push(nuevaCotizacion);
      } catch (err) {
        this.logger.error(
          `Error al calcular cotización para jugador ${jugador.id}: ${(err as Error).message}`,
        );
        fallidos++;
      }
    }

    // 6. Persistir en bloques con fallback individual ante fallo parcial
    try {
      await this.cotizacionRepo.guardarMuchos(nuevasCotizaciones);
    } catch (batchErr) {
      this.logger.warn(
        `Fallo al guardar lote de cotizaciones masivo; recurriendo a guardado individual resiliente: ${(batchErr as Error).message}`,
      );
      await nuevasCotizaciones.reduce<Promise<void>>(async (prev, cot) => {
        await prev;
        try {
          await this.cotizacionRepo.guardar(cot);
        } catch (individualErr) {
          this.logger.error(
            `Error al persistir cotización individual para ${cot.jugadorId}: ${(individualErr as Error).message}`,
          );
          fallidos++;
        }
      }, Promise.resolve());
    }

    // 7. Invalidar la caché de ranking
    await this.cacheService.invalidarRanking();

    const duracionMs = Date.now() - inicio;
    const procesados = nuevasCotizaciones.length;
    const sinEstadisticas = nuevasCotizaciones.filter((c) => c.sinEstadisticas).length;
    const procesadosConEstadisticas = procesados - sinEstadisticas;

    this.metricsService?.recordPlayersEvaluated('procesados', procesadosConEstadisticas);
    this.metricsService?.recordPlayersEvaluated('sin_estadisticas', sinEstadisticas);
    this.metricsService?.recordPlayersEvaluated('fallidos', fallidos);
    this.metricsService?.recordRecalculation(estrategia.version, 'exito');
    this.metricsService?.recordRecalculationDuration(estrategia.version, duracionMs / 1000);

    this.logger.log(
      `Recálculo masivo completado en ${duracionMs} ms. Procesados: ${procesados}, Fallidos: ${fallidos}, SinEstadisticas: ${sinEstadisticas}`,
    );

    return { procesados, fallidos, sinEstadisticas, duracionMs };
  }
}

