import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  ConflictException,
  Optional,
  OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryRunner } from 'typeorm';
import {
  WhoScoredPlaywrightService,
  RawWhoScoredPlayerStats,
  IncidenciaScraping,
} from './whoscored-playwright.service';
import { NormalizadorJugadorService } from './normalizador-jugador.service';
import {
  IEstadisticaJugadorRepository,
  I_ESTADISTICA_JUGADOR_REPOSITORY,
} from '../domain/estadistica-jugador.repository.interface';
import {
  IEjecucionScrapingRepository,
  I_EJECUCION_SCRAPING_REPOSITORY,
} from '../domain/ejecucion-scraping.repository.interface';
import {
  IJugadorRepository,
  I_JUGADOR_REPOSITORY,
} from '../../domain/jugador.repository.interface';
import { Jugador, CriterioFiltroJugador } from '../../domain/jugador.entity';
import { EstadisticaJugador } from '../domain/estadistica-jugador.entity';
import {
  DisparadorEjecucion,
  EjecucionScraping,
  ResumenLigaEjecucion,
} from '../domain/ejecucion-scraping.entity';
import {
  getScrapingConfig,
  ScrapingConfig,
  LigaScrapingConfig,
} from '../../config/scraping.config';
import { AppMetricsService } from '../../observability/services/app-metrics.service';
import { AuditAspectRegistry } from '../../observability/aspects/audit-aspect.registry';
import { AuditarOperacion } from '../../observability/aspects/auditar-operacion.decorator';
import { OrigenEventoNegocio } from '../../observability/types/audit-log.types';
import { sanitizarTexto } from '../../observability/utils/audit-sanitizer.util';
import { formatearValorError } from '../../common/utils/formatear-error.util';

interface ResumenAuditoriaScraping {
  ejecucionId: string | null;
  ligasProcesadas: string[];
  tasasAsociacion: number[];
  conteoIncidencias: number;
  jugadoresProcesados: number;
  errores: number;
}

interface ContextoPipelineScraping {
  ejecucion: EjecucionScraping;
  resumenAuditoria: ResumenAuditoriaScraping;
  totalConMinutosGlobal: number;
  ligasAprobadas: number;
  primerErrorCritico: unknown;
}

function mapearOrigenScraping(trigger?: string): OrigenEventoNegocio {
  if (trigger === 'manual') return 'MANUAL';
  if (trigger === 'programado') return 'PROGRAMADO';
  if (trigger === 'standalone' || trigger === 'independiente') return 'STANDALONE';
  return 'SISTEMA';
}

function normalizarDisparadorEjecucion(trigger?: string): DisparadorEjecucion {
  if (trigger === 'programado') return 'programado';
  if (trigger === 'independiente' || trigger === 'standalone') {
    return 'independiente';
  }
  return 'manual';
}

function calcularPromedioTasas(tasas: number[]): number | null {
  if (!tasas || tasas.length === 0) return null;
  const suma = tasas.reduce((acc, v) => acc + v, 0);
  return Number((suma / tasas.length).toFixed(2));
}

function obtenerFechaReferenciaEjecucion(
  ejecucion: EjecucionScraping,
): Date | null {
  if (ejecucion.ultimoLatido instanceof Date) {
    return ejecucion.ultimoLatido;
  }
  if (ejecucion.inicio instanceof Date) {
    return ejecucion.inicio;
  }
  return null;
}

function resolverMotivoRechazoAuditoriaLiga(
  meta: Record<string, unknown>,
): string | null {
  if (meta.rechazadaPorCobertura) {
    return (
      (meta.motivoRechazo as string) ||
      'Liga rechazada por cobertura insuficiente'
    );
  }
  if (meta.rechazadaPorAsociacion) {
    return (
      (meta.motivoRechazo as string) ||
      'Liga rechazada por baja tasa de asociación'
    );
  }
  return null;
}

export interface ResultadoAsociacionLocal {
  asociados: Array<{ jugador: Jugador; stats: RawWhoScoredPlayerStats }>;
  descartados: Array<{ raw: RawWhoScoredPlayerStats; motivo: string }>;
  enriquecidos: Jugador[];
  tasaAsociacion: number;
  valida: boolean;
  motivo?: string;
}

export interface EstadisticasJugadorResponse {
  jugador: {
    id: string;
    nombre: string;
    posicion: string;
    dorsal: number | null;
  };
  temporada: string;
  liga: string;
  rol: 'portero' | 'jugador_campo';
  estadisticas: Record<string, any>;
  fechaActualizacion: Date;
}

export const SCRAPING_ADVISORY_LOCK_ID = 20261103;
const DEFAULT_STALE_TIMEOUT_MS = 45 * 60 * 1000;

@Injectable()
export class ScrapingService implements OnModuleInit {
  private readonly logger = new Logger(ScrapingService.name);
  private readonly config: ScrapingConfig;

  constructor(
    private readonly playwrightService: WhoScoredPlaywrightService,
    private readonly normalizador: NormalizadorJugadorService,
    @Inject(I_ESTADISTICA_JUGADOR_REPOSITORY)
    private readonly estadisticaRepo: IEstadisticaJugadorRepository,
    @Inject(I_EJECUCION_SCRAPING_REPOSITORY)
    private readonly ejecucionRepo: IEjecucionScrapingRepository,
    @Inject(I_JUGADOR_REPOSITORY)
    private readonly jugadorRepo: IJugadorRepository,
    @Optional()
    @InjectDataSource()
    private readonly dataSource?: DataSource,
    @Optional()
    private readonly metricsService?: AppMetricsService,
  ) {
    this.config = getScrapingConfig();
  }

  async onModuleInit(): Promise<void> {
    await this.recuperarEjecucionesAtascadas();
  }

  private obtenerStaleTimeoutMs(): number {
    if (
      typeof this.config.staleTimeoutMs === 'number' &&
      Number.isFinite(this.config.staleTimeoutMs) &&
      this.config.staleTimeoutMs > 0
    ) {
      return this.config.staleTimeoutMs;
    }
    const envVal = Number(process.env.WHOSCORED_STALE_EXECUTION_TIMEOUT_MS);
    return Number.isFinite(envVal) && envVal > 0
      ? envVal
      : DEFAULT_STALE_TIMEOUT_MS;
  }

  private estaEjecucionExpirada(
    ejecucion: EjecucionScraping,
    staleTimeoutMs: number,
  ): boolean {
    if (typeof ejecucion.estaExpirada === 'function') {
      return ejecucion.estaExpirada(staleTimeoutMs);
    }
    const refFecha = obtenerFechaReferenciaEjecucion(ejecucion);
    if (!refFecha) {
      return true;
    }
    return Date.now() - refFecha.getTime() > staleTimeoutMs;
  }

  private cerrarEjecucionAtascada(
    ejecucion: EjecucionScraping,
    mensaje: string,
  ): void {
    const errorGlobal = {
      liga: 'GLOBAL',
      mensaje,
      timestamp: new Date(),
    };
    if (typeof ejecucion.finalizarRecuperadaAtasco === 'function') {
      ejecucion.finalizarRecuperadaAtasco(errorGlobal);
    } else {
      ejecucion.finalizarFallido(errorGlobal);
    }
  }

