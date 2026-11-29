const path = require('node:path');

const COMPOSICION = ['\\.module\\.ts$', '^src/main\\.ts$'];

const CAPAS = {
  dominio: '^src/(domain|scraping/domain)/',
  controllers: '^src/(controllers|scraping/controllers)/',
  services: '^src/(services|scraping/services)/',
  dataAccess: '^src/(data-access|scraping/data-access)/',
  config: '^src/config/',
};

const DTOS_DE_CONTROLLERS = '^src/controllers/dto/';

// Deuda técnica: importa DTOs de controllers/dto. Quitar al mover los DTOs fuera de la capa de presentación.
const EXCEPCION_AUTH_SERVICE_DTO = '^src/services/auth\\.service\\.ts$';

// Deuda técnica: importa DTOs de controllers/dto. Quitar al mover los DTOs fuera de la capa de presentación.
const EXCEPCION_JUGADOR_SERVICE_DTO = '^src/services/jugador\\.service\\.ts$';

// Deuda técnica: importa DTOs de controllers/dto. Quitar al mover los DTOs fuera de la capa de presentación.
const EXCEPCION_OMS_SERVICE_DTO = '^src/services/oms\\.service\\.ts$';

// Deuda técnica: importa DTOs de controllers/dto. Quitar al mover los DTOs fuera de la capa de presentación.
const EXCEPCION_QUOTES_SERVICE_DTO = '^src/services/quotes\\.service\\.ts$';

// Deuda técnica: usa entidades ORM y mappers de data-access. Quitar al encapsular el acceso detrás de repositorios del dominio.
const EXCEPCION_OMS_SERVICE_DATA_ACCESS = '^src/services/oms\\.service\\.ts$';

const SERVICIOS_CON_DTO_DE_CONTROLLERS = [
  EXCEPCION_AUTH_SERVICE_DTO,
  EXCEPCION_JUGADOR_SERVICE_DTO,
  EXCEPCION_OMS_SERVICE_DTO,
  EXCEPCION_QUOTES_SERVICE_DTO,
];

const SERVICIOS_CON_DATA_ACCESS = [EXCEPCION_OMS_SERVICE_DATA_ACCESS];

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'Regla-1-Dominio-puro',
      severity: 'error',
      from: { path: CAPAS.dominio, pathNot: COMPOSICION },
      to: {
        path: [CAPAS.controllers, CAPAS.services, CAPAS.dataAccess, CAPAS.config],
      },
    },
    {
      name: 'Regla-2-Controllers-sin-repos',
      severity: 'error',
      from: { path: CAPAS.controllers, pathNot: COMPOSICION },
      to: { path: CAPAS.dataAccess },
    },
    {
      name: 'Regla-3a-Services-sin-controllers',
      severity: 'error',
      from: {
        path: CAPAS.services,
        pathNot: [...COMPOSICION, ...SERVICIOS_CON_DTO_DE_CONTROLLERS],
      },
      to: { path: CAPAS.controllers },
    },
    {
      name: 'Regla-3b-Services-con-deuda-solo-dto',
      severity: 'error',
      from: { path: SERVICIOS_CON_DTO_DE_CONTROLLERS },
      to: { path: CAPAS.controllers, pathNot: DTOS_DE_CONTROLLERS },
    },
    {
      name: 'Regla-3c-Services-sin-data-access',
      severity: 'error',
      from: {
        path: CAPAS.services,
        pathNot: [...COMPOSICION, ...SERVICIOS_CON_DATA_ACCESS],
      },
      to: { path: CAPAS.dataAccess },
    },
    {
      name: 'Regla-4-Data-access-limpio',
      severity: 'error',
      from: { path: CAPAS.dataAccess, pathNot: COMPOSICION },
      to: { path: [CAPAS.controllers, CAPAS.services] },
    },
    {
      name: 'Regla-5-Sin-ciclos',
      severity: 'error',
      // Los ciclos entre módulos Nest (forwardRef) y entre entidades ORM (relaciones bidireccionales) son estructurales.
      from: { pathNot: ['\\.module\\.ts$', '\\.orm-entity\\.ts$'] },
      to: { circular: true },
    },
    {
      name: 'Regla-6a-Sin-test-en-produccion',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '^test/' },
    },
    {
      name: 'Regla-6b-Sin-devdependencies-en-produccion',
      severity: 'error',
      from: { path: '^src/' },
      // express se usa solo como tipo y su runtime lo provee @nestjs/platform-express.
      to: { dependencyTypes: ['npm-dev'], pathNot: '(^|/)node_modules/express/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: path.resolve(__dirname, 'tsconfig.json') },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};
