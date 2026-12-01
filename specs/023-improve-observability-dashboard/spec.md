# Feature Specification: Mejoras del Panel de Observabilidad

**Feature Branch**: `023-improve-observability-dashboard`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "feature: improve-observability-dashboard — Improve the observability dashboard by addressing the following issues and UI requirements: 1. Add a navigation bar (navbar) to the observability dashboard, following the existing application's design system and navigation conventions. 2. Remove 'Venta Primario' from the distribution of created orders chart. 3. Investigate and fix the issue causing service statuses to flicker or change inconsistently in the dashboard. 4. Remove the <small> counters displayed below the transaction metric-stat-item. Requirements: Preserve the existing dashboard functionality and visual consistency. Ensure that removing elements does not break chart rendering, data processing, or related components. Investigate the root cause of the service status flickering instead of applying superficial visual fixes. Ensure the navbar integrates correctly with the existing application navigation. Define clear acceptance criteria for each change. Do not implement anything yet. Only produce the specification."

## Diagnóstico de Causa Raíz: Inestabilidad y Parpadeo de Estados de Servicios

A partir de la investigación integral del flujo completo de monitoreo de salud (desde la evaluación de dependencias en el servidor hasta la sincronización periódica y presentación en el panel), se identificaron tres causas raíz que interactúan entre sí y provocan que los estados de los servicios oscilen o cambien de forma inconsistente:

1. **Pérdida del detalle individual por dependencia ante degradación parcial**: Cuando cualquiera de las dependencias críticas (base de datos relacional, caché en memoria o servicio externo de datos deportivos) falla durante una comprobación de preparación, la respuesta de servicio no disponible emitida por el servidor pierde el desglose individual de cada dependencia. Como consecuencia, el panel interpreta la ausencia de detalle como si **todas** las dependencias estuvieran caídas simultáneamente —incluso las que están completamente operativas— y luego las vuelve a mostrar operativas en el siguiente ciclo cuando el fallo transitorio cede.
2. **Consultas directas repetitivas sin estabilización al servicio externo de datos deportivos**: Cada ciclo de actualización automática o manual del panel dispara una verificación en vivo contra el proveedor externo de datos deportivos, el cual posee latencia variable y límites estrictos de cuota por minuto. El sondeo frecuente provoca tiempos de espera y fallos transitorios recurrentes que alternan continuamente el resultado global entre operativo y no disponible, amplificando el efecto de la causa raíz anterior sobre todos los indicadores del panel.
3. **Sobrescritura inconsistente ante errores de transporte y superposición de ciclos de consulta**: Cuando ocurre un fallo temporal de comunicación con la sonda, una respuesta incompleta o un solapamiento entre consultas periódicas y manuales, el panel sobrescribe los estados conocidos con un estado sintético de fallo total en lugar de distinguir un error de comunicación de la telemetría frente a la indisponibilidad real de cada servicio, además de no impedir que ciclos de actualización lentos se superpongan o se interrumpan entre sí de forma abrupta.

La solución especificada a continuación aborda directamente estas tres causas raíz en lugar de aplicar ocultamientos visuales superficiales.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Estabilidad y Consistencia Real en los Estados de Servicios (Priority: P1)

Como administrador del sistema que supervisa la salud de la plataforma en tiempo real, quiero que los indicadores de estado de las dependencias críticas (base de datos relacional, caché en memoria y servicio externo de datos deportivos) y el estado global de salud reflejen de manera estable, precisa y aislada la disponibilidad real de cada servicio, sin parpadeos ni cambios contradictorios entre ciclos de actualización, para poder confiar en el panel y reaccionar únicamente ante incidentes reales.

**Why this priority**: Un panel de monitoreo con falsos positivos o estados que parpadean entre operativo y caído pierde toda utilidad operativa, genera fatiga de alertas e impide diagnosticar con certeza qué dependencia presenta un problema real.

**Independent Test**: Puede verificarse observando el panel durante múltiples ciclos consecutivos de actualización automática (en intervalos de 5s, 10s y 30s) y refrescos manuales bajo tres condiciones: todas las dependencias operativas, fallo aislado de una sola dependencia y fallo temporal de comunicación de la sonda; comprobando que no existen oscilaciones falsas y que cada servicio refleja exclusivamente su propio estado real.

**Acceptance Scenarios**:

