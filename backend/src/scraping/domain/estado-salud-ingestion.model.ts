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
        for (const liga of ejecucion.resumenLigas) {
          if (liga.incidentes > 0) {
            incidentesPorLiga[liga.liga] =
              (incidentesPorLiga[liga.liga] ?? 0) + liga.incidentes;
          } else if (!(liga.liga in incidentesPorLiga)) {
            incidentesPorLiga[liga.liga] = 0;
          }
        }

        for (const rawItem of ejecucion.detalle as unknown[]) {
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
      } else {
        for (const rawItem of ejecucion.detalle as unknown[]) {
          if (!rawItem || typeof rawItem !== 'object') {
            continue;
          }
          const item = rawItem as EntradaLegadaDetalle;
          if (typeof item.mensaje === 'string' && item.mensaje.trim().length > 0) {
            const clave =
              typeof item.liga === 'string' && item.liga.trim().length > 0
                ? item.liga === 'ALL'
                  ? 'GLOBAL'
                  : item.liga.trim()
                : 'GLOBAL';
            incidentesPorLiga[clave] = (incidentesPorLiga[clave] ?? 0) + 1;
          }
        }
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
      return {
        estado: 'sin_ejecuciones',
        cicloDias: CICLO_SEMANAL_DIAS,
        toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
        umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
        diasDesdeUltimaExitosa: null,
        ultimaEjecucionProgramada: null,
        mensaje:
          'Aún no existen ejecuciones registradas del pipeline de ingestión y scraping.',
      };
    }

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
    const diffExitosaMs = refExitosa
      ? Math.max(0, ahora.getTime() - refExitosa.getTime())
      : null;
    const diasDesdeUltimaExitosa =
      diffExitosaMs !== null
        ? redondearDosDecimales(diffExitosaMs / MS_POR_DIA)
        : null;

    const umbralMs = UMBRAL_VENCIMIENTO_DIAS * MS_POR_DIA;
    const vencidoPorExitosa =
      diffExitosaMs !== null && diffExitosaMs > umbralMs;

    const refUltimaFinalizada =
      ultimaRelevante && ultimaRelevante.estado !== 'en_progreso'
        ? ultimaRelevante.fin ?? ultimaRelevante.inicio
        : null;
    const diffUltimaFinalizadaMs = refUltimaFinalizada
      ? Math.max(0, ahora.getTime() - refUltimaFinalizada.getTime())
      : null;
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

    if (cicloVencido) {
      if (
        ultimaDentroVentana &&
        ultimaRelevante &&
        (ultimaRelevante.estado === 'fallido' ||
          ultimaRelevante.estado === 'recuperada_atasco')
      ) {
        return {
          estado: 'fallido',
          cicloDias: CICLO_SEMANAL_DIAS,
          toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
          umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
          diasDesdeUltimaExitosa,
          ultimaEjecucionProgramada: resumenProgramada,
          mensaje: `La última ejecución finalizó en estado '${ultimaRelevante.estado}' (${ultimaRelevante.errores} errores) y se superó el umbral semanal de ${UMBRAL_VENCIMIENTO_DIAS} días sin una corrida exitosa.`,
        };
      }

      const detalleDias =
        diasDesdeUltimaExitosa !== null
          ? `transcurrieron ${diasDesdeUltimaExitosa} días desde la última ejecución exitosa`
          : `se superaron los ${UMBRAL_VENCIMIENTO_DIAS} días sin ninguna ejecución exitosa`;
      return {
        estado: 'vencido',
        cicloDias: CICLO_SEMANAL_DIAS,
        toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
        umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
        diasDesdeUltimaExitosa,
        ultimaEjecucionProgramada: resumenProgramada,
        mensaje: `La programación semanal está vencida: ${detalleDias} (umbral máximo: ${UMBRAL_VENCIMIENTO_DIAS} días).`,
      };
    }

    if (
      ultimaRelevante &&
      (ultimaRelevante.estado === 'fallido' ||
        ultimaRelevante.estado === 'recuperada_atasco')
    ) {
      const etiqueta =
        ultimaRelevante.estado === 'recuperada_atasco'
          ? 'recuperada por atasco'
          : 'fallida';
      return {
        estado: 'fallido',
        cicloDias: CICLO_SEMANAL_DIAS,
        toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
        umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
        diasDesdeUltimaExitosa,
        ultimaEjecucionProgramada: resumenProgramada,
        mensaje: `La última ejecución ${ultimaRelevante.disparador === 'programado' ? 'programada ' : ''}finalizó ${etiqueta} con ${ultimaRelevante.errores} error(es) registrado(s).`,
      };
    }

    if (ultimaRelevante && ultimaRelevante.estado === 'parcial') {
      const ligasAfectadas = ultimaRelevante.resumenLigas
        .filter((l) => l.estado !== 'aprobada')
        .map((l) => l.liga);
      const detalleLigas =
        ligasAfectadas.length > 0
          ? ` (${ligasAfectadas.length} liga(s) afectada(s): ${ligasAfectadas.join(', ')})`
          : ' (cobertura global por debajo del umbral configurado)';
      return {
        estado: 'degradado',
        cicloDias: CICLO_SEMANAL_DIAS,
        toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
        umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
        diasDesdeUltimaExitosa,
        ultimaEjecucionProgramada: resumenProgramada,
        mensaje: `La última ejecución ${ultimaRelevante.disparador === 'programado' ? 'programada ' : ''}finalizó en estado parcial${detalleLigas}.`,
      };
    }

    if (ultimaExitosa) {
      return {
        estado: 'al_dia',
        cicloDias: CICLO_SEMANAL_DIAS,
        toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
        umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
        diasDesdeUltimaExitosa,
        ultimaEjecucionProgramada: resumenProgramada,
        mensaje: `Programación semanal al día: última ejecución exitosa hace ${diasDesdeUltimaExitosa} días (ventana máxima: ${UMBRAL_VENCIMIENTO_DIAS} días).`,
      };
    }

    return {
      estado: 'sin_ejecuciones',
      cicloDias: CICLO_SEMANAL_DIAS,
      toleranciaDias: TOLERANCIA_PROGRAMACION_DIAS,
      umbralVencimientoDias: UMBRAL_VENCIMIENTO_DIAS,
      diasDesdeUltimaExitosa: null,
      ultimaEjecucionProgramada: resumenProgramada,
      mensaje:
        'Existe una ejecución inicial en progreso; aún no se registran ejecuciones finalizadas.',
    };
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
