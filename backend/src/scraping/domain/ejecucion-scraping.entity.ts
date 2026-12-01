import { ReglaDeNegocioException } from '../../domain/exceptions/regla-de-negocio.exception';
import { generarId } from '../../common/utils/generar-id';

export type EstadoEjecucion =
  | 'en_progreso'
  | 'exitoso'
  | 'parcial'
  | 'fallido'
  | 'recuperada_atasco';

export type DisparadorEjecucion = 'programado' | 'manual' | 'independiente';

export type EstadoLigaEjecucion = 'aprobada' | 'rechazada' | 'fallida';

export const ESTADOS_EJECUCION_VALIDOS: readonly EstadoEjecucion[] = [
  'en_progreso',
  'exitoso',
  'parcial',
  'fallido',
  'recuperada_atasco',
];

export const DISPARADORES_EJECUCION_VALIDOS: readonly DisparadorEjecucion[] = [
  'programado',
  'manual',
  'independiente',
];

export const ESTADOS_LIGA_VALIDOS: readonly EstadoLigaEjecucion[] = [
  'aprobada',
  'rechazada',
  'fallida',
];

export interface ResumenLigaEjecucion {
  liga: string;
  estado: EstadoLigaEjecucion;
  duracionSegundos: number;
  descubiertos: number;
  deduplicados: number;
  asociados: number;
  descartados: number;
  tasaAsociacion: number;
  incidentes: number;
  motivo: string | null;
}

export interface ErrorScrapingDetalle {
  liga: string;
  jugadorNombre?: string;
  mensaje: string;
  timestamp: Date;
}

export interface EjecucionScrapingProps {
  id?: string;
  inicio?: Date;
  fin?: Date | null;
  ultimoLatido?: Date | null;
  disparador?: DisparadorEjecucion;
  jugadoresProcesados?: number;
  errores?: number;
  estado?: EstadoEjecucion;
  resumenLigas?: ResumenLigaEjecucion[];
  detalle?: ErrorScrapingDetalle[];
}

export interface ClasificarYCerrarParams {
  coberturaGlobalValida: boolean;
  minJugadoresGlobal?: number;
  totalConMinutosGlobal?: number;
  fin?: Date;
}

function redondearDosDecimales(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function validarYNormalizarResumenLiga(
  resumen: ResumenLigaEjecucion,
): ResumenLigaEjecucion {
  if (!resumen || typeof resumen.liga !== 'string' || resumen.liga.trim().length === 0) {
    throw new ReglaDeNegocioException(
      'El código de liga en ResumenLigaEjecucion es obligatorio y no puede estar vacío.',
    );
  }

  if (!ESTADOS_LIGA_VALIDOS.includes(resumen.estado)) {
    throw new ReglaDeNegocioException(
      `El estado de liga '${String(resumen.estado)}' no es válido.`,
    );
  }

  if (
    typeof resumen.duracionSegundos !== 'number' ||
    !Number.isFinite(resumen.duracionSegundos) ||
    resumen.duracionSegundos < 0
  ) {
    throw new ReglaDeNegocioException(
      `La duración en segundos de la liga '${resumen.liga}' debe ser un número finito >= 0.`,
    );
  }

  const camposEnteros: Array<[string, number]> = [
    ['descubiertos', resumen.descubiertos],
    ['deduplicados', resumen.deduplicados],
    ['asociados', resumen.asociados],
    ['descartados', resumen.descartados],
    ['incidentes', resumen.incidentes],
  ];

  for (const [campo, valor] of camposEnteros) {
    if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < 0) {
      throw new ReglaDeNegocioException(
        `El campo '${campo}' de la liga '${resumen.liga}' debe ser un entero >= 0.`,
      );
    }
  }

  if (
    typeof resumen.tasaAsociacion !== 'number' ||
    !Number.isFinite(resumen.tasaAsociacion) ||
    resumen.tasaAsociacion < 0 ||
    resumen.tasaAsociacion > 100
  ) {
    throw new ReglaDeNegocioException(
      `La tasa de asociación de la liga '${resumen.liga}' debe estar en el rango [0, 100].`,
    );
  }

  const motivoNormalizado =
    resumen.motivo === undefined || resumen.motivo === null
      ? null
      : String(resumen.motivo).trim();

  if (resumen.estado === 'aprobada') {
    if (motivoNormalizado !== null && motivoNormalizado.length > 0) {
      throw new ReglaDeNegocioException(
        `La liga '${resumen.liga}' con estado 'aprobada' debe tener motivo null.`,
      );
    }
  } else if (!motivoNormalizado || motivoNormalizado.length === 0) {
    throw new ReglaDeNegocioException(
      `La liga '${resumen.liga}' con estado '${resumen.estado}' requiere un motivo descriptivo obligatorio.`,
    );
  }

  return {
    liga: resumen.liga.trim(),
    estado: resumen.estado,
    duracionSegundos: redondearDosDecimales(resumen.duracionSegundos),
    descubiertos: resumen.descubiertos,
    deduplicados: resumen.deduplicados,
    asociados: resumen.asociados,
    descartados: resumen.descartados,
    tasaAsociacion: redondearDosDecimales(resumen.tasaAsociacion),
    incidentes: resumen.incidentes,
    motivo: resumen.estado === 'aprobada' ? null : motivoNormalizado,
  };
}