1. **Given** todas las dependencias críticas operativas en condiciones normales, **When** el panel ejecuta múltiples ciclos consecutivos de actualización automática y refresco manual durante una sesión continua de monitoreo, **Then** los indicadores de base de datos, caché, servicio externo de datos deportivos y estado global permanecen estables en estado operativo sin alternar ni parpadear a estado caído o degradado.
2. **Given** una falla real y aislada en una sola dependencia (por ejemplo, indisponibilidad de la caché o del servicio externo) mientras las restantes operan normalmente, **When** el panel sincroniza el estado de salud, **Then** únicamente la dependencia afectada se muestra como caída junto con su motivo descriptivo, el estado global refleja degradación parcial y las dependencias saludables permanecen de forma estable en estado operativo.
3. **Given** una degradación o indisponibilidad simultánea de todas las dependencias críticas, **When** el panel sincroniza el estado de salud, **Then** cada dependencia se muestra como caída con su detalle correspondiente y el estado global se muestra en estado de error de manera consistente entre ciclos hasta su recuperación real.
4. **Given** ciclos frecuentes de actualización del panel (incluyendo intervalos cortos de 5 segundos o refrescos manuales consecutivos), **When** el sistema evalúa la disponibilidad del servicio externo de datos deportivos, **Then** la verificación evita saturar la cuota externa y evita oscilaciones artificiales provocadas por sondeos en vivo excesivos, manteniendo un estado coherente y representativo.
5. **Given** un fallo temporal de red, una respuesta incompleta o un refresco manual disparado mientras existe una consulta de sincronización en curso, **When** el panel procesa la actualización, **Then** el sistema evita superposiciones o sobrescrituras con respuestas obsoletas y reporta el problema de comunicación de forma localizada sin falsificar como caídos a los servicios cuyo último estado conocido era válido.
6. **Given** una dependencia que efectivamente se recupera tras un incidente real, **When** el siguiente ciclo de evaluación confirma su disponibilidad, **Then** el indicador de esa dependencia y el estado global transicionan de forma limpia y única hacia el estado operativo sin rebotes posteriores.

---

### User Story 2 - Barra de Navegación Integrada en el Panel de Observabilidad (Priority: P1)

Como administrador autenticado que consulta el panel de observabilidad, quiero contar con la barra de navegación principal de la aplicación en la parte superior de la vista, siguiendo exactamente el sistema de diseño y las convenciones de navegación vigentes en el resto de las vistas, para poder desplazarme con fluidez hacia Inicio, Marketplace, Catálogo de Jugadores, Portfolio, Equipo de la Semana, Gobernanza o cerrar sesión sin depender de los botones del navegador ni perder consistencia visual.

**Why this priority**: Actualmente la vista de observabilidad carece de barra de navegación y deja al administrador aislado dentro de la pantalla, rompiendo la continuidad de navegación y la identidad visual respecto del resto de la aplicación.

**Independent Test**: Puede verificarse accediendo al panel de observabilidad como administrador y comprobando la presencia de la barra superior con marca, logotipo, enlaces de navegación correspondientes al rol administrativo, resaltado exclusivo de la sección activa ("Observabilidad") y control de cierre de sesión, verificando además que cada enlace redirige a la vista correcta sin afectar el funcionamiento del panel.

**Acceptance Scenarios**:

