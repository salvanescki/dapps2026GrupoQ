import { UnauthorizedException } from '@nestjs/common';
import { JwtAuthGuard } from '../../../src/auth/jwt-auth.guard';

describe('JwtAuthGuard (Unit Tests)', () => {
  let guard: JwtAuthGuard;

  beforeEach(() => {
    guard = new JwtAuthGuard();
  });

  it('debe retornar el usuario autenticado cuando Passport resuelve un usuario válido sin error', () => {
    const usuarioValido = { id: 'usr-001', email: 'admin@test.com' };

    const resultado = guard.handleRequest(null, usuarioValido);

    expect(resultado).toEqual(usuarioValido);
  });

  it('debe propagar el error explícito previo cuando Passport o JwtStrategy envían una excepción', () => {
    const errorPrevio = new UnauthorizedException('Token inválido.');

    expect(() => guard.handleRequest(errorPrevio, null)).toThrow(errorPrevio);
    expect(() => guard.handleRequest(errorPrevio, { id: 'usr-001' })).toThrow(
      'Token inválido.',
    );
  });

  it('debe lanzar UnauthorizedException en español cuando no existe usuario autenticado (null, undefined o false)', () => {
    for (const usuarioAusente of [null, undefined, false]) {
      let errorCapturado: unknown;
      try {
        guard.handleRequest(null, usuarioAusente);
      } catch (err) {
        errorCapturado = err;
      }

      expect(errorCapturado).toBeInstanceOf(UnauthorizedException);
      expect((errorCapturado as UnauthorizedException).message).toBe(
        'No autenticado. Debe proporcionar un token Bearer válido.',
      );
    }
  });
});
