# Quickstart: Verificación de Arquitectura por Capas

**Feature**: `021-architecture-layer-guard`

Este documento describe cómo validar que la feature funciona correctamente una vez implementada. No contiene código de implementación; los detalles están en `tasks.md`.

---

## Prerrequisitos

- Node 20 instalado.
- Dependencias del backend instaladas (`npm ci` desde `backend/`).
- `dependency-cruiser` instalado como devDependency del backend.

---

## Escenario 1: Código limpio → el verificador pasa

**Propósito**: Confirmar que el código actual del backend no tiene violaciones nuevas (SC-001).

```bash
cd backend
npm run test:arch
```

**Resultado esperado**:
- Código de salida: `0`
- Stdout: `✔ no dependency violations found`
- El comando termina en menos de 60 segundos.

---

## Escenario 2: Introducir una violación → el verificador falla

**Propósito**: Confirmar que una violación real hace fallar el comando e identifica la regla y el archivo (SC-002).

1. Abrir cualquier archivo de dominio (ej. `src/domain/jugador.entity.ts`).
2. Agregar al final del archivo:
   ```typescript
   // TEST: violación deliberada — REMOVER DESPUÉS
   import { JugadoresController } from '../controllers/players.controller';
   ```
3. Ejecutar:
   ```bash
   npm run test:arch
   ```
4. **Resultado esperado**:
   - Código de salida: distinto de `0` (la cantidad de violaciones)
   - Stdout contiene `Regla-1-Dominio-puro` y el nombre del archivo.
5. Revertir el cambio antes de commitear.

---

## Escenario 3: El spec unitario pasa

**Propósito**: Confirmar que el spec de fixtures cubre todas las reglas (SC-002).

```bash
cd backend
npm run test:unit -- --testPathPattern=architecture
```

**Resultado esperado**:
- Fixture `violaciones`: el CLI termina con código distinto de `0` y las violaciones reportadas coinciden exactamente con las esperadas (una por regla, más el servicio no listado), tanto en JSON como en el reporte de texto.
- Fixture `permitidos`: el CLI termina con código 0 y no reporta violaciones.
- Suite: `PASS test/unit/architecture/layer-guard.spec.ts`

---

## Escenario 4: El CI bloquea un PR con violación

**Propósito**: Confirmar la integración con GitHub Actions (SC-005).

1. Crear una rama de prueba y agregar una violación (ver Escenario 2).
2. Abrir un Pull Request contra `main`.
3. **Resultado esperado**:
   - El job `Backend` falla en el step `Verify architecture`.
   - El PR no puede mergearse por las reglas de protección de rama.
4. Revertir el commit de prueba y cerrar el PR.

---

## Escenario 5: Eliminar una excepción → solo esa violación se reporta (SC-004)

**Propósito**: Confirmar que las excepciones son independientes.

1. En `.dependency-cruiser.cjs`, quitar `EXCEPCION_JUGADOR_SERVICE_DTO` del array `SERVICIOS_CON_DTO_DE_CONTROLLERS`.
2. Ejecutar:
   ```bash
   npm run test:arch
   ```
3. **Resultado esperado**:
   - Código de salida: distinto de `0`
   - Stdout menciona `jugador.service.ts` y `Regla-3a`.
   - Las demás excepciones siguen silenciadas (no aparecen en el reporte).
4. Restaurar la entrada del array.

---

## Referencias

- [Contrato CLI](./contracts/arch-cli-contract.md)
- [Modelo de datos / entidades del verificador](./data-model.md)
- [Research: decisiones técnicas](./research.md)

