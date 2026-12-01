import { describe, it, expect } from 'vitest';
import {
  esCombinacionOrdenValida,
  construirMetricasMarketplace,
  construirDatosGraficoOrdenes,
} from '../../../src/utils/formato-observabilidad';
import { parsePrometheusText } from '../../../src/utils/prometheus-parser';
import { DesgloseOrdenes } from '../../../src/types/observability.types';

describe('formato-observabilidad — Dominio y gráfico de órdenes (US3)', () => {
  describe('esCombinacionOrdenValida', () => {
    it('retorna false únicamente para tipo="venta" y mercado="primario"', () => {
      expect(esCombinacionOrdenValida('venta', 'primario')).toBe(false);
    });

    it('retorna true para las combinaciones válidas del dominio', () => {
      expect(esCombinacionOrdenValida('compra', 'primario')).toBe(true);
      expect(esCombinacionOrdenValida('compra', 'secundario')).toBe(true);
      expect(esCombinacionOrdenValida('venta', 'secundario')).toBe(true);
    });
  });

  describe('construirMetricasMarketplace', () => {
    it('filtra defensivamente venta/primario de ordenesDesglose y ordenesTotales', () => {
      const samples = parsePrometheusText(`
marketplace_orders_total{tipo="compra",mercado="primario",estado="completada"} 12
marketplace_orders_total{tipo="compra",mercado="secundario",estado="completada"} 5
marketplace_orders_total{tipo="venta",mercado="secundario",estado="creada"} 8
marketplace_orders_total{tipo="venta",mercado="primario",estado="creada"} 0
marketplace_orders_total{tipo="venta",mercado="primario",estado="completada"} 9
`);

      const marketplace = construirMetricasMarketplace(samples);

      expect(marketplace.ordenesTotales).toBe(25);
      expect(marketplace.ordenesDesglose).toHaveLength(3);
      expect(
        marketplace.ordenesDesglose.some(
          (o) => o.tipo === 'venta' && o.mercado === 'primario'
        )
      ).toBe(false);
    });
  });

  describe('construirDatosGraficoOrdenes', () => {
    it('agrupa y suma cantidades por (tipo, mercado) eliminando barras duplicadas por estado y excluyendo venta/primario', () => {
      const desglose: DesgloseOrdenes[] = [
        { tipo: 'compra', mercado: 'primario', estado: 'creada', cantidad: 4 },
        { tipo: 'compra', mercado: 'primario', estado: 'completada', cantidad: 6 },
        { tipo: 'compra', mercado: 'secundario', estado: 'creada', cantidad: 3 },
        { tipo: 'compra', mercado: 'secundario', estado: 'completada', cantidad: 7 },
        { tipo: 'venta', mercado: 'primario', estado: 'creada', cantidad: 99 },
        { tipo: 'venta', mercado: 'secundario', estado: 'creada', cantidad: 5 },
        { tipo: 'venta', mercado: 'secundario', estado: 'cancelada', cantidad: 2 },
      ];

      const datos = construirDatosGraficoOrdenes(desglose);

      expect(datos).toEqual([
        { etiqueta: 'Compra (primario)', cantidad: 10 },
        { etiqueta: 'Compra (secundario)', cantidad: 10 },
        { etiqueta: 'Venta (secundario)', cantidad: 7 },
      ]);
      expect(datos.some((d) => /venta\s*\(primario\)/i.test(d.etiqueta))).toBe(false);
    });

    it('retorna arreglo vacío cuando los datos están vacíos, undefined o contienen solo venta/primario', () => {
      expect(construirDatosGraficoOrdenes(undefined)).toEqual([]);
      expect(construirDatosGraficoOrdenes([])).toEqual([]);
      expect(
        construirDatosGraficoOrdenes([
          { tipo: 'venta', mercado: 'primario', estado: 'creada', cantidad: 0 },
          { tipo: 'venta', mercado: 'primario', estado: 'completada', cantidad: 4 },
        ])
      ).toEqual([]);
    });
  });
});
