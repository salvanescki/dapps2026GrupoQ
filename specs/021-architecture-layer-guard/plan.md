# Implementation Plan: Architecture Layer Guard

**Branch**: `021-architecture-layer-guard` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/021-architecture-layer-guard/spec.md`

---

## Summary

Agregar verificación automática de dependencias entre capas (Clean/Hexagonal) al backend NestJS usando **dependency-cruiser** como motor de análisis estático. Se expone un único script `test:arch` en `package.json` que corre el CLI de dependency-cruiser contra `src/`. Un spec unitario en `test/unit/architecture/` valida el comportamiento del verificador con fixtures: uno con una violación por regla y otro con los casos permitidos. El paso se integra en el job `Backend` del CI (`ci.yml`) antes de los tests de cobertura.

---

## Technical Context

**Language/Version**: TypeScript 5.3 / Node 20

**Primary Dependencies**:
- `dependency-cruiser` `^16.10.4` (devDependency) — motor de análisis de dependencias con soporte nativo a TypeScript y reglas configurables en CJS. La serie 18 exige Node `^22 || ^24`, por lo que no es compatible con el CI (Node 20).
- `jest` + `ts-jest` (ya instalados) — runner de tests para el spec de arquitectura.
- NestJS 11, TypeORM 0.3 (ya instalados) — framework cuyas convenciones de módulo y ORM-entity se eximen de algunas reglas.

**Storage**: N/A (herramienta de análisis estático, sin persistencia)

**Testing**: Jest (jest-unit.json existente, rootDir `..`, testMatch `test/unit/**/*.spec.ts`) — el spec de arquitectura cae automáticamente bajo este perfil.

**Target Platform**: Linux (CI ubuntu-latest) + Windows local (dev)

**Project Type**: CLI script de verificación + spec unitario; no expone API ni interfaz de usuario.

**Performance Goals**: El paso en CI debe completarse en menos de 60 segundos sobre el código actual.

**Constraints**:
- No modificar código productivo de `src/` ni tests existentes.
- `dependency-cruiser` debe instalarse como devDependency exclusivamente.
- La configuración usa `tsPreCompilationDeps: true` y ruta absoluta a `tsconfig.json` para resolver correctamente los path-aliases (`@src/*`, `@domain/*`, etc.).
- Cada excepción de deuda técnica se define como una constante JavaScript aislada en `.dependency-cruiser.cjs` y alimenta el `from.path` o `from.pathNot` de las reglas; nunca se inserta como entrada de `forbidden`.
- El spec de fixtures ejecuta el CLI con `cwd` en cada fixture (mini-proyectos con su propio `src/`) y declara `jest.setTimeout(60000)`.

**Scale/Scope**: ~140 archivos `.ts` en `src/`; ~6 reglas + excepciones iniciales.

---

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principio constitucional | Estado | Observación |
|--------------------------|--------|-------------|
| I. Arquitectura 5 capas | ✅ CUMPLE | La feature *refuerza* el principio verificando sus fronteras automáticamente. |
| II. Rich Domain Model / DDD | ✅ N/A | La feature no toca dominio de negocio. |
| III. Estrategia de Testing | ✅ CUMPLE | Se agrega spec unitario con fixtures que cubre todos los caminos felices y de error. No requiere Testcontainers (es análisis estático). |
| IV. Inmutabilidad de Tests | ✅ CUMPLE | No se modifica ningún test existente. El nuevo spec se agrega; los existentes no se tocan. |
| V. Idioma dual | ✅ CUMPLE | Código en inglés / español según convención; comentarios en español. |
| VI. Coverage ≥ 80 % | ✅ CUMPLE | El spec de arquitectura incluye paths de error (violación detectada) y camino feliz (sin violaciones). La cobertura del spec mismo no impacta el umbral de `src/`. |
| DoD | ✅ CUMPLE | Tests pasan, compila sin errores, Postman no afectado (no hay cambio de API). |

**Post-design re-check**: ✅ Sin violaciones. El directorio `backend/test/unit/architecture/` y el archivo `.dependency-cruiser.cjs` no forman parte de `src/`, por lo que no afectan ninguna regla de capas.

---

## Project Structure

### Documentation (this feature)

```text
specs/021-architecture-layer-guard/
├── plan.md              # Este archivo
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit-tasks — NO creado aquí)
```

### Source Code (repository root)

```text
backend/
├── .dependency-cruiser.cjs          # Configuración completa de dependency-cruiser (NUEVO)
├── package.json                     # Agregar devDependency + script "test:arch" (MODIFICADO)
├── tsconfig.json                    # Sin cambios
│
├── src/                             # Sin cambios en código productivo
│   └── scraping/services/
│       └── whoscored-playwright.types.ts   # NUEVO: tipos extraídos para romper el ciclo
│
└── test/
    └── unit/
        └── architecture/
            ├── layer-guard.spec.ts          # NUEVO: spec principal Jest (3 ejecuciones del CLI)
            └── fixtures/
                ├── violaciones/             # NUEVO: mini-proyecto con una violación por regla
                │   ├── package.json         # sin "name"; ts-jest en devDependencies
                │   ├── src/{domain,controllers,services,data-access}/...
                │   └── test/helper-test.ts
                └── permitidos/              # NUEVO: mini-proyecto con composición, excepciones y ciclos estructurales
                    ├── package.json
                    └── src/{controllers,services,data-access,auth,players}/...

.github/workflows/ci.yml              # Agregar paso "Verify architecture" (MODIFICADO)
```

**Structure Decision**: Single project (backend). La feature no toca frontend ni infraestructura. Los archivos nuevos son: la configuración de dependency-cruiser en raíz de `backend/`, el spec con fixtures en `test/unit/architecture/`, y el archivo de tipos extraídos `whoscored-playwright.types.ts` para resolver el ciclo estructural detectado.

---

## Complexity Tracking

> No hay violaciones de Constitution Check que justificar.
