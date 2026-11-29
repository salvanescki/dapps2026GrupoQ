# Research: Architecture Layer Guard

**Feature**: `021-architecture-layer-guard`
**Date**: 2026-11-29

---

## 1. Herramienta de análisis: dependency-cruiser

**Decision**: Usar `dependency-cruiser` (paquete npm `dependency-cruiser`) como motor de verificación de capas.

**Rationale**:
- Soporte nativo de TypeScript con `tsPreCompilationDeps: true`, que resuelve path-aliases del `tsconfig.json` antes de compilar — necesario porque el proyecto usa `@src/*`, `@domain/*`, `@controllers/*`, etc.
- Permite definir reglas named (`name`, `severity: "error"`) y excepciones (`allowedFrom`, `allowedTo`, patterns) en un único archivo `.cjs`.
- El CLI `depcruise` termina con código de salida 1 cuando hay errores, lo que habilita el fallo del CI sin scripts adicionales.
- Tiene reporte por defecto en texto legible (reporter `err`) con nombre de regla y archivos infractores.
- Alternativas evaluadas: `eslint-plugin-import` (no detecta ciclos multi-hop, reglas por directorio difíciles de expresar), `madge` (solo detecta ciclos, no reglas de capas), `ts-morph` (requeriría escribir el verificador desde cero).

**Alternatives considered**:
- `eslint-plugin-boundaries`: posible, pero requiere configuración de ESLint adicional y el proyecto no tiene ESLint configurado actualmente.
- Solución propia con `ts-morph`: mayor flexibilidad pero alto costo de mantenimiento.

---

## 2. Formato de configuración: `.dependency-cruiser.cjs`

**Decision**: Archivo `.dependency-cruiser.cjs` (CommonJS, extensión `.cjs`) en la raíz de `backend/`.

**Rationale**:
- El `package.json` del backend no declara `"type": "module"`, por lo que `.js` sería CommonJS por defecto. Sin embargo, usar `.cjs` hace explícita la intención y evita conflictos si en el futuro se migra a ESM.
- dependency-cruiser espera un objeto exportado con `module.exports = { ... }`.
- Ubicar el archivo en raíz de `backend/` permite invocar el CLI con `npx depcruise src --config .dependency-cruiser.cjs` desde el working-directory del job CI (que ya tiene `working-directory: backend`).

---

## 3. Resolución de path-aliases TypeScript

**Decision**: Configurar `options.tsConfig.fileName` con ruta absoluta usando `path.join(__dirname, 'tsconfig.json')` dentro del `.dependency-cruiser.cjs`.

**Rationale**:
- El tsconfig define aliases (`@src/*`, `@domain/*`, `@controllers/*`, `@data-access/*`, `@services/*`) que dependency-cruiser debe conocer para resolver los imports correctamente.
- Usar `path.join(__dirname, 'tsconfig.json')` garantiza que la ruta funcione tanto cuando se invoca desde la raíz del backend como desde subdirectorios (ej. `npx jest` en test).
- `tsPreCompilationDeps: true` hace que dependency-cruiser analice los imports tal como los escribe el desarrollador (antes de la compilación), lo que es más preciso para verificar violaciones de capas.

---

## 4. Reglas y estructura de excepciones

**Decision**: Definir cada regla como un objeto `{ name, severity: "error", from: { path }, to: { path } }` en el array `forbidden`. Cada excepción de deuda técnica es una **constante string aislada** con el patrón exacto del archivo y un comentario de justificación. Las constantes se agrupan en arrays (`SERVICIOS_CON_DTO_DE_CONTROLLERS`, `SERVICIOS_CON_DATA_ACCESS`) que alimentan el `from.path` o el `from.pathNot` de las reglas. **Las excepciones nunca se insertan en `forbidden`**: todo lo que está ahí es una prohibición y un objeto de excepción allí marcaría esos imports como violaciones.

**Regla-3 en tres reglas**: `Regla-3a-Services-sin-controllers` (servicios no listados, prohíbe todo `controllers`, incluido `dto`), `Regla-3b-Services-con-deuda-solo-dto` (servicios listados, prohíbe `controllers` salvo `controllers/dto`) y `Regla-3c-Services-sin-data-access` (todos salvo `oms.service`). Un lookahead global `(?!dto/)` en una sola regla permitiría DTOs a cualquier servicio y dejaría las excepciones sin efecto.

**Rationale**:
- Constantes aisladas permiten eliminar una excepción con un solo borrado de línea sin tocar las demás reglas.
- El campo `comment` documenta la justificación de la deuda directamente en el código.
- Patrón `from.path` / `to.path` acepta expresiones regulares, lo que permite limitar excepciones a archivos específicos (ej. solo `oms\\.service\\.ts`) en lugar de eximir toda la capa.

**Excepciones iniciales a registrar**:

| Constante | Regla afectada | Origen | Destino permitido | Justificación |
|-----------|---------------|--------|-------------------|---------------|
| `EXCEPCION_AUTH_SERVICE_DTO` | Regla-3 | `src/services/auth.service.ts` | `src/controllers/dto/` | Deuda técnica: auth.service importa DTOs de controllers |
| `EXCEPCION_JUGADOR_SERVICE_DTO` | Regla-3 | `src/services/jugador.service.ts` | `src/controllers/dto/` | Deuda técnica: jugador.service importa DTOs de controllers |
| `EXCEPCION_OMS_SERVICE_DTO` | Regla-3 | `src/services/oms.service.ts` | `src/controllers/dto/` | Deuda técnica: oms.service importa DTOs de controllers |
| `EXCEPCION_QUOTES_SERVICE_DTO` | Regla-3 | `src/services/quotes.service.ts` | `src/controllers/dto/` | Deuda técnica: quotes.service importa DTOs de controllers |
| `EXCEPCION_OMS_SERVICE_DATA_ACCESS` | Regla-3 | `src/services/oms.service.ts` | `src/data-access/` | Deuda técnica: oms.service accede directamente a ORM entities para transacciones |

