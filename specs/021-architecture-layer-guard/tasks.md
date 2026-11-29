# Tasks: Architecture Layer Guard

**Input**: Design documents from `specs/021-architecture-layer-guard/`

**Prerequisites**: [plan.md](./plan.md) · [spec.md](./spec.md) · [research.md](./research.md) · [data-model.md](./data-model.md) · [contracts/arch-cli-contract.md](./contracts/arch-cli-contract.md) · [quickstart.md](./quickstart.md)

**Organization**: Tareas agrupadas por historia de usuario para permitir implementación y testing independientes.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Puede ejecutarse en paralelo (distintos archivos, sin dependencias entre sí)
- **[Story]**: Historia de usuario a la que pertenece la tarea (US1, US2, US3)

---

## Phase 1: Setup (Infraestructura compartida)

**Purpose**: Instalar la dependencia y preparar los artefactos de configuración base que son prerrequisito para todo lo demás.

- [x] T001 Instalar `dependency-cruiser` como devDependency con la versión fijada a la serie 16: `npm install --save-dev dependency-cruiser@^16.10.4` desde `backend/`. **No** instalar sin versión: la `18.x` exige Node `^22 || ^24` y el CI usa Node 20. Confirmar que `package.json` y `package-lock.json` quedan actualizados (el CI usa `npm ci`)
- [x] T002 Crear `backend/.dependency-cruiser.cjs` con el esqueleto básico: `forbidden: []` y `options` con `doNotFollow: { path: 'node_modules' }`, `tsPreCompilationDeps: true`, `tsConfig: { fileName: path.resolve(__dirname, 'tsconfig.json') }` y `enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default'] }`. No usar `includeOnly` ni `exclude`: ocultarían `test/` y `node_modules` del grafo e invalidarían la Regla-6
- [x] T003 Agregar el script `"test:arch": "depcruise src --config .dependency-cruiser.cjs"` en la sección `scripts` de `backend/package.json` (se hace después de T001 porque ambos tocan el mismo archivo)
- [x] T004 [P] Crear los directorios de fixtures `backend/test/unit/architecture/fixtures/violaciones/` y `backend/test/unit/architecture/fixtures/permitidos/`

**Checkpoint**: `npm run test:arch` desde `backend/` termina con código 0 (sin reglas aún, sin violaciones).

---

## Phase 2: Foundational (Prerrequisitos bloqueantes)

**Purpose**: Resolver el ciclo de servicios y definir todas las reglas y excepciones en la configuración antes de escribir los tests o integrar el CI. Esta fase DEBE completarse antes de cualquier historia de usuario.

> **⚠️ CRÍTICO**: Las fases US1, US2 y US3 no pueden comenzar hasta que esta fase esté completa.

- [x] T005 Extraer las interfaces `EquipoWhoScoredDescubierto` y `EstructuraCompeticionWhoScored` de `backend/src/scraping/services/whoscored-playwright.service.ts` al nuevo archivo `backend/src/scraping/services/whoscored-playwright.types.ts`. Ambas dependen solo de tipos primitivos y entre sí; el archivo nuevo no importa ningún servicio
- [x] T006 En `backend/src/scraping/services/whoscored-playwright.service.ts`, importar esas interfaces desde `./whoscored-playwright.types` para uso interno y agregar el re-export `export type { EquipoWhoScoredDescubierto, EstructuraCompeticionWhoScored } from './whoscored-playwright.types';`. El re-export es obligatorio: `backend/test/unit/scraping/scraping-cache.service.spec.ts` importa `EstructuraCompeticionWhoScored` desde el servicio y no puede editarse
- [x] T007 Actualizar `backend/src/scraping/services/scraping-cache.service.ts` para importar ambas interfaces desde `./whoscored-playwright.types` en lugar de `./whoscored-playwright.service`, eliminando el ciclo
- [x] T008 Verificar la no-regresión de T005–T007: `npm run build` y `npm run test:unit` desde `backend/` pasan sin modificar ningún test
- [x] T009 Definir en `backend/.dependency-cruiser.cjs` las constantes compartidas:
  - `COMPOSICION = ['\\.module\\.ts$', '^src/main\\.ts$']`
  - `CAPAS` con los patrones `dominio` (`^src/(domain|scraping/domain)/`), `controllers` (`^src/(controllers|scraping/controllers)/`), `services` (`^src/(services|scraping/services)/`), `dataAccess` (`^src/(data-access|scraping/data-access)/`) y `config` (`^src/config/`)
  - `DTOS_DE_CONTROLLERS = '^src/controllers/dto/'`
  - Una constante string por excepción, cada una con el patrón exacto del archivo y un comentario en español con la justificación y el criterio de eliminación: `EXCEPCION_AUTH_SERVICE_DTO` (`^src/services/auth\\.service\\.ts$`), `EXCEPCION_JUGADOR_SERVICE_DTO`, `EXCEPCION_OMS_SERVICE_DTO`, `EXCEPCION_QUOTES_SERVICE_DTO` y `EXCEPCION_OMS_SERVICE_DATA_ACCESS`
  - Dos arrays derivados: `SERVICIOS_CON_DTO_DE_CONTROLLERS = [las cuatro *_DTO]` y `SERVICIOS_CON_DATA_ACCESS = [EXCEPCION_OMS_SERVICE_DATA_ACCESS]`

  Las excepciones **nunca** se insertan en `forbidden`: todo lo que está ahí es una prohibición. Se usan solo como listas que alimentan `from.pathNot` o `from.path` de las reglas
