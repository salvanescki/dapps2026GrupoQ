# Feature Specification: Remediación Integral de Issues Abiertos en SonarQube Cloud

**Feature Branch**: `025-remediate-sonar-issues`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Remediar los 35 issues abiertos actuales en SonarQube Cloud en backend y frontend, cubriendo todos los BUGs MAJOR y todos los CODE_SMELL CRITICAL, MAJOR y MINOR sin filtros."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Confiabilidad en Evaluaciones Condicionales de Salud y Observabilidad (Priority: P1)

Como responsable de operación y calidad del sistema, necesito que las evaluaciones condicionales en las verificaciones de salud y en la observabilidad de ingesta del `backend` evalúen siempre el resultado efectivo resuelto y no una referencia pendiente de resolución, para evitar falsos positivos que oculten fallos de disponibilidad o monitoreo en producción.

**Why this priority**: Las 3 incidencias de tipo `BUG` (`MAJOR`) representan riesgo directo de comportamiento incorrecto en tiempo de ejecución. Una evaluación condicional errónea en chequeos de salud o métricas de observabilidad puede reportar como operativo un servicio degradado o fallido, impidiendo alertas oportunas.

**Independent Test**: Puede validarse de forma independiente ejecutando los flujos de verificación de salud de dependencias externas, caché y observabilidad de ingesta ante estados exitosos, degradados y fallidos, confirmando que cada evaluación refleja el estado real resuelto y que el análisis de SonarQube Cloud reporta `0` incidencias abiertas de tipo `BUG`.

**Acceptance Scenarios**:

1. **Given** una verificación de salud de una dependencia externa o del servicio de caché cuyo resultado efectivo es negativo o con error, **When** el sistema evalúa la condición de disponibilidad, **Then** el estado reportado refleja fielmente la indisponibilidad o el fallo sin interpretarse erróneamente como válido.
2. **Given** una evaluación condicional dentro del seguimiento de observabilidad de ingesta que depende de una operación asíncrona, **When** la operación concluye con éxito o con resultado negativo, **Then** la rama ejecutada corresponde exactamente al valor efectivo resuelto.
3. **Given** las 3 incidencias `BUG` remediadas en `backend`, **When** se ejecuta el análisis de calidad sobre el proyecto en SonarQube Cloud, **Then** las 3 ocurrencias de la regla afectada figuran resueltas y no aparecen nuevos defectos de tipo `BUG`.

---

### User Story 2 - Reducción de Complejidad Cognitiva en Flujos Críticos de Negocio y Operación (Priority: P2)

Como integrante del equipo de ingeniería y mantenimiento, necesito que las 8 unidades críticas de `backend` que superan el límite permitido de complejidad cognitiva (actualmente entre 16 y 48) se simplifiquen hasta cumplir el umbral máximo permitido (`≤ 15`), para que los flujos de ingesta de datos, evaluación de salud de ingesta, recolección de métricas y procesos por lotes sean comprensibles, auditables y seguros de evolucionar.

**Why this priority**: Las 8 incidencias de severidad `CRITICAL` concentran el mayor costo de mantenimiento y riesgo de regresión del repositorio. Mantener flujos medulares por debajo del umbral de complejidad cognitiva es indispensable para sostener la velocidad de desarrollo y la confiabilidad del dominio.

**Independent Test**: Puede validarse de forma independiente verificando que todas las pruebas funcionales de dominio, ingesta, observabilidad y procesos ejecutables de `backend` pasan con resultados idénticos y que el análisis de SonarQube Cloud confirma `0` incidencias abiertas de severidad `CRITICAL`.

**Acceptance Scenarios**:

1. **Given** las 8 unidades de lógica en `backend` que exceden la complejidad cognitiva máxima de 15 en evaluación de salud de ingesta, orquestación de extracción de datos, métricas de observabilidad y procesos ejecutables de sincronización/ingesta, **When** se descompone y simplifica su flujo de control, **Then** todas alcanzan una complejidad cognitiva igual o inferior a 15.
2. **Given** los mismos escenarios de entrada válidos, casos límite y condiciones de error previos a la remediación, **When** se ejecutan los flujos simplificados, **Then** las decisiones de negocio, estados de salud calculados, métricas registradas y salidas de procesos permanecen completamente equivalentes.
3. **Given** la arquitectura en 5 capas y el modelo de dominio rico definidos para el proyecto, **When** se reorganiza la lógica de estas 8 unidades, **Then** todas las reglas e invariantes de negocio permanecen exclusivamente en la capa de dominio y las capas de orquestación conservan su rol sin absorber lógica de negocio.

