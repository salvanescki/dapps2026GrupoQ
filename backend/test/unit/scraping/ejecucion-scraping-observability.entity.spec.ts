import {
  EjecucionScraping,
  ResumenLigaEjecucion,
} from '../../../src/scraping/domain/ejecucion-scraping.entity';
import { EjecucionScrapingMapper } from '../../../src/scraping/data-access/ejecucion-scraping.mapper';
import { EjecucionScrapingOrmEntity } from '../../../src/scraping/data-access/ejecucion-scraping.orm-entity';
import { ReglaDeNegocioException } from '../../../src/domain/exceptions/regla-de-negocio.exception';

function crearResumenAprobado(liga: string): ResumenLigaEjecucion {
  return {
    liga,
    estado: 'aprobada',
    duracionSegundos: 42.346,
    descubiertos: 420,
    deduplicados: 400,
    asociados: 380,
    descartados: 20,
    tasaAsociacion: 95.126,
    incidentes: 0,
    motivo: null,
  };
}

describe('EjecucionScraping Observability Rich Domain Model', () => {
  describe('Inicialización y reconstitución retrocompatible', () => {
    it('inicia con disparador programado, ultimoLatido igual a inicio y resumenLigas vacío', () => {
      const inicio = new Date('2026-11-29T09:44:00.000Z');
      const ejecucion = EjecucionScraping.iniciar('programado', inicio);

      expect(ejecucion.disparador).toBe('programado');
      expect(ejecucion.inicio).toEqual(inicio);
      expect(ejecucion.ultimoLatido).toEqual(inicio);
      expect(ejecucion.resumenLigas).toEqual([]);
      expect(ejecucion.estado).toBe('en_progreso');
    });

    it('reconstituye registros legados sin disparador, ultimoLatido ni resumenLigas usando respaldos seguros', () => {
      const inicio = new Date('2026-11-08T02:00:00.000Z');
      const fin = new Date('2026-11-08T02:18:00.000Z');
      const ejecucion = EjecucionScraping.reconstituir({
        id: '11111111-1111-4111-8111-111111111111',
        inicio,
        fin,
        estado: 'exitoso',
        jugadoresProcesados: 2100,
        errores: 0,
        detalle: [],
      });

      expect(ejecucion.disparador).toBe('manual');
      expect(ejecucion.ultimoLatido).toEqual(fin);
      expect(ejecucion.resumenLigas).toEqual([]);
    });

    it('rechaza invariantes violadas (id vacío, disparador/estado inválido, fin faltante en parcial/recuperada_atasco, ultimoLatido anterior a inicio)', () => {
      const inicio = new Date('2026-11-29T10:00:00.000Z');

      expect(() =>
        EjecucionScraping.reconstituir({ id: '   ', inicio }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        EjecucionScraping.reconstituir({
          id: 'id-1',
          inicio,
          disparador: 'cron' as never,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        EjecucionScraping.reconstituir({
          id: 'id-2',
          inicio,
          estado: 'desconocido' as never,
          fin: inicio,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        EjecucionScraping.reconstituir({
          id: 'id-3',
          inicio,
          estado: 'parcial',
          fin: null,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        EjecucionScraping.reconstituir({
          id: 'id-4',
          inicio,
          estado: 'recuperada_atasco',
          fin: null,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        EjecucionScraping.reconstituir({
          id: 'id-5',
          inicio,
          ultimoLatido: new Date('2026-11-29T09:59:59.000Z'),
        }),
      ).toThrow(ReglaDeNegocioException);
    });
  });

  describe('ResumenLigaEjecucion invariantes y registro', () => {
    it('normaliza a 2 decimales y actualiza ultimoLatido y permite reemplazar una misma liga sin duplicar', () => {
      const inicio = new Date('2026-11-29T09:44:00.000Z');
      const latido1 = new Date('2026-11-29T09:47:00.000Z');
      const latido2 = new Date('2026-11-29T09:50:00.000Z');
      const ejecucion = EjecucionScraping.iniciar('programado', inicio);

      ejecucion.registrarResumenLiga(crearResumenAprobado('PL'), latido1);
      expect(ejecucion.resumenLigas).toHaveLength(1);
      expect(ejecucion.resumenLigas[0].duracionSegundos).toBe(42.35);
      expect(ejecucion.resumenLigas[0].tasaAsociacion).toBe(95.13);
      expect(ejecucion.ultimoLatido).toEqual(latido1);

      ejecucion.registrarResumenLiga(
        {
          ...crearResumenAprobado('PL'),
          estado: 'rechazada',
          motivo: 'Cobertura insuficiente',
          incidentes: 1,
        },
        latido2,
      );
      expect(ejecucion.resumenLigas).toHaveLength(1);
      expect(ejecucion.resumenLigas[0].estado).toBe('rechazada');
      expect(ejecucion.resumenLigas[0].motivo).toBe('Cobertura insuficiente');
      expect(ejecucion.ultimoLatido).toEqual(latido2);
    });

    it('rechaza ligas duplicadas en reconstitución y campos inválidos en ResumenLigaEjecucion', () => {
      const inicio = new Date('2026-11-29T09:44:00.000Z');
      expect(() =>
        EjecucionScraping.reconstituir({
          id: 'dup-1',
          inicio,
          resumenLigas: [crearResumenAprobado('PL'), crearResumenAprobado('PL')],
        }),
      ).toThrow(ReglaDeNegocioException);

      const ejecucion = EjecucionScraping.iniciar('manual', inicio);
      expect(() =>
        ejecucion.registrarResumenLiga({ ...crearResumenAprobado(''), liga: '  ' }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        ejecucion.registrarResumenLiga({
          ...crearResumenAprobado('PL'),
          duracionSegundos: -1,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        ejecucion.registrarResumenLiga({
          ...crearResumenAprobado('PL'),
          descubiertos: 1.5,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        ejecucion.registrarResumenLiga({
          ...crearResumenAprobado('PL'),
          tasaAsociacion: 101,
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        ejecucion.registrarResumenLiga({
          ...crearResumenAprobado('PL'),
          motivo: 'No debería haber motivo en aprobada',
        }),
      ).toThrow(ReglaDeNegocioException);

      expect(() =>
        ejecucion.registrarResumenLiga({
          ...crearResumenAprobado('FL1'),
          estado: 'rechazada',
          motivo: null,
        }),
      ).toThrow(ReglaDeNegocioException);
    });
  });

  describe('Latido, expiración y transiciones de estado', () => {
    it('evalúa correctamente estaExpirada respecto al umbral de inactividad', () => {
      const inicio = new Date('2026-11-29T09:00:00.000Z');
      const ejecucion = EjecucionScraping.iniciar('programado', inicio);
      const umbralMs = 45 * 60 * 1000;

      // Exactamente en el límite -> NO expirada
      expect(
        ejecucion.estaExpirada(umbralMs, new Date(inicio.getTime() + umbralMs)),
      ).toBe(false);

      // 1ms por encima del umbral -> expirada
      expect(
        ejecucion.estaExpirada(
          umbralMs,
          new Date(inicio.getTime() + umbralMs + 1),
        ),
      ).toBe(true);

      // Actualiza latido al minuto 20 -> en el minuto 50 aún no expiró
      ejecucion.registrarLatido(new Date(inicio.getTime() + 20 * 60 * 1000));
      expect(
        ejecucion.estaExpirada(
          umbralMs,
          new Date(inicio.getTime() + 50 * 60 * 1000),
        ),
      ).toBe(false);

      // Una ejecución finalizada nunca está expirada
      ejecucion.finalizarParcial(new Date(inicio.getTime() + 51 * 60 * 1000));
      expect(
        ejecucion.estaExpirada(
          umbralMs,
          new Date(inicio.getTime() + 200 * 60 * 1000),
        ),
      ).toBe(false);
    });

    it('soporta finalizarRecuperadaAtasco registrando el motivo y bloqueando mutaciones posteriores', () => {
      const inicio = new Date('2026-11-29T09:00:00.000Z');
      const fin = new Date('2026-11-29T10:00:00.000Z');
      const ejecucion = EjecucionScraping.iniciar('programado', inicio);

      ejecucion.finalizarRecuperadaAtasco(
        {
          liga: 'ALL',
          mensaje: 'Recuperada automáticamente por inactividad',
          timestamp: fin,
        },
        fin,
      );

      expect(ejecucion.estado).toBe('recuperada_atasco');
      expect(ejecucion.fin).toEqual(fin);
      expect(ejecucion.errores).toBe(1);
      expect(() => ejecucion.registrarLatido(fin)).toThrow(
        ReglaDeNegocioException,
      );
      expect(() => ejecucion.finalizarParcial(fin)).toThrow(
        ReglaDeNegocioException,
      );
    });

    it('clasificarYCerrar clasifica como exitoso, parcial o fallido según ligas y cobertura global', () => {
      const inicio = new Date('2026-11-29T09:00:00.000Z');
      const fin = new Date('2026-11-29T09:15:00.000Z');

      // 1) Exitoso: todas aprobadas y cobertura global válida
      const ok = EjecucionScraping.iniciar('programado', inicio);
      ok.registrarResumenLiga(crearResumenAprobado('PL'), inicio);
      ok.registrarResumenLiga(crearResumenAprobado('PD'), inicio);
      expect(
        ok.clasificarYCerrar({ coberturaGlobalValida: true, fin }),
      ).toBe('exitoso');
      expect(ok.estado).toBe('exitoso');

      // 2) Parcial por liga rechazada
      const parcialLiga = EjecucionScraping.iniciar('programado', inicio);
      parcialLiga.registrarResumenLiga(crearResumenAprobado('PL'), inicio);
      parcialLiga.registrarResumenLiga(
        {
          liga: 'FL1',
          estado: 'rechazada',
          duracionSegundos: 12,
          descubiertos: 0,
          deduplicados: 0,
          asociados: 0,
          descartados: 0,
          tasaAsociacion: 0,
          incidentes: 1,
          motivo: 'Bloqueo anti-bot persistente',
        },
        inicio,
      );
      expect(
        parcialLiga.clasificarYCerrar({
          coberturaGlobalValida: false,
          minJugadoresGlobal: 2000,
          totalConMinutosGlobal: 1774,
          fin,
        }),
      ).toBe('parcial');
      expect(parcialLiga.errores).toBe(1);
      expect(parcialLiga.detalle[0].liga).toBe('GLOBAL');

      // 3) Fallido: 0 ligas aprobadas
      const fallido = EjecucionScraping.iniciar('programado', inicio);
      fallido.registrarResumenLiga(
        {
          liga: 'FL1',
          estado: 'fallida',
          duracionSegundos: 5,
          descubiertos: 0,
          deduplicados: 0,
          asociados: 0,
          descartados: 0,
          tasaAsociacion: 0,
          incidentes: 1,
          motivo: 'Error de red',
        },
        inicio,
      );
      expect(
        fallido.clasificarYCerrar({ coberturaGlobalValida: false, fin }),
      ).toBe('fallido');
      expect(fallido.estado).toBe('fallido');
      expect(fallido.errores).toBe(1);
    });
  });

  describe('EjecucionScrapingMapper retrocompatibilidad', () => {
    it('maneja nulos, fechas string/inválidas y valores legados en toDomain y toOrm', () => {
      expect(EjecucionScrapingMapper.toDomain(null as never)).toBeNull();
      expect(EjecucionScrapingMapper.toOrm(null as never)).toBeNull();

      const ormLegado = {
        id: '99999999-9999-4999-8999-999999999999',
        inicio: '2026-11-29T09:00:00.000Z' as unknown as Date,
        fin: '2026-11-29T09:15:00.000Z' as unknown as Date,
        ultimoLatido: 'fecha-invalida' as unknown as Date,
        disparador: 'desconocido' as never,
        jugadoresProcesados: undefined as never,
        errores: undefined as never,
        estado: 'invalido' as never,
        resumenLigas: null as never,
        detalle: null as never,
      } as EjecucionScrapingOrmEntity;

      const dominio = EjecucionScrapingMapper.toDomain(ormLegado)!;
      expect(dominio.disparador).toBe('manual');
      expect(dominio.estado).toBe('fallido');
      expect(dominio.ultimoLatido).toEqual(new Date('2026-11-29T09:15:00.000Z'));
      expect(dominio.resumenLigas).toEqual([]);
      expect(dominio.detalle).toEqual([]);

      const ormRoundtrip = EjecucionScrapingMapper.toOrm(dominio)!;
      expect(ormRoundtrip.disparador).toBe('manual');
      expect(ormRoundtrip.estado).toBe('fallido');
    });
  });
});
