import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import { JwtAuthGuard } from '../../../src/auth/jwt-auth.guard';
import { ROLES_KEY } from '../../../src/common/decorators/roles.decorator';
import { RolesGuard } from '../../../src/common/guards/roles.guard';
import { MetricsController } from '../../../src/observability/controllers/metrics.controller';

describe('MetricsController Security Metadata & Delegation (Unit Tests)', () => {
  it('debe declarar explícitamente la ruta estática "metrics" mediante @Controller("metrics")', () => {
    const ruta = Reflect.getMetadata(PATH_METADATA, MetricsController);
    expect(ruta).toBe('metrics');
  });

  it('debe aplicar exactamente [JwtAuthGuard, RolesGuard] en ese orden a nivel de clase', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, MetricsController);
    expect(guards).toEqual([JwtAuthGuard, RolesGuard]);
  });

  it('debe declarar metadatos ROLES_KEY iguales a ["ADMIN"] a nivel de clase', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, MetricsController);
    expect(roles).toEqual(['ADMIN']);
  });

  it('debe delegar index(response) intacto a PrometheusController.prototype.index', async () => {
    const spyBaseIndex = jest
      .spyOn(PrometheusController.prototype, 'index')
      .mockResolvedValue('# HELP process_cpu_user_seconds_total mock\n');

    try {
      const controller = new MetricsController();
      const mockResponse = { header: jest.fn() } as any;

      const resultado = await controller.index(mockResponse);

      expect(spyBaseIndex).toHaveBeenCalledTimes(1);
      expect(spyBaseIndex).toHaveBeenCalledWith(mockResponse);
      expect(resultado).toBe('# HELP process_cpu_user_seconds_total mock\n');
    } finally {
      spyBaseIndex.mockRestore();
    }
  });
});