  private async obtenerTodasEnProgreso(): Promise<EjecucionScraping[]> {
    if (typeof this.ejecucionRepo.buscarTodasEnProgreso === 'function') {
      return this.ejecucionRepo.buscarTodasEnProgreso();
    }
    const unica = await this.ejecucionRepo.buscarEnProgreso();
    return unica ? [unica] : [];
  }

  private async hayLockExclusivoActivo(): Promise<boolean> {
    if (!this.dataSource?.isInitialized) {
      return false;
    }
    const qr = this.dataSource.createQueryRunner();
    try {
      await qr.connect();
      const rows = await qr.query(
        'SELECT pg_try_advisory_lock($1) AS acquired',
        [SCRAPING_ADVISORY_LOCK_ID],
      );
      const acquired = Boolean(rows?.[0]?.acquired);
      if (acquired) {
        await qr.query('SELECT pg_advisory_unlock($1)', [
          SCRAPING_ADVISORY_LOCK_ID,
        ]);
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `No se pudo verificar el advisory lock ${SCRAPING_ADVISORY_LOCK_ID}: ${sanitizarTexto((err as Error).message)}`,
      );
      return false;
    } finally {
      await qr.release().catch(() => null);
    }
  }

  private async adquirirLockExclusivo(): Promise<QueryRunner | null> {
    if (!this.dataSource?.isInitialized) {
      return null;
    }
    const qr = this.dataSource.createQueryRunner();
    await qr.connect();
    try {
      const rows = await qr.query(
        'SELECT pg_try_advisory_lock($1) AS acquired',
        [SCRAPING_ADVISORY_LOCK_ID],
      );
      const acquired = Boolean(rows?.[0]?.acquired);
      if (!acquired) {
        await qr.release().catch(() => null);
        throw new ConflictException(
          'Ya existe una ejecución de scraping en progreso.',
        );
      }
      return qr;
    } catch (error) {
      if (!(error instanceof ConflictException)) {
        await qr.release().catch(() => null);
      }
      throw error;
    }
  }

  private async liberarLockExclusivo(qr: QueryRunner | null): Promise<void> {
    if (!qr) {
      return;
    }
    try {
      await qr.query('SELECT pg_advisory_unlock($1)', [
        SCRAPING_ADVISORY_LOCK_ID,
      ]);
    } catch {
      // Ignorar errores al liberar lock en cierre
    } finally {
      await qr.release().catch(() => null);
    }
  }

  private async persistirEjecucionRecuperada(
    enProgreso: EjecucionScraping,
  ): Promise<void> {
    this.logger.warn(
      `Se detectó ejecución previa huérfana/atascada (${enProgreso.id}) expirada sin lock activo. Marcándola como recuperada_atasco...`,
    );
    this.cerrarEjecucionAtascada(
      enProgreso,
      'Ejecución interrumpida por inactividad prolongada o proceso huérfano sin lock activo',
    );
    await this.ejecucionRepo.guardar(enProgreso);
    AuditAspectRegistry.getContext()?.registrarMetadatos({
      recuperada: true,
      ejecucionId: enProgreso.id,
      jugadoresProcesados: enProgreso.jugadoresProcesados,
      errores: enProgreso.errores,
    });
    this.metricsService?.recordScrapingExecution('recuperada_atasco');
    this.logger.log(
      `Ejecución huérfana ${enProgreso.id} recuperada con estado '${enProgreso.estado}'.`,
    );
  }

  @AuditarOperacion({
    evento: 'SCRAPING_ESTADISTICAS',
    origen: 'SISTEMA',
    debeEmitir: (_res, _args, meta) => Boolean(meta.recuperada),
    extraerResultadoExito: (_res, _args, meta) => ({
      resultado: 'EXITO',
      datos: {
        subtipo: 'RECUPERACION_HUERFANA',
        ejecucionId: (meta.ejecucionId as string) ?? null,
        disparador: 'SISTEMA',
        ligasProcesadas: [],
        tasaAsociacion: null,
        conteoIncidencias: 1,
        jugadoresProcesados: (meta.jugadoresProcesados as number) ?? 0,
        errores: (meta.errores as number) ?? 1,
        estadoFinal: 'FALLIDO',
      },
    }),
  })
  public async recuperarEjecucionesAtascadas(): Promise<void> {
    try {
      if (await this.hayLockExclusivoActivo()) {
        this.logger.log(
          `Advisory lock ${SCRAPING_ADVISORY_LOCK_ID} activo en PostgreSQL; se preserva la ejecución de scraping en curso.`,
        );
        return;
      }

      const staleTimeoutMs = this.obtenerStaleTimeoutMs();
      const modoLegadoSinHeartbeat =
        !this.dataSource?.isInitialized &&
        typeof this.ejecucionRepo.buscarTodasEnProgreso !== 'function' &&
        this.config.minJugadoresPorLiga === 0;
      const enProgresoList = await this.obtenerTodasEnProgreso();

      const expiradas: EjecucionScraping[] = [];
      for (const enProgreso of enProgresoList) {
        if (
          !modoLegadoSinHeartbeat &&
          !this.estaEjecucionExpirada(enProgreso, staleTimeoutMs)
        ) {
          this.logger.log(
            `Ejecución en progreso ${enProgreso.id} posee latido vigente; no se marca como atascada.`,
          );
          continue;
        }
        expiradas.push(enProgreso);
      }

      await Promise.all(
        expiradas.map((enProgreso) =>
          this.persistirEjecucionRecuperada(enProgreso),
        ),
      );
    } catch (err) {
      this.logger.error(
        `Error al recuperar ejecuciones atascadas: ${sanitizarTexto((err as Error).message)}`,
      );
    }
  }

  public async publicarLigaTransaccional(
    estadisticas: EstadisticaJugador[],
    jugadoresEnriquecidos: Jugador[] = [],
  ): Promise<void> {
    if (this.dataSource?.isInitialized) {
      await this.dataSource.transaction(async (manager: EntityManager) => {
        if (
          jugadoresEnriquecidos.length > 0 &&
          typeof this.jugadorRepo?.guardarMuchos === 'function'
        ) {
          await this.jugadorRepo.guardarMuchos(jugadoresEnriquecidos, manager);
        }
        if (estadisticas.length > 0) {
          await this.estadisticaRepo.guardarMuchos(estadisticas, manager);
        }
      });
    } else {
      if (
        jugadoresEnriquecidos.length > 0 &&
        typeof this.jugadorRepo?.guardarMuchos === 'function'
      ) {
        await this.jugadorRepo.guardarMuchos(jugadoresEnriquecidos);
      }
      if (estadisticas.length > 0) {
        await this.estadisticaRepo.guardarMuchos(estadisticas);
      }
    }
  }