1. **Given** un administrador autenticado que ingresa al panel de observabilidad, **When** la vista se carga (tanto durante la carga inicial de telemetría como una vez cargadas las tarjetas), **Then** la barra de navegación principal se muestra visible en la parte superior siguiendo el mismo sistema de diseño, tipografía, espaciado y estilo visual que el resto de las vistas autenticadas de la aplicación.
2. **Given** el administrador visualizando la barra de navegación dentro del panel de observabilidad, **When** inspecciona las opciones disponibles, **Then** se muestran la identidad de marca con enlace hacia la pantalla de inicio, los enlaces de navegación correspondientes al rol administrativo (Inicio, Marketplace, Catálogo de Jugadores, Portfolio, Equipo de la Semana, Gobernanza y Observabilidad) y el botón de cierre de sesión.
3. **Given** el administrador ubicado en el panel de observabilidad, **When** revisa el estado visual y semántico de sección activa en la barra de navegación, **Then** únicamente el enlace de "Observabilidad" aparece marcado como página actual, sin marcar simultáneamente a "Gobernanza" ni a ningún otro enlace.
4. **Given** el administrador en el panel de observabilidad, **When** selecciona cualquiera de los otros enlaces de la barra de navegación (por ejemplo, Gobernanza o Inicio) o la marca de la aplicación, **Then** el sistema navega de inmediato a la vista seleccionada y detiene limpiamente la sincronización periódica del panel de observabilidad.
5. **Given** el administrador en el panel de observabilidad, **When** acciona el botón de cierre de sesión en la barra de navegación, **Then** la sesión se cierra siguiendo el flujo estándar de la aplicación y el usuario es redirigido a la pantalla de inicio de sesión.
6. **Given** el panel de observabilidad con la barra de navegación integrada, **When** se utiliza en distintos anchos de pantalla (escritorio y dispositivos más compactos), **Then** la barra, el encabezado del panel, la barra de herramientas de refresco y la grilla de tarjetas conviven sin superposiciones, recortes ni pérdida de funcionalidades existentes.

---

### User Story 3 - Eliminación de "Venta Primario" del Gráfico de Distribución de Órdenes Creadas (Priority: P2)

Como administrador u operador que analiza la actividad del marketplace en el panel de observabilidad, quiero que el gráfico "Distribución de Órdenes Creadas" muestre exclusivamente las combinaciones de operación válidas en el negocio y excluya "Venta Primario", para evitar información engañosa sobre un tipo de operación que no existe en el mercado primario.

**Why this priority**: En el modelo de negocio del marketplace, el mercado primario solo admite compras directas a la plataforma y nunca ventas de usuarios; mostrar la barra "Venta (primario)" introduce ruido visual y confunde la interpretación de la distribución real de órdenes.

**Independent Test**: Puede verificarse cargando el panel de observabilidad con datos reales y simulados (incluyendo escenarios donde la telemetría recibida contenga registros de venta en mercado primario con valor cero o distinto de cero) y comprobando que "Venta (primario)" nunca aparece en el gráfico, mientras las categorías válidas y el resto de la tarjeta se renderizan correctamente.

**Acceptance Scenarios**:

1. **Given** datos de telemetría del marketplace que incluyen órdenes en distintas combinaciones de tipo y mercado (incluyendo registros de venta en mercado primario), **When** el administrador visualiza el gráfico "Distribución de Órdenes Creadas", **Then** la categoría "Venta (primario)" no se renderiza en el eje, las barras ni las descripciones emergentes del gráfico.
2. **Given** órdenes válidas registradas en el marketplace ("Compra (primario)", "Compra (secundario)" y "Venta (secundario)"), **When** el administrador visualiza el gráfico "Distribución de Órdenes Creadas", **Then** las categorías válidas continúan representándose con sus valores exactos, etiquetas legibles e interactividad habitual sin errores de renderizado.
3. **Given** telemetría recién inicializada sin operaciones válidas o donde solo existieran registros residuales de venta en mercado primario, **When** se renderiza la sección del gráfico de órdenes creadas, **Then** el gráfico maneja la ausencia de categorías válidas de manera segura mostrando el estado vacío informativo correspondiente, sin fallar ni romper el resto de la tarjeta de métricas del marketplace.
4. **Given** la exclusión de "Venta (primario)" en el procesamiento y visualización del gráfico, **When** el administrador consulta el encabezado con el total de órdenes y los demás indicadores del marketplace (volumen total, transacciones, órdenes de venta activas, rechazos por variación de precio y latencia de liquidación), **Then** todos los indicadores y el procesamiento de métricas se mantienen íntegros, coherentes y libres de errores.

---

### User Story 4 - Eliminación de Contadores Secundarios bajo el Indicador de Transacciones (Priority: P2)

Como administrador que revisa el resumen cuantitativo de trading en el panel de observabilidad, quiero que el bloque indicador de "Transacciones" muestre únicamente su etiqueta y el contador principal consolidado, sin la línea de contadores secundarios inferiores por mercado, para mantener una tarjeta de resumen más limpia, uniforme y fácil de escanear junto con el resto de los indicadores clave.

**Why this priority**: La línea inferior de contadores secundarios añade densidad visual innecesaria dentro de una tarjeta de resumen pensada para lectura rápida y rompe la simetría visual respecto de los otros indicadores numéricos de la misma grilla.