---

### User Story 3 - Claridad Lógica, Composición de Mensajes y Control de Flujo en Backend y Frontend (Priority: P3)

Como desarrollador y operador del sistema, necesito que se eliminen las expresiones condicionales anidadas (4 en `backend` y 1 en `frontend`), las composiciones textuales anidadas (3 en `backend`) y las asignaciones redundantes de estado final en procesos ejecutables (3 en `backend`), para que las transformaciones de datos, el formateo visible de observabilidad, los mensajes operativos y los códigos de terminación sean directos, legibles y libres de ambigüedad.

**Why this priority**: Estas 11 incidencias `MAJOR` (`CODE_SMELL`) abarcan tanto `backend` como `frontend` y dificultan la lectura rápida de decisiones condicionales, diagnósticos operativos y rutas de finalización de procesos automatizados.

**Independent Test**: Puede validarse de forma independiente verificando que (a) las salidas formateadas en `frontend` y las transformaciones en `backend` coinciden para todos los estados posibles, (b) los mensajes operativos conservan su redacción e información en español, (c) los procesos por lotes emiten el mismo estado de finalización en rutas de éxito y fallo, y (d) SonarQube Cloud reporta `0` incidencias `MAJOR` de estas reglas.

**Acceptance Scenarios**:

1. **Given** decisiones condicionales anidadas en transformaciones de ingesta (`backend`) y en el formateo de observabilidad (`frontend`), **When** se expresan como evaluaciones claras e independientes, **Then** cada combinación de estados produce el mismo valor de salida y se cierran las 5 incidencias correspondientes.
2. **Given** mensajes operativos y de sincronización construidos mediante plantillas textuales anidadas en `backend`, **When** se refactorizan hacia una composición textual lineal y clara, **Then** los mensajes producidos mantienen su contenido informativo exacto en español y se cierran las 3 incidencias correspondientes.
3. **Given** procesos ejecutables de ingesta y sincronización de jugadores con asignaciones redundantes del código de estado de salida en `backend`, **When** se elimina la redundancia en el flujo de control, **Then** cada ruta de finalización (exitosa, parcialmente exitosa o fallida) devuelve exactamente el mismo código de salida y se cierran las 3 incidencias correspondientes.

---

### User Story 4 - Eficiencia en Ciclos Asíncronos, Diagnóstico Legible de Errores y Simplificación Expresiva (Priority: P4)

Como operador y mantenedor del sistema, necesito remediar las 13 incidencias `MINOR` restantes —8 iteraciones con esperas secuenciales en `backend`, 2 conversiones genéricas de errores a texto en `backend` y 3 simplificaciones expresivas (2 en `backend` y 1 en `frontend`)—, para lograr cero incidencias abiertas en SonarQube Cloud, mejorar la utilidad diagnóstica de los mensajes de error y eliminar ruido sintáctico en ambos módulos.

**Why this priority**: Aunque cada incidencia individual es `MINOR`, en conjunto representan más de un tercio del total abierto (13 de 35), incluyen mejoras directas en la legibilidad de registros de error durante incidentes y completan la limpieza integral del Quality Gate del repositorio.

**Independent Test**: Puede validarse de forma independiente verificando que (a) los procesos iterativos de métricas e ingesta mantienen integridad de resultados y tolerancia a fallos individuales, (b) los errores estructurados se registran y devuelven como texto descriptivo legible en lugar de representaciones opacas de objetos, (c) el comportamiento ante valores nulos o ausentes en dominio y `frontend` permanece inalterado, y (d) SonarQube Cloud reporta `0` incidencias `MINOR` abiertas.

**Acceptance Scenarios**:

