import { Cotizacion } from '../../../src/domain/cotizacion.entity';

describe('Cotizacion.calcularVariacionPorcentual (Domain Unit Tests)', () => {
  it('debe retornar 0.0 cuando valorPrevio es null (primera cotización)', () => {
    expect(Cotizacion.calcularVariacionPorcentual(1.85, null)).toBe(0.0);
  });

  it('debe retornar 0.0 cuando valorPrevio es 0 o negativo', () => {
    expect(Cotizacion.calcularVariacionPorcentual(1.85, 0)).toBe(0.0);
    expect(Cotizacion.calcularVariacionPorcentual(1.85, -5)).toBe(0.0);
  });

  it('debe calcular variación positiva exacta y redondeada a 2 decimales', () => {
    expect(Cotizacion.calcularVariacionPorcentual(1.85, 1.0)).toBe(85);
    expect(Cotizacion.calcularVariacionPorcentual(1.55, 1.4)).toBe(10.71);
  });

  it('debe calcular variación negativa exacta y redondeada a 2 decimales', () => {
    expect(Cotizacion.calcularVariacionPorcentual(1.25, 1.5)).toBe(-16.67);
    expect(Cotizacion.calcularVariacionPorcentual(1.0, 2.0)).toBe(-50);
  });

  it('debe retornar 0.0 cuando valorActual es igual a valorPrevio', () => {
    expect(Cotizacion.calcularVariacionPorcentual(1.5, 1.5)).toBe(0.0);
  });
});