- [x] T010 Implementar **Regla-1** `Regla-1-Dominio-puro` en `backend/.dependency-cruiser.cjs`: `from.path` = `CAPAS.dominio`, `from.pathNot` = `COMPOSICION`, `to.path` = `[CAPAS.controllers, CAPAS.services, CAPAS.dataAccess, CAPAS.config]`, `severity: 'error'`. No lleva excepciones
- [x] T011 Implementar **Regla-2** `Regla-2-Controllers-sin-repos`: `from.path` = `CAPAS.controllers`, `from.pathNot` = `COMPOSICION`, `to.path` = `CAPAS.dataAccess`, `severity: 'error'`
- [x] T012 Implementar **Regla-3** como tres reglas separadas, para que cada excepción se pueda quitar sin afectar las demás y para que un servicio no listado quede sujeto a la regla completa:
  - `Regla-3a-Services-sin-controllers`: `from.path` = `CAPAS.services`, `from.pathNot` = `[...COMPOSICION, ...SERVICIOS_CON_DTO_DE_CONTROLLERS]`, `to.path` = `CAPAS.controllers`. Prohíbe a todo servicio no listado importar cualquier archivo de controllers, incluido `controllers/dto`
  - `Regla-3b-Services-con-deuda-solo-dto`: `from.path` = `SERVICIOS_CON_DTO_DE_CONTROLLERS`, `to.path` = `CAPAS.controllers`, `to.pathNot` = `DTOS_DE_CONTROLLERS`. Los servicios con deuda pueden importar solo `controllers/dto`, no el resto de controllers
  - `Regla-3c-Services-sin-data-access`: `from.path` = `CAPAS.services`, `from.pathNot` = `[...COMPOSICION, ...SERVICIOS_CON_DATA_ACCESS]`, `to.path` = `CAPAS.dataAccess`

  Todas con `severity: 'error'`. Quitar un archivo de su lista lo devuelve a la regla general y se reporta
- [x] T013 Implementar **Regla-4** `Regla-4-Data-access-limpio`: `from.path` = `CAPAS.dataAccess`, `from.pathNot` = `COMPOSICION`, `to.path` = `[CAPAS.controllers, CAPAS.services]`, `severity: 'error'`
- [x] T014 Implementar **Regla-5** `Regla-5-Sin-ciclos`: `from.pathNot` = `['\\.module\\.ts$', '\\.orm-entity\\.ts$']`, `to.circular` = `true`, `severity: 'error'`. Con comentario que explique que los ciclos entre módulos Nest (`forwardRef`) y entre entidades ORM (relaciones bidireccionales) son estructurales
- [x] T015 Implementar **Regla-6** en dos reglas con `severity: 'error'`:
  - `Regla-6a-Sin-test-en-produccion`: `from.path` = `^src/`, `to.path` = `^test/`
  - `Regla-6b-Sin-devdependencies-en-produccion`: `from.path` = `^src/`, `to.dependencyTypes` = `['npm-dev']`, `to.pathNot` = `(^|/)node_modules/express/`. El patrón **debe** llevar `(^|/)`: la ruta resuelta llega como `node_modules/express/index.js`, sin barra inicial. Comentario: `express` se usa solo como tipo y su runtime lo provee `@nestjs/platform-express`