1. **Given** procesos repetitivos de recolección de métricas y extracción de datos en `backend` que disparan alertas por operaciones asíncronas dentro de bucles, **When** se restructura su ejecución respetando el aislamiento de errores y las restricciones de orden o frecuencia de los servicios consultados, **Then** los datos recolectados y métricas registradas son funcionalmente equivalentes y se cierran las 8 incidencias correspondientes.
2. **Given** un fallo durante el procesamiento de una liga o una excepción capturada por la capa global de manejo de errores en `backend` cuyo detalle corresponde a un valor compuesto o estructurado, **When** el sistema genera la representación textual del error, **Then** se produce una descripción legible y diagnóstica sin emitir representaciones genéricas opacas de objeto, cerrando las 2 incidencias correspondientes.
3. **Given** evaluaciones de respaldo ante valores nulos/ausentes y accesos encadenados en el dominio de ingesta (`backend`), así como una estructura vacía superflua en el formateo de observabilidad (`frontend`), **When** se simplifican preservando su semántica exacta, **Then** todos los casos normales y límite producen los mismos resultados y se cierran las 3 incidencias correspondientes.

---

### Edge Cases

- **Restricciones de concurrencia y orden en fuentes externas**: Al remediar las 8 alertas de operaciones asíncronas en bucles (`backend`), los procesos que consultan fuentes externas o ejecutan navegación automatizada no deben generar saturación de solicitudes, condiciones de carrera ni pérdida de aislamiento cuando falla un elemento individual del lote.
- **Valores de error no textuales o malformados**: Al remediar la serialización textual de errores (`backend`), si el error recibido es nulo, indefinido, una lista, una estructura compuesta o un objeto con datos anidados, el sistema debe formatearlo de forma segura y legible sin desencadenar una segunda excepción durante el registro o respuesta.
- **Preservación de valores válidos considerados falsos**: Al simplificar expresiones de respaldo para valores ausentes y accesos opcionales (`backend`), valores legítimos como cero (`0`), falso o texto vacío no deben ser reemplazados indebidamente por valores por defecto si antes eran preservados.
- **Verificaciones de salud con fallos intermitentes o demoras**: Al remediar las 3 incidencias `BUG` (`backend`), tanto los errores explícitos como las respuestas negativas o vencimientos de tiempo de espera deben resolverse completamente antes de evaluar la condición lógica, garantizando que nunca se reporte un estado saludable falso.
- **Inmutabilidad de pruebas preexistentes**: Ninguna refactorización realizada para reducir complejidad cognitiva, limpiar asignaciones o simplificar expresiones puede alterar el comportamiento validado por la suite de pruebas existente; las pruebas previas no deben modificarse ni eliminarse sin autorización explícita del usuario.
- **Continuidad de contratos externos**: La remediación no introduce cambios en contratos de servicio, formatos de entrada/salida ni códigos de respuesta externos; en particular, la mejora en la serialización de errores debe preservar la estructura de respuesta esperada por los consumidores del servicio.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema **MUST** remediar las 3 incidencias abiertas de tipo `BUG` (`MAJOR`) en `backend` garantizando que todas las condiciones lógicas de verificación de salud y observabilidad de ingesta evalúen el valor efectivo resuelto y no una referencia pendiente de resolución.
- **FR-002**: El sistema **MUST** reducir la complejidad cognitiva de las 8 unidades críticas identificadas en `backend` (`CRITICAL` `CODE_SMELL`) hasta un valor menor o igual a 15, preservando íntegramente sus reglas funcionales y salidas observables.
- **FR-003**: El sistema **MUST** reemplazar las 5 expresiones condicionales anidadas (`MAJOR` `CODE_SMELL`: 4 en `backend` y 1 en `frontend`) por decisiones claras e independientes que produzcan resultados funcionalmente equivalentes para todos los estados válidos y límite.
- **FR-004**: El sistema **MUST** eliminar las 3 composiciones textuales anidadas (`MAJOR` `CODE_SMELL`) en `backend`, manteniendo íntegra la claridad y el contenido en español de los mensajes operativos generados.
- **FR-005**: El sistema **MUST** eliminar las 3 asignaciones redundantes de código de salida (`MAJOR` `CODE_SMELL`) en los procesos ejecutables de `backend`, asegurando que todas las rutas de ejecución (éxito, advertencia/parcial y error) conserven su código de finalización exacto.
- **FR-006**: El sistema **MUST** remediar las 8 incidencias de esperas asíncronas dentro de ciclos (`MINOR` `CODE_SMELL`) en `backend`, preservando la integridad de los datos procesados, el manejo aislado de fallos por elemento y las restricciones operativas frente a servicios externos.
- **FR-007**: El sistema **MUST** remediar los 2 puntos de serialización textual de errores en `backend` (`MINOR` `CODE_SMELL`) de modo que cualquier error o detalle estructurado se transforme en un mensaje legible y útil para diagnóstico, eliminando representaciones genéricas opacas de objeto.
- **FR-008**: El sistema **MUST** remediar las 3 incidencias de simplificación expresiva (`MINOR` `CODE_SMELL`: 2 en `backend` para respaldo de valores ausentes y accesos opcionales, y 1 en `frontend` para eliminación de estructura vacía superflua) sin alterar el comportamiento ante valores límite ni datos ausentes.
- **FR-009**: Toda modificación **MUST** respetar estrictamente la arquitectura en 5 capas y el principio de Rich Domain Model del proyecto, manteniendo las reglas de negocio exclusivamente en la capa de dominio y evitando fugas de responsabilidad hacia capas de exposición, orquestación o acceso a datos.
- **FR-010**: La remediación **MUST NOT** modificar ni eliminar ninguna prueba automatizada preexistente sin aprobación explícita del usuario; toda validación adicional necesaria para cubrir nuevas unidades auxiliares o casos límite **MUST** incorporarse mediante pruebas nuevas aditivas.
- **FR-011**: El sistema **MUST** mantener la retrocompatibilidad completa de los contratos externos del servicio y de los procesos ejecutables, registrando de manera verificable la ausencia de cambios de contrato frente a la documentación de contratos y la colección de validación vigentes.
- **FR-012**: La remediación **MUST** sostener la cobertura de pruebas en al menos un 80% de líneas y un 80% de bifurcaciones de forma independiente tanto en `backend` como en `frontend`, sin reducir la cobertura global previa en ninguno de ambos módulos.

