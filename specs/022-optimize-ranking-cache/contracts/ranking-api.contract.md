# Contract: API REST Ranking de Jugadores (GET /players/ranking)

**Endpoint**: `GET /players/ranking`  
**Tags**: `Jugadores`, `Cotización`  
**Security**: Endpoint público (no requiere autenticación JWT).  

---

## 1. Parámetros de Consulta (Query Parameters)

| Parámetro | Tipo | Requerido | Por Defecto | Rango / Valores Permitidos | Descripción |
|---|---|---|---|---|---|
| `limite` | `integer` | No | `20` | `1` a `100` | Cantidad de futbolistas a incluir en el ranking resultante (Top N). |
| `posicion` | `string` | No | `null` (Todos) | `'Portero'`, `'Defensa'`, `'Mediocampista'`, `'Delantero'` | Filtro opcional por demarcación táctica. |

---

## 2. Respuestas HTTP

### 2.1 HTTP 200 OK

Retorna una lista de futbolistas ordenados descendentemente según su cotización vigente, score y nombre.

**Content-Type**: `application/json`

**Esquema de Elemento (`JugadorRankingDto`)**:

```json
[
  {
    "posicionRanking": 1,
    "jugadorId": "d3000000-0000-0000-0000-000000000011",
    "nombre": "Lautaro Martinez",
    "posicion": "Delantero",
    "equipoNombre": "Inter",
    "score": 0.85,
    "cotizacionActual": 1.85,
    "variacionPorcentual": 85.0,
    "estrategiaId": "GLOBAL",
    "estrategiaVersion": "GLOBAL_v1",
    "tokensDisponibles": 80
  }
]
```

#### Definición de Atributos:

- `posicionRanking` (`integer` >= 1): Número de posición dentro del resultado devuelto.
- `jugadorId` (`string`, formato UUID): Identificador unívoco del futbolista.
- `nombre` (`string`): Nombre completo o deportivo del futbolista.
- `posicion` (`string`): Posición táctica (`Portero`, `Defensa`, `Mediocampista`, `Delantero`).
- `equipoNombre` (`string`): Nombre del club donde milita el futbolista.
- `score` (`number`): Puntuación calculada bajo la estrategia vigente (4 decimales).
- `cotizacionActual` (`number`): Precio oficial vigente en unidades monetarias (2 decimales).
- `variacionPorcentual` (`number`): Porcentaje de variación frente a la cotización inmediatamente anterior. `0.0` si posee una sola cotización o si el precio anterior fue 0.
- `estrategiaId` (`string`): Estrategia de cálculo ('GLOBAL' o 'POSICIONAL').
- `estrategiaVersion` (`string`): Versión de la fórmula de cotización (ej. 'GLOBAL_v1').
- `tokensDisponibles` (`integer` >= 0): Stock disponible para compra inmediata en el marketplace en el instante de la consulta (balances del ADMIN + órdenes de venta activas del mercado secundario).

---

### 2.2 HTTP 400 Bad Request

Emitido cuando los parámetros de consulta violan las reglas de validación (ejemplo: `limite` menor a 1 o mayor a 100, o `posicion` no reconocida).

**Payload**:
```json
{
  "statusCode": 400,
  "message": [
    "limite must not be less than 1",
    "posicion must be one of the following values: Portero, Defensa, Mediocampista, Delantero"
  ],
  "error": "Bad Request"
}
```

---

## 3. Garantías de Comportamiento y Concurrencia

1. **Inalterabilidad de Contrato**: La firma, el formato de salida y los nombres de las propiedades coinciden exactamente con la especificación Swagger / OpenAPI preexistente.
2. **Criterio de Desempate Determinista**:
   - 1º Criterio: `cotizacionActual` DESC.
   - 2º Criterio: `score` DESC.
   - 3º Criterio: `nombre` ASC (comparación alfabética determinista con locale `'es'`).
3. **Caché L1 Transparente**: El recorte en memoria se resuelve en tiempo sub-milisegundo y la respuesta HTTP completa en caché caliente apunta a `p95 < 25 ms` (incluyendo hidratación de liquidez). En caché fría sin contención responde en `< 200 ms`; bajo contención de lock, las solicitudes concurrentes aguardan hasta un máximo de `1500 ms` antes de ejecutar fallback sin exponer errores ni campos nulos.
4. **Disponibilidad de Inventario en Tiempo Real**: Si una orden de compra o venta se ejecuta, la siguiente consulta de `GET /players/ranking` refleja de inmediato el nuevo valor en `tokensDisponibles`, mientras que la cotización, score y variación se siguen sirviendo desde la caché L1.