---

## 5. Excepciones estructurales de NestJS / TypeORM (Regla-5 ciclos)

**Decision**: Eximir de la detección de ciclos los archivos que siguen patrones `*.module.ts` y `*.orm-entity.ts` como **origen**.

**Rationale**:
- Los `*.module.ts` de NestJS referencian providers de múltiples capas para el inyector de dependencias; esto genera ciclos de importación estáticos artificiales que no representan acoplamiento de negocio.
- Los `*.orm-entity.ts` de TypeORM frecuentemente se referencian mutuamente mediante relaciones `@OneToMany` / `@ManyToOne`, generando ciclos estructurales inevitables.
- La exención se aplica solo cuando el archivo **es origen** del ciclo, no cuando es destino, para seguir detectando ciclos en código de negocio que apunte a estas entidades.

---

## 6. Resolución del ciclo scraping-cache.service ↔ whoscored-playwright.service

**Decision**: Crear `src/scraping/services/whoscored-playwright.types.ts` con las interfaces/tipos `EquipoWhoScoredDescubierto` y `EstructuraCompeticionWhoScored`. Ambos servicios importan desde este nuevo archivo de tipos. `whoscored-playwright.service.ts` mantiene un re-export (`export { EquipoWhoScoredDescubierto, EstructuraCompeticionWhoScored } from './whoscored-playwright.types'`) para no romper tests existentes que importen desde el servicio.

**Rationale**:
- Elimina el ciclo directo sin modificar contratos de test existentes.
- El archivo de tipos puro no tiene dependencias de otros servicios, rompiendo el ciclo.
- El re-export es un cambio no-breaking: los consumers existentes siguen compilando.

---

## 7. Excepción Regla-6: `express` como devDependency de tipo

**Decision**: Excluir `express` de la regla que prohíbe importar devDependencies desde `src/`.

**Rationale**:
- `@types/express` está en devDependencies pero `express` en sí está en las dependencias de producción transitivas a través de `@nestjs/platform-express`. Los tres imports en `src/` usan `express` solo como tipo (`Response`, `NextFunction`), lo que no genera una dependencia de runtime.
- La regla se expresa con `to.pathNot: '(^|/)node_modules/express/'`. El `(^|/)` es necesario: la ruta resuelta llega como `node_modules/express/index.js`, sin barra inicial.

---

## 8. Script `test:arch` y ubicación en CI

**Decision**:
- Script: `"test:arch": "depcruise src --config .dependency-cruiser.cjs"` en `package.json`.
- Paso en CI: nuevo step `"Verify architecture"` en el job `Backend` de `ci.yml`, **después** de `Install dependencies` y **antes** de `Run tests with coverage`, para fallar rápido sin esperar los tests lentos.

**Rationale**:
- Ejecutar antes de los tests acelera el feedback en caso de violación.
- El working-directory del job ya es `backend`, por lo que el script se invoca con `npm run test:arch` sin necesidad de cambio de directorio.
- `depcruise` está disponible tras `npm ci` porque se instala como devDependency.

---

## 9. Spec unitario con fixtures

**Decision**: Spec Jest en `test/unit/architecture/layer-guard.spec.ts` que invoca el CLI de dependency-cruiser con `child_process.spawnSync(process.execPath, [bin, ...])` y `cwd` en cada fixture. Hace tres ejecuciones: `violaciones` con salida JSON, `violaciones` con el reporter de texto y `permitidos` con el reporter de texto. Con `--output-type json` el CLI termina con código 0 aunque haya violaciones, por lo que el código de salida se afirma solo sobre las ejecuciones de texto.

**Rationale**:
- Usar el CLI real (no la API programática) garantiza que el test valida exactamente lo mismo que ejecuta el desarrollador y el CI.
- Los fixtures son **mini-proyectos con su propio `src/`**: las reglas matchean `^src/...` relativo al directorio de ejecución, así que archivos sueltos bajo `test/` nunca dispararían ninguna regla. Verificado con un spike: un fixture con `src/domain/a.ts` → `src/controllers/b.ts` produce la violación de Regla-1 en unos 3,5 s.
- Para la regla de devDependencies, el `package.json` del fixture (sin campo `name`, para no colisionar en el haste map de Jest) declara `ts-jest` en `devDependencies`; el módulo se resuelve subiendo hasta `backend/node_modules`.
- El CLI devuelve como código de salida la **cantidad de errores**, no 1 (reporter de texto): el spec afirma `status !== 0`.
- Cada ejecución tarda unos 3–5 s y `npm run test:unit` no define `--testTimeout` (el default de Jest es 5 s), por lo que el spec declara `jest.setTimeout(60000)`.
- El spec compara tripletas `(regla, origen, destino)` exactas contra las esperadas, de modo que una violación faltante o sobrante falla. Cubre casos de error (una por regla, más un servicio no listado) y casos permitidos (módulo que cablea capas, excepciones de DTO y de `data-access`, ciclos estructurales) → satisface Constitution Check III.
- El spec cae dentro del patrón `test/unit/**/*.spec.ts` del `jest-unit.json` existente, por lo que se ejecuta con `npm run test:unit` sin configuración adicional.

---

## 10. Dependencias a instalar

| Paquete | Tipo | Versión recomendada |
|---------|------|---------------------|
| `dependency-cruiser` | devDependency | `^16.10.4`. La `18.x` declara `engines.node: ^22 \|\| ^24`, incompatible con el CI (Node 20). Validada con la corrida en seco |

No se requiere ninguna otra dependencia nueva.