  public deduplicarYConsolidarJugadores(records: RawWhoScoredPlayerStats[]): {
    deduplicados: RawWhoScoredPlayerStats[];
    incidencias: IncidenciaScraping[];
  } {
    const agrupados = new Map<string, RawWhoScoredPlayerStats[]>();
    for (const r of records) {
      const key = r.whoScoredId;
      if (!agrupados.has(key)) {
        agrupados.set(key, []);
      }
      agrupados.get(key)!.push(r);
    }

    const deduplicados: RawWhoScoredPlayerStats[] = [];
    const incidencias: IncidenciaScraping[] = [];

    for (const [whoScoredId, lista] of agrupados.entries()) {
      if (lista.length === 1) {
        deduplicados.push(lista[0]);
      } else {
        const ordenados = [...lista].sort(
          (a, b) => (b.minutosJugados ?? 0) - (a.minutosJugados ?? 0),
        );
        const top1Min = ordenados[0].minutosJugados ?? 0;
        const top2Min = ordenados[1].minutosJugados ?? 0;

        if (top1Min === top2Min) {
          this.logger.warn(
            `Transferencia ambigua detectada para jugador WhoScored ${whoScoredId} (${ordenados[0].nombre}) con minutos idénticos (${top1Min}). Exclusión preventiva.`,
          );
          incidencias.push({
            tipo: 'TRANSFERENCIA_AMBIGUA_EXCLUIDA',
            equipoId: whoScoredId,
            equipoNombre: ordenados[0].nombre,
            detalle: `Jugador con múltiples registros WhoScored y minutos idénticos (${top1Min}) sin contexto cronológico confiable. Excluido preventivamente.`,
          });
        } else {
          deduplicados.push(ordenados[0]);
        }
      }
    }

    return { deduplicados, incidencias };
  }

  public validarCoberturaLiga(
    jugadores: RawWhoScoredPlayerStats[],
    minRequerido = 350,
  ): { valida: boolean; totalConMinutos: number; motivo?: string } {
    const totalConMinutos = jugadores.filter(
      (j) => (j.minutosJugados ?? 0) > 0,
    ).length;

    if (totalConMinutos < minRequerido) {
      return {
        valida: false,
        totalConMinutos,
        motivo: 'rechazada_cobertura_insuficiente',
      };
    }

    return {
      valida: true,
      totalConMinutos,
    };
  }

  public validarCoberturaGlobal(
    totalConMinutosGlobal: number,
    minRequerido = 2000,
  ): { valida: boolean; totalConMinutos: number; motivo?: string } {
    if (totalConMinutosGlobal < minRequerido) {
      return {
        valida: false,
        totalConMinutos: totalConMinutosGlobal,
        motivo: 'rechazada_cobertura_global_insuficiente',
      };
    }
    return {
      valida: true,
      totalConMinutos: totalConMinutosGlobal,
    };
  }

  private coincideClubEnAsociacion(
    rawEquipoNombre: string | undefined,
    normRawTeam: string,
    jugador: Jugador,
  ): boolean {
    if (!normRawTeam || !jugador.equipo?.nombre) {
      return true;
    }

    const normLocalTeam = this.normalizador.normalizarTexto(jugador.equipo.nombre);
    const normLocalShort = jugador.equipo.nombreCorto
      ? this.normalizador.normalizarTexto(jugador.equipo.nombreCorto)
      : '';

    const coincidePorDiccionario =
      this.normalizador.coincidenClubes(rawEquipoNombre, jugador.equipo.nombre) ||
      Boolean(
        jugador.equipo.nombreCorto &&
          this.normalizador.coincidenClubes(
            rawEquipoNombre,
            jugador.equipo.nombreCorto,
          ),
      );

    if (coincidePorDiccionario) {
      return true;
    }

    const coincideNombreLargo =
      normLocalTeam.includes(normRawTeam) || normRawTeam.includes(normLocalTeam);
    const coincideNombreCorto = Boolean(
      normLocalShort &&
        (normLocalShort.includes(normRawTeam) ||
          normRawTeam.includes(normLocalShort)),
    );

    return coincideNombreLargo || coincideNombreCorto;
  }

  private asociarJugadorIndividual(
    raw: RawWhoScoredPlayerStats,
    jugadoresLocales: Jugador[],
    asociados: Array<{ jugador: Jugador; stats: RawWhoScoredPlayerStats }>,
    descartados: Array<{ raw: RawWhoScoredPlayerStats; motivo: string }>,
    enriquecidos: Jugador[],
  ): void {
    const matchNivel1 = jugadoresLocales.filter(
      (j) => j.whoScoredPlayerId && j.whoScoredPlayerId === raw.whoScoredId,
    );

    if (matchNivel1.length === 1) {
      asociados.push({ jugador: matchNivel1[0], stats: raw });
      return;
    }

    if (matchNivel1.length > 1) {
      descartados.push({
        raw,
        motivo: `Ambigüedad: múltiples jugadores locales comparten whoScoredPlayerId=${raw.whoScoredId}`,
      });
      return;
    }

    const normRawName = this.normalizador.normalizarTexto(raw.nombre);
    const normRawTeam = this.normalizador.normalizarTexto(raw.equipoNombre);

    const candidatos = jugadoresLocales.filter(
      (j) =>
        this.normalizador.normalizarTexto(j.nombre) === normRawName &&
        this.coincideClubEnAsociacion(raw.equipoNombre, normRawTeam, j),
    );

    if (candidatos.length === 1) {
      const candidato = candidatos[0];
      if (!candidato.whoScoredPlayerId) {
        candidato.asociarWhoScored(raw.whoScoredId);
        enriquecidos.push(candidato);
      }
      asociados.push({ jugador: candidato, stats: raw });
      return;
    }

    const motivo =
      candidatos.length > 1
        ? `ambigüedad detectada: ${candidatos.length} jugadores con el mismo nombre normalizado en el club local. Descarte preventivo.`
        : 'No encontrado en catálogo local';
    descartados.push({ raw, motivo });
  }

  public asociarJugadoresLocales(
    rawStats: RawWhoScoredPlayerStats[],
    jugadoresLocales: Jugador[],
    minTasa = 85,
  ): ResultadoAsociacionLocal {
    const asociados: Array<{ jugador: Jugador; stats: RawWhoScoredPlayerStats }> = [];
    const descartados: Array<{ raw: RawWhoScoredPlayerStats; motivo: string }> = [];
    const enriquecidos: Jugador[] = [];

    for (const raw of rawStats) {
      this.asociarJugadorIndividual(
        raw,
        jugadoresLocales,
        asociados,
        descartados,
        enriquecidos,
      );
    }

    const total = rawStats.length;
    const tasaAsociacion = total === 0 ? 100 : (asociados.length / total) * 100;
    const valida = tasaAsociacion >= minTasa;

    return {
      asociados,
      descartados,
      enriquecidos,
      tasaAsociacion,
      valida,
      motivo: valida ? undefined : 'rechazada_baja_asociacion',
    };
  }

  private async cargarJugadoresLocales(ligaCodigo: string): Promise<Jugador[]> {
    const limite = 50;
    const jugadores: Jugador[] = [];

    const cargarPagina = async (pagina: number): Promise<void> => {
      const { items, total } = await this.jugadorRepo.buscarConFiltros(
        new CriterioFiltroJugador({ ligaCodigo, pagina, limite }),
      );
      jugadores.push(...items);
      if (items.length < limite || jugadores.length >= total) {
        return;
      }
      await cargarPagina(pagina + 1);
    };

    await cargarPagina(1);
    return jugadores;
  }

