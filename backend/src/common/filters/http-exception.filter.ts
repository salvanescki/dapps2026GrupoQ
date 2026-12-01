import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { ReglaDeNegocioException } from '../../domain/exceptions/regla-de-negocio.exception';
import { sanitizarTexto } from '../../observability/utils/audit-sanitizer.util';
import { formatearValorError } from '../utils/formatear-error.util';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private esRespuestaHealthTerminus(
    status: number,
    body: unknown,
  ): body is Record<string, unknown> {
    if (status !== HttpStatus.SERVICE_UNAVAILABLE || body === null || typeof body !== 'object') {
      return false;
    }
    const candidato = body as Record<string, unknown>;
    return (
      typeof candidato.status === 'string' &&
      candidato.details !== null &&
      typeof candidato.details === 'object' &&
      !Array.isArray(candidato.details)
    );
  }

  private resumirErrorHealthTerminus(body: Record<string, unknown>): string {
    const errores = body.error;
    if (errores !== null && typeof errores === 'object' && !Array.isArray(errores)) {
      const entradas = Object.entries(errores as Record<string, unknown>);
      if (entradas.length > 0) {
        return entradas
          .map(([dependencia, detalle]) => {
            const msg =
              detalle !== null &&
              typeof detalle === 'object' &&
              'message' in (detalle as Record<string, unknown>)
                ? formatearValorError((detalle as Record<string, unknown>).message, 'down')
                : 'down';
            return `${dependencia}: ${msg}`;
          })
          .join('; ');
      }
    }

    const detalles = body.details as Record<string, unknown>;
    const caidas = Object.entries(detalles)
      .filter(
        ([, detalle]) =>
          detalle !== null &&
          typeof detalle === 'object' &&
          (detalle as Record<string, unknown>).status === 'down',
      )
      .map(([dependencia]) => dependencia);

    return caidas.length > 0
      ? `Dependencias no disponibles: ${caidas.join(', ')}`
      : 'Fallo en sonda de salud Terminus';
  }

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let mensaje: string | string[] = 'Error interno del servidor';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (this.esRespuestaHealthTerminus(status, exceptionResponse)) {
        if (response?.locals) {
          response.locals.auditError = {
            codigoEstado: status,
            mensaje: sanitizarTexto(this.resumirErrorHealthTerminus(exceptionResponse)),
          };
        }
        response.status(status).json(exceptionResponse);
        return;
      }

      if (typeof exceptionResponse === 'string') {
        mensaje = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const resObj = exceptionResponse as Record<string, any>;
        mensaje = resObj.message || exception.message;
      }
    } else if (exception instanceof ReglaDeNegocioException) {
      status = HttpStatus.BAD_REQUEST;
      mensaje = exception.message;
    } else if (exception instanceof Error) {
      mensaje = exception.message;
    }

    if (response?.locals) {
      response.locals.auditError = {
        codigoEstado: status,
        mensaje: Array.isArray(mensaje)
          ? mensaje.map((item) => sanitizarTexto(String(item)))
          : sanitizarTexto(String(mensaje)),
      };
    }

    response.status(status).json({
      codigoEstado: status,
      mensaje: mensaje,
      marcaDeTiempo: new Date().toISOString(),
    });
  }
}
