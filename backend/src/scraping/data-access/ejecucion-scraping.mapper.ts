import {
  DISPARADORES_EJECUCION_VALIDOS,
  DisparadorEjecucion,
  EjecucionScraping,
  ESTADOS_EJECUCION_VALIDOS,
  EstadoEjecucion,
} from '../domain/ejecucion-scraping.entity';
import { EjecucionScrapingOrmEntity } from './ejecucion-scraping.orm-entity';

function normalizarFecha(valor: Date | string | null | undefined): Date | null {
  if (!valor) {
    return null;
  }
  const fecha = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

function resolverUltimoLatido(
  ultimoLatidoRaw: Date | null,
  fin: Date | null,
  inicio: Date,
): Date {
  if (ultimoLatidoRaw && ultimoLatidoRaw.getTime() >= inicio.getTime()) {
    return ultimoLatidoRaw;
  }
  if (fin && fin.getTime() >= inicio.getTime()) {
    return fin;
  }
  return inicio;
}

export class EjecucionScrapingMapper {
  public static toDomain(
    orm: EjecucionScrapingOrmEntity,
  ): EjecucionScraping | null {
    if (!orm) return null;

    const inicio = normalizarFecha(orm.inicio) ?? new Date();
    const fin = normalizarFecha(orm.fin);
    const ultimoLatidoRaw = normalizarFecha(orm.ultimoLatido);
    const ultimoLatido = resolverUltimoLatido(ultimoLatidoRaw, fin, inicio);

    const disparador: DisparadorEjecucion =
      DISPARADORES_EJECUCION_VALIDOS.includes(orm.disparador)
        ? orm.disparador
        : 'manual';

    const estado: EstadoEjecucion = ESTADOS_EJECUCION_VALIDOS.includes(
      orm.estado,
    )
      ? orm.estado
      : 'fallido';

    return EjecucionScraping.reconstituir({
      id: orm.id,
      inicio,
      fin,
      ultimoLatido,
      disparador,
      jugadoresProcesados: orm.jugadoresProcesados ?? 0,
      errores: orm.errores ?? 0,
      estado,
      resumenLigas: Array.isArray(orm.resumenLigas) ? orm.resumenLigas : [],
      detalle: Array.isArray(orm.detalle) ? orm.detalle : [],
    });
  }

  public static toOrm(
    domain: EjecucionScraping,
  ): EjecucionScrapingOrmEntity | null {
    if (!domain) return null;
    const orm = new EjecucionScrapingOrmEntity();
    orm.id = domain.id;
    orm.inicio = domain.inicio;
    orm.fin = domain.fin;
    orm.ultimoLatido = domain.ultimoLatido;
    orm.disparador = domain.disparador;
    orm.jugadoresProcesados = domain.jugadoresProcesados;
    orm.errores = domain.errores;
    orm.estado = domain.estado;
    orm.resumenLigas = domain.resumenLigas;
    orm.detalle = domain.detalle;
    return orm;
  }
}
