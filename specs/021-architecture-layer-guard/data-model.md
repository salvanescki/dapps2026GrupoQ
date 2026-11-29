# Data Model: Architecture Layer Guard

**Feature**: `021-architecture-layer-guard`
**Date**: 2026-11-29

> Esta feature no introduce entidades de base de datos ni modelos de dominio de negocio.
> El "modelo" es la estructura de configuración del verificador y los artefactos que produce.

---

## Entidades conceptuales del verificador

### Regla de capa (`LayerRule`)

Describe una frontera prohibida entre dos capas del sistema.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `name` | string | Identificador legible de la regla (ej. `"Regla-1-Dominio-puro"`) |
| `severity` | `"error"` | Siempre `"error"` — toda violación detiene el CI |
| `from.path` | RegExp | Patrón de ruta del archivo **origen** de la dependencia prohibida |
| `to.path` | RegExp | Patrón de ruta del archivo **destino** prohibido |
| `comment` | string | Descripción humana de la regla |

**Reglas definidas**:

| ID | Nombre | Origen (`from.path`) | Destino prohibido (`to.path`) |
|----|--------|----------------------|-------------------------------|
| Regla-1 | Dominio puro | `src/(domain\|scraping/domain)/` | `src/(controllers\|services\|data-access\|config)/` |
| Regla-2 | Controllers sin repositorios | `src/(controllers\|scraping/controllers)/` | `src/(data-access\|scraping/data-access)/` |
| Regla-3a | Services sin controllers | `src/(services\|scraping/services)/` salvo `SERVICIOS_CON_DTO_DE_CONTROLLERS` | `src/(controllers\|scraping/controllers)/` |
| Regla-3b | Services con deuda: solo DTOs | `SERVICIOS_CON_DTO_DE_CONTROLLERS` | `src/(controllers\|scraping/controllers)/` salvo `src/controllers/dto/` |
| Regla-3c | Services sin data-access | `src/(services\|scraping/services)/` salvo `SERVICIOS_CON_DATA_ACCESS` | `src/(data-access\|scraping/data-access)/` |
| Regla-4 | Data-access sin controllers ni services | `src/(data-access\|scraping/data-access)/` | `src/(controllers\|services\|scraping/(controllers\|services))/` |
| Regla-5 | Sin ciclos directos ni indirectos | `src/` (excluyendo `*.module.ts` y `*.orm-entity.ts`) | — (auto-detección de ciclos) |
| Regla-6a | Sin test en producción | `src/` | `test/` |
| Regla-6b | Sin devDependencies en producción | `src/` | dependencias `npm-dev` (excepto `express`) |

---

### Excepción de deuda técnica (`TechDebtException`)

Suprime el reporte de una violación específica y conocida.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `name` | string | Identificador de la constante (ej. `EXCEPCION_OMS_SERVICE_DATA_ACCESS`) |
| `comment` | string | Justificación de la deuda y plan de resolución |
| `from.path` | RegExp | Patrón exacto del archivo infractor (lo más específico posible) |
| `to.path` | RegExp | Patrón del destino que se permite por excepción |
| `severity` | — | No aplica: las excepciones no son reglas y nunca se insertan en `forbidden` |

**Implementación**: cada excepción es una constante string con el patrón exacto del archivo (y un comentario con la justificación). Las constantes se agrupan en arrays (`SERVICIOS_CON_DTO_DE_CONTROLLERS`, `SERVICIOS_CON_DATA_ACCESS`) que alimentan el `from.path` o `from.pathNot` de las reglas 3a, 3b y 3c. Quitar una constante de su array devuelve el archivo a la regla general, que lo reporta.

**Excepciones iniciales**:

| Constante | Archivo origen | Destino permitido | Reglas afectadas |
|-----------|---------------|-------------------|------------------|
| `EXCEPCION_AUTH_SERVICE_DTO` | `services/auth\.service\.ts` | `controllers/dto/` | Regla-3a (se exime) y Regla-3b (se somete) |
| `EXCEPCION_JUGADOR_SERVICE_DTO` | `services/jugador\.service\.ts` | `controllers/dto/` | Regla-3a y Regla-3b |
| `EXCEPCION_OMS_SERVICE_DTO` | `services/oms\.service\.ts` | `controllers/dto/` | Regla-3a y Regla-3b |
| `EXCEPCION_QUOTES_SERVICE_DTO` | `services/quotes\.service\.ts` | `controllers/dto/` | Regla-3a y Regla-3b |
| `EXCEPCION_OMS_SERVICE_DATA_ACCESS` | `services/oms\.service\.ts` | `data-access/` | Regla-3c |

