import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import {
  TypeOrmHealthIndicator,
  MemoryHealthIndicator,
  HealthCheckError,
} from '@nestjs/terminus';
import { HealthModule } from '../../../src/health/health.module';
import { RedisHealthIndicator } from '../../../src/health/indicators/redis-health.indicator';
import { FootballDataHealthIndicator } from '../../../src/health/indicators/football-data-health.indicator';
import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';

describe('Health Probes con HttpExceptionFilter global (Integration — US1)', () => {
  let app: INestApplication;
  let mockTypeOrmIndicator: { pingCheck: jest.Mock };
  let mockMemoryIndicator: { checkHeap: jest.Mock; checkRSS: jest.Mock };
  let mockRedisIndicator: { isHealthy: jest.Mock };
  let mockFootballDataIndicator: { isHealthy: jest.Mock };

  beforeEach(async () => {
    mockTypeOrmIndicator = {
      pingCheck: jest.fn().mockResolvedValue({ database: { status: 'up' } }),
    };
    mockMemoryIndicator = {
      checkHeap: jest.fn().mockResolvedValue({
        memory_heap: { status: 'up', bytes: 100 * 1024 * 1024 },
      }),
      checkRSS: jest.fn().mockResolvedValue({
        memory_rss: { status: 'up', bytes: 250 * 1024 * 1024 },
      }),
    };
    mockRedisIndicator = {
      isHealthy: jest.fn().mockResolvedValue({ redis: { status: 'up' } }),
    };
    mockFootballDataIndicator = {
      isHealthy: jest.fn().mockResolvedValue({
        footballData: { status: 'up', httpStatus: 200 },
      }),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [HealthModule],
    })
      .overrideProvider(TypeOrmHealthIndicator)
      .useValue(mockTypeOrmIndicator)
      .overrideProvider(MemoryHealthIndicator)
      .useValue(mockMemoryIndicator)
      .overrideProvider(RedisHealthIndicator)
      .useValue(mockRedisIndicator)
      .overrideProvider(FootballDataHealthIndicator)
      .useValue(mockFootballDataIndicator)
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /health/ready responde 200 OK con todas las dependencias en up', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        status: 'ok',
        details: {
          database: { status: 'up' },
          redis: { status: 'up' },
          footballData: { status: 'up', httpStatus: 200 },
        },
      }),
    );
  });

  it('GET /health/ready ante fallo aislado de Redis responde 503 preservando database: up y footballData: up', async () => {
    mockRedisIndicator.isHealthy.mockRejectedValue(
      new HealthCheckError('Fallo en health check de Redis', {
        redis: { status: 'down', message: 'Connection timeout after 2000ms' },
      }),
    );

    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);

    expect(res.body.status).toBe('error');
    expect(res.body.codigoEstado).toBeUndefined();
    expect(res.body.info).toEqual({
      database: { status: 'up' },
      footballData: { status: 'up', httpStatus: 200 },
    });
    expect(res.body.error).toEqual({
      redis: { status: 'down', message: 'Connection timeout after 2000ms' },
    });
    expect(res.body.details).toEqual({
      database: { status: 'up' },
      redis: { status: 'down', message: 'Connection timeout after 2000ms' },
      footballData: { status: 'up', httpStatus: 200 },
    });
  });

  it('GET /health/ready ante fallo total responde 503 preservando las 3 dependencias en down con sus mensajes', async () => {
    mockTypeOrmIndicator.pingCheck.mockRejectedValue(
      new HealthCheckError('DB down', {
        database: { status: 'down', message: 'Connection refused' },
      }),
    );
    mockRedisIndicator.isHealthy.mockRejectedValue(
      new HealthCheckError('Redis down', {
        redis: { status: 'down', message: 'ECONNREFUSED' },
      }),
    );
    mockFootballDataIndicator.isHealthy.mockRejectedValue(
      new HealthCheckError('FootballData down', {
        footballData: { status: 'down', message: 'Timeout de conexión' },
      }),
    );

    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);

    expect(res.body.status).toBe('error');
    expect(res.body.details).toEqual({
      database: { status: 'down', message: 'Connection refused' },
      redis: { status: 'down', message: 'ECONNREFUSED' },
      footballData: { status: 'down', message: 'Timeout de conexión' },
    });
  });

  it('GET /health/live ante umbral superado responde 503 preservando memory_heap y memory_rss', async () => {
    mockMemoryIndicator.checkHeap.mockRejectedValue(
      new HealthCheckError('Memory heap exceeded', {
        memory_heap: { status: 'down', message: 'Used heap exceeded 300 MB' },
      }),
    );

    const res = await request(app.getHttpServer()).get('/health/live').expect(503);

    expect(res.body.status).toBe('error');
    expect(res.body.details.memory_heap).toEqual({
      status: 'down',
      message: 'Used heap exceeded 300 MB',
    });
    expect(res.body.details.memory_rss.status).toBe('up');
  });
});
