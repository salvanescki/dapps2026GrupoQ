import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { MemoryHealthIndicator } from '@nestjs/terminus';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as yaml from 'js-yaml';
import * as request from 'supertest';
import { HealthModule } from '../../../src/health/health.module';
import { FootballDataHealthIndicator } from '../../../src/health/indicators/football-data-health.indicator';
import { RedisHealthIndicator } from '../../../src/health/indicators/redis-health.indicator';
import {
  ContextoMetricasAuth,
  crearContextoMetricasAuth,
} from './metrics-auth-test.helper';

const FRAGMENTOS_METRICAS_PROHIBIDOS = [
  'process_cpu',
  '# HELP',
  '# TYPE',
  'marketplace_orders_total',
];

function verificarRespuestaRechazo(
  response: request.Response,
  codigoEsperado: 401 | 403,
  mensajeEsperado: string,
): void {
  expect(response.status).toBe(codigoEsperado);
  expect(response.headers['content-type']).toMatch(/application\/json/i);
  expect(response.body).toEqual({
    codigoEstado: codigoEsperado,
    mensaje: mensajeEsperado,
    marcaDeTiempo: expect.any(String),
  });
  expect(Number.isNaN(Date.parse(response.body.marcaDeTiempo))).toBe(false);

  const cuerpoTexto = response.text ?? '';
  for (const fragmento of FRAGMENTOS_METRICAS_PROHIBIDOS) {
    expect(cuerpoTexto).not.toContain(fragmento);
  }
}