  private async recuperarEjecucionExpiradaEnInicio(
    enProgreso: EjecucionScraping,
  ): Promise<void> {
    const refFecha = enProgreso.ultimoLatido ?? enProgreso.inicio;
    const duracionMs = Date.now() - refFecha.getTime();
    this.logger.warn(
      `Ejecución previa ${enProgreso.id} atascada en progreso por ${Math.round(duracionMs / 60000)} min. Recuperándola con estado recuperada_atasco...`,
    );
    this.cerrarEjecucionAtascada(
      enProgreso,
      'Ejecución interrumpida o expirada por timeout (stale execution recovery)',
    );
    await this.ejecucionRepo.guardar(enProgreso);
    AuditAspectRegistry.getContext()?.registrarMetadatos({
      recuperada: true,
      ejecucionId: enProgreso.id,
      jugadoresProcesados: enProgreso.jugadoresProcesados,
      errores: enProgreso.errores,
    });
    this.metricsService?.recordScrapingExecution('recuperada_atasco');
  }

  @AuditarOperacion({
    evento: 'SCRAPING_ESTADISTICAS',
    origen: 'SISTEMA',
    debeEmitir: (_res, _args, meta) => Boolean(meta.recuperada),
    debeEmitirError: () => false,
    extraerResultadoExito: (_res, _args, meta) => ({
      resultado: 'EXITO',
      datos: {
        subtipo: 'RECUPERACION_ATASCADA',
        ejecucionId: (meta.ejecucionId as string) ?? null,
        disparador: 'SISTEMA',
        ligasProcesadas: [],
        tasaAsociacion: null,
        conteoIncidencias: 1,
        jugadoresProcesados: (meta.jugadoresProcesados as number) ?? 0,
        errores: (meta.errores as number) ?? 1,
        estadoFinal: 'FALLIDO',
      },
    }),
  })
  private async resolverEjecucionEnProgreso(): Promise<void> {
    const staleTimeoutMs = this.obtenerStaleTimeoutMs();
    const enProgresoList = await this.obtenerTodasEnProgreso();
    if (enProgresoList.length === 0) return;

    if (
      enProgresoList.some(
        (enProgreso) => !this.estaEjecucionExpirada(enProgreso, staleTimeoutMs),
      )
    ) {
      throw new ConflictException(
        'Ya existe una ejecución de scraping en progreso.',
      );
    }

    await Promise.all(
      enProgresoList.map((enProgreso) =>
        this.recuperarEjecucionExpiradaEnInicio(enProgreso),
      ),
    );
  }

  private async extraerEstadisticasDeLiga(
    leagueConfig: LigaScrapingConfig,
  ): Promise<{
    jugadores: Map<string, RawWhoScoredPlayerStats>;
    incidencias: IncidenciaScraping[];
  }> {
    if (typeof this.playwrightService.extraerEstadisticasLigaPorEquipos !== 'function') {
      const jugadores = await this.playwrightService.extraerEstadisticasLiga(leagueConfig);
      return { jugadores, incidencias: [] };
    }

    try {
      const resExtraccion =
        await this.playwrightService.extraerEstadisticasLigaPorEquipos(leagueConfig);
      return {
        jugadores: resExtraccion.jugadores,
        incidencias: resExtraccion.incidencias ?? [],
      };
    } catch {
      const jugadores = await this.playwrightService.extraerEstadisticasLiga(leagueConfig);
      return { jugadores, incidencias: [] };
    }
  }

  private evaluarCoberturaLiga(
    leagueConfig: LigaScrapingConfig,
    deduplicados: RawWhoScoredPlayerStats[],
    incidenciasExtraccion: IncidenciaScraping[],
    ejecucion: EjecucionScraping,
  ): { rechazada: boolean; totalConMinutos: number; motivo: string | null } {
    const minimo = this.config.minJugadoresPorLiga;
    const valCob = this.validarCoberturaLiga(deduplicados, minimo || 0);
    if (!minimo || minimo <= 0 || valCob.valida) {
      return {
        rechazada: false,
        totalConMinutos: valCob.totalConMinutos,
        motivo: null,
      };
    }

    const incidenciaBloqueo = incidenciasExtraccion.find(
      (inc) => inc.tipo === 'BLOQUEO_ANTIBOT_PERSISTENTE',
    );
    const motivo = incidenciaBloqueo
      ? incidenciaBloqueo.detalle
      : `Liga rechazada por cobertura insuficiente (${valCob.totalConMinutos} < ${minimo} jugadores con minutos)`;

    this.logger.warn(`Liga ${leagueConfig.liga}: ${motivo}`);
    ejecucion.registrarError({
      liga: leagueConfig.liga,
      mensaje: motivo,
      timestamp: new Date(),
    });
    return {
      rechazada: true,
      totalConMinutos: valCob.totalConMinutos,
      motivo,
    };
  }

  private resolverDescartados(
    descartados: ResultadoAsociacionLocal['descartados'],
    leagueConfig: LigaScrapingConfig,
    jugadoresLocales: Jugador[],
    asociados: ResultadoAsociacionLocal['asociados'],
    jugadoresEnriquecidos: Jugador[],
    ejecucion: EjecucionScraping,
  ): void {
    for (const { raw, motivo } of descartados) {
      const respaldo =
        motivo === 'No encontrado en catálogo local'
          ? this.normalizador.buscarCoincidencia(
              raw.nombre,
              raw.equipoNombre,
              leagueConfig.liga,
              jugadoresLocales,
            )
          : null;

      if (respaldo) {
        if (!respaldo.whoScoredPlayerId && raw.whoScoredId) {
          respaldo.asociarWhoScored(raw.whoScoredId);
          jugadoresEnriquecidos.push(respaldo);
        }
        asociados.push({ jugador: respaldo, stats: raw });
        continue;
      }

      ejecucion.registrarError({
        liga: leagueConfig.liga,
        jugadorNombre: raw.nombre,
        mensaje: `No se encontró jugador en la base de datos local para nombre='${raw.nombre}' equipo='${raw.equipoNombre || 'N/A'}' (${motivo})`,
        timestamp: new Date(),
      });
    }
  }

  private crearEstadisticaDesdeRaw(
    jugadorId: string,
    raw: RawWhoScoredPlayerStats,
    leagueConfig: LigaScrapingConfig,
  ): EstadisticaJugador {
    return EstadisticaJugador.crear({
      jugadorId,
      temporada: this.config.seasonLabel,
      liga: leagueConfig.liga,
      competencia: leagueConfig.nombreTorneo || leagueConfig.liga,
      etapa: 'Regular Season',
      fuente: 'whoscored',
      fechaActualizacion: new Date(),
      partidosJugados: raw.partidosJugados ?? 0,
      minutosJugados: raw.minutosJugados ?? 0,
      goles: raw.goles ?? 0,
      asistencias: raw.asistencias ?? 0,
      tirosPorPartido: raw.tirosPorPartido ?? null,
      precisionPase: raw.precisionPase ?? null,
      duelosAereosGanadosPorPartido: raw.duelosAereosGanadosPorPartido ?? null,
      rating: raw.rating ?? null,
      tarjetasAmarillas: raw.tarjetasAmarillas ?? 0,
      tarjetasRojas: raw.tarjetasRojas ?? 0,
      regatesCompletadosPorPartido: raw.regatesCompletadosPorPartido ?? null,
      pasesClavePorPartido: raw.pasesClavePorPartido ?? null,
      xgPorPartido: raw.xgPorPartido ?? null,
      xaPorPartido: raw.xaPorPartido ?? null,
      grandesOcasionesPorPartido: raw.grandesOcasionesPorPartido ?? null,
      entradasPorPartido: raw.entradasPorPartido ?? null,
      intercepccionesPorPartido: raw.intercepccionesPorPartido ?? null,
      despejesPorPartido: raw.despejesPorPartido ?? null,
      pasesPorPartido: raw.pasesPorPartido ?? null,
      centrosPorPartido: raw.centrosPorPartido ?? null,
      atajadas: raw.atajadas ?? null,
      golesRecibidos: raw.golesRecibidos ?? null,
      porcentajeAtajadas: raw.porcentajeAtajadas ?? null,
      erroresQueGeneraronGol: raw.erroresQueGeneraronGol ?? null,
      autogoles: raw.autogoles ?? null,
    });
  }

