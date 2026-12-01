# Feature Specification: Optimización de Caché y Consulta de Ranking de Jugadores

**Feature Branch**: `026-optimize-ranking-cache`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Optimizar el ranking de jugadores (GET /players/ranking) para alta frecuencia de consultas, usando Redis como caché L1, de modo que el ranking corresponda siempre a la estrategia de cotización vigente. Problema actual: Cada consulta con caché vacío recalcula el ranking completo y hace una consulta de variación por jugador (N+1). Existe una entrada de caché por cada combinación de límite y posición, aunque todas son recortes del mismo top. Cada orden de compra o venta invalida el ranking, aunque valor, score y variación no cambian con las órdenes; solo cambia la cantidad de tokens disponibles. Ante muchas consultas simultáneas con caché vacío, todas recalculan a la vez (cache stampede). Resultado esperado: Una única entrada de caché por posición (y una para 'todos') con el top 100; el límite solicitado se resuelve recortando ese resultado. La cantidad de tokens disponibles siempre refleja el estado actual del mercado, incluso con el ranking cacheado. Las órdenes de compra y venta ya no invalidan el ranking. Solo se invalida al cambiar la estrategia activa o al recalcular cotizaciones. Ante un caché vacío, solo una solicitud recalcula y las demás esperan ese resultado. El recálculo obtiene las variaciones de todos los jugadores en una única consulta. Si Redis no está disponible, el endpoint sigue respondiendo desde la base de datos (degradación controlada). Restricciones: No cambia el contrato del endpoint ni del DTO de respuesta. Los tests existentes no se modifican ni eliminan. Respetar la constitución del proyecto: arquitectura en 5 capas, backend Stateless, convenciones de idioma, cobertura mínima en el código nuevo y colección Postman verificada (sin cambios de API, registrar la validación). Se debe medir antes y después (latencia p95, requests por segundo y cantidad de consultas a la base) con una prueba de carga como evidencia. Ante ambigüedades o incongruencias preguntar al usuario su preferencia de acción."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Consulta de Alta Frecuencia con Caché Unificada y Recorte Dinámico (Priority: P1)

Como usuario o inversor del marketplace,
quiero consultar la cartelera del ranking de jugadores por posición o general solicitando una cantidad variable de resultados (ejemplo: top 10, top 20 o top 50),
para visualizar de forma inmediata las mejores opciones de inversión sin demoras ni sobrecarga en el sistema.

**Why this priority**: Es la ruta de mayor tráfico del marketplace y el núcleo de la experiencia de usuario. Mantener una única entrada de almacenamiento en caché por posición con el top 100 y recortar según el límite solicitado maximiza la tasa de aciertos y elimina la fragmentación innecesaria del almacenamiento temporal.

**Independent Test**: Puede probarse de forma independiente realizando consultas consecutivas con diferentes límites (ejemplo: primero límite 10 y luego límite 20 para la misma posición) y verificando que la segunda consulta reutiliza el top precalculado sin disparar una nueva computación integral, ejecutando el recorte en memoria en tiempo sub-milisegundo y entregando la respuesta HTTP dentro del presupuesto p95 (< 25 ms).

**Acceptance Scenarios**:

1. **Given** que el ranking general cuenta con un top 100 precalculado en la capa de acceso rápido, **When** un cliente solicita el ranking general con un límite de 10 jugadores, **Then** el sistema retorna los primeros 10 jugadores ordenados descendentemente por cotización y score, preservando sus posiciones relativas del 1 al 10 sin recomputar el listado completo.
2. **Given** que existe un top 100 cacheado para la posición "Delantero", **When** un cliente solicita el ranking de "Delantero" con límite de 50 jugadores, **Then** el sistema retorna los 50 delanteros principales derivados de la misma entrada de caché unificada.
3. **Given** que existen menos jugadores activos en una posición de los solicitados por el límite (ejemplo: existen 8 arqueros y se solicita límite 20), **When** se consulta el ranking de dicha posición, **Then** el sistema retorna los 8 jugadores disponibles ordenados correctamente sin fallar ni rellenar con datos nulos.

---

### User Story 2 - Precisión en Tiempo Real de Tokens Disponibles sin Invalidar Ranking (Priority: P1)

Como comprador en el marketplace,
quiero que la cantidad de tokens disponibles mostrada para cada jugador en el ranking refleje con exactitud la liquidez real del mercado primario y secundario,
para que mis decisiones de compra se basen en el inventario real disponible sin que las transacciones de compra y venta degraden el rendimiento del ranking ni invaliden sus cotizaciones.