---

### Resultado de verificación (`VerificationResult`)

Valor de retorno del CLI `depcruise` (manejado vía código de salida del proceso).

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `exitCode` | número | 0 = sin violaciones; distinto de 0 = cantidad de violaciones de severidad `error` |
| `stdout` | string | Reporte textual con lista de violaciones (reporter `err`) |
| Violación | struct | Nombre de regla + ruta de archivo origen + ruta de archivo destino |

---

### Fixture de test (`ArchitectureFixture`)

Mini-proyecto con su propio `src/` (las reglas matchean `^src/...` relativo al directorio de ejecución). El spec ejecuta el CLI con `cwd` en el fixture.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `path` | string | `test/unit/architecture/fixtures/violaciones/` o `.../permitidos/` |
| `package.json` | archivo | Sin campo `name`; en `violaciones` declara `ts-jest` en `devDependencies` |
| `src/` | directorio | Archivos mínimos con los imports que activan (o no) las reglas |

**Fixture `violaciones/`** (una violación por regla, más un servicio no listado):

| Archivo (bajo `src/`) | Regla | Import ilegal simulado |
|-----------------------|-------|------------------------|
| `domain/dominio-importa-controller.ts` | Regla-1 | Dominio importa desde `controllers/` |
| `controllers/controller-importa-data-access.ts` | Regla-2 | Controller importa desde `data-access/` |
| `services/importa-controller.ts` | Regla-3a | Service no listado importa desde `controllers/` |
| `services/otro.service.ts` | Regla-3a | Service no listado importa un DTO |
| `services/auth.service.ts` | Regla-3b | Service con deuda importa `controllers/` fuera de `dto/` |
| `services/importa-data-access.ts` | Regla-3c | Service importa desde `data-access/` |
| `data-access/repo-importa-service.ts` | Regla-4 | Data-access importa desde `services/` |
| `services/ciclo-a.ts` + `services/ciclo-b.ts` | Regla-5 | Ciclo directo A→B→A |
| `services/importa-test.ts` | Regla-6a | Importa `test/helper-test` |
| `services/importa-devdep.ts` | Regla-6b | Importa `ts-jest` (solo devDependency) |

**Fixture `permitidos/`** (debe pasar sin violaciones):

| Archivo (bajo `src/`) | Caso permitido |
|-----------------------|----------------|
| `controllers/cableado.module.ts` | `*.module.ts` dentro de una capa que importa `data-access/` |
| `services/auth.service.ts` | Servicio con excepción de DTO importa `controllers/dto/` |
| `services/oms.service.ts` | Servicio con excepciones de DTO y de `data-access` |
| `data-access/a.orm-entity.ts` + `b.orm-entity.ts` | Ciclo estructural de ORM |
| `auth/auth.module.ts` + `players/players.module.ts` | Ciclo estructural de módulos Nest |

---

## Artefactos de configuración (no entidades de datos)

### `.dependency-cruiser.cjs`

Archivo de configuración CommonJS en `backend/`. Estructura de alto nivel:

```
module.exports = {
  forbidden: [
    REGLA_1_DOMINIO_PURO,
    REGLA_2_CONTROLLERS_SIN_REPOS,
    REGLA_3A_SERVICES_SIN_CONTROLLERS,        // from.pathNot: SERVICIOS_CON_DTO_DE_CONTROLLERS
    REGLA_3B_SERVICES_CON_DEUDA_SOLO_DTO,     // from.path: SERVICIOS_CON_DTO_DE_CONTROLLERS
    REGLA_3C_SERVICES_SIN_DATA_ACCESS,        // from.pathNot: SERVICIOS_CON_DATA_ACCESS
    REGLA_4_DATA_ACCESS_LIMPIO,
    REGLA_5_SIN_CICLOS,
    REGLA_6A_SIN_TEST_EN_PRODUCCION,
    REGLA_6B_SIN_DEVDEPENDENCIES_EN_PRODUCCION,
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: path.resolve(__dirname, 'tsconfig.json') },
  },
};
```

### `whoscored-playwright.types.ts`

Archivo de tipos puro en `src/scraping/services/`. No importa ningún servicio. Exporta:
- `EquipoWhoScoredDescubierto` (interfaz o type alias)
- `EstructuraCompeticionWhoScored` (interfaz o type alias)

`whoscored-playwright.service.ts` agrega re-exports desde este archivo para mantener la API pública intacta.