export class EjecucionScraping {
  private readonly _id: string;
  private readonly _inicio: Date;
  private _fin: Date | null;
  private _ultimoLatido: Date;
  private readonly _disparador: DisparadorEjecucion;
  private _jugadoresProcesados: number;
  private _errores: number;
  private _estado: EstadoEjecucion;
  private readonly _resumenLigas: ResumenLigaEjecucion[];
  private readonly _detalle: ErrorScrapingDetalle[];

  private constructor(props: EjecucionScrapingProps) {
    this._id = props.id !== undefined ? props.id : generarId();
    this._inicio = props.inicio ?? new Date();
    this._fin = props.fin ?? null;
    this._disparador = props.disparador ?? 'manual';
    this._ultimoLatido = props.ultimoLatido ?? this._fin ?? this._inicio;
    this._jugadoresProcesados = props.jugadoresProcesados ?? 0;
    this._errores = props.errores ?? 0;
    this._estado = props.estado ?? 'en_progreso';
    this._resumenLigas = Array.isArray(props.resumenLigas)
      ? props.resumenLigas.map((item) => validarYNormalizarResumenLiga(item))
      : [];
    this._detalle = props.detalle ? [...props.detalle] : [];

    this.validarInvariantes();
  }

  public static iniciar(
    disparador: DisparadorEjecucion = 'manual',
    ahora: Date = new Date(),
  ): EjecucionScraping {
    return new EjecucionScraping({
      inicio: ahora,
      ultimoLatido: ahora,
      disparador,
      estado: 'en_progreso',
      jugadoresProcesados: 0,
      errores: 0,
      resumenLigas: [],
      detalle: [],
    });
  }

  public static reconstituir(props: EjecucionScrapingProps): EjecucionScraping {
    const inicio = props.inicio ?? new Date();
    const fin = props.fin ?? null;
    return new EjecucionScraping({
      ...props,
      inicio,
      fin,
      disparador: props.disparador ?? 'manual',
      ultimoLatido: props.ultimoLatido ?? fin ?? inicio,
      resumenLigas: props.resumenLigas ?? [],
      detalle: props.detalle ?? [],
    });
  }