describe('Seguridad de GET /metrics (Integration - Testcontainers)', () => {
  let ctx: ContextoMetricasAuth;

  beforeAll(async () => {
    ctx = await crearContextoMetricasAuth({
      extraImports: [HealthModule],
      configurarBuilder: (builder) =>
        builder
          .overrideProvider(MemoryHealthIndicator)
          .useValue({
            checkHeap: jest.fn().mockResolvedValue({
              memory_heap: { status: 'up' },
            }),
            checkRSS: jest.fn().mockResolvedValue({
              memory_rss: { status: 'up' },
            }),
          })
          .overrideProvider(RedisHealthIndicator)
          .useValue({
            isHealthy: jest.fn().mockResolvedValue({
              redis: { status: 'up' },
            }),
          })
          .overrideProvider(FootballDataHealthIndicator)
          .useValue({
            isHealthy: jest.fn().mockResolvedValue({
              footballData: { status: 'up' },
            }),
          }),
    });
  }, 90000);

  afterAll(async () => {
    if (ctx) {
      await ctx.cerrar();
    }
  });

  describe('US1 - Bloqueo de accesos sin credenciales o con credenciales inválidas (HTTP 401)', () => {
    it('debe rechazar GET /metrics sin header Authorization con 401 en español y cero métricas', async () => {
      const response = await request(ctx.app.getHttpServer()).get('/metrics');

      verificarRespuestaRechazo(
        response,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );
    });

    it('debe rechazar header Authorization vacío o con esquema Basic con 401 y cero métricas', async () => {
      const respVacio = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', '');
      verificarRespuestaRechazo(
        respVacio,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );

      const respBasic = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', 'Basic YWRtaW46c2VjcmV0');
      verificarRespuestaRechazo(
        respBasic,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );

      const respSinPrefijo = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', ctx.adminToken);
      verificarRespuestaRechazo(
        respSinPrefijo,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );
    });

    it('debe rechazar un JWT malformado con 401 en español y cero métricas', async () => {
      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', 'Bearer esto.no-es.un-jwt-valido');

      verificarRespuestaRechazo(
        response,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );
    });

    it('debe rechazar un JWT con firma inválida con 401 en español y cero métricas', async () => {
      const tokenFirmaInvalida = ctx.generarToken(ctx.adminUsuario, {
        secret: 'secreto_incorrecto_para_prueba_firma',
      });

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenFirmaInvalida}`);

      verificarRespuestaRechazo(
        response,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );
    });

    it('debe rechazar un JWT expirado con 401 en español y cero métricas', async () => {
      const tokenExpirado = ctx.generarToken(ctx.adminUsuario, {
        expiresIn: '-10s',
      });

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenExpirado}`);

      verificarRespuestaRechazo(
        response,
        401,
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );
    });

    it('debe rechazar un JWT sin claim obligatorio sub con 401 ("Token inválido.") y cero métricas', async () => {
      const tokenSinSub = ctx.generarToken(ctx.adminUsuario, {
        omitirSub: true,
      });

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenSinSub}`);

      verificarRespuestaRechazo(response, 401, 'Token inválido.');
    });

    it('debe rechazar un JWT estructuralmente válido de cuenta inexistente con 401 y cero métricas', async () => {
      const tokenCuentaInexistente = ctx.generarToken({
        id: randomUUID(),
        correo: 'fantasma@test.com',
      });

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenCuentaInexistente}`);

      verificarRespuestaRechazo(
        response,
        401,
        'Cuenta inexistente o inactiva.',
      );
    });

    it('debe rechazar una cuenta ADMIN desactivada en tiempo real con token vigente (401)', async () => {
      const adminTemporal = await ctx.crearUsuario({
        rol: 'ADMIN',
        activo: true,
      });
      const tokenVigente = ctx.generarToken(adminTemporal);

      await ctx.actualizarEstadoUsuario(adminTemporal.id, false);

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenVigente}`);

      verificarRespuestaRechazo(
        response,
        401,
        'Cuenta inexistente o inactiva.',
      );
    });
  });

  describe('US1 - Bloqueo de usuarios autenticados sin rol ADMIN (HTTP 403)', () => {
    it('debe rechazar un usuario activo con rol USUARIO con 403 en español y cero métricas', async () => {
      const usuarioEstandar = await ctx.crearUsuario({
        rol: 'USUARIO',
        activo: true,
      });
      const tokenUsuario = ctx.generarToken(usuarioEstandar);

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenUsuario}`);

      verificarRespuestaRechazo(
        response,
        403,
        'No posee los permisos necesarios para realizar esta acción.',
      );
    });

    it('debe rechazar con 403 a una cuenta degradada en tiempo real de ADMIN a USUARIO con token vigente', async () => {
      const adminDegradado = await ctx.crearUsuario({
        rol: 'ADMIN',
        activo: true,
      });
      const tokenVigente = ctx.generarToken(adminDegradado);

      await ctx.actualizarRolUsuario(adminDegradado.id, 'USUARIO');

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${tokenVigente}`);

      verificarRespuestaRechazo(
        response,
        403,
        'No posee los permisos necesarios para realizar esta acción.',
      );
    });
  });

  describe('US1 - Edge cases de variantes de ruta y encabezados Accept', () => {
    it('debe proteger /metrics/ y /metrics?foo=bar tanto para clientes anónimos (401) como USUARIO (403)', async () => {
      const usuarioEstandar = await ctx.crearUsuario({
        rol: 'USUARIO',
        activo: true,
      });
      const tokenUsuario = ctx.generarToken(usuarioEstandar);

      for (const ruta of ['/metrics/', '/metrics?foo=bar']) {
        const respAnonimo = await request(ctx.app.getHttpServer()).get(ruta);
        verificarRespuestaRechazo(
          respAnonimo,
          401,
          'No autenticado. Debe proporcionar un token Bearer válido.',
        );

        const respUsuario = await request(ctx.app.getHttpServer())
          .get(ruta)
          .set('Authorization', `Bearer ${tokenUsuario}`);
        verificarRespuestaRechazo(
          respUsuario,
          403,
          'No posee los permisos necesarios para realizar esta acción.',
        );
      }
    });

    it('debe ejecutar guards antes de serializar métricas independientemente del header Accept', async () => {
      const usuarioEstandar = await ctx.crearUsuario({
        rol: 'USUARIO',
        activo: true,
      });
      const tokenUsuario = ctx.generarToken(usuarioEstandar);

      for (const accept of [
        'text/plain; version=0.0.4',
        'application/openmetrics-text',
        '*/*',
      ]) {
        const respAnonimo = await request(ctx.app.getHttpServer())
          .get('/metrics')
          .set('Accept', accept);
        verificarRespuestaRechazo(
          respAnonimo,
          401,
          'No autenticado. Debe proporcionar un token Bearer válido.',
        );

        const respUsuario = await request(ctx.app.getHttpServer())
          .get('/metrics')
          .set('Accept', accept)
          .set('Authorization', `Bearer ${tokenUsuario}`);
        verificarRespuestaRechazo(
          respUsuario,
          403,
          'No posee los permisos necesarios para realizar esta acción.',
        );
      }
    });
  });

  describe('US2 - Acceso autorizado para usuarios activos con rol ADMIN (HTTP 200 OK)', () => {
    it('debe responder HTTP 200 OK con Content-Type Prometheus y métricas de runtime y dominio actualizadas', async () => {
      ctx.metricsService.recordOrderCreated('compra', 'primario', 'completada');
      ctx.metricsService.recordAuthAttempt('exito');
      ctx.metricsService.setFootballDataRateLimitRemaining(9);

      const response = await request(ctx.app.getHttpServer())
        .get('/metrics')
        .set('Authorization', `Bearer ${ctx.adminToken}`)
        .expect(200);

      expect(response.headers['content-type']).toMatch(
        /text\/plain.*version=0\.0\.4/,
      );

      const body = response.text;
      expect(body).toContain('process_cpu');
      expect(body).toContain(
        'marketplace_orders_total{tipo="compra",mercado="primario",estado="completada"}',
      );
      expect(body).toContain('auth_attempts_total{resultado="exito"}');
      expect(body).toContain('football_data_rate_limit_remaining 9');
      expect(body).toContain('quotes_active_strategy');
    });

    it('debe evaluar múltiples solicitudes consecutivas y concurrentes de forma stateless con HTTP 200 OK', async () => {
      const segundoAdmin = await ctx.crearUsuario({
        rol: 'ADMIN',
        activo: true,
      });
      const tokenSegundoAdmin = ctx.generarToken(segundoAdmin);

      // Solicitudes consecutivas
      for (const token of [ctx.adminToken, tokenSegundoAdmin]) {
        const resp = await request(ctx.app.getHttpServer())
          .get('/metrics')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(resp.headers['content-type']).toMatch(
          /text\/plain.*version=0\.0\.4/,
        );
        expect(resp.text).toContain('process_cpu');
      }

      // Solicitudes concurrentes stateless
      const respuestasConcurrentes = await Promise.all([
        request(ctx.app.getHttpServer())
          .get('/metrics')
          .set('Authorization', `Bearer ${ctx.adminToken}`),
        request(ctx.app.getHttpServer())
          .get('/metrics')
          .set('Authorization', `Bearer ${tokenSegundoAdmin}`),
        request(ctx.app.getHttpServer())
          .get('/metrics')
          .set('Authorization', `Bearer ${ctx.adminToken}`),
      ]);

      for (const resp of respuestasConcurrentes) {
        expect(resp.status).toBe(200);
        expect(resp.headers['content-type']).toMatch(
          /text\/plain.*version=0\.0\.4/,
        );
        expect(resp.text).toContain('process_cpu');
        expect(resp.text).toContain('marketplace_orders_total');
      }
    });

    it('debe permitir acceso autorizado 200 OK en las variantes /metrics/ y /metrics?foo=bar con token ADMIN', async () => {
      for (const ruta of ['/metrics/', '/metrics?foo=bar']) {
        const response = await request(ctx.app.getHttpServer())
          .get(ruta)
          .set('Authorization', `Bearer ${ctx.adminToken}`)
          .expect(200);

        expect(response.headers['content-type']).toMatch(
          /text\/plain.*version=0\.0\.4/,
        );
        expect(response.text).toContain('process_cpu');
      }
    });
  });

  describe('US3 - Consistencia de Contrato OpenAPI (Swagger), YAML y Colección Postman', () => {
    it('debe declarar security bearer y respuestas 200, 401 y 403 en el documento OpenAPI generado por SwaggerModule', () => {
      const swaggerConfig = new DocumentBuilder()
        .setTitle('Football Player Token Marketplace API')
        .setVersion('1.0.0')
        .addBearerAuth()
        .build();

      const swaggerDoc = SwaggerModule.createDocument(ctx.app, swaggerConfig);
      const metricsGet = (swaggerDoc.paths as Record<string, any>)['/metrics']
        ?.get;

      expect(metricsGet).toBeDefined();
      expect(metricsGet.security).toEqual([{ bearer: [] }]);
      expect(metricsGet.responses).toHaveProperty('200');
      expect(metricsGet.responses).toHaveProperty('401');
      expect(metricsGet.responses).toHaveProperty('403');

      for (const codigo of ['401', '403']) {
        const schema =
          metricsGet.responses[codigo]?.content?.['application/json']?.schema;
        expect(schema?.required).toEqual(
          expect.arrayContaining(['codigoEstado', 'mensaje', 'marcaDeTiempo']),
        );
      }
    });

    it('debe mantener sincronizados los requests de /metrics en postman/collection.json con el contrato openapi-metrics-security.yaml', () => {
      const contratoPath = path.resolve(
        __dirname,
        '../../../../specs/022-secure-metrics-endpoints/contracts/openapi-metrics-security.yaml',
      );
      const contratoYaml = yaml.load(
        fs.readFileSync(contratoPath, 'utf8'),
      ) as Record<string, any>;

      expect(contratoYaml.paths['/metrics'].get.security).toEqual([
        { bearer: [] },
      ]);
      expect(contratoYaml.paths['/metrics'].get.responses).toHaveProperty('200');
      expect(contratoYaml.paths['/metrics'].get.responses).toHaveProperty('401');
      expect(contratoYaml.paths['/metrics'].get.responses).toHaveProperty('403');
      expect(contratoYaml.paths['/health/ready'].get.security).toEqual([]);
      expect(contratoYaml.paths['/health/live'].get.security).toEqual([]);

      const postmanPath = path.resolve(
        __dirname,
        '../../../../postman/collection.json',
      );
      const postmanJson = JSON.parse(fs.readFileSync(postmanPath, 'utf8'));
      const carpetaObservabilidad = (postmanJson.item || []).find(
        (folder: any) => folder.name === '8. Observabilidad',
      );
      expect(carpetaObservabilidad).toBeDefined();

      const itemsObservabilidad: any[] = carpetaObservabilidad.item || [];
      const reqAdmin200 = itemsObservabilidad.find(
        (i) => i.name === 'GET Métricas Prometheus (/metrics)',
      );
      const reqSinToken401 = itemsObservabilidad.find(
        (i) => i.name === 'GET Métricas Prometheus sin token (-> 401)',
      );
      const reqSinRolAdmin403 = itemsObservabilidad.find(
        (i) => i.name === 'GET Métricas Prometheus sin rol ADMIN (-> 403)',
      );

      expect(reqAdmin200).toBeDefined();
      expect(reqSinToken401).toBeDefined();
      expect(reqSinRolAdmin403).toBeDefined();

      expect(reqAdmin200.request.header).toContainEqual({
        key: 'Authorization',
        value: 'Bearer {{admin_token}}',
      });
      expect(reqSinToken401.request.header || []).toEqual([]);
      expect(reqSinRolAdmin403.request.header).toContainEqual({
        key: 'Authorization',
        value: 'Bearer {{trader1_token}}',
      });

      const obtenerScript = (item: any): string =>
        (
          item.event?.find((e: any) => e.listen === 'test')?.script?.exec || []
        ).join('\n');

      expect(obtenerScript(reqAdmin200)).toContain('pm.test');
      expect(obtenerScript(reqAdmin200)).toContain('200');

      const script401 = obtenerScript(reqSinToken401);
      expect(script401).toContain('pm.test');
      expect(script401).toContain('401');
      expect(script401).toContain('codigoEstado');
      expect(script401).toContain('mensaje');
      expect(script401).toContain('marcaDeTiempo');

      const script403 = obtenerScript(reqSinRolAdmin403);
      expect(script403).toContain('pm.test');
      expect(script403).toContain('403');
      expect(script403).toContain('codigoEstado');
      expect(script403).toContain('mensaje');
      expect(script403).toContain('marcaDeTiempo');
    });
  });

  describe('US4 - No regresión sobre sondas públicas de salud (/health/live y /health/ready)', () => {
    it('debe permitir GET /health/live sin credenciales (nunca 401 ni 403) con ObservabilityModule activo', async () => {
      const response = await request(ctx.app.getHttpServer()).get(
        '/health/live',
      );

      expect(response.status).not.toBe(401);
      expect(response.status).not.toBe(403);
      expect(response.status).toBe(200);
      expect(response.body.status).toBe('ok');
      expect(response.body.details.memory_heap.status).toBe('up');
      expect(response.body.details.memory_rss.status).toBe('up');
    });

    it('debe permitir GET /health/ready sin credenciales (nunca 401 ni 403) con ObservabilityModule activo y PostgreSQL real', async () => {
      const response = await request(ctx.app.getHttpServer()).get(
        '/health/ready',
      );

      expect(response.status).not.toBe(401);
      expect(response.status).not.toBe(403);
      expect(response.status).toBe(200);
      expect(response.body.status).toBe('ok');
      expect(response.body.details.database.status).toBe('up');
      expect(response.body.details.redis.status).toBe('up');
      expect(response.body.details.footballData.status).toBe('up');
    });

    it('debe mantener /health/live y /health/ready sin requisito de autenticación en Swagger mientras /metrics sí exige bearer', () => {
      const swaggerConfig = new DocumentBuilder()
        .setTitle('Football Player Token Marketplace API')
        .setVersion('1.0.0')
        .addBearerAuth()
        .build();

      const swaggerDoc = SwaggerModule.createDocument(ctx.app, swaggerConfig);
      const paths = swaggerDoc.paths as Record<string, any>;

      expect(paths['/metrics']?.get?.security).toEqual([{ bearer: [] }]);
      expect(paths['/health/live']?.get?.security).toBeUndefined();
      expect(paths['/health/ready']?.get?.security).toBeUndefined();
    });
  });
});