### Matriz de Trazabilidad de Reglas de SonarQube

Alcance íntegro obtenido del proyecto `salvanescki_dapps2026GrupoQ` (organización `salvanescki`, región EU) sin filtros aplicados: **35 incidencias abiertas** distribuidas en **10 reglas** (**33 en `backend`** y **2 en `frontend`**).

| Regla SonarQube | Tipo | Severidad | Módulos | Cantidad | Historia / Requisito | Propósito de la Remediación |
| --- | --- | --- | --- | :---: | --- | --- |
| `S6544` | `BUG` | `MAJOR` | `backend` (3) | 3 | US1 / FR-001 | Evaluar resultados resueltos reales en condiciones de salud y observabilidad, evitando falsos positivos. |
| `S3776` | `CODE_SMELL` | `CRITICAL` | `backend` (8) | 8 | US2 / FR-002 | Reducir la complejidad cognitiva de flujos críticos al umbral máximo permitido (`≤ 15`). |
| `S3358` | `CODE_SMELL` | `MAJOR` | `backend` (4), `frontend` (1) | 5 | US3 / FR-003 | Separar decisiones condicionales anidadas en evaluaciones claras e independientes. |
| `S4624` | `CODE_SMELL` | `MAJOR` | `backend` (3) | 3 | US3 / FR-004 | Eliminar composición textual anidada en mensajes operativos y de sincronización. |
| `S4165` | `CODE_SMELL` | `MAJOR` | `backend` (3) | 3 | US3 / FR-005 | Eliminar asignaciones redundantes de estado de salida en procesos ejecutables. |
| `S9382` | `CODE_SMELL` | `MINOR` | `backend` (8) | 8 | US4 / FR-006 | Remediar esperas asíncronas dentro de bucles preservando estabilidad y tolerancia a fallos. |
| `S6551` | `CODE_SMELL` | `MINOR` | `backend` (2) | 2 | US4 / FR-007 | Garantizar representación textual legible y diagnóstica al serializar errores estructurados. |
| `S6606` | `CODE_SMELL` | `MINOR` | `backend` (1) | 1 | US4 / FR-008 | Simplificar evaluación de respaldo ante valores nulos o ausentes en dominio de ingesta. |
| `S6582` | `CODE_SMELL` | `MINOR` | `backend` (1) | 1 | US4 / FR-008 | Simplificar accesos encadenados opcionales en evaluación de salud de ingesta. |
| `S7744` | `CODE_SMELL` | `MINOR` | `frontend` (1) | 1 | US4 / FR-008 | Eliminar estructura vacía superflua en utilidades de formateo de observabilidad. |
| **Total** | **3 `BUG` / 32 `CODE_SMELL`** | **8 `CRITICAL` / 14 `MAJOR` / 13 `MINOR`** | **`backend` (33), `frontend` (2)** | **35** | **US1–US4 / FR-001–FR-012** | **Cierre integral del 100% de incidencias abiertas en el repositorio.** |