**Why this priority**: Los usuarios necesitan información veraz de liquidez para operar, pero las órdenes de mercado no alteran el valor, el score ni la variación de cotización del jugador. Desacoplar la vigencia del ranking respecto a las órdenes garantiza disponibilidad en tiempo real sin sacrificar el rendimiento de la caché.

**Independent Test**: Puede probarse de forma independiente ejecutando una orden de compra sobre un jugador del ranking y verificando que las subsecuentes lecturas del ranking reflejan inmediatamente el nuevo stock de tokens disponibles del jugador, mientras que la posición, cotización y porcentaje de variación continúan sirviéndose de la entrada precalculada sin invalidarla.

**Acceptance Scenarios**:

1. **Given** un ranking de jugadores disponible en la capa de acceso rápido con un suministro inicial de tokens, **When** un usuario completa una compra de tokens de un jugador, **Then** las siguientes consultas de ranking presentan de inmediato la cantidad de tokens disponibles actualizada para dicho jugador sin invalidar el ordenamiento, la cotización ni el score del ranking.
2. **Given** un usuario que publica una nueva orden de venta en el mercado secundario, **When** cualquier cliente consulta el ranking, **Then** el total de tokens disponibles refleja la suma del inventario primario y las órdenes secundarias activas vigentes al momento de la consulta.
3. **Given** un jugador cuyos tokens disponibles llegan a 0 tras sucesivas compras, **When** se consulta el ranking, **Then** el jugador permanece en su posición correspondiente del ranking con `tokensDisponibles` igual a 0.

---

### User Story 3 - Protección contra Avalancha de Consultas (Cache Stampede) y Recálculo en Lote (Priority: P2)

Como operador de la plataforma y consumidor del servicio,
quiero que ante un estado de caché vacío o expirado, múltiples solicitudes concurrentes sean atendidas ordenadamente ejecutando un único recálculo consolidado en lote,
para evitar la saturación del almacenamiento persistente, la duplicación de cómputos y la degradación general de la plataforma.

**Why this priority**: Sin control de concurrencia, una ráfaga simultánea sobre una entrada vacía satura la base de datos ejecutando N recálculos idénticos en paralelo. La serialización (single-flight) y la obtención en lote de variaciones protegen la estabilidad operativa del sistema.

**Independent Test**: Puede probarse enviando 50 solicitudes concurrentes con la caché vacía y verificando mediante métricas e instrumentación que solo se ejecuta un único ciclo de recálculo y que todas las solicitudes reciben la respuesta correcta de forma consistente.

**Acceptance Scenarios**:

1. **Given** que la entrada de ranking para una posición se encuentra vacía, **When** llegan 30 solicitudes simultáneas para dicha posición, **Then** una sola solicitud asume el proceso de cálculo mientras las otras 29 esperan activamente el resultado, retornando todas la misma respuesta validada sin disparar cálculos paralelos redundantes.
2. **Given** el inicio del proceso de recálculo del ranking para los jugadores evaluados, **When** el sistema calcula la variación respecto a la cotización previa, **Then** todas las variaciones se obtienen mediante una única operación en lote en lugar de consultas individuales por jugador (eliminación del patrón N+1).
3. **Given** un recálculo en curso que finaliza exitosamente, **When** se persiste la nueva entrada del top 100, **Then** todas las solicitudes en espera se liberan y reciben el resultado de inmediato.

---

### User Story 4 - Ciclo de Vida e Invalidación Estricta Vinculada a Cotizaciones (Priority: P2)

Como administrador del sistema y gestor de cotizaciones,
quiero que el ranking de jugadores se invalide únicamente al producirse un cambio en la estrategia de cotización activa o al ejecutarse un recálculo de cotizaciones oficiales,
para que la cartelera refleje siempre las valoraciones de la estrategia vigente y retenga la máxima eficiencia durante el resto de la operación.

**Why this priority**: Garantiza la coherencia de negocio: el ranking representa la estrategia activa. Modificar la estrategia o recomputar cotizaciones altera los valores ordenantes, por lo que la invalidación debe restringirse exclusivamente a estos dos eventos de dominio.