**Independent Test**: Puede verificarse renderizando la tarjeta de métricas del marketplace con transacciones provenientes de uno o múltiples mercados y confirmando que el ítem "Transacciones" presenta únicamente la etiqueta "Transacciones" y el valor numérico total, sin ningún texto o contador secundario debajo, manteniendo intactos el procesamiento de datos y los demás indicadores.

**Acceptance Scenarios**:

1. **Given** transacciones registradas en uno o varios mercados (por ejemplo, primario y secundario), **When** el administrador observa el bloque indicador de "Transacciones" dentro de la tarjeta de Métricas de Trading y Marketplace, **Then** visualiza únicamente la etiqueta "Transacciones" y el valor total consolidado, sin ningún contador secundario ni desglose de texto debajo del valor principal.
2. **Given** cero transacciones registradas en el período, **When** el administrador observa el bloque indicador de "Transacciones", **Then** visualiza la etiqueta "Transacciones" y el valor `0`, manteniendo la misma altura visual y alineación coherente con las demás tarjetas de resumen de la fila.
3. **Given** la eliminación del desglose secundario visual bajo el indicador de Transacciones, **When** el panel procesa la telemetría del marketplace y renderiza la tarjeta completa, **Then** el procesamiento de datos, el contador principal de transacciones, el volumen monetario total, las órdenes de venta activas, los rechazos por variación de precio, la latencia de liquidación y el gráfico de distribución de órdenes continúan funcionando sin errores ni regresiones.

---

### Edge Cases

