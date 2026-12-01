import { Controller, Get, HttpCode, HttpStatus, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ResumenObservabilidadIngestion } from '../domain/estado-salud-ingestion.model';
import { IngestionObservabilityService } from '../services/ingestion-observability.service';

@ApiTags('Observabilidad')
@ApiBearerAuth()
@Controller('observability')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class ObservabilityIngestionController {
  constructor(
    private readonly ingestionObservabilityService: IngestionObservabilityService,
  ) {}

  @Get('ingestion')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Obtener resumen persistido de observabilidad del pipeline de ingestión (Solo ADMIN)',
    description:
      'Devuelve contadores históricos acumulados, resumen de la última ejecución, estado de salud de la programación semanal (ciclo de 7 días + 1 día de tolerancia) y desglose estructurado por liga, leídos directamente desde PostgreSQL para reflejar ejecuciones programadas en procesos efímeros y sobrevivir reinicios.',
  })
  @ApiResponse({
    status: 200,
    description: 'Resumen de observabilidad del pipeline de ingestión.',
    schema: {
      type: 'object',
      required: [
        'contadores',
        'ultimaEjecucion',
        'saludProgramacion',
        'resumenLigas',
        'incidentesPorLiga',
        'ultimaEjecucionConLigasId',
        'generadoEn',
      ],
      properties: {
        contadores: {
          type: 'object',
          properties: {
            exitosas: { type: 'integer', example: 4 },
            parciales: { type: 'integer', example: 1 },
            fallidas: { type: 'integer', example: 0 },
            recuperadasAtasco: { type: 'integer', example: 0 },
            enProgreso: { type: 'integer', example: 0 },
            incidentesTotales: { type: 'integer', example: 2 },
          },
        },
        ultimaEjecucion: { type: 'object', nullable: true },
        saludProgramacion: {
          type: 'object',
          properties: {
            estado: {
              type: 'string',
              enum: [
                'al_dia',
                'degradado',
                'fallido',
                'vencido',
                'sin_ejecuciones',
              ],
            },
            cicloDias: { type: 'integer', example: 7 },
            toleranciaDias: { type: 'integer', example: 1 },
            umbralVencimientoDias: { type: 'integer', example: 8 },
            diasDesdeUltimaExitosa: { type: 'number', nullable: true },
            ultimaEjecucionProgramada: { type: 'object', nullable: true },
            mensaje: { type: 'string' },
          },
        },
        resumenLigas: { type: 'array', items: { type: 'object' } },
        incidentesPorLiga: {
          type: 'object',
          additionalProperties: { type: 'integer' },
        },
        ultimaEjecucionConLigasId: {
          type: 'string',
          format: 'uuid',
          nullable: true,
        },
        generadoEn: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'No autenticado o sesión expirada/cuenta inactiva.',
  })
  @ApiResponse({
    status: 403,
    description: 'Acceso denegado. Usuario autenticado sin rol ADMIN.',
  })
  async obtenerResumenIngestion(): Promise<ResumenObservabilidadIngestion> {
    return this.ingestionObservabilityService.obtenerResumenIngestion();
  }
}
