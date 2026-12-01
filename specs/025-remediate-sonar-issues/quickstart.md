# Quickstart & Validation Guide: Remediación Integral de Issues en SonarQube Cloud

**Feature**: `025-remediate-sonar-issues`  
**Fecha**: 2026-12-01  
**Referencias**: [plan.md](./plan.md) · [research.md](./research.md) · [data-model.md](./data-model.md) · [no-api-contract-changes.md](./contracts/no-api-contract-changes.md)

---

## 1. Prerrequisitos

- Node.js 20+ y `npm` instalados con dependencias presentes en `backend/node_modules` y `frontend/node_modules`.
- Docker activo en el host para ejecutar las pruebas de integración de `backend` basadas en Testcontainers (PostgreSQL real).
- Python 3 y `SONARQUBE_TOKEN` configurado en `~/.gemini/config/sonarqube.env` o `.env.local` (nunca en archivos versionados) para consultar SonarQube Cloud tras el análisis remoto.

---

## 2. Captura de Línea Base Previa a los Cambios

Antes de aplicar cualquier remediación, capturar el coverage previo de ambos stacks para verificar posteriormente `variación >= 0%` y umbral `>= 80%` en líneas y branches (`FR-012` / `SC-005`):

```bash
# Baseline Backend (unit + coverage)
cd backend && npm run test:unit:cov

# Baseline Frontend (unit + integration + e2e + coverage)
cd frontend && npm run test:coverage
```

---

## 3. Validaciones Locales Post-Remediación

### 3.1 Inmutabilidad de Pruebas Preexistentes (`FR-010` / `SC-004`)

Verificar que ningún archivo de test preexistente fue modificado ni eliminado (solo se permiten archivos de test nuevos aditivos):

```bash
git status --short backend/test frontend/tests
git diff --name-status -- backend/test frontend/tests
```

**Resultado esperado**: Cero archivos modificados (`M`) o eliminados (`D`) en `backend/test` y `frontend/tests`; únicamente archivos nuevos (`??` / `A`) correspondientes a tests aditivos.

### 3.2 Verificación Arquitectónica de 5 Capas (`FR-009`)

```bash
cd backend && npm run test:arch
```

**Resultado esperado**: `0` violaciones en `.dependency-cruiser.cjs` (`Regla-1` a `Regla-6b`, cero ciclos, dominio puro).

### 3.3 Compilación de Backend y Frontend (`SC-007` / `DoD #2`)

```bash
cd backend && npm run build
cd frontend && npm run build
```

**Resultado esperado**: Ambos comandos finalizan con código de salida `0` y sin errores de TypeScript (`tsc`) ni empaquetado (`nest build` / `vite build`).

### 3.4 Suite Completa de Pruebas y Cobertura Independiente (`FR-012` / `SC-004` / `SC-005`)

**Backend (Unitarias, Integración con Testcontainers, E2E y Cobertura):**

```bash
cd backend
npm run test:unit:cov
npm run test:integration
npm run test:e2e
```

**Frontend (Unitarias, Integración, E2E y Cobertura):**

```bash
cd frontend
npm run test:all
npm run test:coverage
```

**Resultados esperados**:
- `100%` de pruebas preexistentes y nuevas aditivas en verde en `backend` y `frontend`.
- Cobertura de `backend` `>= 80%` en líneas y `>= 80%` en branches, sin disminución respecto del baseline.
- Cobertura de `frontend` `>= 80%` en líneas y `>= 80%` en branches, sin disminución respecto del baseline.
- Pruebas específicas de serialización (`SC-006`) confirman `0` ocurrencias de `'[object Object]'` ante errores estructurados o circulares.

### 3.5 Continuidad de Contratos REST, Swagger y Postman (`FR-011` / `DoD #3`)

```bash
git diff --name-only -- 'backend/src/**/controllers/**' 'backend/src/**/*.dto.ts' 'postman/**'
```

**Resultado esperado**: Salida vacía (0 cambios en controllers, DTOs, anotaciones Swagger ni colección Postman). Registrar explícitamente en el cierre que `postman/collection.json` sigue sincronizada con la API vigente.

---

## 4. Validación de Cierre en SonarQube Cloud (`SC-001`, `SC-002`, `SC-003`)

Una vez integrados los cambios y ejecutado el análisis CI/CD hacia SonarQube Cloud (`salvanescki_dapps2026GrupoQ`):

```bash
python3 .agents/skills/sonarqube-speckit/scripts/sonarcloud_issues.py --summary
python3 .agents/skills/sonarqube-speckit/scripts/sonarcloud_issues.py --speckit-brief
```

**Resultados esperados**:
- **Issues abiertos totales**: `0` (cierre del `100%` de los 35 issues: `33` en `backend` y `2` en `frontend`).
- **BUGs abiertos**: `0` (`S6544`: 0).
- **CRITICAL abiertos**: `0` (`S3776`: 0 — las 8 funciones cumplen complejidad cognitiva `<= 15`).
- **MAJOR y MINOR abiertos**: `0` (`S3358`, `S4624`, `S4165`, `S9382`, `S6551`, `S6606`, `S6582`, `S7744`: 0).
- **Quality Gate**: `PASSED` sin incidencias nuevas introducidas.