- **Degradación parcial de una sola dependencia**: Si el servicio externo de datos deportivos o la caché en memoria dejan de responder mientras la base de datos relacional sigue saludable, el servidor debe preservar el detalle individual de las tres dependencias y el panel debe mostrar únicamente la dependencia afectada en estado caído y las otras dos estables en estado operativo, con estado global degradado.
- **Respuesta incompleta o error de transporte en la sonda de salud**: Si una consulta de salud falla por pérdida momentánea de conexión, tiempo de espera de red o contenido malformado, el panel debe mostrar el aviso de error localizado en la tarjeta de salud sin reemplazar estados válidos previos por un fallo falso de todas las dependencias.
- **Refrescos manuales rápidos o solapados con el refresco automático**: Si el administrador pulsa el botón de refresco manual justo cuando vence un ciclo de actualización automática (o mientras una consulta previa aún no finalizó), el panel debe evitar condiciones de carrera y garantizar que una respuesta más antigua nunca sobrescriba una más reciente ni genere parpadeos intermedios.
- **Cuota limitada o latencia puntual del servicio externo de datos deportivos**: Si el panel permanece abierto con refresco cada 5 segundos durante varios minutos, la estrategia de evaluación de salud del servicio externo no debe agotar la cuota por minuto ni provocar falsos cambios alternantes entre operativo y caído por cada ciclo de consulta del usuario.
- **Navegación activa en rutas administrativas anidadas**: Al acceder a la ruta del panel de observabilidad (subruta administrativa), la lógica de detección de ruta activa en la barra de navegación debe resaltar únicamente "Observabilidad" y no marcar erróneamente como activa también a "Gobernanza".
- **Datos de órdenes con registros residuales de venta en mercado primario**: Si las métricas entrantes contienen series de "venta" en mercado "primario" (ya sea con cantidad `0` o por datos históricos/simulados), dichas entradas no deben aparecer en el gráfico de distribución de órdenes creadas ni producir barras vacías, errores de escala o fallos de cálculo en el resto de la tarjeta.
- **Ausencia total de datos de telemetría**: Si la consulta de métricas del marketplace devuelve vacío o falla de forma aislada, la tarjeta debe mantener sus valores seguros por defecto (`0` transacciones sin contadores secundarios y estado vacío en el gráfico) y mostrar el aviso de error aislado correspondiente sin afectar la barra de navegación ni la tarjeta de salud.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El panel de observabilidad MUST incluir la barra de navegación principal de la aplicación en la parte superior de la vista, reutilizando el diseño, la estructura visual y las convenciones de navegación existentes en las demás vistas autenticadas.
- **FR-002**: La barra de navegación del panel de observabilidad MUST mostrar la identidad de marca con enlace a la pantalla de inicio, los enlaces de navegación correspondientes al rol de administrador del usuario autenticado y la acción de cierre de sesión.
- **FR-003**: La barra de navegación MUST indicar de manera exclusiva a "Observabilidad" como destino activo mientras el administrador se encuentra en el panel de observabilidad, sin marcar simultáneamente como activo al enlace de "Gobernanza" ni a otras secciones.
- **FR-004**: La navegación desde el panel de observabilidad hacia cualquier otra sección o el cierre de sesión MUST ejecutarse sin errores y detener limpiamente los ciclos activos de sincronización de telemetría al abandonar la vista.
- **FR-005**: El gráfico "Distribución de Órdenes Creadas" de la tarjeta de Métricas de Trading y Marketplace MUST excluir completamente la categoría "Venta (primario)" (órdenes de venta en el mercado primario).
- **FR-006**: El gráfico "Distribución de Órdenes Creadas" MUST continuar mostrando de forma precisa las categorías válidas del dominio ("Compra (primario)", "Compra (secundario)" y "Venta (secundario)") y gestionar adecuadamente el estado vacío cuando no existan datos válidos para graficar.
- **FR-007**: El procesamiento de métricas de órdenes MUST permanecer consistente y libre de errores tanto si las fuentes de telemetría omiten la combinación de venta en mercado primario como si aún la incluyen, sin afectar totales, otras tarjetas ni el renderizado del gráfico.
- **FR-008**: La respuesta de evaluación de disponibilidad del servidor MUST preservar y entregar el desglose individual de estado de cada dependencia (base de datos relacional, caché en memoria y servicio externo de datos deportivos) tanto cuando todas las dependencias están operativas como cuando una o más presentan fallos o degradación.
- **FR-009**: La evaluación de disponibilidad de las dependencias —en particular del servicio externo de datos deportivos y la caché en memoria— MUST evitar sondeos en vivo excesivos o inestables que provoquen agotamiento de cuota externa, timeouts espurios o cambios falsos intermitentes de estado durante el monitoreo periódico del panel.
- **FR-010**: La sincronización del panel de observabilidad MUST prevenir superposiciones y condiciones de carrera entre actualizaciones periódicas y refrescos manuales, garantizando que respuestas obsoletas o canceladas nunca sobrescriban el estado más reciente de los servicios.
- **FR-011**: El panel de observabilidad MUST diferenciar los errores de comunicación o respuestas incompletas de la sonda de salud respecto de la caída real reportada de las dependencias, mostrando un aviso de error localizado sin sobrescribir estados saludables conocidos con un falso fallo masivo de todos los servicios.
- **FR-012**: Los indicadores de estado de cada dependencia y el indicador global de salud MUST reflejar únicamente transiciones reales y consistentes de disponibilidad, eliminando parpadeos y cambios inconsistentes entre ciclos consecutivos de actualización.
- **FR-013**: El indicador "Transacciones" dentro de la tarjeta de Métricas de Trading y Marketplace MUST mostrar únicamente su etiqueta y el contador principal consolidado, eliminando por completo los contadores secundarios mostrados debajo del valor principal.
- **FR-014**: La eliminación de los contadores secundarios del indicador de "Transacciones" MUST preservar intactos el contador total de transacciones, el resto de los indicadores de la tarjeta de Marketplace, la consistencia visual de la grilla y el procesamiento de los datos de telemetría.
- **FR-015**: Todas las funcionalidades existentes del panel de observabilidad que no forman parte de los elementos removidos o corregidos (control de acceso exclusivo para administradores, barra de herramientas de refresco y estado de conexión, sondas de memoria y runtime, tarjetas de cotizaciones, scraping, integraciones/caché/seguridad y aislamiento de errores) MUST preservarse sin regresiones.
- **FR-016**: Todos los cambios incorporados en el panel de observabilidad MUST preservar la coherencia visual del sistema de diseño oscuro vigente de la aplicación (tipografía, espaciado, jerarquía de tarjetas y adaptabilidad en distintos tamaños de pantalla) sin degradar la legibilidad ni la usabilidad existente.

### Key Entities