- [x] T016 Ejecutar `npm run test:arch` desde `backend/` y verificar que termina con código 0 sobre el código actual. Sobre `src/` solo deben quedar excepciones ya registradas; si aparece cualquier otra violación, detenerse y reportarla antes de continuar (no agregar excepciones nuevas sin avisar)

**Checkpoint**: `npm run test:arch` pasa con código 0. Las reglas están activas. El ciclo de scraping está resuelto.

---

## Phase 3: User Story 1 — Detección local de dependencias ilegales (Priority: P1) 🎯 MVP

**Goal**: El desarrollador puede ejecutar `npm run test:arch` y detectar dependencias ilegales antes de un merge.

**Independent Test**: Introducir un import ilegal en un archivo de dominio, ejecutar `npm run test:arch`, verificar que falla con código distinto de 0 e identifica la regla y el archivo. Revertir el cambio.

### Fixtures (mini-proyectos con su propio `src/`)

Los fixtures **no** son archivos sueltos: cada directorio es un mini-proyecto con su propio `src/`, porque las reglas matchean `^src/...` relativo al directorio de ejecución. El spec ejecuta el CLI con `cwd` en el fixture. Se ubican dentro de `backend/test/` para que la resolución de módulos suba hasta `backend/node_modules`. Los nombres de archivo no terminan en `.spec.ts` para que Jest no los tome como tests.

- [x] T017 [P] [US1] Crear `backend/test/unit/architecture/fixtures/violaciones/package.json` con `{ "devDependencies": { "ts-jest": "*" } }`, **sin campo `name`** (evita colisiones de paquete duplicado en Jest), y `.../permitidos/package.json` con `{}`
- [x] T018 [P] [US1] Crear en `fixtures/violaciones/src/` los destinos y los orígenes ilegales para las Reglas 1, 2, 4 y 3:
  - Destinos sin imports: `controllers/controller-destino.ts`, `controllers/dto/dto-destino.ts`, `data-access/repo-destino.ts`, `services/service-destino.ts`
  - `domain/dominio-importa-controller.ts` → `../controllers/controller-destino` (Regla-1)
  - `controllers/controller-importa-data-access.ts` → `../data-access/repo-destino` (Regla-2)
  - `data-access/repo-importa-service.ts` → `../services/service-destino` (Regla-4)
  - `services/importa-controller.ts` → `../controllers/controller-destino` (Regla-3a)
  - `services/otro.service.ts` → `../controllers/dto/dto-destino` (Regla-3a: un servicio no listado no puede importar ni siquiera DTOs; demuestra que las excepciones son por archivo)
  - `services/auth.service.ts` → `../controllers/controller-destino` (Regla-3b: servicio con deuda, destino distinto de `controllers/dto`)
  - `services/importa-data-access.ts` → `../data-access/repo-destino` (Regla-3c)
- [x] T019 [P] [US1] Crear en `fixtures/violaciones/` los casos de Regla-5 y Regla-6:
  - `src/services/ciclo-a.ts` ↔ `src/services/ciclo-b.ts`, que se importan mutuamente (Regla-5)
  - `test/helper-test.ts` (sin imports) y `src/services/importa-test.ts` → `../../test/helper-test` (Regla-6a)
  - `src/services/importa-devdep.ts` con `import 'ts-jest';` (Regla-6b)
