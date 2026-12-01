import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import {
  HealthCheck,
  HealthCheckService,
  TypeOrmHealthIndicator,
  MemoryHealthIndicator,
  HealthCheckResult,
} from '@nestjs/terminus';
import { RedisHealthIndicator } from './indicators/redis-health.indicator';
import { FootballDataHealthIndicator } from './indicators/football-data-health.indicator';

const HEALTH_INDICATOR_DETAIL_SCHEMA = {
  type: 'object',
  required: ['status'],
  properties: {
    status: { type: 'string', enum: ['up', 'down'] },
    message: { type: 'string', description: 'Motivo descriptivo cuando status es down.' },
    httpStatus: {
      type: 'integer',
      description: 'Código HTTP observado en la sonda externa (cuando aplica).',
    },
    mode: {
      type: 'string',
      description: 'Modo operativo especial (por ejemplo, disabled para Redis deshabilitado).',
    },
    bytes: {
      type: 'integer',
      description: 'Consumo de memoria en bytes (en sonda liveness).',
    },
  },
};

const READINESS_HEALTH_CHECK_RESULT_SCHEMA = {
  type: 'object',
  required: ['status', 'details'],
  properties: {
    status: { type: 'string', enum: ['ok', 'error', 'shutting_down'] },
    info: { type: 'object', additionalProperties: HEALTH_INDICATOR_DETAIL_SCHEMA },
    error: { type: 'object', additionalProperties: HEALTH_INDICATOR_DETAIL_SCHEMA },
    details: {
      type: 'object',
      required: ['database', 'redis', 'footballData'],
      properties: {
        database: HEALTH_INDICATOR_DETAIL_SCHEMA,
        redis: HEALTH_INDICATOR_DETAIL_SCHEMA,
        footballData: HEALTH_INDICATOR_DETAIL_SCHEMA,
      },
    },
  },
};

const LIVENESS_HEALTH_CHECK_RESULT_SCHEMA = {
  type: 'object',
  required: ['status', 'details'],
  properties: {
    status: { type: 'string', enum: ['ok', 'error', 'shutting_down'] },
    info: { type: 'object', additionalProperties: HEALTH_INDICATOR_DETAIL_SCHEMA },
    error: { type: 'object', additionalProperties: HEALTH_INDICATOR_DETAIL_SCHEMA },
    details: {
      type: 'object',
      required: ['memory_heap', 'memory_rss'],
      properties: {
        memory_heap: HEALTH_INDICATOR_DETAIL_SCHEMA,
        memory_rss: HEALTH_INDICATOR_DETAIL_SCHEMA,
      },
    },
  },
};

@ApiTags('Observabilidad')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
    private readonly memory: MemoryHealthIndicator,
    private readonly redisIndicator: RedisHealthIndicator,
    private readonly footballDataIndicator: FootballDataHealthIndicator,
  ) {}

  @Get('ready')
  @HealthCheck({ swaggerDocumentation: false })
  @ApiOperation({
    summary: 'Sonda de preparación (Readiness Probe)',
    description:
      'Verifica la disponibilidad operativa de todas las dependencias críticas requeridas para procesar tráfico: base de datos PostgreSQL, caché Redis y la API externa Football-Data.org. Tanto en HTTP 200 como en HTTP 503 preserva intacto el objeto HealthCheckResult con el desglose individual por dependencia.',
  })
  @ApiResponse({
    status: 200,
    description:
      'Todas las dependencias críticas están disponibles. La instancia está lista para recibir tráfico.',
    schema: READINESS_HEALTH_CHECK_RESULT_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description:
      'Al menos una dependencia crítica no está disponible o excedió el tiempo límite de espera. Preserva el desglose individual de todas las dependencias evaluadas.',
    schema: READINESS_HEALTH_CHECK_RESULT_SCHEMA,
  })
  checkReadiness(): Promise<HealthCheckResult> {
    return this.health.check([
      () => this.db.pingCheck('database', { timeout: 3000 }),
      () => this.redisIndicator.isHealthy('redis'),
      () => this.footballDataIndicator.isHealthy('footballData'),
    ]);
  }

  @Get('live')
  @HealthCheck({ swaggerDocumentation: false })
  @ApiOperation({
    summary: 'Sonda de vivacidad (Liveness Probe)',
    description:
      'Verifica si el proceso Node.js se encuentra en un estado saludable y recuperable, evaluando que el consumo de memoria Heap no supere 300 MB y el RSS no supere 1 GB. Preserva el objeto HealthCheckResult en HTTP 200 y 503.',
  })
  @ApiResponse({
    status: 200,
    description:
      'El proceso se encuentra saludable y dentro de los límites de memoria permitidos.',
    schema: LIVENESS_HEALTH_CHECK_RESULT_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description:
      'El proceso ha superado los umbrales de memoria Heap o RSS y preserva el detalle individual de memory_heap y memory_rss.',
    schema: LIVENESS_HEALTH_CHECK_RESULT_SCHEMA,
  })
  checkLiveness(): Promise<HealthCheckResult> {
    const HEAP_THRESHOLD_BYTES = 300 * 1024 * 1024; // 300 MB
    const RSS_THRESHOLD_BYTES = 1024 * 1024 * 1024; // 1024 MB (1 GB)

    return this.health.check([
      async () => {
        const result = await this.memory.checkHeap('memory_heap', HEAP_THRESHOLD_BYTES);
        return {
          memory_heap: {
            ...result.memory_heap,
            bytes: result.memory_heap?.bytes ?? process.memoryUsage().heapUsed,
          },
        };
      },
      async () => {
        const result = await this.memory.checkRSS('memory_rss', RSS_THRESHOLD_BYTES);
        return {
          memory_rss: {
            ...result.memory_rss,
            bytes: result.memory_rss?.bytes ?? process.memoryUsage().rss,
          },
        };
      },
    ]);
  }
}
