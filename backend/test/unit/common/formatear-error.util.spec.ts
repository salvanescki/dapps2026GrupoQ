import { formatearValorError } from '../../../src/common/utils/formatear-error.util';

describe('formatearValorError', () => {
  it('retorna el texto tal cual cuando recibe un string', () => {
    expect(formatearValorError('Fallo de conexión')).toBe('Fallo de conexión');
    expect(formatearValorError('')).toBe('');
  });

  it('retorna el mensaje cuando recibe una instancia de Error', () => {
    expect(formatearValorError(new Error('Timeout en WhoScored'))).toBe(
      'Timeout en WhoScored',
    );
  });

  it('serializa primitivos number, boolean y bigint de forma literal', () => {
    expect(formatearValorError(503)).toBe('503');
    expect(formatearValorError(0)).toBe('0');
    expect(formatearValorError(false)).toBe('false');
    expect(formatearValorError(true)).toBe('true');
    expect(formatearValorError(BigInt(42))).toBe('42');
  });

  it('retorna el fallback por defecto o personalizado ante null y undefined', () => {
    expect(formatearValorError(null)).toBe('Error desconocido');
    expect(formatearValorError(undefined)).toBe('Error desconocido');
    expect(formatearValorError(null, 'down')).toBe('down');
    expect(formatearValorError(undefined, 'down')).toBe('down');
  });

  it('serializa objetos planos, arrays y estructuras anidadas en JSON sin emitir [object Object]', () => {
    const objetoPlano = { codigo: 'ECONNREFUSED', reintentos: 3 };
    const lista = ['db', 'redis', { status: 'down' }];
    const anidado = { origen: { servicio: 'redis', detalle: { timeoutMs: 2000 } } };

    const resPlano = formatearValorError(objetoPlano);
    const resLista = formatearValorError(lista);
    const resAnidado = formatearValorError(anidado);

    expect(resPlano).toBe(JSON.stringify(objetoPlano));
    expect(resLista).toBe(JSON.stringify(lista));
    expect(resAnidado).toBe(JSON.stringify(anidado));
    expect(resPlano).not.toContain('[object Object]');
    expect(resLista).not.toContain('[object Object]');
    expect(resAnidado).not.toContain('[object Object]');
  });

  it('retorna el fallback sin lanzar excepción secundaria ante referencias circulares o toJSON indefinido', () => {
    const circular: Record<string, unknown> = { nombre: 'ciclo' };
    circular.self = circular;

    expect(formatearValorError(circular)).toBe('Error desconocido');
    expect(formatearValorError(circular, 'down')).toBe('down');

    const sinJson = { toJSON: () => undefined };
    expect(formatearValorError(sinJson, 'down')).toBe('down');
  });

  it('formatea símbolos con y sin descripción', () => {
    expect(formatearValorError(Symbol('ERR_SCRAPING'))).toBe('ERR_SCRAPING');
    expect(formatearValorError(Symbol())).toBe('Error desconocido');
    expect(formatearValorError(Symbol(), 'down')).toBe('down');
  });

  it('formatea funciones nombradas y anónimas', () => {
    function handlerFallo() {
      return true;
    }

    expect(formatearValorError(handlerFallo)).toBe('handlerFallo');
    expect(formatearValorError(() => undefined)).toBe('Error desconocido');
    expect(formatearValorError(() => undefined, 'down')).toBe('down');
  });
});