- **Barra de Navegación del Panel**: Estructura superior compartida por las vistas autenticadas que presenta identidad de marca, conjunto de destinos habilitados según el rol del usuario, indicador único de sección activa y control de cierre de sesión.
- **Estado de Disponibilidad de Servicios**: Representación consolidada y por dependencia de la salud operativa del sistema (estado global: operativo, degradado o error; y estado individual de base de datos relacional, caché en memoria y servicio externo de datos deportivos con su mensaje de diagnóstico cuando corresponde).
- **Distribución de Órdenes Creadas**: Conjunto de categorías válidas de órdenes del marketplace representadas en el gráfico de barras, restringidas exclusivamente a las combinaciones válidas del dominio (compra en mercado primario, compra en mercado secundario y venta en mercado secundario).
- **Indicador de Transacciones**: Elemento de resumen cuantitativo dentro de la tarjeta de Métricas de Trading y Marketplace compuesto únicamente por su etiqueta descriptiva y el total acumulado de transacciones liquidadas.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El 100% de las visitas de administradores al panel de observabilidad muestran la barra de navegación integrada con los 7 destinos administrativos y el botón de cierre de sesión, marcando exclusivamente a "Observabilidad" como sección activa y permitiendo navegar a cualquier otra vista en un solo clic.
- **SC-002**: Durante sesiones continuas de monitoreo con actualización automática activa (al menos 20 ciclos consecutivos en condiciones estables de infraestructura), se registran 0 parpadeos o cambios falsos de estado en los indicadores de base de datos, caché, servicio externo y estado global.
- **SC-003**: En el 100% de los escenarios de fallo aislado de una única dependencia, únicamente la dependencia efectivamente afectada cambia a estado caído y las dependencias operativas mantienen su estado saludable en pantalla sin degradaciones falsas.
- **SC-004**: El 100% de las verificaciones del gráfico "Distribución de Órdenes Creadas" (con datos nominales, datos vacíos o telemetría que incluya entradas residuales de venta primaria) muestran 0 apariciones de la categoría "Venta (primario)" y renderizan correctamente todas las categorías válidas sin errores.
- **SC-005**: El 100% de las renderizaciones del bloque indicador de "Transacciones" muestran únicamente la etiqueta y el contador principal consolidado, con 0 contadores secundarios visibles debajo del valor y sin errores en el procesamiento de métricas ni desajustes en el resto de la tarjeta.
- **SC-006**: El 100% de las funcionalidades preexistentes del panel de observabilidad no modificadas (control de acceso exclusivo para administradores, controles de refresco manual y automático, monitoreo de memoria y ejecución, y tarjetas de cotizaciones, scraping e integraciones) mantienen su operación normal y su coherencia visual sin regresiones verificables.

## Assumptions

- **Reutilización de la infraestructura de navegación existente**: Se asume que el panel de observabilidad reutilizará el mismo patrón de disposición y barra de navegación empleado en las demás vistas autenticadas (como Inicio y Gobernanza), preservando el control de acceso exclusivo para el rol `ADMIN`.
- **Validez de combinaciones de órdenes en el dominio**: Se asume que en el modelo de negocio vigente no existen órdenes de venta en el mercado primario; si en el futuro el negocio incorporara dicha modalidad, requerirá una nueva especificación explícita.
- **Estabilidad frente a frescura de la sonda de salud externa**: Se asume que para la verificación de salud del servicio externo de datos deportivos es aceptable reutilizar una evaluación reciente durante una ventana breve de estabilización (en lugar de ejecutar una petición externa nueva en cada sondeo de 5 o 10 segundos) con el fin de proteger la cuota externa y garantizar lecturas consistentes.
- **Alcance de seguridad de métricas**: La autenticación y autorización del endpoint de métricas del backend se rigen por la especificación `022-secure-metrics-endpoints`; se asume que esta feature no altera dichas políticas de seguridad y se enfoca exclusivamente en los cuatro puntos solicitados para el panel de observabilidad.
- **Política de inmutabilidad de pruebas existentes**: En cumplimiento estricto de la Constitución del proyecto (Principio IV), las pruebas automatizadas preexistentes no pueden modificarse ni eliminarse sin autorización explícita del usuario. Se registra como consideración conocida para la fase de planificación que existen pruebas anteriores del panel de observabilidad que actualmente verifican la presencia del contador secundario bajo Transacciones o renderizan la vista sin contexto de navegación; cualquier ajuste sobre pruebas preexistentes deberá solicitar y obtener la aprobación expresa del usuario antes de implementarse.