**Independent Test**: Puede probarse verificando que la creación, cancelación y ejecución de órdenes no vacían la caché de ranking, mientras que invocar el cambio de estrategia activa o el recálculo periódico de cotizaciones remueve de inmediato las entradas obsoletas para generar el nuevo top según las nuevas fórmulas.

**Acceptance Scenarios**:

1. **Given** un ranking cacheado bajo una estrategia de cotización activa, **When** el administrador cambia la estrategia activa del sistema, **Then** las entradas cacheadas del ranking se invalidan automáticamente y la próxima consulta genera el ranking filtrando las cotizaciones de la nueva estrategia vigente (retornando `[]` sin cachear listas vacías si aún no se ha ejecutado el recálculo oficial para esa estrategia).
2. **Given** un ciclo programado de recálculo de cotizaciones de mercado, **When** el recálculo concluye y publica nuevos valores de score y cotización, **Then** la caché de ranking se invalida para reflejar los nuevos precios y variaciones actualizadas.
3. **Given** un flujo continuo de transacciones comerciales (órdenes de compra primaria, compras secundarias y publicación de ventas), **When** estas órdenes se ejecutan con éxito, **Then** la estructura de ranking cacheada no es invalidada.

---

### User Story 5 - Continuidad Operativa con Degradación Controlada ante Caída de Caché L1 (Priority: P3)

Como cliente del marketplace,
quiero que el endpoint de ranking continúe respondiendo con datos íntegros y correctos aun cuando la capa de acceso rápido temporal no esté disponible,
para que la experiencia de usuario y las operaciones comerciales de la plataforma no se interrumpan ante incidentes de infraestructura.

**Why this priority**: Garantiza la resiliencia y alta disponibilidad del sistema bajo fallos transitorios en el servicio de almacenamiento temporal en memoria.

**Independent Test**: Puede probarse simulando la desconexión o falta de disponibilidad del servicio de caché y consultando el ranking, verificando que la respuesta se construye directamente desde el almacenamiento persistente con código de estado exitoso y datos idénticos.

**Acceptance Scenarios**:

1. **Given** que la capa de caché en memoria no se encuentra disponible o no responde por timeout, **When** un cliente realiza una consulta de ranking, **Then** el sistema obtiene los datos directamente desde la base de datos relacional y responde con código HTTP 200 y el DTO completo sin interrupción para el cliente.
2. **Given** que la capa de caché se restablece tras una interrupción, **When** se reciben nuevas consultas, **Then** el sistema reanuda de forma transparente la lectura y persistencia en la capa de acceso rápido sin requerir reinicio del servicio.

---

### Edge Cases