  public validarInvariantes(): void {
    if (typeof this._id !== 'string' || this._id.trim().length === 0) {
      throw new ReglaDeNegocioException('El identificador de ejecución es obligatorio.');
    }

    if (!(this._inicio instanceof Date) || Number.isNaN(this._inicio.getTime())) {
      throw new ReglaDeNegocioException('La fecha de inicio de ejecución debe ser válida.');
    }

    if (this._jugadoresProcesados < 0) {
      throw new ReglaDeNegocioException(
        'La cantidad de jugadores procesados no puede ser negativa.',
      );
    }

    if (this._errores < 0) {
      throw new ReglaDeNegocioException(
        'La cantidad de errores no puede ser negativa.',
      );
    }

    if (!DISPARADORES_EJECUCION_VALIDOS.includes(this._disparador)) {
      throw new ReglaDeNegocioException(
        `El disparador de ejecución '${String(this._disparador)}' no es válido.`,
      );
    }

    if (!ESTADOS_EJECUCION_VALIDOS.includes(this._estado)) {
      throw new ReglaDeNegocioException(
        `El estado de ejecución '${String(this._estado)}' no es válido.`,
      );
    }

    if (this._estado !== 'en_progreso' && this._fin === null) {
      throw new ReglaDeNegocioException(
        `Si el estado es '${this._estado}', la fecha de fin no debe ser null.`,
      );
    }

    if (
      this._fin !== null &&
      (!(this._fin instanceof Date) ||
        Number.isNaN(this._fin.getTime()) ||
        this._fin.getTime() < this._inicio.getTime())
    ) {
      throw new ReglaDeNegocioException(
        'La fecha de fin no puede ser anterior a la fecha de inicio.',
      );
    }

    if (
      !(this._ultimoLatido instanceof Date) ||
      Number.isNaN(this._ultimoLatido.getTime()) ||
      this._ultimoLatido.getTime() < this._inicio.getTime()
    ) {
      throw new ReglaDeNegocioException(
        'La fecha de último latido debe ser válida y no anterior a la fecha de inicio.',
      );
    }

    const ligasVistas = new Set<string>();
    for (const resumen of this._resumenLigas) {
      if (ligasVistas.has(resumen.liga)) {
        throw new ReglaDeNegocioException(
          `No puede haber resúmenes duplicados para la liga '${resumen.liga}'.`,
        );
      }
      ligasVistas.add(resumen.liga);
    }
  }