- [x] T020 [P] [US1] Crear en `fixtures/permitidos/src/` los casos que no deben reportar nada:
  - Destinos sin imports: `controllers/dto/dto-destino.ts`, `data-access/repo-destino.ts`
  - `controllers/cableado.module.ts` → `../data-access/repo-destino` (composición: un `*.module.ts` dentro de una capa)
  - `services/auth.service.ts` → `../controllers/dto/dto-destino` (excepción de DTO)
  - `services/oms.service.ts` → `../controllers/dto/dto-destino` y `../data-access/repo-destino` (excepciones de DTO y de data-access)
  - `data-access/a.orm-entity.ts` ↔ `data-access/b.orm-entity.ts`, que se importan mutuamente (ciclo estructural de ORM)
  - `auth/auth.module.ts` ↔ `players/players.module.ts`, que se importan mutuamente (ciclo estructural de módulos)

### Spec principal

- [x] T021 [US1] Crear `backend/test/unit/architecture/layer-guard.spec.ts` (depende de T017–T020). Debe:
  - Declarar `jest.setTimeout(60000)`: cada ejecución del CLI tarda unos 3–5 s y `npm run test:unit` no define `--testTimeout`
  - Ejecutar el CLI con `spawnSync(process.execPath, [<backend>/node_modules/dependency-cruiser/bin/dependency-cruise.mjs, 'src', '--config', <backend>/.dependency-cruiser.cjs, ...], { cwd: <fixture>, encoding: 'utf8' })`, resolviendo rutas con `path.resolve(__dirname, ...)`. No usar `npm run` ni depender de un shell
  - Hacer **tres** ejecuciones en total: `violaciones` con `--output-type json`, `violaciones` con el reporter de texto (`err`) y `permitidos` con el reporter de texto (`err`). El código de salida solo se afirma sobre las ejecuciones de texto: con `--output-type json` el CLI termina con código 0 aunque haya violaciones
  - `violaciones` (JSON): el conjunto de `summary.violations` normalizado como `(regla, origen, destino)` es igual exactamente al esperado de T018 y T019, sin violaciones extra: Regla-1, Regla-2, Regla-3a (×2), Regla-3b, Regla-3c, Regla-4, Regla-5 (una sola violación para el ciclo, normalizada como par no ordenado), Regla-6a y Regla-6b
  - `violaciones` (texto): código de salida distinto de 0 (el CLI devuelve la cantidad de errores, no 1) y `stdout` contiene el nombre de cada regla y el archivo de origen (FR-003)
  - `permitidos` (texto): código de salida 0 y `stdout` contiene `no dependency violations found`

**Checkpoint**: `npm run test:unit -- --testPathPattern=architecture` → `PASS test/unit/architecture/layer-guard.spec.ts`. `npm run test:arch` sigue pasando con código 0 sobre `src/`.

---

## Phase 4: User Story 2 — Bloqueo automático en CI (Priority: P2)

**Goal**: El pipeline de CI rechaza automáticamente cualquier PR que introduzca una nueva violación de capas.

**Independent Test**: Agregar el step en `ci.yml`, crear un PR de prueba con violación deliberada y verificar que el job `Backend` falla en el step `Verify architecture`.

- [x] T022 [US2] Agregar el step `Verify architecture` en el job `Backend` de `.github/workflows/ci.yml`, **después** del step `Install dependencies` y **antes** del step `Run tests with coverage`:
  ```yaml
        - name: Verify architecture
          run: npm run test:arch
  ```
  El job ya define `working-directory: backend`; no requiere configuración adicional

**Checkpoint**: Push de una rama con el step agregado y sin violaciones → el job `Backend` pasa el nuevo step. Opcionalmente, un PR de prueba con violación deliberada → el job falla en `Verify architecture`.

---

## Phase 5: User Story 3 — Gestión aislada de excepciones (Priority: P3)

**Goal**: Cada excepción de deuda técnica puede eliminarse individualmente sin afectar las demás reglas ni excepciones.

**Independent Test**: Quitar `EXCEPCION_JUGADOR_SERVICE_DTO` del array `SERVICIOS_CON_DTO_DE_CONTROLLERS`, ejecutar `npm run test:arch` y verificar que solo se reporta `Regla-3a` sobre `jugador.service.ts`; restaurarla y verificar que vuelve a pasar.

