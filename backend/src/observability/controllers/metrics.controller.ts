import { Controller, Get, Optional, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import { Response } from 'express';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AppMetricsService } from '../services/app-metrics.service';

@ApiTags('Observabilidad')
@ApiBearerAuth()
@Controller('metrics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class MetricsController extends PrometheusController {
  constructor(
    @Optional() private readonly appMetricsService?: AppMetricsService,
  ) {
    super();
  }
  @Get()
  @ApiOperation({
    summary: 'Obtener métricas en formato estándar de Prometheus (Solo ADMIN)',
    description:
      'Expone todas las métricas estándar del runtime Node.js (CPU, memoria, event loop lag, descriptores de archivos) y las métricas de negocio personalizadas del marketplace, cotizaciones, scraping, integraciones externas, caché y autenticación. Requiere autenticación mediante token Bearer JWT vigente perteneciente a una cuenta activa con rol ADMIN.',
  })
  @ApiProduces('text/plain; version=0.0.4; charset=utf-8')
  @ApiResponse({
    status: 200,
    description: 'Métricas en formato texto plano de Prometheus.',
    schema: {
      type: 'string',
    },
  })
  @ApiResponse({
    status: 401,
    description:
      'No autenticado. Encabezado Authorization ausente o malformado, token JWT inválido o expirado, o cuenta asociada inexistente o inactiva. No expone datos de métricas.',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['codigoEstado', 'mensaje', 'marcaDeTiempo'],
          properties: {
            codigoEstado: { type: 'integer', example: 401 },
            mensaje: {
              oneOf: [
                { type: 'string' },
                { type: 'array', items: { type: 'string' } },
              ],
              example:
                'No autenticado. Debe proporcionar un token Bearer válido.',
            },
            marcaDeTiempo: {
              type: 'string',
              format: 'date-time',
              example: '2026-12-01T01:30:00.000Z',
            },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 403,
    description:
      'Acceso denegado. Usuario autenticado y activo sin rol ADMIN (por ejemplo, rol USUARIO). No expone datos de métricas.',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['codigoEstado', 'mensaje', 'marcaDeTiempo'],
          properties: {
            codigoEstado: { type: 'integer', example: 403 },
            mensaje: {
              oneOf: [
                { type: 'string' },
                { type: 'array', items: { type: 'string' } },
              ],
              example:
                'No posee los permisos necesarios para realizar esta acción.',
            },
            marcaDeTiempo: {
              type: 'string',
              format: 'date-time',
              example: '2026-12-01T01:30:00.000Z',
            },
          },
        },
      },
    },
  })
  async index(@Res({ passthrough: true }) response: Response): Promise<string> {
    await this.appMetricsService?.runPreScrapeHooks();
    return super.index(response);
  }
}