  public registrarLatido(ahora: Date = new Date()): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        'Solo se puede registrar latido en una ejecución en progreso.',
      );
    }
    if (!(ahora instanceof Date) || Number.isNaN(ahora.getTime())) {
      throw new ReglaDeNegocioException('La fecha de latido debe ser válida.');
    }
    if (ahora.getTime() < this._inicio.getTime()) {
      throw new ReglaDeNegocioException(
        'La fecha de latido no puede ser anterior a la fecha de inicio.',
      );
    }
    this._ultimoLatido = ahora;
  }

  public registrarResumenLiga(
    resumen: ResumenLigaEjecucion,
    ahora: Date = new Date(),
  ): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        'Solo se puede registrar el resumen de una liga en una ejecución en progreso.',
      );
    }
    const normalizado = validarYNormalizarResumenLiga(resumen);
    const indiceExistente = this._resumenLigas.findIndex(
      (item) => item.liga === normalizado.liga,
    );
    if (indiceExistente >= 0) {
      this._resumenLigas[indiceExistente] = normalizado;
    } else {
      this._resumenLigas.push(normalizado);
    }
    this.registrarLatido(ahora);
  }

  public incrementarJugadoresProcesados(cantidad = 1): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        'Solo se pueden registrar jugadores en una ejecución en progreso.',
      );
    }
    if (cantidad < 0) {
      throw new ReglaDeNegocioException('La cantidad no puede ser negativa.');
    }
    this._jugadoresProcesados += cantidad;
  }

  public registrarError(error: ErrorScrapingDetalle): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        'Solo se pueden registrar errores en una ejecución en progreso.',
      );
    }
    this._errores += 1;
    this._detalle.push(error);
  }

  public registrarDetalle(item: unknown): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        'Solo se pueden registrar detalles en una ejecución en progreso.',
      );
    }
    this._detalle.push(item as ErrorScrapingDetalle);
  }

  public estaExpirada(umbralInactividadMs: number, ahora: Date = new Date()): boolean {
    if (
      typeof umbralInactividadMs !== 'number' ||
      !Number.isFinite(umbralInactividadMs) ||
      umbralInactividadMs < 0
    ) {
      throw new ReglaDeNegocioException(
        'El umbral de inactividad debe ser un número finito >= 0.',
      );
    }
    if (this._estado !== 'en_progreso') {
      return false;
    }
    return ahora.getTime() - this._ultimoLatido.getTime() > umbralInactividadMs;
  }

  public finalizarExitoso(fin: Date = new Date()): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        `No se puede finalizar exitosamente una ejecución con estado '${this._estado}'.`,
      );
    }
    this._fin = fin;
    if (fin instanceof Date && !Number.isNaN(fin.getTime()) && fin.getTime() > this._ultimoLatido.getTime()) {
      this._ultimoLatido = fin;
    }
    this._estado = 'exitoso';
    this.validarInvariantes();
  }

  public finalizarParcial(fin: Date = new Date()): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        `No se puede finalizar como parcial una ejecución con estado '${this._estado}'.`,
      );
    }
    this._fin = fin;
    if (fin instanceof Date && !Number.isNaN(fin.getTime()) && fin.getTime() > this._ultimoLatido.getTime()) {
      this._ultimoLatido = fin;
    }
    this._estado = 'parcial';
    this.validarInvariantes();
  }

  public finalizarFallido(
    errorGlobal?: ErrorScrapingDetalle,
    fin: Date = new Date(),
  ): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        `No se puede finalizar como fallida una ejecución con estado '${this._estado}'.`,
      );
    }
    if (errorGlobal) {
      this._errores += 1;
      this._detalle.push(errorGlobal);
    }
    this._fin = fin;
    if (fin instanceof Date && !Number.isNaN(fin.getTime()) && fin.getTime() > this._ultimoLatido.getTime()) {
      this._ultimoLatido = fin;
    }
    this._estado = 'fallido';
    this.validarInvariantes();
  }

  public finalizarRecuperadaAtasco(
    errorGlobal?: ErrorScrapingDetalle,
    fin: Date = new Date(),
  ): void {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        `No se puede recuperar por atasco una ejecución con estado '${this._estado}'.`,
      );
    }
    if (errorGlobal) {
      this._errores += 1;
      this._detalle.push(errorGlobal);
    }
    this._fin = fin;
    this._estado = 'recuperada_atasco';
    this.validarInvariantes();
  }

  public clasificarYCerrar(params: ClasificarYCerrarParams): EstadoEjecucion {
    if (this._estado !== 'en_progreso') {
      throw new ReglaDeNegocioException(
        `No se puede clasificar y cerrar una ejecución con estado '${this._estado}'.`,
      );
    }

    const fin = params.fin ?? new Date();
    const aprobadas = this._resumenLigas.filter(
      (liga) => liga.estado === 'aprobada',
    ).length;
    const rechazadasOFallidas = this._resumenLigas.filter(
      (liga) => liga.estado !== 'aprobada',
    ).length;

    if (this._resumenLigas.length > 0 && aprobadas === 0) {
      this.finalizarFallido(
        {
          liga: 'GLOBAL',
          mensaje:
            'Ninguna liga superó las validaciones mínimas de cobertura y asociación (0 ligas aprobadas).',
          timestamp: fin,
        },
        fin,
      );
      return this._estado;
    }

    if (rechazadasOFallidas > 0 || !params.coberturaGlobalValida) {
      if (!params.coberturaGlobalValida) {
        const total = params.totalConMinutosGlobal ?? this._jugadoresProcesados;
        const minimo = params.minJugadoresGlobal ?? 2000;
        this.registrarError({
          liga: 'GLOBAL',
          mensaje: `Cobertura global insuficiente: ${total} jugadores válidos (mínimo requerido: ${minimo}).`,
          timestamp: fin,
        });
      }
      this.finalizarParcial(fin);
      return this._estado;
    }

    this.finalizarExitoso(fin);
    return this._estado;
  }

  // Getters
  public get id(): string {
    return this._id;
  }
  public get inicio(): Date {
    return this._inicio;
  }
  public get fin(): Date | null {
    return this._fin;
  }
  public get ultimoLatido(): Date {
    return this._ultimoLatido;
  }
  public get disparador(): DisparadorEjecucion {
    return this._disparador;
  }
  public get jugadoresProcesados(): number {
    return this._jugadoresProcesados;
  }
  public get errores(): number {
    return this._errores;
  }
  public get estado(): EstadoEjecucion {
    return this._estado;
  }
  public get resumenLigas(): ResumenLigaEjecucion[] {
    return this._resumenLigas.map((item) => ({ ...item }));
  }
  public get detalle(): ErrorScrapingDetalle[] {
    return [...this._detalle];
  }
}
