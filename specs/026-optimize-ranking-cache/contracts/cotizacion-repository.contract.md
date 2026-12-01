# Contract: ICotizacionRepository.obtenerVariacionesPorJugadores

**Interfaz**: `ICotizacionRepository`  
**Ubicación**: `backend/src/domain/cotizacion.repository.interface.ts`  
**Implementación**: `CotizacionTypeOrmRepository` (`backend/src/data-access/cotizacion.typeorm-repository.ts`)  

---

## 1. Firma del Método

```typescript
export interface ICotizacionRepository {
  // Métodos preexistentes inalterados...
  guardar(cotizacion: Cotizacion, transactionalEntityManager?: EntityManager): Promise<void>;
  guardarMuchos(cotizaciones: Cotizacion[], transactionalEntityManager?: EntityManager): Promise<void>;
  obtenerUltimaCotizacion(jugadorId: string): Promise<Cotizacion | null>;
  obtenerUltimasPorJugadores(
    jugadorIds: string[],
    estrategiaId?: EstrategiaId,
  ): Promise<Map<string, Cotizacion>>;
  obtenerHistorial(jugadorId: string, limite?: number): Promise<Cotizacion[]>;
  obtenerVariacion(jugadorId: string): Promise<VariacionCotizacion | null>;

  /**
   * NUEVO MÉTODO: Obtiene las variaciones porcentuales de cotización para una lista de jugadores en una única consulta SQL.
   * Delega el cálculo y redondeo en `Cotizacion.calcularVariacionPorcentual`.
   * @param jugadorIds Lista de identificadores de futbolistas.
   * @returns Map asociativo donde la clave es el jugadorId y el valor es la variación porcentual redondeada a 2 decimales.
   */
  obtenerVariacionesPorJugadores(
    jugadorIds: string[],
  ): Promise<Map<string, number>>;
}
```

---

## 2. Especificación SQL y Lógica de Negocio

### 2.1 Consulta SQL (Ejecutada mediante TypeORM EntityManager / QueryRunner)

```sql
WITH ranked AS (
  SELECT
    jugador_id,
    valor,
    ROW_NUMBER() OVER (
      PARTITION BY jugador_id
      ORDER BY fecha_cotizacion DESC
    ) AS rn
  FROM cotizaciones
  WHERE jugador_id = ANY($1)
)
SELECT
  c1.jugador_id AS "jugadorId",
  c1.valor AS "valorActual",
  c2.valor AS "valorPrevio"
FROM (SELECT jugador_id, valor FROM ranked WHERE rn = 1) c1
LEFT JOIN (SELECT jugador_id, valor FROM ranked WHERE rn = 2) c2
  ON c1.jugador_id = c2.jugador_id;
```

### 2.2 Algoritmo de Cálculo y Redondeo (Delegado al Dominio)

Para evitar reglas de negocio y duplicación en la capa Data Access (Principios I y II de la Constitución), la fórmula reside en `Cotizacion.calcularVariacionPorcentual` (`backend/src/domain/cotizacion.entity.ts`) y es invocada tanto por `obtenerVariacion` como por `obtenerVariacionesPorJugadores`:

```typescript
// En backend/src/domain/cotizacion.entity.ts:
public static calcularVariacionPorcentual(
  valorActual: number,
  valorPrevio: number | null,
): number {
  if (valorPrevio === null || valorPrevio <= 0) {
    return 0.0;
  }
  const diff = valorActual - valorPrevio;
  const variacion = (diff / valorPrevio) * 100;
  return Math.round((variacion + Number.EPSILON) * 100) / 100;
}

// En CotizacionTypeOrmRepository.obtenerVariacionesPorJugadores:
const valorActual = Number(row.valorActual);
const valorPrevio = row.valorPrevio != null ? Number(row.valorPrevio) : null;
resultado.set(
  row.jugadorId,
  Cotizacion.calcularVariacionPorcentual(valorActual, valorPrevio),
);
```

### 2.3 Casos Borde y Equivalencias con `obtenerVariacion`:

1. **Lista de IDs vacía (`jugadorIds.length === 0`)**: Retorna inmediatamente un `new Map<string, number>()` sin ejecutar consultas SQL.
2. **Jugador con una única cotización histórica**: `valorPrevio` es `null`; la variación porcentual asignada es `0.0`.
3. **Jugador con cotización previa igual a 0**: La variación porcentual asignada es `0.0` (evita división por cero).
4. **Paridad exacta con `obtenerVariacion`**: Para cualquier jugador con 1 o más cotizaciones, el valor de `map.get(jugadorId)` es idéntico a `(await repo.obtenerVariacion(jugadorId))?.variacionPorcentual`.