  private construirEstadisticas(
    asociados: ResultadoAsociacionLocal['asociados'],
    leagueConfig: LigaScrapingConfig,
    ejecucion: EjecucionScraping,
  ): Map<string, EstadisticaJugador> {
    const estadisticasMap = new Map<string, EstadisticaJugador>();

    for (const { jugador: matchLocal, stats: raw } of asociados) {
      try {
        const entidad = this.crearEstadisticaDesdeRaw(matchLocal.id, raw, leagueConfig);

        const existente = estadisticasMap.get(matchLocal.id);
        if (!existente || (entidad.minutosJugados ?? 0) >= (existente.minutosJugados ?? 0)) {
          if (!existente) {
            ejecucion.incrementarJugadoresProcesados(1);
          }
          estadisticasMap.set(matchLocal.id, entidad);
        }
      } catch (valErr) {
        ejecucion.registrarError({
          liga: leagueConfig.liga,
          jugadorNombre: raw.nombre,
          mensaje: `Error validando invariantes: ${(valErr as Error).message}`,
          timestamp: new Date(),
        });
      }
    }

    return estadisticasMap;
  }

  private registrarRechazoPorCobertura(params: {
    leagueConfig: LigaScrapingConfig;
    ejecucion: EjecucionScraping;
    startLiga: number;
    descubiertos: number;
    deduplicados: number;
    conteoIncidencias: number;
    motivo: string | null;
    resumenAuditoria?: ResumenAuditoriaScraping;
  }): { aprobada: boolean; totalConMinutos: number } {
    const {
      leagueConfig,
      ejecucion,
      startLiga,
      descubiertos,
      deduplicados,
      conteoIncidencias,
      motivo,
      resumenAuditoria,
    } = params;
    const durationSeconds = (Date.now() - startLiga) / 1000;

    this.metricsService?.recordScrapingDuration(
      leagueConfig.liga,
      durationSeconds,
    );
    this.metricsService?.setPlayerMatchRate(leagueConfig.liga, 0);
    this.metricsService?.recordScrapingIncident(leagueConfig.liga);

    const resumenRechazada: ResumenLigaEjecucion = {
      liga: leagueConfig.liga,
      estado: 'rechazada',
      duracionSegundos: durationSeconds,
      descubiertos,
      deduplicados,
      asociados: 0,
      descartados: deduplicados,
      tasaAsociacion: 0,
      incidentes: conteoIncidencias,
      motivo: motivo ?? 'Liga rechazada por cobertura insuficiente',
    };
    ejecucion.registrarResumenLiga(resumenRechazada);

    AuditAspectRegistry.getContext()?.registrarMetadatos({
      descubiertos,
      deduplicados,
      asociados: 0,
      descartados: deduplicados,
      tasaAsociacion: 0,
      conteoIncidencias,
      rechazadaPorCobertura: true,
      motivoRechazo: resumenRechazada.motivo,
    });
    if (resumenAuditoria) {
      resumenAuditoria.ligasProcesadas.push(leagueConfig.liga);
      resumenAuditoria.conteoIncidencias += conteoIncidencias;
    }
    return { aprobada: false, totalConMinutos: 0 };
  }

  private registrarRechazoPorAsociacion(params: {
    leagueConfig: LigaScrapingConfig;
    ejecucion: EjecucionScraping;
    durationSeconds: number;
    descubiertos: number;
    deduplicados: number;
    asociados: number;
    tasaFinal: number;
    minTasaAsociacion: number;
    conteoIncidencias: number;
    resumenAuditoria?: ResumenAuditoriaScraping;
  }): { aprobada: boolean; totalConMinutos: number } {
    const {
      leagueConfig,
      ejecucion,
      durationSeconds,
      descubiertos,
      deduplicados,
      asociados,
      tasaFinal,
      minTasaAsociacion,
      conteoIncidencias,
      resumenAuditoria,
    } = params;
    const motivoAsociacion = `Liga rechazada por tasa de asociación insuficiente (${tasaFinal.toFixed(2)}% < ${minTasaAsociacion}%)`;

    this.logger.warn(`Liga ${leagueConfig.liga}: ${motivoAsociacion}`);
    ejecucion.registrarError({
      liga: leagueConfig.liga,
      mensaje: motivoAsociacion,
      timestamp: new Date(),
    });

    this.metricsService?.recordScrapingIncident(leagueConfig.liga);
    this.metricsService?.setPlayerMatchRate(leagueConfig.liga, tasaFinal);
    this.metricsService?.recordScrapingDuration(
      leagueConfig.liga,
      durationSeconds,
    );

    const descartadosRechazo = Math.max(0, deduplicados - asociados);
    ejecucion.registrarResumenLiga({
      liga: leagueConfig.liga,
      estado: 'rechazada',
      duracionSegundos: durationSeconds,
      descubiertos,
      deduplicados,
      asociados,
      descartados: descartadosRechazo,
      tasaAsociacion: tasaFinal,
      incidentes: conteoIncidencias,
      motivo: motivoAsociacion,
    });

    AuditAspectRegistry.getContext()?.registrarMetadatos({
      descubiertos,
      deduplicados,
      asociados,
      descartados: descartadosRechazo,
      tasaAsociacion: Number(tasaFinal.toFixed(2)),
      conteoIncidencias,
      rechazadaPorCobertura: false,
      rechazadaPorAsociacion: true,
      motivoRechazo: motivoAsociacion,
    });
    if (resumenAuditoria) {
      resumenAuditoria.ligasProcesadas.push(leagueConfig.liga);
      resumenAuditoria.tasasAsociacion.push(Number(tasaFinal.toFixed(2)));
      resumenAuditoria.conteoIncidencias += conteoIncidencias;
    }
    return { aprobada: false, totalConMinutos: 0 };
  }

