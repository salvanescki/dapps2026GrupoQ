import {
  ArgumentsHost,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';

describe('HttpExceptionFilter — Preservación de HealthCheckResult Terminus 503 (US1)', () => {
  let filter: HttpExceptionFilter;
  let mockResponse: {
    status: jest.Mock;
    json: jest.Mock;
    locals: Record<string, unknown>;
  };
  let mockHost: ArgumentsHost;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
    mockResponse = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      locals: {},
    };
    mockHost = {
      switchToHttp: jest.fn().mockReturnValue({
        getResponse: () => mockResponse,
      }),
    } as unknown as ArgumentsHost;
  });

  it('preserva intacto el payload Terminus { status, info, error, details } en HTTP 503 de degradación parcial', () => {
    const terminusPayload = {
      status: 'error',
      info: {
        database: { status: 'up' },
        footballData: { status: 'up', httpStatus: 200 },
      },
      error: {
        redis: { status: 'down', message: 'Connection timeout after 2000ms' },
      },
      details: {
        database: { status: 'up' },
        redis: { status: 'down', message: 'Connection timeout after 2000ms' },
        footballData: { status: 'up', httpStatus: 200 },
      },
    };
    const exception = new ServiceUnavailableException(terminusPayload);

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(mockResponse.json).toHaveBeenCalledWith(terminusPayload);
    expect(mockResponse.locals.auditError).toEqual(
      expect.objectContaining({
        codigoEstado: HttpStatus.SERVICE_UNAVAILABLE,
        mensaje: expect.stringContaining('redis'),
      }),
    );
  });

  it('preserva payload Terminus 503 en caída total y sanitiza posibles credenciales en response.locals.auditError', () => {
    const terminusPayload = {
      status: 'error',
      info: {},
      error: {
        database: { status: 'down', message: 'Connection refused Bearer secret-token-123' },
        redis: { status: 'down', message: 'ECONNREFUSED' },
        footballData: { status: 'down', message: 'Timeout' },
      },
      details: {
        database: { status: 'down', message: 'Connection refused Bearer secret-token-123' },
        redis: { status: 'down', message: 'ECONNREFUSED' },
        footballData: { status: 'down', message: 'Timeout' },
      },
    };
    const exception = new ServiceUnavailableException(terminusPayload);

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(mockResponse.json).toHaveBeenCalledWith(terminusPayload);
    const auditError = mockResponse.locals.auditError as {
      codigoEstado: number;
      mensaje: string;
    };
    expect(auditError.codigoEstado).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(auditError.mensaje).not.toContain('secret-token-123');
  });

  it('preserva payload Terminus 503 cuando error está vacío pero details es válido (fallback de resumen)', () => {
    const terminusPayload = {
      status: 'error',
      info: {},
      error: {},
      details: {
        memory_heap: { status: 'down', message: 'Heap exceeded 300MB' },
        memory_rss: { status: 'up' },
      },
    };
    const exception = new ServiceUnavailableException(terminusPayload);

    filter.catch(exception, mockHost);

    expect(mockResponse.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(mockResponse.json).toHaveBeenCalledWith(terminusPayload);
    expect(mockResponse.locals.auditError).toEqual(
      expect.objectContaining({
        codigoEstado: HttpStatus.SERVICE_UNAVAILABLE,
      }),
    );
  });

  it.each([
    [HttpStatus.BAD_REQUEST, 'Solicitud inválida'],
    [HttpStatus.UNAUTHORIZED, 'Token inválido'],
    [HttpStatus.FORBIDDEN, 'Acceso denegado'],
    [HttpStatus.NOT_FOUND, 'No encontrado'],
    [HttpStatus.INTERNAL_SERVER_ERROR, 'Error inesperado'],
    [HttpStatus.SERVICE_UNAVAILABLE, { message: 'Servicio en mantenimiento' }],
  ])(
    'mantiene envoltorio estándar { codigoEstado, mensaje, marcaDeTiempo } para HTTP %s sin estructura Terminus',
    (statusCode, payload) => {
      const exception = new HttpException(payload, statusCode);

      filter.catch(exception, mockHost);

      expect(mockResponse.status).toHaveBeenCalledWith(statusCode);
      expect(mockResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({
          codigoEstado: statusCode,
          mensaje: typeof payload === 'string' ? payload : payload.message,
          marcaDeTiempo: expect.any(String),
        }),
      );
    },
  );
});
