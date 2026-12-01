import * as promClient from 'prom-client';
import { AppMetricsService } from '../../../src/observability/services/app-metrics.service';
import {
  METRIC_NAMES,
  TipoOrdenMetrica,
  MercadoMetrica,
  EstadoOrdenMetrica,
} from '../../../src/observability/constants/metric-names.constant';

describe('AppMetricsService — Dominio de combinaciones válidas de órdenes (US3)', () => {
  let service: AppMetricsService;
  let registry: promClient.Registry;

  beforeEach(() => {
    registry = new promClient.Registry();
    service = new AppMetricsService(registry);
  });

  afterEach(() => {
    registry.clear();
  });

  it('pre-inicializa compra/primario, compra/secundario y venta/secundario y omite venta/primario en onModuleInit()', async () => {
    service.onModuleInit();

    const metricsJson = await registry.getMetricsAsJSON();
    const ordersMetric = metricsJson.find(
      (m) => m.name === METRIC_NAMES.MARKETPLACE_ORDERS_TOTAL,
    );

    expect(ordersMetric).toBeDefined();
    const values = ordersMetric!.values;

    // Ninguna serie debe tener tipo="venta" y mercado="primario" para ningún estado
    const seriesVentaPrimario = values.filter(
      (v) =>
        v.labels.tipo === TipoOrdenMetrica.VENTA &&
        v.labels.mercado === MercadoMetrica.PRIMARIO,
    );
    expect(seriesVentaPrimario).toHaveLength(0);

    // Las 3 combinaciones válidas del dominio deben existir para todos los estados
    const combinacionesValidas: Array<[TipoOrdenMetrica, MercadoMetrica]> = [
      [TipoOrdenMetrica.COMPRA, MercadoMetrica.PRIMARIO],
      [TipoOrdenMetrica.COMPRA, MercadoMetrica.SECUNDARIO],
      [TipoOrdenMetrica.VENTA, MercadoMetrica.SECUNDARIO],
    ];

    for (const [tipo, mercado] of combinacionesValidas) {
      for (const estado of Object.values(EstadoOrdenMetrica)) {
        const serie = values.find(
          (v) =>
            v.labels.tipo === tipo &&
            v.labels.mercado === mercado &&
            v.labels.estado === estado,
        );
        expect(serie).toBeDefined();
        expect(serie?.value).toBe(0);
      }
    }

    expect(values).toHaveLength(
      combinacionesValidas.length * Object.values(EstadoOrdenMetrica).length,
    );

    // También confirmar en texto plano Prometheus (salida de GET /metrics)
    const promText = await registry.metrics();
    expect(promText).not.toMatch(/marketplace_orders_total\{[^}]*tipo="venta"[^}]*mercado="primario"/);
    expect(promText).not.toMatch(/marketplace_orders_total\{[^}]*mercado="primario"[^}]*tipo="venta"/);
  });
});