  private async publicarYRegistrarLigaAprobada(params: {
    leagueConfig: LigaScrapingConfig;
    ejecucion: EjecucionScraping;
    durationSeconds: number;
    descubiertos: number;
    deduplicados: number;
    asociados: ResultadoAsociacionLocal['asociados'];
    jugadoresEnriquecidos: Jugador[];
    asociacion: ResultadoAsociacionLocal;
    tasaFinal: number;
    totalConMinutos: number;
    incidenciasBase: number;
    resumenAuditoria?: ResumenAuditoriaScraping;
  }): Promise<{ aprobada: boolean; totalConMinutos: number }> {
    const {
      leagueConfig,
      ejecucion,
      durationSeconds,
      descubiertos,
      deduplicados,
      asociados,
      jugadoresEnriquecidos,
      asociacion,
      tasaFinal,
      totalConMinutos,
      incidenciasBase,
      resumenAuditoria,
    } = params;
    const incidenciasLiga = incidenciasBase + (asociacion.valida ? 0 : 1);

    if (!asociacion.valida) {
      this.metricsService?.recordScrapingIncident(leagueConfig.liga);
      this.logger.warn(
        `Liga ${leagueConfig.liga}: tasa de asociación exacta baja (${asociacion.tasaAsociacion.toFixed(1)}%)`,
      );
    }

    this.metricsService?.setPlayerMatchRate(leagueConfig.liga, tasaFinal);
    this.metricsService?.recordScrapingDuration(
      leagueConfig.liga,
      durationSeconds,
    );

    const estadisticasMap = this.construirEstadisticas(
      asociados,
      leagueConfig,
      ejecucion,
    );
    const estadisticasAGuardar = Array.from(estadisticasMap.values());
    const enriquecidosUnicos = Array.from(
      new Map(jugadoresEnriquecidos.map((j) => [j.id, j])).values(),
    );

    if (estadisticasAGuardar.length > 0 || enriquecidosUnicos.length > 0) {
      await this.publicarLigaTransaccional(
        estadisticasAGuardar,
        enriquecidosUnicos,
      );
    }

    const tasaRedondeada = Number(tasaFinal.toFixed(2));
    const descartadosFinal = Math.max(
      0,
      deduplicados - estadisticasAGuardar.length,
    );

    ejecucion.registrarResumenLiga({
      liga: leagueConfig.liga,
      estado: 'aprobada',
      duracionSegundos: durationSeconds,
      descubiertos,
      deduplicados,
      asociados: estadisticasAGuardar.length,
      descartados: descartadosFinal,
      tasaAsociacion: tasaRedondeada,
      incidentes: incidenciasLiga,
      motivo: null,
    });

    AuditAspectRegistry.getContext()?.registrarMetadatos({
      descubiertos,
      deduplicados,
      asociados: estadisticasAGuardar.length,
      descartados: descartadosFinal,
      tasaAsociacion: tasaRedondeada,
      conteoIncidencias: incidenciasLiga,
      rechazadaPorCobertura: false,
    });

    if (resumenAuditoria) {
      resumenAuditoria.ligasProcesadas.push(leagueConfig.liga);
      resumenAuditoria.tasasAsociacion.push(tasaRedondeada);
      resumenAuditoria.conteoIncidencias += incidenciasLiga;
    }

    if (this.config.minJugadoresPorLiga && this.config.minJugadoresPorLiga > 10) {
      ejecucion.registrarDetalle({
        liga: leagueConfig.liga,
        descubiertos,
        deduplicados,
        asociados: estadisticasAGuardar.length,
        descartados: deduplicados - estadisticasAGuardar.length,
        timestamp: new Date(),
      });
    }

    return { aprobada: true, totalConMinutos };
  }

  @AuditarOperacion({
    evento: 'SCRAPING_LIGA',
    origen: 'SISTEMA',
    extraerResultadoExito: (_res, [leagueConfig, ejecucion], meta) => ({
      resultado: meta.rechazadaPorCobertura || meta.rechazadaPorAsociacion
        ? 'RECHAZADO'
        : 'EXITO',
      motivo: resolverMotivoRechazoAuditoriaLiga(meta),
      datos: {
        ejecucionId: ejecucion?.id ?? '',
        liga: leagueConfig?.liga ?? '',
        descubiertos: (meta.descubiertos as number) ?? 0,
        deduplicados: (meta.deduplicados as number) ?? 0,
        asociados: (meta.asociados as number) ?? 0,
        descartados: (meta.descartados as number) ?? 0,
        tasaAsociacion: (meta.tasaAsociacion as number) ?? 0,
        conteoIncidencias: (meta.conteoIncidencias as number) ?? 0,
        rechazadaPorCobertura: Boolean(meta.rechazadaPorCobertura),
      },
    }),
    extraerDatosError: (_err, [leagueConfig, ejecucion], meta) => ({
      ejecucionId: ejecucion?.id ?? '',
      liga: leagueConfig?.liga ?? '',
      descubiertos: (meta.descubiertos as number) ?? 0,
      deduplicados: (meta.deduplicados as number) ?? 0,
      asociados: (meta.asociados as number) ?? 0,
      descartados: (meta.descartados as number) ?? 0,
      tasaAsociacion: (meta.tasaAsociacion as number) ?? 0,
      conteoIncidencias: (meta.conteoIncidencias as number) ?? 1,
      rechazadaPorCobertura: false,
    }),
  })
  private async procesarLiga(
    leagueConfig: LigaScrapingConfig,
    ejecucion: EjecucionScraping,
    resumenAuditoria?: ResumenAuditoriaScraping,
  ): Promise<{ aprobada: boolean; totalConMinutos: number }> {
    const startLiga = Date.now();
    this.logger.log(`Procesando liga ${leagueConfig.liga}...`);

    const puertasCalidadActivas = Boolean(
      this.config.minJugadoresPorLiga && this.config.minJugadoresPorLiga > 0,
    );
    const minTasaAsociacion = this.config.minTasaAsociacion ?? 85;

    const jugadoresLocales = await this.cargarJugadoresLocales(leagueConfig.liga);
    const { jugadores: rawStatsMap, incidencias: incidenciasExtraccion } =
      await this.extraerEstadisticasDeLiga(leagueConfig);

    const { deduplicados, incidencias: incidenciasDedup } =
      this.deduplicarYConsolidarJugadores(Array.from(rawStatsMap.values()));

    const cobertura = this.evaluarCoberturaLiga(
      leagueConfig,
      deduplicados,
      incidenciasExtraccion,
      ejecucion,
    );
    const incidenciasBase = incidenciasExtraccion.length + incidenciasDedup.length;

    if (cobertura.rechazada) {
      return this.registrarRechazoPorCobertura({
        leagueConfig,
        ejecucion,
        startLiga,
        descubiertos: rawStatsMap.size,
        deduplicados: deduplicados.length,
        conteoIncidencias: incidenciasBase + 1,
        motivo: cobertura.motivo,
        resumenAuditoria,
      });
    }

    const asociacion = this.asociarJugadoresLocales(
      deduplicados,
      jugadoresLocales,
      minTasaAsociacion,
    );
    const asociados = [...asociacion.asociados];
    const jugadoresEnriquecidos = [...asociacion.enriquecidos];

    this.resolverDescartados(
      asociacion.descartados,
      leagueConfig,
      jugadoresLocales,
      asociados,
      jugadoresEnriquecidos,
      ejecucion,
    );

    const tasaFinal =
      deduplicados.length === 0
        ? 100
        : (asociados.length / deduplicados.length) * 100;
    const asociacionFinalValida =
      deduplicados.length === 0 ? true : tasaFinal >= minTasaAsociacion;
    const durationSeconds = (Date.now() - startLiga) / 1000;

    if (puertasCalidadActivas && !asociacionFinalValida) {
      return this.registrarRechazoPorAsociacion({
        leagueConfig,
        ejecucion,
        durationSeconds,
        descubiertos: rawStatsMap.size,
        deduplicados: deduplicados.length,
        asociados: asociados.length,
        tasaFinal,
        minTasaAsociacion,
        conteoIncidencias: incidenciasBase + 1,
        resumenAuditoria,
      });
    }

    return this.publicarYRegistrarLigaAprobada({
      leagueConfig,
      ejecucion,
      durationSeconds,
      descubiertos: rawStatsMap.size,
      deduplicados: deduplicados.length,
      asociados,
      jugadoresEnriquecidos,
      asociacion,
      tasaFinal,
      totalConMinutos: cobertura.totalConMinutos,
      incidenciasBase,
      resumenAuditoria,
    });
  }

