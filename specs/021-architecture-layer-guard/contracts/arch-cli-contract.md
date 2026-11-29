# Contrato: CLI de verificación de arquitectura

**Feature**: `021-architecture-layer-guard`
**Tipo de contrato**: CLI (invocación de proceso, código de salida, salida estándar)

---

## Invocación

```bash
# Desde backend/
npm run test:arch
# Equivalente a:
npx depcruise src --config .dependency-cruiser.cjs
```

## Código de salida

| Código | Significado |
|--------|-------------|
| `0` | No se encontraron violaciones. El código cumple todas las reglas de capas. |
| distinto de `0` | Cantidad de violaciones de severidad `error` (por ejemplo, `2` si hay dos). El nombre de la regla y los archivos infractores se imprimen en stdout. Un error de ejecución (directorio inexistente, configuración inválida) también termina con código distinto de `0`. |

## Formato de salida en caso de violación

```
  error Regla-3a-Services-sin-controllers: src/services/otro.service.ts → src/controllers/users.controller.ts

x 1 dependency violations (1 errors, 0 warnings). 183 modules, 675 dependencies cruised.
```

Sin violaciones, el reporte es `✔ no dependency violations found (N modules, M dependencies cruised)`.

Campos por violación:
- Nivel `error`
- Nombre de la regla (tal como aparece en el campo `name` de la regla)
- Ruta del archivo **origen** → ruta del archivo **destino**. En ciclos se imprime además la ruta completa.

## Reglas nombradas (contrato de nombres)

Los nombres de regla son parte del contrato observable; los tests y la documentación los referencian por nombre.

| Nombre de regla | Descripción breve |
|-----------------|-------------------|
| `Regla-1-Dominio-puro` | Dominio no depende de controllers/services/data-access/config |
| `Regla-2-Controllers-sin-repos` | Controllers no dependen de data-access |
| `Regla-3a-Services-sin-controllers` | Services no listados no dependen de controllers (ni de `controllers/dto`) |
| `Regla-3b-Services-con-deuda-solo-dto` | Los 4 services con deuda dependen de `controllers/dto` y de nada más de controllers |
| `Regla-3c-Services-sin-data-access` | Services no dependen de data-access (salvo `oms.service`, deuda registrada) |
| `Regla-4-Data-access-limpio` | Data-access no depende de controllers ni services |
| `Regla-5-Sin-ciclos` | Sin dependencias circulares directas ni indirectas |
| `Regla-6a-Sin-test-en-produccion` | src/ no importa código de `test/` |
| `Regla-6b-Sin-devdependencies-en-produccion` | src/ no importa devDependencies (salvo `express`, solo tipos) |

## Contrato del script `test:arch` en `package.json`

```jsonc
{
  "scripts": {
    "test:arch": "depcruise src --config .dependency-cruiser.cjs"
  }
}
```

- El script se ejecuta con `npm run test:arch` desde `backend/`.
- No requiere variables de entorno adicionales.
- No requiere Docker ni bases de datos activas.
- Tiempo máximo esperado: < 60 s en CI (ubuntu-latest, Node 20).

## Contrato del paso en CI (`ci.yml`)

```yaml
# Dentro del job Backend, después de "Install dependencies", antes de "Run tests with coverage"
- name: Verify architecture
  run: npm run test:arch
```

- Bloquea el merge si termina con código de salida distinto de 0.
- No produce artefactos descargables.
- No tiene `if: always()` — solo se ejecuta si los pasos anteriores pasaron.

