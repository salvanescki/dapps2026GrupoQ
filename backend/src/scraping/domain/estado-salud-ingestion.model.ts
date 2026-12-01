import {
  DisparadorEjecucion,
  EjecucionScraping,
  EstadoEjecucion,
  ResumenLigaEjecucion,
} from './ejecucion-scraping.entity';

export const CICLO_SEMANAL_DIAS = 7;
export const TOLERANCIA_PROGRAMACION_DIAS = 1;
export const UMBRAL_VENCIMIENTO_DIAS =
  CICLO_SEMANAL_DIAS + TOLERANCIA_PROGRAMACION_DIAS;
const MS_POR_DIA = 86_400_000;

export type EstadoSaludProgramacion =
  | 'al_dia'
  | 'degradado'
  | 'fallido'
  | 'vencido'
  | 'sin_ejecuciones';

export interface ContadoresEjecucionesIngestion {
  exitosas: number;
  parciales: number;
  fallidas: number;
  recuperadasAtasco: number;
  enProgreso: number;
  incidentesTotales: number;
}

export interface ResumenUltimaEjecucion {
  id: string;
  inicio: Date;
  fin: Date | null;
  ultimoLatido: Date;
  disparador: DisparadorEjecucion;
  estado: EstadoEjecucion;
  jugadoresProcesados: number;
  errores: number;
}

export interface SaludProgramacionSemanal {
  estado: EstadoSaludProgramacion;
  cicloDias: number;
  toleranciaDias: number;
  umbralVencimientoDias: number;
  diasDesdeUltimaExitosa: number | null;
  ultimaEjecucionProgramada: ResumenUltimaEjecucion | null;
  mensaje: string;
}

export interface ResumenObservabilidadIngestion {
  contadores: ContadoresEjecucionesIngestion;
  ultimaEjecucion: ResumenUltimaEjecucion | null;
  saludProgramacion: SaludProgramacionSemanal;
  resumenLigas: ResumenLigaEjecucion[];
  incidentesPorLiga: Record<string, number>;
  ultimaEjecucionConLigasId: string | null;
  generadoEn: Date;
}

export interface ParametrosEvaluacionObservabilidad {
  contadoresPorEstado: Record<EstadoEjecucion, number>;
  ultimaEjecucion: EjecucionScraping | null;
  ultimaProgramada: EjecucionScraping | null;
  ultimaExitosa: EjecucionScraping | null;
  ejecucionesRecientesFinalizadas: EjecucionScraping[];
  ahora?: Date;
}

interface EntradaLegadaDetalle {
  liga?: unknown;
  descubiertos?: unknown;
  deduplicados?: unknown;
  asociados?: unknown;
  descartados?: unknown;
  mensaje?: unknown;
}

