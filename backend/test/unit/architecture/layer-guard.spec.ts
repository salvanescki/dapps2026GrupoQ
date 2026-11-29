import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

jest.setTimeout(60000);

type TipoSalida = 'json' | 'err';

interface ResultadoVerificador {
  estado: number | null;
  salida: string;
}

interface ViolacionCruda {
  rule: { name: string };
  from: string;
  to: string;
  type: string;
}

const RAIZ_BACKEND = path.resolve(__dirname, '..', '..', '..');
const CLI = path.join(
  RAIZ_BACKEND,
  'node_modules',
  'dependency-cruiser',
  'bin',
  'dependency-cruise.mjs',
);
const CONFIG = path.join(RAIZ_BACKEND, '.dependency-cruiser.cjs');
const FIXTURES = path.join(__dirname, 'fixtures');

const VIOLACIONES_ESPERADAS = [
  'Regla-1-Dominio-puro src/domain/dominio-importa-controller.ts -> src/controllers/controller-destino.ts',
  'Regla-2-Controllers-sin-repos src/controllers/controller-importa-data-access.ts -> src/data-access/repo-destino.ts',
  'Regla-3a-Services-sin-controllers src/services/importa-controller.ts -> src/controllers/controller-destino.ts',
  'Regla-3a-Services-sin-controllers src/services/otro.service.ts -> src/controllers/dto/dto-destino.ts',
  'Regla-3b-Services-con-deuda-solo-dto src/services/auth.service.ts -> src/controllers/controller-destino.ts',
  'Regla-3c-Services-sin-data-access src/services/importa-data-access.ts -> src/data-access/repo-destino.ts',
  'Regla-4-Data-access-limpio src/data-access/repo-importa-service.ts -> src/services/service-destino.ts',
  'Regla-5-Sin-ciclos src/services/ciclo-a.ts <-> src/services/ciclo-b.ts',
  'Regla-6a-Sin-test-en-produccion src/services/importa-test.ts -> test/helper-test.ts',
  'Regla-6b-Sin-devdependencies-en-produccion src/services/importa-devdep.ts -> ts-jest',
];

function ejecutarVerificador(
  fixture: string,
  tipoSalida: TipoSalida,
): ResultadoVerificador {
  const resultado = spawnSync(
    process.execPath,
    [CLI, 'src', '--config', CONFIG, '--output-type', tipoSalida],
    { cwd: path.join(FIXTURES, fixture), encoding: 'utf8' },
  );
  if (resultado.error) {
    throw resultado.error;
  }
  return { estado: resultado.status, salida: resultado.stdout };
}

function leerViolaciones(salida: string): ViolacionCruda[] {
  return JSON.parse(salida).summary.violations;
}

function normalizar(violacion: ViolacionCruda): string {
  const regla = violacion.rule.name;
  if (violacion.type === 'cycle') {
    return `${regla} ${[violacion.from, violacion.to].sort().join(' <-> ')}`;
  }
  const destino = violacion.to.includes('node_modules/ts-jest')
    ? 'ts-jest'
    : violacion.to;
  return `${regla} ${violacion.from} -> ${destino}`;
}

describe('Verificador de arquitectura por capas', () => {
  let violacionesJson: ResultadoVerificador;
  let violacionesTexto: ResultadoVerificador;
  let permitidosTexto: ResultadoVerificador;

  beforeAll(() => {
    violacionesJson = ejecutarVerificador('violaciones', 'json');
    violacionesTexto = ejecutarVerificador('violaciones', 'err');
    permitidosTexto = ejecutarVerificador('permitidos', 'err');
  });

  describe('fixture con una violación por regla', () => {
    it('termina con código distinto de cero', () => {
      expect(violacionesTexto.estado).not.toBe(0);
    });

    it('reporta exactamente las violaciones esperadas y ninguna otra', () => {
      const reportadas = leerViolaciones(violacionesJson.salida)
        .map(normalizar)
        .sort();

      expect(reportadas).toEqual([...VIOLACIONES_ESPERADAS].sort());
    });

    it('identifica la regla y el archivo de origen en el reporte de texto', () => {
      for (const violacion of leerViolaciones(violacionesJson.salida)) {
        expect(violacionesTexto.salida).toContain(violacion.rule.name);
        expect(violacionesTexto.salida).toContain(violacion.from);
      }
    });
  });

  describe('fixture con composición, excepciones y ciclos estructurales', () => {
    it('termina con código cero', () => {
      expect(permitidosTexto.estado).toBe(0);
    });

    it('no reporta ninguna violación', () => {
      expect(permitidosTexto.salida).toContain(
        'no dependency violations found',
      );
    });
  });
});