- **Caché fría o recién invalidada con ráfaga extrema de consultas concurrentes**: El mecanismo de sincronización debe evitar el efecto estampida (cache stampede), garantizando que solo una ejecución proceda (lock distribuido con TTL de 3000 ms) y que las demás esperen mediante sondeo corto (50 ms) con un límite máximo de 1500 ms antes de aplicar fallback ordenado.
- **Límites de consulta fuera de rango o extremos**: En el endpoint HTTP (`GET /players/ranking`), `RankingQueryDto` y el `ValidationPipe` global rechazan valores de `limite` menores a 1 o mayores a 100 con código `400 Bad Request` (`FR-010`). Como defensa en profundidad para invocaciones programáticas directas al servicio (`QuotesService.obtenerRanking`), si se recibe un valor `<= 0` se normaliza a `1` y si es `> 100` se normaliza a `100`.
- **Posición táctica sin jugadores o sin cotizaciones válidas**: Si una posición no tiene jugadores activos o ninguno posee cotización bajo la estrategia vigente, el sistema retorna un listado vacío `[]` con código HTTP 200 sin emitir errores de servidor ni almacenar estructuras vacías inconsistentes.
- **Empates en valor de cotización y score**: Si dos o más jugadores poseen idéntica cotización y score, el sistema aplica un criterio de ordenamiento determinista (orden alfabético ascendente por nombre de jugador usando comparación Unicode estable o locale `'es'` consistente entre entornos) asegurando que el orden del top no fluctúe entre consultas.
- **Disponibilidad de tokens en cero para todos los jugadores**: Si no existe suministro primario ni secundario para un jugador o conjunto de jugadores, el valor devuelto en `tokensDisponibles` debe ser 0 sin omitir al jugador del ranking.
- **Falla o demora en la consulta de inventario en tiempo real**: Si la consulta de liquidez (`tokensDisponibles`) experimenta un fallo temporal de base de datos durante el armado de la respuesta, el sistema aplica degradación controlada devolviendo `tokensDisponibles: 0` y registrando un log `WARN`, garantizando la integridad del contrato HTTP 200 sin retornar valores nulos, campos faltantes ni errores 500.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema DEBE exponer el listado ordenado de jugadores activos que posean cotización vigente para la estrategia activa (`config.estrategiaActivaId`), clasificados descendentemente por el valor de su cotización actual, desempatando por score de desempeño y posteriormente por nombre alfabético ascendente determinista, manteniendo estricta retrocompatibilidad con la firma de `GET /players/ranking`.
- **FR-002**: El sistema DEBE almacenar en la capa de acceso rápido (L1 Cache) exactamente una entrada por posición táctica (`Portero`, `Defensa`, `Mediocampista`, `Delantero`) y una entrada para todas las posiciones combinadas (`TODOS`), conteniendo en cada caso el top 100 precalculado de jugadores.
- **FR-003**: El sistema DEBE validar vía `RankingQueryDto` (`400 Bad Request` en HTTP si `limite < 1` o `> 100`) y resolver los parámetros válidos de `limite` (entre 1 y 100, valor por defecto 20) aplicando un recorte en memoria sobre la entrada cacheada del top 100 correspondiente a la posición solicitada, sin generar entradas de caché separadas por cada valor de límite (manteniendo acotamiento `[1, 100]` en el servicio para llamadas internas).
- **FR-004**: El sistema DEBE garantizar que el atributo `tokensDisponibles` de cada jugador en la respuesta represente en todo momento la liquidez real consolidada al instante de la consulta (suma de inventario primario administrado más órdenes de venta activas en mercado secundario), incluso cuando los demás campos del ranking se sirvan desde la caché, degradando a `0` con log `WARN` ante fallo transitorio en la consulta de liquidez.
- **FR-005**: Como refuerzo operativo de `FR-006`, el sistema DEBE mantener intactas y vigentes las entradas de caché del ranking tras la creación, ejecución, cancelación o cierre de órdenes de compra y venta en el mercado de tokens.
- **FR-006**: El sistema DEBE invalidar las entradas de caché del ranking únicamente cuando ocurra alguno de los siguientes dos eventos:
  1. Cambio o actualización de la estrategia de cotización activa del sistema.
  2. Ejecución y finalización exitosa de un proceso de recálculo oficial de cotizaciones de jugadores.
- **FR-007**: El sistema DEBE implementar un mecanismo de coalescencia de solicitudes (protección anti-estampida / single-flight) ante entradas de caché vacías o expiradas, asegurando que ante múltiples solicitudes concurrentes solo una de ellas ejecute el cómputo del ranking mientras las demás aguardan su finalización para consumir el resultado generado.
- **FR-008**: El proceso de cálculo del ranking DEBE consultar las variaciones porcentuales de cotización de todos los jugadores candidatos mediante una única operación en lote (batch query), erradicando las consultas individuales por jugador (eliminación del patrón N+1).
- **FR-009**: El sistema DEBE contar con un mecanismo de degradación controlada que, ante fallos de conexión, indisponibilidad o timeouts en el servicio de caché L1, recupere y ensamble los datos directamente desde la base de datos relacional, respondiendo al cliente con éxito sin interrumpir el servicio.
- **FR-010**: El contrato de interfaz de programación (API REST), los códigos de estado HTTP, los esquemas de parámetros de entrada y el DTO de respuesta `JugadorRankingDto` DEBEN permanecer 100% inalterados.
- **FR-011**: Todas las pruebas automatizadas existentes en la suite de pruebas del repositorio DEBEN continuar pasando satisfactoriamente sin modificación ni eliminación de tests preexistentes.
- **FR-012**: El código nuevo y modificado en el backend (alcance exclusivamente backend, preservando compatibilidad total con la capa Frontend existente dentro de la arquitectura en 5 capas: Controller, Service, Model, Data Access / Repository y Frontend) DEBE respetar dicha separación estricta, mantener el backend completamente Stateless y alcanzar una cobertura mínima de pruebas unitarias y de integración del 80% en líneas y ramas (*branches*).
- **FR-013**: La colección de Postman del proyecto DEBE ser validada contra los contratos y esquemas OpenAPI del endpoint para asegurar paridad absoluta, registrando explícitamente dicha validación.
- **FR-014**: Se DEBE realizar una medición empírica de rendimiento antes y después de la optimización (mediante pruebas de carga automatizadas) que registre como evidencia objetiva:
  1. Latencia percentil 95 (p95).
  2. Capacidad de procesamiento en solicitudes por segundo (RPS / throughput).
  3. Cantidad de consultas emitidas a la base de datos por solicitud de ranking.

