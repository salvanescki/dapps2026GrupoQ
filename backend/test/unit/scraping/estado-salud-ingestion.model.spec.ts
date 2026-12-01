import { EjecucionScraping } from '../../../src/scraping/domain/ejecucion-scraping.entity';
import {
  CICLO_SEMANAL_DIAS,
  EvaluadorSaludIngestion,
  TOLERANCIA_PROGRAMACION_DIAS,
  UMBRAL_VENCIMIENTO_DIAS,
} from '../../../src/scraping/domain/estado-salud-ingestion.model';

function crearContadoresBase() {
  return {
    en_progreso: 0,
    exitoso: 0,
    parcial: 0,
    fallido: 0,
    recuperada_atasco: 0,
  };
}

describe('EvaluadorSaludIngestion Domain Model', () => {
  it('expone las constantes de ciclo semanal (7 + 1 = 8 días)', () => {
    expect(CICLO_SEMANAL_DIAS).toBe(7);
    expect(TOLERANCIA_PROGRAMACION_DIAS).toBe(1);
    expect(UMBRAL_VENCIMIENTO_DIAS).toBe(8);
  });

  it('devuelve sin_ejecuciones cuando el historial está vacío', () => {
    const ahora = new Date('2026-12-01T12:00:00.000Z');
    const resumen = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: crearContadoresBase(),
      ultimaEjecucion: null,
      ultimaProgramada: null,
      ultimaExitosa: null,
      ejecucionesRecientesFinalizadas: [],
      ahora,
    });

    expect(resumen.saludProgramacion.estado).toBe('sin_ejecuciones');
    expect(resumen.saludProgramacion.diasDesdeUltimaExitosa).toBeNull();
    expect(resumen.ultimaEjecucion).toBeNull();
    expect(resumen.resumenLigas).toEqual([]);
    expect(resumen.contadores.incidentesTotales).toBe(0);
  });

  it('clasifica como al_dia dentro de la frontera exacta de 8 días incluyendo demoras de cola dominicales', () => {
    const inicio = new Date('2026-11-23T09:44:00.000Z');
    const fin = new Date('2026-11-23T10:03:00.000Z');
    const exitosa = EjecucionScraping.reconstituir({
      id: '11111111-1111-4111-8111-111111111111',
      inicio,
      fin,
      disparador: 'programado',
      estado: 'exitoso',
      jugadoresProcesados: 2150,
      errores: 0,
      resumenLigas: [
        {
          liga: 'PL',
          estado: 'aprobada',
          duracionSegundos: 45,
          descubiertos: 460,
          deduplicados: 450,
          asociados: 440,
          descartados: 10,
          tasaAsociacion: 97.78,
          incidentes: 0,
          motivo: null,
        },
      ],
    });

    // Exactamente 8 días después -> todavía al_dia (<= 8 días)
    const fronteraExacta = new Date(fin.getTime() + 8 * 86_400_000);
    const resumenFrontera = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), exitoso: 1 },
      ultimaEjecucion: exitosa,
      ultimaProgramada: exitosa,
      ultimaExitosa: exitosa,
      ejecucionesRecientesFinalizadas: [exitosa],
      ahora: fronteraExacta,
    });

    expect(resumenFrontera.saludProgramacion.estado).toBe('al_dia');
    expect(resumenFrontera.saludProgramacion.diasDesdeUltimaExitosa).toBe(8);

    // 1 segundo después de los 8 días -> vencido
    const vencida = new Date(fin.getTime() + 8 * 86_400_000 + 1000);
    const resumenVencido = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), exitoso: 1 },
      ultimaEjecucion: exitosa,
      ultimaProgramada: exitosa,
      ultimaExitosa: exitosa,
      ejecucionesRecientesFinalizadas: [exitosa],
      ahora: vencida,
    });

    expect(resumenVencido.saludProgramacion.estado).toBe('vencido');
    expect(resumenVencido.saludProgramacion.mensaje).toContain('vencida');
  });

  it('clasifica como degradado cuando la última corrida programada fue parcial y acumula incidentes por liga y GLOBAL', () => {
    const ahora = new Date('2026-12-01T03:00:00.000Z');
    const parcial = EjecucionScraping.reconstituir({
      id: '22222222-2222-4222-8222-222222222222',
      inicio: new Date('2026-11-29T09:44:00.000Z'),
      fin: new Date('2026-11-29T10:03:00.000Z'),
      disparador: 'programado',
      estado: 'parcial',
      jugadoresProcesados: 1774,
      errores: 2,
      resumenLigas: [
        {
          liga: 'PL',
          estado: 'aprobada',
          duracionSegundos: 120,
          descubiertos: 460,
          deduplicados: 455,
          asociados: 450,
          descartados: 5,
          tasaAsociacion: 98.9,
          incidentes: 0,
          motivo: null,
        },
        {
          liga: 'FL1',
          estado: 'rechazada',
          duracionSegundos: 38.5,
          descubiertos: 0,
          deduplicados: 0,
          asociados: 0,
          descartados: 0,
          tasaAsociacion: 0,
          incidentes: 1,
          motivo: 'Bloqueo anti-bot persistente durante el descubrimiento de equipos',
        },
      ],
      detalle: [
        {
          liga: 'GLOBAL',
          mensaje: 'Cobertura global insuficiente: 1774 < 2000',
          timestamp: new Date('2026-11-29T10:03:00.000Z'),
        },
      ],
    });

    const exitosaAnterior = EjecucionScraping.reconstituir({
      id: '11111111-1111-4111-8111-111111111111',
      inicio: new Date('2026-11-24T02:00:00.000Z'),
      fin: new Date('2026-11-24T02:20:00.000Z'),
      disparador: 'programado',
      estado: 'exitoso',
      jugadoresProcesados: 2200,
      errores: 0,
    });

    const resumen = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), exitoso: 1, parcial: 1 },
      ultimaEjecucion: parcial,
      ultimaProgramada: parcial,
      ultimaExitosa: exitosaAnterior,
      ejecucionesRecientesFinalizadas: [parcial, exitosaAnterior],
      ahora,
    });

    expect(resumen.saludProgramacion.estado).toBe('degradado');
    expect(resumen.saludProgramacion.mensaje).toContain('FL1');
    expect(resumen.contadores.parciales).toBe(1);
    expect(resumen.contadores.incidentesTotales).toBe(2);
    expect(resumen.incidentesPorLiga.FL1).toBe(1);
    expect(resumen.incidentesPorLiga.GLOBAL).toBe(1);
    expect(resumen.ultimaEjecucionConLigasId).toBe(parcial.id);
  });

  it('clasifica como fallido cuando la última corrida programada finalizó fallido o recuperada_atasco', () => {
    const ahora = new Date('2026-12-01T03:00:00.000Z');
    const fallida = EjecucionScraping.reconstituir({
      id: '33333333-3333-4333-8333-333333333333',
      inicio: new Date('2026-11-29T09:00:00.000Z'),
      fin: new Date('2026-11-29T09:05:00.000Z'),
      disparador: 'programado',
      estado: 'fallido',
      jugadoresProcesados: 0,
      errores: 5,
    });

    const resumen = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), fallido: 1 },
      ultimaEjecucion: fallida,
      ultimaProgramada: fallida,
      ultimaExitosa: null,
      ejecucionesRecientesFinalizadas: [fallida],
      ahora,
    });

    expect(resumen.saludProgramacion.estado).toBe('fallido');

    const recuperada = EjecucionScraping.reconstituir({
      id: '44444444-4444-4444-8444-444444444444',
      inicio: new Date('2026-11-29T09:00:00.000Z'),
      fin: new Date('2026-11-29T10:00:00.000Z'),
      disparador: 'programado',
      estado: 'recuperada_atasco',
      jugadoresProcesados: 0,
      errores: 1,
    });

    const resumenRec = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), recuperada_atasco: 1 },
      ultimaEjecucion: recuperada,
      ultimaProgramada: recuperada,
      ultimaExitosa: null,
      ejecucionesRecientesFinalizadas: [recuperada],
      ahora,
    });

    expect(resumenRec.saludProgramacion.estado).toBe('fallido');
    expect(resumenRec.saludProgramacion.mensaje).toContain('recuperada por atasco');
  });

  it('proyecta de forma segura registros históricos legados sin resumenLigas ni disparador', () => {
    const ahora = new Date('2026-12-01T03:00:00.000Z');
    const legada = EjecucionScraping.reconstituir({
      id: '55555555-5555-4555-8555-555555555555',
      inicio: new Date('2026-11-29T09:00:00.000Z'),
      fin: new Date('2026-11-29T09:20:00.000Z'),
      estado: 'exitoso',
      jugadoresProcesados: 400,
      errores: 1,
      detalle: [
        {
          liga: 'PL',
          descubiertos: 420,
          deduplicados: 400,
          asociados: 380,
          descartados: 20,
        } as never,
        {
          liga: 'FL1',
          mensaje: 'Error legado de prueba',
          timestamp: new Date('2026-11-29T09:10:00.000Z'),
        },
      ],
    });

    const resumen = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), exitoso: 1 },
      ultimaEjecucion: legada,
      ultimaProgramada: null,
      ultimaExitosa: legada,
      ejecucionesRecientesFinalizadas: [legada],
      ahora,
    });

    expect(resumen.saludProgramacion.estado).toBe('al_dia');
    expect(resumen.resumenLigas).toHaveLength(1);
    expect(resumen.resumenLigas[0]).toEqual({
      liga: 'PL',
      estado: 'aprobada',
      duracionSegundos: 0,
      descubiertos: 420,
      deduplicados: 400,
      asociados: 380,
      descartados: 20,
      tasaAsociacion: 95,
      incidentes: 0,
      motivo: null,
    });
    expect(resumen.incidentesPorLiga.FL1).toBe(1);
    expect(resumen.contadores.incidentesTotales).toBe(1);
  });

  it('cubre ramas borde: ejecución inicial en progreso, ciclo vencido con fallo reciente, ciclo vencido sin exitosa previa, parcial sin ligas afectadas y entradas de detalle malformadas', () => {
    const ahora = new Date('2026-12-01T12:00:00.000Z');

    // 1) Única ejecución inicial aún en progreso
    const inicialEnProgreso = EjecucionScraping.iniciar(
      'programado',
      new Date('2026-12-01T11:55:00.000Z'),
    );
    const resEnProgreso = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), en_progreso: 1 },
      ultimaEjecucion: inicialEnProgreso,
      ultimaProgramada: inicialEnProgreso,
      ultimaExitosa: null,
      ejecucionesRecientesFinalizadas: [],
      ahora,
    });
    expect(resEnProgreso.saludProgramacion.estado).toBe('sin_ejecuciones');
    expect(resEnProgreso.saludProgramacion.mensaje).toContain('en progreso');

    // 2) Ciclo vencido (> 8 días desde exitosa) pero última corrida programada falló dentro de la ventana -> prioriza 'fallido'
    const exitosaVieja = EjecucionScraping.reconstituir({
      id: 'aaaa1111-1111-4111-8111-111111111111',
      inicio: new Date('2026-11-15T02:00:00.000Z'),
      fin: new Date('2026-11-15T02:20:00.000Z'),
      disparador: 'programado',
      estado: 'exitoso',
      jugadoresProcesados: 2100,
      errores: 0,
    });
    const fallidaReciente = EjecucionScraping.reconstituir({
      id: 'bbbb2222-2222-4222-8222-222222222222',
      inicio: new Date('2026-11-30T02:00:00.000Z'),
      fin: new Date('2026-11-30T02:05:00.000Z'),
      disparador: 'programado',
      estado: 'fallido',
      jugadoresProcesados: 0,
      errores: 3,
    });
    const resVencidoConFallo = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: {
        ...crearContadoresBase(),
        exitoso: 1,
        fallido: 1,
      },
      ultimaEjecucion: fallidaReciente,
      ultimaProgramada: fallidaReciente,
      ultimaExitosa: exitosaVieja,
      ejecucionesRecientesFinalizadas: [fallidaReciente, exitosaVieja],
      ahora,
    });
    expect(resVencidoConFallo.saludProgramacion.estado).toBe('fallido');
    expect(resVencidoConFallo.saludProgramacion.mensaje).toContain('8 días');

    // 3) Nunca hubo exitosa y la última finalizada superó 8 días -> vencido sin exitosa
    const fallidaVieja = EjecucionScraping.reconstituir({
      id: 'cccc3333-3333-4333-8333-333333333333',
      inicio: new Date('2026-11-10T02:00:00.000Z'),
      fin: new Date('2026-11-10T02:05:00.000Z'),
      disparador: 'programado',
      estado: 'fallido',
      jugadoresProcesados: 0,
      errores: 1,
    });
    const resVencidoSinExitosa = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), fallido: 1 },
      ultimaEjecucion: fallidaVieja,
      ultimaProgramada: fallidaVieja,
      ultimaExitosa: null,
      ejecucionesRecientesFinalizadas: [fallidaVieja],
      ahora,
    });
    expect(resVencidoSinExitosa.saludProgramacion.estado).toBe('vencido');
    expect(resVencidoSinExitosa.saludProgramacion.mensaje).toContain(
      'sin ninguna ejecución exitosa',
    );

    // 4) Parcial sin ligas rechazadas (por cobertura global) + detalle con entradas nulas/duplicadas/ALL
    const parcialGlobal = EjecucionScraping.reconstituir({
      id: 'dddd4444-4444-4444-8444-444444444444',
      inicio: new Date('2026-11-29T09:00:00.000Z'),
      fin: new Date('2026-11-29T09:10:00.000Z'),
      disparador: 'manual',
      estado: 'parcial',
      jugadoresProcesados: 1800,
      errores: 1,
      detalle: [
        null as never,
        { liga: 'PL', descubiertos: 10, deduplicados: 0, asociados: 0, descartados: 0 } as never,
        { liga: 'PL', descubiertos: 10, deduplicados: 0, asociados: 0, descartados: 0 } as never,
        { liga: 'ALL', mensaje: 'Error global legado', timestamp: ahora },
        { liga: '', mensaje: 'Error sin liga', timestamp: ahora },
      ],
    });
    const resParcialGlobal = EvaluadorSaludIngestion.construirResumen({
      contadoresPorEstado: { ...crearContadoresBase(), parcial: 1 },
      ultimaEjecucion: parcialGlobal,
      ultimaProgramada: null,
      ultimaExitosa: null,
      ejecucionesRecientesFinalizadas: [parcialGlobal],
      ahora,
    });
    expect(resParcialGlobal.saludProgramacion.estado).toBe('degradado');
    expect(resParcialGlobal.saludProgramacion.mensaje).toContain(
      'cobertura global',
    );
    expect(resParcialGlobal.resumenLigas).toHaveLength(1);
    expect(resParcialGlobal.resumenLigas[0].tasaAsociacion).toBe(0);
    expect(resParcialGlobal.incidentesPorLiga.GLOBAL).toBe(2);
    expect(EvaluadorSaludIngestion.proyectarResumenLigas(null)).toEqual([]);
  });
});