function redondearDosDecimales(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function esEnteroNoNegativo(valor: unknown): valor is number {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0;
}

function mapearResumenEjecucion(
  ejecucion: EjecucionScraping | null,
): ResumenUltimaEjecucion | null {
  if (!ejecucion) {
    return null;
  }
  return {
    id: ejecucion.id,
    inicio: ejecucion.inicio,
    fin: ejecucion.fin,
    ultimoLatido: ejecucion.ultimoLatido,
    disparador: ejecucion.disparador,
    estado: ejecucion.estado,
    jugadoresProcesados: ejecucion.jugadoresProcesados,
    errores: ejecucion.errores,
  };
}

interface MetricasVentanaSemanal {
  ultimaRelevante: EjecucionScraping | null;
  diasDesdeUltimaExitosa: number | null;
  cicloVencido: boolean;
  ultimaDentroVentana: boolean;
  resumenProgramada: ResumenUltimaEjecucion | null;
}

function construirSaludProgramacion(
  estado: EstadoSaludProgramacion,
  diasDesdeUltimaExitosa: number | null,
  ultimaEjecucionProgramada: ResumenUltimaEjecucion | null,
  mensaje: string,
): SaludProgramacionSemanal {
  return {
    estado,
    cicloDias: CICLO_SEMANAL_DIAS,
    toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
    umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
    diasDesdeUltimaExitosa,
    ultimaEjecucionProgramada,
    mensaje,
  };
}

function calcularDiferenciaMs(
  referencia: Date | null,
  ahora: Date,
): number | null {
  return referencia ? Math.max(0, ahora.getTime() - referencia.getTime()) : null;
}

function obtenerFechaFinalizada(ejecucion: EjecucionScraping | null): Date | null {
  if (!ejecucion || ejecucion.estado === 'en_progreso') {
    return null;
  }
  return ejecucion.fin ?? ejecucion.inicio;
}

function obtenerPrefijoProgramada(ejecucion: EjecucionScraping): string {
  return ejecucion.disparador === 'programado' ? 'programada ' : '';
}

function formatearDetalleLigasParcial(ejecucion: EjecucionScraping): string {
  const ligasAfectadas = ejecucion.resumenLigas
    .filter((l) => l.estado !== 'aprobada')
    .map((l) => l.liga);
  if (ligasAfectadas.length > 0) {
    return ` (${ligasAfectadas.length} liga(s) afectada(s): ${ligasAfectadas.join(', ')})`;
  }
  return ' (cobertura global por debajo del umbral configurado)';
}

function acumularIncidentesDesdeResumenLigas(
  resumenLigas: ResumenLigaEjecucion[],
  incidentesPorLiga: Record<string, number>,
): void {
  for (const liga of resumenLigas) {
    if (liga.incidentes > 0) {
      incidentesPorLiga[liga.liga] =
        (incidentesPorLiga[liga.liga] ?? 0) + liga.incidentes;
    } else if (!(liga.liga in incidentesPorLiga)) {
      incidentesPorLiga[liga.liga] = 0;
    }
  }
}

function acumularIncidentesGlobalesDetalle(
  detalle: unknown[],
  incidentesPorLiga: Record<string, number>,
): void {
  for (const rawItem of detalle) {
    if (!rawItem || typeof rawItem !== 'object') {
      continue;
    }
    const item = rawItem as EntradaLegadaDetalle;
    if (
      typeof item.mensaje === 'string' &&
      (item.liga === 'GLOBAL' || item.liga === 'ALL')
    ) {
      incidentesPorLiga.GLOBAL = (incidentesPorLiga.GLOBAL ?? 0) + 1;
    }
  }
}

function normalizarClaveLigaIncidente(liga: unknown): string {
  if (typeof liga !== 'string') {
    return 'GLOBAL';
  }
  const normalizada = liga.trim();
  if (normalizada.length === 0 || normalizada === 'ALL') {
    return 'GLOBAL';
  }
  return normalizada;
}

function acumularIncidentesDesdeDetalleLegado(
  detalle: unknown[],
  incidentesPorLiga: Record<string, number>,
): void {
  for (const rawItem of detalle) {
    if (!rawItem || typeof rawItem !== 'object') {
      continue;
    }
    const item = rawItem as EntradaLegadaDetalle;
    if (typeof item.mensaje !== 'string' || item.mensaje.trim().length === 0) {
      continue;
    }
    const clave = normalizarClaveLigaIncidente(item.liga);
    incidentesPorLiga[clave] = (incidentesPorLiga[clave] ?? 0) + 1;
  }
}

function calcularMetricasVentanaSemanal(params: {
  ultimaEjecucion: EjecucionScraping | null;
  ultimaProgramada: EjecucionScraping | null;
  ultimaExitosa: EjecucionScraping | null;
  ejecucionesRecientesFinalizadas: EjecucionScraping[];
  ahora: Date;
}): MetricasVentanaSemanal {
  const {
    ultimaEjecucion,
    ultimaProgramada,
    ultimaExitosa,
    ejecucionesRecientesFinalizadas,
    ahora,
  } = params;

  const ultimaProgramadaFinalizada =
    ultimaProgramada && ultimaProgramada.estado !== 'en_progreso'
      ? ultimaProgramada
      : ejecucionesRecientesFinalizadas.find(
          (ej) => ej.disparador === 'programado',
        ) ?? null;

  const ultimaRelevante =
    ultimaProgramadaFinalizada ??
    ejecucionesRecientesFinalizadas[0] ??
    ultimaProgramada ??
    ultimaEjecucion;

  const refExitosa = ultimaExitosa
    ? ultimaExitosa.fin ?? ultimaExitosa.inicio
    : null;
  const diffExitosaMs = calcularDiferenciaMs(refExitosa, ahora);
  const diasDesdeUltimaExitosa =
    diffExitosaMs !== null
      ? redondearDosDecimales(diffExitosaMs / MS_POR_DIA)
      : null;

  const umbralMs = UMBRAL_VENCIMIENTO_DIAS * MS_POR_DIA;
  const vencidoPorExitosa = diffExitosaMs !== null && diffExitosaMs > umbralMs;

  const diffUltimaFinalizadaMs = calcularDiferenciaMs(
    obtenerFechaFinalizada(ultimaRelevante),
    ahora,
  );
  const vencidoSinExitosa =
    !ultimaExitosa &&
    diffUltimaFinalizadaMs !== null &&
    diffUltimaFinalizadaMs > umbralMs;

  const cicloVencido = vencidoPorExitosa || vencidoSinExitosa;
  const ultimaDentroVentana =
    diffUltimaFinalizadaMs !== null && diffUltimaFinalizadaMs <= umbralMs;

  const resumenProgramada = mapearResumenEjecucion(
    ultimaProgramada ?? ultimaProgramadaFinalizada,
  );

  return {
    ultimaRelevante,
    diasDesdeUltimaExitosa,
    cicloVencido,
    ultimaDentroVentana,
    resumenProgramada,
  };
}

function evaluarEstadoCicloVencido(
  metricas: MetricasVentanaSemanal,
): SaludProgramacionSemanal {
  const {
    ultimaRelevante,
    diasDesdeUltimaExitosa,
    ultimaDentroVentana,
    resumenProgramada,
  } = metricas;

  if (
    ultimaDentroVentana &&
    ultimaRelevante &&
    (ultimaRelevante.estado === 'fallido' ||
      ultimaRelevante.estado === 'recuperada_atasco')
  ) {
    return construirSaludProgramacion(
      'fallido',
      diasDesdeUltimaExitosa,
      resumenProgramada,
      `La última ejecución finalizó en estado '${ultimaRelevante.estado}' (${ultimaRelevante.errores} errores) y se superó el umbral semanal de ${UMBRAL_VENCIMIENTO_DIAS} días sin una corrida exitosa.`,
    );
  }

  const detalleDias =
    diasDesdeUltimaExitosa !== null
      ? `transcurrieron ${diasDesdeUltimaExitosa} días desde la última ejecución exitosa`
      : `se superaron los ${UMBRAL_VENCIMIENTO_DIAS} días sin ninguna ejecución exitosa`;

  return construirSaludProgramacion(
    'vencido',
    diasDesdeUltimaExitosa,
    resumenProgramada,
    `La programación semanal está vencida: ${detalleDias} (umbral máximo: ${UMBRAL_VENCIMIENTO_DIAS} días).`,
  );
}

function evaluarEstadoEjecucionActual(
  metricas: MetricasVentanaSemanal,
  ultimaExitosa: EjecucionScraping | null,
): SaludProgramacionSemanal {
  const { ultimaRelevante, diasDesdeUltimaExitosa, resumenProgramada } =
    metricas;

  if (
    ultimaRelevante &&
    (ultimaRelevante.estado === 'fallido' ||
      ultimaRelevante.estado === 'recuperada_atasco')
  ) {
    const etiqueta =
      ultimaRelevante.estado === 'recuperada_atasco'
        ? 'recuperada por atasco'
        : 'fallida';
    return construirSaludProgramacion(
      'fallido',
      diasDesdeUltimaExitosa,
      resumenProgramada,
      `La última ejecución ${obtenerPrefijoProgramada(ultimaRelevante)}finalizó ${etiqueta} con ${ultimaRelevante.errores} error(es) registrado(s).`,
    );
  }

  if (ultimaRelevante?.estado === 'parcial') {
    const detalleLigas = formatearDetalleLigasParcial(ultimaRelevante);
    return construirSaludProgramacion(
      'degradado',
      diasDesdeUltimaExitosa,
      resumenProgramada,
      `La última ejecución ${obtenerPrefijoProgramada(ultimaRelevante)}finalizó en estado parcial${detalleLigas}.`,
    );
  }

  if (ultimaExitosa) {
    return construirSaludProgramacion(
      'al_dia',
      diasDesdeUltimaExitosa,
      resumenProgramada,
      `Programación semanal al día: última ejecución exitosa hace ${diasDesdeUltimaExitosa} días (ventana máxima: ${UMBRAL_VENCIMIENTO_DIAS} días).`,
    );
  }

  return construirSaludProgramacion(
    'sin_ejecuciones',
    null,
    resumenProgramada,
    'Existe una ejecución inicial en progreso; aún no se registran ejecuciones finalizadas.',
  );
}

export class EvaluadorSaludIngestion {
  public static proyectarResumenLigas(
    ejecucion: EjecucionScraping | null,
  ): ResumenLigaEjecucion[] {
    if (!ejecucion) {
      return [];
    }

    if (ejecucion.resumenLigas.length > 0) {
      return ejecucion.resumenLigas;
    }

    const proyectadas: ResumenLigaEjecucion[] = [];
    const vistas = new Set<string>();

    for (const rawItem of ejecucion.detalle as unknown[]) {
      if (!rawItem || typeof rawItem !== 'object') {
        continue;
      }
      const item = rawItem as EntradaLegadaDetalle;
      if (
        typeof item.liga !== 'string' ||
        item.liga.trim().length === 0 ||
        !esEnteroNoNegativo(item.descubiertos) ||
        !esEnteroNoNegativo(item.deduplicados) ||
        !esEnteroNoNegativo(item.asociados) ||
        !esEnteroNoNegativo(item.descartados)
      ) {
        continue;
      }

      const codigoLiga = item.liga.trim();
      if (vistas.has(codigoLiga)) {
        continue;
      }
      vistas.add(codigoLiga);

      const tasaCruda =
        item.deduplicados > 0 ? (item.asociados / item.deduplicados) * 100 : 0;
      const tasaAsociacion = redondearDosDecimales(
        Math.min(100, Math.max(0, Number.isFinite(tasaCruda) ? tasaCruda : 0)),
      );

      proyectadas.push({
        liga: codigoLiga,
        estado: 'aprobada',
        duracionSegundos: 0,
        descubiertos: item.descubiertos,
        deduplicados: item.deduplicados,
        asociados: item.asociados,
        descartados: item.descartados,
        tasaAsociacion,
        incidentes: 0,
        motivo: null,
      });
    }

    return proyectadas;
  }

  public static calcularIncidentesPorLiga(
    ejecucionesFinalizadas: EjecucionScraping[],
  ): Record<string, number> {
    const incidentesPorLiga: Record<string, number> = {};

    for (const ejecucion of ejecucionesFinalizadas) {
      if (ejecucion.resumenLigas.length > 0) {
        acumularIncidentesDesdeResumenLigas(
          ejecucion.resumenLigas,
          incidentesPorLiga,
        );
        acumularIncidentesGlobalesDetalle(
          ejecucion.detalle as unknown[],
          incidentesPorLiga,
        );
      } else {
        acumularIncidentesDesdeDetalleLegado(
          ejecucion.detalle as unknown[],
          incidentesPorLiga,
        );
      }
    }

    return incidentesPorLiga;
  }

  public static evaluarSaludProgramacion(params: {
    ultimaEjecucion: EjecucionScraping | null;
    ultimaProgramada: EjecucionScraping | null;
    ultimaExitosa: EjecucionScraping | null;
    ejecucionesRecientesFinalizadas: EjecucionScraping[];
    ahora?: Date;
  }): SaludProgramacionSemanal {
    const ahora = params.ahora ?? new Date();
    const {
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
    } = params;

    if (!ultimaEjecucion && !ultimaProgramada) {
      return construirSaludProgramacion(
        'sin_ejecuciones',
        null,
        null,
        'Aún no existen ejecuciones registradas del pipeline de ingestión y scraping.',
      );
    }

    const metricas = calcularMetricasVentanaSemanal({
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
      ahora,
    });

    if (metricas.cicloVencido) {
      return evaluarEstadoCicloVencido(metricas);
    }

    return evaluarEstadoEjecucionActual(metricas, ultimaExitosa);
  }

  public static construirResumen(
    params: ParametrosEvaluacionObservabilidad,
  ): ResumenObservabilidadIngestion {
    const ahora = params.ahora ?? new Date();
    const {
      contadoresPorEstado,
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
    } = params;

    let resumenLigas: ResumenLigaEjecucion[] = [];
    let ultimaEjecucionConLigasId: string | null = null;

    const candidatas: EjecucionScraping[] = [];
    if (ultimaEjecucion) {
      candidatas.push(ultimaEjecucion);
    }
    for (const ej of ejecucionesRecientesFinalizadas) {
      if (!candidatas.some((c) => c.id === ej.id)) {
        candidatas.push(ej);
      }
    }

    for (const candidata of candidatas) {
      const proyectado = this.proyectarResumenLigas(candidata);
      if (proyectado.length > 0) {
        resumenLigas = proyectado;
        ultimaEjecucionConLigasId = candidata.id;
        break;
      }
    }

    const incidentesPorLiga = this.calcularIncidentesPorLiga(
      ejecucionesRecientesFinalizadas,
    );
    const incidentesTotales = Object.values(incidentesPorLiga).reduce(
      (acc, valor) => acc + valor,
      0,
    );

    const saludProgramacion = this.evaluarSaludProgramacion({
      ultimaEjecucion,
      ultimaProgramada,
      ultimaExitosa,
      ejecucionesRecientesFinalizadas,
      ahora,
    });

    return {
      contadores: {
        exitosas: contadoresPorEstado.exitoso ?? 0,
        parciales: contadoresPorEstado.parcial ?? 0,
        fallidas: contadoresPorEstado.fallido ?? 0,
        recuperadasAtasco: contadoresPorEstado.recuperada_atasco ?? 0,
        enProgreso: contadoresPorEstado.en_progreso ?? 0,
        incidentesTotales,
      },
      ultimaEjecucion: mapearResumenEjecucion(ultimaEjecucion),
      saludProgramacion,
      resumenLigas,
      incidentesPorLiga,
      ultimaEjecucionConLigasId,
      generadoEn: ahora,
    };
  }
}