- [x] T023 [US3] Revisar `.dependency-cruiser.cjs` y confirmar que cada una de las cinco excepciones es una constante `const` independiente, con su comentario de justificación, que aparece en un solo array (`SERVICIOS_CON_DTO_DE_CONTROLLERS` o `SERVICIOS_CON_DATA_ACCESS`) y que **ninguna** está en `forbidden`. Corregir cualquier fusión de dos excepciones en una misma constante
- [x] T024 [US3] Verificar manualmente el aislamiento (quickstart, escenario 5): quitar de a una cada excepción y comprobar que `test:arch` reporta exactamente las violaciones de ese archivo: para `EXCEPCION_JUGADOR_SERVICE_DTO`, `Regla-3a` sobre `jugador.service.ts`; para `EXCEPCION_OMS_SERVICE_DATA_ACCESS`, `Regla-3c` sobre `oms.service.ts` (una línea por cada import de `data-access`); restaurar después de cada prueba

**Checkpoint**: Cada excepción quitada produce solo sus violaciones, sin efecto sobre las demás.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Validaciones finales y verificación end-to-end de los escenarios del quickstart.

- [ ] T025 [P] Ejecutar los escenarios de `specs/021-architecture-layer-guard/quickstart.md` y verificar que todos producen el resultado esperado
- [ ] T026 [P] Ejecutar `npm run test:cov -- --runInBand --testTimeout=60000` desde `backend/` (la misma invocación que el CI) y confirmar que el spec nuevo pasa y que los umbrales de cobertura se mantienen. Los tests de integración con Testcontainers requieren Docker; si no está disponible, ejecutar al menos `npm run test:unit:cov`
- [x] T027 [P] Verificar que `npm run build` desde `backend/` compila sin errores y que `nest build` no incluye los fixtures (`tsconfig.build.json` ya excluye `test`)
- [x] T028 Modificar el script `test:all` de `backend/package.json` para que ejecute `npm run test:arch` antes de `npm run test:unit`. Registrar explícitamente que no hay cambios de API y que la colección de Postman no requiere actualización (DoD #3)

---

## Dependencies & Execution Order

### Phase Dependencies

```
Phase 1: Setup         → Sin dependencias — comenzar de inmediato
Phase 2: Foundational  → Depende de Phase 1 — BLOQUEA todas las historias de usuario
Phase 3 (US1)          → Depende de Phase 2
Phase 4 (US2)          → Depende de Phase 2 (y de Phase 3 recomendado, para tener reglas validadas)
Phase 5 (US3)          → Depende de Phase 2
Phase 6: Polish        → Depende de Phases 3, 4 y 5
```

### Dentro de cada fase

- Phase 1: T001 → T002 → T003 son secuenciales (T001 y T003 tocan `package.json`). T004 es [P].
- Phase 2: T005 → T006 → T007 → T008 son secuenciales. T009–T015 editan el mismo archivo: hacerlos de a una, ejecutando `npm run test:arch` entre reglas para detectar falsos positivos. T016 al final.
- Phase 3: T017–T020 son [P] entre sí; T021 depende de todos.
- Phase 4 y Phase 5 son independientes entre sí.
- Phase 6: T025, T026 y T027 son [P]; T028 al final.

---

## Implementation Strategy

### MVP First (User Story 1)

1. **Phase 1** y **Phase 2**: dependencia, ciclo, reglas y excepciones; `test:arch` pasa en `src/`.
2. **Phase 3 (US1)**: fixtures y spec.
3. **STOP y VALIDAR**: `npm run test:unit -- --testPathPattern=architecture` y `npm run test:arch` pasan.

### Incremental Delivery

1. Setup + Foundational → herramienta configurada y validada en el código actual.
2. US1 → spec con fixtures.
3. US2 → protección en PRs.
4. US3 → excepciones aisladas y verificadas.
5. Polish → validación end-to-end.

---

## Notes

- **No modificar** ningún archivo de `src/` más allá de T005–T007. **No modificar** tests existentes bajo ninguna circunstancia.
- **Nunca commitear**: dejar los cambios sin commitear.
- Si durante Phase 2 aparecen violaciones no previstas, no ignorarlas ni agregar excepciones sin avisar al usuario.
- Los comentarios del config se justifican solo en las excepciones (deuda técnica y ciclos estructurales), no en las reglas.
- Colección Postman: sin cambios de API → registrar la validación en T028 conforme al DoD constitucional.