### Key Entities *(include if feature involves data)*

- **Ranking de Jugadores (Top 100 por Posición)**: Agregado en memoria que consolida la lista ordenada de hasta 100 jugadores para una posición específica o general. Contiene los identificadores de jugador, datos de presentación (nombre, posición, nombre de equipo), métricas de cotización (valor actual, score, variación porcentual, estrategia y versión).
- **Liquidez de Mercado / Tokens Disponibles**: Representación dinámica del volumen de tokens disponibles para adquisición inmediata por parte de los usuarios, resultante de la agregación de las existencias primarias en custodia del administrador más las cantidades pendientes en órdenes de venta activas del mercado secundario.
- **Cotización y Variación**: Entidad de dominio que encapsula el valor económico y puntaje asignado a un futbolista bajo una estrategia determinada, junto con el diferencial porcentual respecto de su medición previa inmediata.
- **Estrategia de Cotización**: Entidad de configuración que define los algoritmos y coeficientes ponderados para calcular el score y la cotización de los jugadores activos.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: La latencia en el percentil 95 (p95) de las solicitudes de consulta de ranking bajo condiciones de carga concurrente se reduce en al menos un 70% en comparación con la medición de línea base antes de la optimización.
- **SC-002**: El sistema incrementa su capacidad de procesamiento en al menos un 200% (3x en solicitudes por segundo / RPS) para el endpoint de ranking sin incremento en la tasa de errores (0% errores HTTP 5xx bajo carga).
- **SC-003**: La cantidad de consultas SQL emitidas al almacenamiento relacional durante una ráfaga de consultas concurrentes con caché fría o invalidada se reduce drásticamente, eliminando el 100% de las consultas individuales de variación por jugador (eliminación total de consultas N+1).
- **SC-004**: Con la caché en estado caliente (poblada), las consultas de ranking con cualquier valor de límite (1 a 100) no generan consultas de cálculo o recalificación a la base de datos relacional.
- **SC-005**: Las transacciones comerciales de compra o venta en el marketplace registran un 0% de invalidaciones sobre las entradas de caché del ranking, mientras que el 100% de las respuestas de ranking subsiguientes reflejan la cantidad exacta y actualizada de tokens disponibles.
- **SC-006**: El 100% de las pruebas automatizadas preexistentes de la suite del proyecto se ejecutan y superan con éxito sin haber sufrido alteraciones, y el nuevo código introducido mantiene una cobertura de al menos 80% en líneas y 80% en branches.
- **SC-007**: Se genera y documenta una prueba de carga reproducible que certifica el cumplimiento de las metas de latencia, RPS y consumo de base de datos antes y después del cambio.

## Assumptions

- El límite máximo de jugadores a consultar por petición de ranking según contrato de la API es 100; por lo tanto, almacenar un top 100 por categoría en la capa de acceso rápido cubre la totalidad de los casos de uso de recorte de la interfaz.
- La frecuencia de transacciones de compra y venta es de varios órdenes de magnitud superior a la frecuencia con la que se altera la estrategia de cotización activa o se recalcula el lote completo de cotizaciones oficiales.
- La infraestructura de despliegue dispone de una instancia de Redis configurada como caché L1 accesible por el servicio de backend, pero el diseño contempla mecanismos de tolerancia a fallos ante su eventual indisponibilidad.
- Las consultas de saldo disponible del mercado para hidratar el atributo `tokensDisponibles` pueden ejecutarse de forma sumamente ágil o mediante lectura eficiente de inventario, garantizando que el cómputo de liquidez en tiempo real no neutralice las ganancias de latencia de la caché L1.
- La herramienta de pruebas de carga seleccionada para la evidencia objetiva (ejemplo: script con autocannon, k6 o benchmark equivalente de Node.js) operará bajo las mismas condiciones de entorno para las mediciones antes y después.
- No se requieren modificaciones en los contratos OpenAPI ni en la colección de Postman, pero sí se ejecutará la verificación formal de sincronización exigida por la Constitución del proyecto.