  private async iniciarYPersistirEjecucion(
    trigger: string,
    resumenAuditoria: ResumenAuditoriaScraping,
  ): Promise<EjecucionScraping> {
    const disparador = normalizarDisparadorEjecucion(trigger);
    const ejecucion = EjecucionScraping.iniciar(disparador);
    resumenAuditoria.ejecucionId = ejecucion.id;
    try {
      await this.ejecucionRepo.guardar(ejecucion);
    } catch (persistErr: any) {
      if (
        persistErr?.code === '23505' ||
        persistErr?.driverError?.code === '23505'
      ) {
        throw new ConflictException(
          'Ya existe una ejecución de scraping en progreso.',
        );
      }
      throw persistErr;
    }
    this.logger.log(`Iniciando corrida de scraping (${trigger}): ${ejecucion.id}`);
    return ejecucion;
  }

  private registrarFalloAisladoLiga(
    leagueConfig: LigaScrapingConfig,
    ligaError: unknown,
    inicioLiga: number,
    contexto: ContextoPipelineScraping,
  ): void {
    const durationSeconds = (Date.now() - inicioLiga) / 1000;
    const mensajeLiga = sanitizarTexto(formatearValorError(ligaError));
    if (!contexto.primerErrorCritico) {
      contexto.primerErrorCritico = ligaError;
    }
    this.logger.error(
      `Error aislado al procesar liga ${leagueConfig.liga}: ${mensajeLiga}`,
    );
    contexto.ejecucion.registrarError({
      liga: leagueConfig.liga,
      mensaje: `Error inesperado en liga ${leagueConfig.liga}: ${mensajeLiga}`,
      timestamp: new Date(),
    });
    contexto.ejecucion.registrarResumenLiga({
      liga: leagueConfig.liga,
      estado: 'fallida',
      duracionSegundos: durationSeconds,
      descubiertos: 0,
      deduplicados: 0,
      asociados: 0,
      descartados: 0,
      tasaAsociacion: 0,
      incidentes: 1,
      motivo: mensajeLiga,
    });
    this.metricsService?.recordScrapingDuration(
      leagueConfig.liga,
      durationSeconds,
    );
    this.metricsService?.setPlayerMatchRate(leagueConfig.liga, 0);
    this.metricsService?.recordScrapingIncident(leagueConfig.liga);
    contexto.resumenAuditoria.ligasProcesadas.push(leagueConfig.liga);
    contexto.resumenAuditoria.conteoIncidencias += 1;
  }

  private async procesarLigaConAislamientoYLatido(
    leagueConfig: LigaScrapingConfig,
    contexto: ContextoPipelineScraping,
  ): Promise<void> {
    const inicioLiga = Date.now();
    try {
      const resultadoLiga = await this.procesarLiga(
        leagueConfig,
        contexto.ejecucion,
        contexto.resumenAuditoria,
      );
      if (resultadoLiga.aprobada) {
        contexto.ligasAprobadas += 1;
        contexto.totalConMinutosGlobal += resultadoLiga.totalConMinutos;
      }
    } catch (ligaError) {
      this.registrarFalloAisladoLiga(
        leagueConfig,
        ligaError,
        inicioLiga,
        contexto,
      );
    }
    contexto.ejecucion.registrarLatido();
    await this.ejecucionRepo.guardar(contexto.ejecucion);
  }

  private async evaluarYCerrarEjecucion(
    puertasCalidadActivas: boolean,
    contexto: ContextoPipelineScraping,
  ): Promise<EjecucionScraping> {
    const { ejecucion, resumenAuditoria } = contexto;
    const validarGlobal =
      puertasCalidadActivas &&
      Boolean(this.config.minJugadoresGlobal && this.config.minJugadoresGlobal > 0);
    const valGlobal = validarGlobal
      ? this.validarCoberturaGlobal(
          contexto.totalConMinutosGlobal,
          this.config.minJugadoresGlobal,
        )
      : { valida: true, totalConMinutos: contexto.totalConMinutosGlobal };

    const estadoFinal = ejecucion.clasificarYCerrar({
      coberturaGlobalValida: valGlobal.valida,
      minJugadoresGlobal: this.config.minJugadoresGlobal,
      totalConMinutosGlobal: contexto.totalConMinutosGlobal,
    });

    if (!valGlobal.valida && estadoFinal === 'parcial') {
      this.metricsService?.recordScrapingIncident('GLOBAL');
    }

    resumenAuditoria.jugadoresProcesados = ejecucion.jugadoresProcesados;
    resumenAuditoria.errores = ejecucion.errores;
    await this.ejecucionRepo.guardar(ejecucion);
    this.metricsService?.markScrapingExecutionObserved?.(ejecucion.id);
    this.metricsService?.recordScrapingExecution(estadoFinal);

    if (
      estadoFinal === 'fallido' &&
      contexto.ligasAprobadas === 0 &&
      contexto.primerErrorCritico
    ) {
      this.metricsService?.recordScrapingIncident('GLOBAL');
      throw contexto.primerErrorCritico;
    }

    this.logger.log(
      `Scraping finalizado en estado '${estadoFinal}'. Procesados: ${ejecucion.jugadoresProcesados}, Errores: ${ejecucion.errores}`,
    );
    return ejecucion;
  }

  private async registrarFalloCriticoPipeline(
    ejecucion: EjecucionScraping,
    error: unknown,
    resumenAuditoria: ResumenAuditoriaScraping,
  ): Promise<void> {
    if (ejecucion.estado !== 'en_progreso') {
      return;
    }
    const mensajeSanitizado = sanitizarTexto((error as Error).message);
    this.metricsService?.recordScrapingExecution('fallido');
    this.metricsService?.recordScrapingIncident('GLOBAL');
    this.logger.error(`Fallo crítico en pipeline de scraping: ${mensajeSanitizado}`);
    ejecucion.finalizarFallido({
      liga: 'GLOBAL',
      mensaje: mensajeSanitizado,
      timestamp: new Date(),
    });
    resumenAuditoria.jugadoresProcesados = ejecucion.jugadoresProcesados;
    resumenAuditoria.errores = ejecucion.errores;
    await this.ejecucionRepo.guardar(ejecucion);
    this.metricsService?.markScrapingExecutionObserved?.(ejecucion.id);
  }

