import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { AppMetricsService } from '../../../src/observability/services/app-metrics.service';
import {
  ContextoMetricasAuth,
  crearContextoMetricasAuth,
} from './metrics-auth-test.helper';

describe('Prometheus Metrics Endpoint GET /metrics (Integration)', () => {
  let ctx: ContextoMetricasAuth;
  let app: INestApplication;
  let metricsService: AppMetricsService;

  beforeAll(async () => {
    ctx = await crearContextoMetricasAuth();
    app = ctx.app;
    metricsService = ctx.metricsService;
  }, 90000);

  afterAll(async () => {
    if (ctx) {
      await ctx.cerrar();
    }
  });

  it('debe responder HTTP 200 con Content-Type text/plain y exponer métricas de runtime y dominio', async () => {
    const response = await request(app.getHttpServer())
      .get('/metrics')
      .set('Authorization', `Bearer ${ctx.adminToken}`)
      .expect(200);

    expect(response.headers['content-type']).toMatch(/text\/plain.*version=0\.0\.4/);

    const body = response.text;

    // Métricas por defecto del runtime de Node.js
    expect(body).toContain('process_cpu');

    // Métricas del dominio inicializadas
    expect(body).toContain('marketplace_orders_total');
    expect(body).toContain('marketplace_active_sell_orders');
    expect(body).toContain('quotes_active_strategy');
    expect(body).toContain('football_data_rate_limit_remaining');
  });

  it('debe reflejar inmediatamente incrementos realizados mediante AppMetricsService', async () => {
    metricsService.recordOrderCreated('compra', 'primario', 'completada');
    metricsService.recordVolumeCents('primario', 5000);

    const response = await request(app.getHttpServer())
      .get('/metrics')
      .set('Authorization', `Bearer ${ctx.adminToken}`)
      .expect(200);

    expect(response.text).toContain('marketplace_orders_total{tipo="compra",mercado="primario",estado="completada"}');
    expect(response.text).toContain('marketplace_volume_cents_total{mercado="primario"} 5000');
  });
});