### Key Entities

- **Incidencia de Calidad (Quality Issue)**: Registro auditable emitido por el análisis estático sobre el repositorio, definido por su regla normativa, tipo (`BUG` o `CODE_SMELL`), severidad (`CRITICAL`, `MAJOR`, `MINOR`), módulo afectado (`backend` o `frontend`) y estado de resolución.
- **Estado de Salud y Observabilidad**: Representación verificable de la disponibilidad de dependencias externas, servicio de caché y calidad operativa del ciclo de ingesta, utilizada por operadores y paneles de monitoreo.
- **Proceso de Ingesta y Sincronización**: Flujo operativo encargado de recolectar, validar y sincronizar información deportiva y de jugadores, emitiendo métricas, mensajes diagnósticos en español y un resultado final de ejecución.
- **Indicador Formateado de Observabilidad**: Información operativa transformada para su presentación clara y consistente en la interfaz de usuario (`frontend`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El `100%` de las 35 incidencias abiertas del alcance (`33` en `backend` y `2` en `frontend`) se verifica como cerrado tras el análisis posterior en SonarQube Cloud, registrando `0` incidencias abiertas en las 10 reglas remediadas.
- **SC-002**: El `100%` de los defectos abiertos de tipo `BUG` (`3` de `3`) queda resuelto y el repositorio mantiene `0` defectos `BUG` nuevos tras la remediación.
- **SC-003**: El `100%` de las 8 unidades críticas de `backend` cumple el umbral máximo de complejidad cognitiva (`≤ 15`), alcanzando `0` incidencias abiertas de severidad `CRITICAL`.
- **SC-004**: El `100%` de las pruebas automatizadas preexistentes de `backend` y `frontend` se ejecuta exitosamente sin modificaciones ni eliminaciones sobre pruebas existentes.
- **SC-005**: La cobertura automatizada se mantiene en al menos `80%` de líneas y `80%` de bifurcaciones de manera independiente tanto en `backend` como en `frontend`, con una variación `≥ 0%` respecto de la cobertura global previa a la remediación.
- **SC-006**: El `100%` de los escenarios de fallo evaluados en los puntos de serialización de errores produce mensajes textuales legibles para diagnóstico, con `0` apariciones de representaciones genéricas opacas de objetos.
- **SC-007**: El sistema compila, inicia sin errores en entorno local y supera la verificación de continuidad de contratos externos con `0` regresiones funcionales reportadas en los flujos de salud, observabilidad, ingesta y visualización.

## Assumptions

- **Límite del alcance**: Esta especificación cubre únicamente la remediación de los 35 issues abiertos actuales en SonarQube Cloud (`backend` y `frontend`). Quedan fuera de alcance nuevas funcionalidades de negocio, cambios en contratos externos del servicio y remediación de duplicaciones de código no directamente ligadas a estas 35 incidencias.
- **Comportamiento de referencia**: Se asume que la lógica actual en ingesta, observabilidad, sincronización y formateo representa el comportamiento funcional esperado, excepto en las 3 incidencias `BUG` donde una evaluación condicional defectuosa debe corregirse para reflejar el resultado real resuelto.
- **Criterio de resolución limpia**: Las incidencias deben remediarse mediante mejoras genuinas de diseño y calidad, evitando supresiones arbitrarias de reglas salvo casos excepcionales debidamente justificados durante la planificación técnica y validados por calidad.
- **Dependencia de validación externa**: La confirmación definitiva del cierre de las 35 incidencias depende de ejecutar el análisis remoto en SonarQube Cloud una vez integrados los cambios, complementado con las verificaciones locales de calidad, compilación y pruebas automatizadas.
- **Separación entre especificación y diseño técnico**: La selección de patrones internos, descomposición exacta de módulos y estrategia de refactorización por archivo se definirá exclusivamente en la fase posterior de planificación técnica (`/speckit-plan`).