  @AuditarOperacion({
    evento: 'SCRAPING_ESTADISTICAS',
    origen: ([trigger]) => mapearOrigenScraping(trigger),
    extraerUsuarioId: ([, usuarioId]) => usuarioId ?? null,
    extraerResultadoExito: (res: EjecucionScraping, [trigger], meta) => {
      const resumen = meta.resumenAuditoria as
        | ResumenAuditoriaScraping
        | undefined;
      return {
        resultado: 'EXITO',
        datos: {
          subtipo: 'EJECUCION_COMPLETA',
          ejecucionId: res?.id ?? resumen?.ejecucionId ?? null,
          disparador: trigger ?? 'manual',
          ligasProcesadas: resumen?.ligasProcesadas ?? [],
          tasaAsociacion: calcularPromedioTasas(resumen?.tasasAsociacion ?? []),
          conteoIncidencias: resumen?.conteoIncidencias ?? 0,
          jugadoresProcesados: res?.jugadoresProcesados ?? 0,
          errores: res?.errores ?? 0,
          estadoFinal: res?.estado ? res.estado.toUpperCase() : 'EXITOSO',
        },
      };
    },
    extraerDatosError: (err, [trigger], meta) => {
      const resumen = meta.resumenAuditoria as
        | ResumenAuditoriaScraping
        | undefined;
      const esConcurrencia = err instanceof ConflictException;
      return {
        subtipo: esConcurrencia ? 'RECHAZO_CONCURRENCIA' : 'EJECUCION_COMPLETA',
        ejecucionId: resumen?.ejecucionId ?? null,
        disparador: trigger ?? 'manual',
        ligasProcesadas: resumen?.ligasProcesadas ?? [],
        tasaAsociacion: calcularPromedioTasas(resumen?.tasasAsociacion ?? []),
        conteoIncidencias: (resumen?.conteoIncidencias ?? 0) + (esConcurrencia ? 0 : 1),
        jugadoresProcesados: resumen?.jugadoresProcesados ?? 0,
        errores: resumen?.errores ?? (esConcurrencia ? 0 : 1),
        estadoFinal: esConcurrencia ? 'RECHAZADO' : 'FALLIDO',
      };
    },
  })
  public async ejecutarPipeline(
    trigger = 'manual',
    _usuarioId?: string | null,
  ): Promise<EjecucionScraping> {
    const resumenAuditoria: ResumenAuditoriaScraping = {
      ejecucionId: null,
      ligasProcesadas: [],
      tasasAsociacion: [],
      conteoIncidencias: 0,
      jugadoresProcesados: 0,
      errores: 0,
    };
    AuditAspectRegistry.getContext()?.registrarMetadatos({ resumenAuditoria });

    const lockQueryRunner = await this.adquirirLockExclusivo();

    try {
      await this.resolverEjecucionEnProgreso();

      const ejecucion = await this.iniciarYPersistirEjecucion(
        trigger,
        resumenAuditoria,
      );
      const puertasCalidadActivas = Boolean(
        this.config.minJugadoresPorLiga && this.config.minJugadoresPorLiga > 0,
      );
      const contexto: ContextoPipelineScraping = {
        ejecucion,
        resumenAuditoria,
        totalConMinutosGlobal: 0,
        ligasAprobadas: 0,
        primerErrorCritico: null,
      };

      try {
        await this.config.leagueConfigs.reduce<Promise<void>>(
          (cadena, leagueConfig) =>
            cadena.then(() =>
              this.procesarLigaConAislamientoYLatido(leagueConfig, contexto),
            ),
          Promise.resolve(),
        );

        return await this.evaluarYCerrarEjecucion(
          puertasCalidadActivas,
          contexto,
        );
      } catch (error) {
        await this.registrarFalloCriticoPipeline(
          ejecucion,
          error,
          resumenAuditoria,
        );
        throw error;
      }
    } finally {
      await this.liberarLockExclusivo(lockQueryRunner);
    }
  }

  public async obtenerEstadisticasJugador(
    jugadorId: string,
    temporada?: string,
  ): Promise<EstadisticasJugadorResponse> {
    const jugador = await this.jugadorRepo.buscarPorId(jugadorId);
    if (!jugador) {
      throw new NotFoundException(`Jugador con ID '${jugadorId}' no encontrado.`);
    }

    const temporadaBuscada = temporada || this.config.seasonLabel;
    const stats = await this.estadisticaRepo.buscarPorJugadorYTemporada(
      jugadorId,
      temporadaBuscada,
    );

    if (!stats) {
      throw new NotFoundException(
        `No se encontraron estadísticas para el jugador en la temporada '${temporadaBuscada}'.`,
      );
    }

    const esPortero = jugador.posicion === 'Portero';
    const rol: 'portero' | 'jugador_campo' = esPortero ? 'portero' : 'jugador_campo';

    const estadisticasPayload: Record<string, any> = {
      partidosJugados: stats.partidosJugados,
      minutosJugados: stats.minutosJugados,
      rating: stats.rating,
      tarjetasAmarillas: stats.tarjetasAmarillas,
      tarjetasRojas: stats.tarjetasRojas,
      precisionPase: stats.precisionPase,
      pasesPorPartido: stats.pasesPorPartido,
      duelosAereosGanadosPorPartido: stats.duelosAereosGanadosPorPartido,
    };

    if (esPortero) {
      estadisticasPayload.atajadas = stats.atajadas;
      estadisticasPayload.golesRecibidos = stats.golesRecibidos;
      estadisticasPayload.porcentajeAtajadas = stats.porcentajeAtajadas;
      estadisticasPayload.despejesPorPartido = stats.despejesPorPartido;
      estadisticasPayload.erroresQueGeneraronGol = stats.erroresQueGeneraronGol;
    } else {
      estadisticasPayload.goles = stats.goles;
      estadisticasPayload.asistencias = stats.asistencias;
      estadisticasPayload.tirosPorPartido = stats.tirosPorPartido;
      estadisticasPayload.xgPorPartido = stats.xgPorPartido;
      estadisticasPayload.xaPorPartido = stats.xaPorPartido;
      estadisticasPayload.grandesOcasionesPorPartido = stats.grandesOcasionesPorPartido;
      estadisticasPayload.regatesCompletadosPorPartido = stats.regatesCompletadosPorPartido;
      estadisticasPayload.pasesClavePorPartido = stats.pasesClavePorPartido;
      estadisticasPayload.entradasPorPartido = stats.entradasPorPartido;
      estadisticasPayload.intercepccionesPorPartido = stats.intercepccionesPorPartido;
      estadisticasPayload.despejesPorPartido = stats.despejesPorPartido;
      estadisticasPayload.centrosPorPartido = stats.centrosPorPartido;
    }

    return {
      jugador: {
        id: jugador.id,
        nombre: jugador.nombre,
        posicion: jugador.posicion,
        dorsal: jugador.dorsal,
      },
      temporada: stats.temporada,
      liga: stats.liga,
      rol,
      estadisticas: estadisticasPayload,
      fechaActualizacion: stats.fechaActualizacion,
    };
  }
}
