import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';

function crearHostMock() {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const response: {
    status: jest.Mock;
    locals: Record<string, any>;
  } = {
    status,
    locals: {},
  };

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  return { host, response, status, json };
}

describe('HttpExceptionFilter — serialización segura de errores Terminus 503', () => {
  const filter = new HttpExceptionFilter();

  it('serializa objetos planos, arrays y estructuras anidadas en error[dep].message sin [object Object]', () => {
    const payload = {
      status: 'error',
      info: {},
      error: {
        database: { status: 'down', message: { codigo: 'ECONNREFUSED', puerto: 5432 } },
        redis: { status: 'down', message: ['timeout', 'socket closed'] },
        externo: {
          status: 'down',
          message: { origen: { proveedor: 'football-data', status: 503 } },
        },
      },
      details: {
        database: { status: 'down' },
        redis: { status: 'down' },
        externo: { status: 'down' },
      },
    };

    const exception = new HttpException(payload, HttpStatus.SERVICE_UNAVAILABLE);
    const { host, response, status, json } = crearHostMock();

    filter.catch(exception, host);

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith(payload);
    expect(response.locals.auditError.codigoEstado).toBe(
      HttpStatus.SERVICE_UNAVAILABLE,
    );
    const mensajeAuditado: string = response.locals.auditError.mensaje;
    expect(mensajeAuditado).not.toContain('[object Object]');
    expect(mensajeAuditado).toContain('database: {"codigo":"ECONNREFUSED","puerto":5432}');
    expect(mensajeAuditado).toContain('redis: ["timeout","socket closed"]');
    expect(mensajeAuditado).toContain(
      'externo: {"origen":{"proveedor":"football-data","status":503}}',
    );
  });

  it('usa fallback "down" sin lanzar excepciones secundarias ante referencias circulares, null o undefined', () => {
    const circular: Record<string, unknown> = { servicio: 'redis' };
    circular.self = circular;

    const payload = {
      status: 'error',
      info: {},
      error: {
        redis: { status: 'down', message: circular },
        db: { status: 'down', message: null },
        api: { status: 'down', message: undefined },
      },
      details: {
        redis: { status: 'down' },
        db: { status: 'down' },
        api: { status: 'down' },
      },
    };

    const exception = new HttpException(payload, HttpStatus.SERVICE_UNAVAILABLE);
    const { host, response, status, json } = crearHostMock();

    expect(() => filter.catch(exception, host)).not.toThrow();
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith(payload);
    expect(response.locals.auditError.mensaje).toBe(
      'redis: down; db: down; api: down',
    );
    expect(response.locals.auditError.mensaje).not.toContain('[object Object]');
  });
});
