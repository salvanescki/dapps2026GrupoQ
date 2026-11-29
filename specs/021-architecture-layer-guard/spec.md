# Feature Specification: Verificación Automática de Arquitectura por Capas

**Feature Branch**: `021-architecture-layer-guard`

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Agregar verificación automática de arquitectura al backend, para que las reglas de capas (Clean/Hexagonal) no se rompan sin que nadie lo note."

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Detección local de dependencias ilegales (Priority: P1)

Como desarrollador, quiero ejecutar un único comando desde la raíz del backend que analice el código fuente e informe si existe alguna dependencia ilegal entre capas, para detectar violaciones antes de hacer un merge y sin necesidad de revisar imports a mano.

**Why this priority**: Es el valor central de la feature. Sin esta capacidad, todo lo demás (CI, excepciones) carece de base.

**Independent Test**: Puede probarse introduciendo un import ilegal sintético en un archivo de dominio que apunte a un controller; ejecutar el comando debe producir una salida de error nombrando la regla violada y el archivo infractor, con código de salida distinto de cero.

**Acceptance Scenarios**:

1. **Given** el código fuente del backend en estado limpio, **When** el desarrollador ejecuta el comando de verificación, **Then** el comando termina con código de salida 0 y no reporta ninguna violación.
2. **Given** un archivo en `src/domain` que importa desde `src/controllers`, **When** el desarrollador ejecuta el comando de verificación, **Then** el comando termina con código de salida distinto de cero, e imprime un mensaje que identifica la regla infringida y el nombre del archivo infractor.
3. **Given** un archivo en `src/services` que importa desde `src/data-access` y **no** está en la lista de excepciones, **When** el desarrollador ejecuta el comando, **Then** el comando reporta exactamente esa violación con la regla correspondiente.
4. **Given** un archivo de composición (`*.module.ts`) que importa entre capas, **When** el desarrollador ejecuta el comando, **Then** esa importación **no** se reporta como violación.
5. **Given** una excepción de deuda técnica activa (ej. servicio que importa un DTO de controllers), **When** el desarrollador ejecuta el comando, **Then** esa importación específica **no** se reporta como violación.

---

### User Story 2 - Bloqueo automático en CI ante nueva violación (Priority: P2)

Como revisor de código, quiero que el pipeline de integración continua del backend falle de forma automática cuando se introduce una nueva violación de capas en un Pull Request, para no depender de la revisión manual de imports en cada PR.

**Why this priority**: Cierra el ciclo de control: detectar localmente no tiene valor si el CI no impone el mismo estándar.

**Independent Test**: Puede probarse modificando temporalmente el workflow de CI para incluir el paso de verificación y abriendo un PR de prueba con una violación deliberada; el job correspondiente debe marcarse como fallido.

**Acceptance Scenarios**:

1. **Given** un PR cuyo código no introduce nuevas violaciones, **When** el CI ejecuta el paso de verificación de arquitectura, **Then** ese paso pasa exitosamente y no bloquea el merge.
2. **Given** un PR que introduce una nueva dependencia ilegal entre capas, **When** el CI ejecuta el paso de verificación, **Then** el job falla con un mensaje que identifica la regla y el archivo, impidiendo el merge automático.
3. **Given** un PR que incluye únicamente un import cubierto por una excepción de deuda técnica registrada, **When** el CI ejecuta el verificador, **Then** el job pasa sin error.

---

### User Story 3 - Gestión aislada de excepciones de deuda técnica (Priority: P3)

Como desarrollador del equipo, quiero que cada excepción de deuda técnica esté registrada de forma explícita y aislada, de modo que pueda quitarla cuando se resuelva la deuda sin modificar las reglas generales de verificación.

**Why this priority**: Permite avanzar con la feature sin romper el código actual y facilita la eliminación progresiva de la deuda.

**Independent Test**: Puede probarse eliminando la entrada de excepción de un único servicio y verificando que el comando falla solo para ese servicio, sin afectar las demás excepciones ni las reglas generales.

**Acceptance Scenarios**:

1. **Given** una excepción registrada para un servicio específico, **When** se elimina únicamente esa entrada de excepción y se ejecuta el verificador, **Then** el verificador reporta la violación correspondiente sin alterar el comportamiento de las demás excepciones.
2. **Given** dos excepciones registradas, **When** se elimina una y se ejecuta el verificador, **Then** solo la excepción eliminada genera un reporte de violación; la otra sigue siendo silenciada correctamente.

---

### Edge Cases

- **Ciclo indirecto (A → B → C → A):** se reporta como violación de la Regla-5 mostrando la ruta completa del ciclo, no solo un par de archivos.
- **Import de una devDependency desde `src`:** se reporta como violación de la Regla-6, salvo `express`, que se usa únicamente como tipo y cuyo runtime provee la plataforma HTTP del framework (ver FR-007).
- **Directorio de análisis inexistente:** el comando falla con un error explícito y código de salida distinto de cero; nunca pasa en silencio.
- **Import de solo tipos (`import type`):** se trata igual que un import de valor (ver Assumptions).
- **Excepción obsoleta (archivo renombrado o eliminado):** el verificador no la detecta automáticamente; el riesgo se acepta y la lista se mantiene corta y revisable en un único lugar.
- **Ciclos estructurales del framework y del ORM:** los ciclos entre módulos de composición (`*.module.ts`, resueltos con `forwardRef`) y entre entidades ORM con relaciones bidireccionales (`*.orm-entity.ts`) están exentos de la Regla-5 por ser inherentes a esas tecnologías (ver FR-007).

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema MUST proveer un único punto de invocación (un comando ejecutable) que analice todas las dependencias entre capas en `src/` del backend e informe las violaciones encontradas.
- **FR-002**: El comando MUST terminar con código de salida 0 cuando no existan violaciones y con código de salida distinto de cero cuando exista al menos una violación.
- **FR-003**: Cada violación reportada MUST identificar de forma legible: (a) la regla específica que se incumple, (b) el archivo de origen que genera la violación y (c) el archivo o módulo de destino importado ilegalmente.
- **FR-004**: El sistema MUST detectar y reportar dependencias circulares, tanto directas como indirectas, entre cualquier archivo dentro de `src/`.
- **FR-005**: El sistema MUST detectar que código de `src/` importa módulos del directorio de tests del backend (`backend/test/`) o dependencias declaradas exclusivamente como devDependencies.
- **FR-006**: El sistema MUST respetar las siguientes reglas de capas, donde toda violación es un error:
  - **Regla-1 (Dominio puro):** Archivos bajo `src/domain` y `src/scraping/domain` NO pueden importar desde `src/controllers`, `src/services`, `src/data-access` ni `src/config`.
  - **Regla-2 (Controllers sin repositorios):** Archivos bajo `src/controllers` y `src/scraping/controllers` NO pueden importar desde `src/data-access` ni `src/scraping/data-access`.
  - **Regla-3 (Services sin controllers ni repositorios):** Archivos bajo `src/services` y `src/scraping/services` NO pueden importar desde `src/controllers`, `src/scraping/controllers`, `src/data-access` ni `src/scraping/data-access`.
  - **Regla-4 (Data-access sin controllers ni services):** Archivos bajo `src/data-access` y `src/scraping/data-access` NO pueden importar desde `src/controllers`, `src/scraping/controllers`, `src/services` ni `src/scraping/services`.
  - **Regla-5 (Sin ciclos):** No pueden existir dependencias circulares directas ni indirectas entre archivos de `src/`.
  - **Regla-6 (Sin contaminación de test/dev):** Código en `src/` NO puede importar archivos de prueba ni paquetes declarados solo en devDependencies.
- **FR-007**: El sistema MUST admitir un registro explícito de excepciones, cada una con su justificación, con las siguientes entradas iniciales:
  - **Deuda técnica (Regla-3):** `auth.service`, `jugador.service`, `oms.service` y `quotes.service` importan DTOs de `src/controllers/dto`. La excepción cubre únicamente `src/controllers/dto`, no el resto de `src/controllers`.
  - **Deuda técnica (Regla-3):** `oms.service` importa desde `src/data-access`.
  - **Estructural (Regla-5):** ciclos entre archivos `*.module.ts` y entre archivos `*.orm-entity.ts`.
  - **Estructural (Regla-6):** el paquete `express` se admite porque se usa solo como tipo y su runtime lo provee la plataforma HTTP del framework.
- **FR-008**: Archivos de composición (`*.module.ts`) y puntos de entrada del framework (como `main.ts`, `app.module.ts`) MUST estar excluidos de las verificaciones de capas, pudiendo cablear entre capas libremente.
- **FR-009**: Cada excepción MUST poder eliminarse de forma aislada sin modificar las reglas generales ni las demás excepciones.
- **FR-010**: El comando de verificación MUST poder integrarse como un paso del pipeline de CI del backend sin requerir configuración adicional de entorno más allá de las dependencias ya instaladas del proyecto.
- **FR-011**: El código productivo existente MUST quedar sin ciclos de dependencia fuera de los exentos por FR-007. En particular, el ciclo entre `scraping-cache.service` y `whoscored-playwright.service` MUST eliminarse sin cambiar comportamiento observable ni modificar tests existentes.

### Key Entities

- **Regla de capa**: Define qué capa origen no puede depender de qué capa destino. Tiene un identificador (ej. Regla-1), una descripción legible y un conjunto de patrones de ruta para origen y destino.
- **Excepción de deuda técnica**: Registro que suprime el reporte de una violación específica. Contiene el archivo origen, la capa destino permitida y una justificación. Puede eliminarse de forma individual.
- **Violación**: Instancia de una dependencia ilegal detectada. Contiene la regla infringida, el archivo de origen, la importación ilegal y si está cubierta por una excepción.
- **Informe de verificación**: Resultado final del comando, agrupando todas las violaciones encontradas y las excepciones activas, con el código de salida correspondiente.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El comando de verificación ejecutado sobre el código del backend (sin modificar ningún test existente y con el único cambio productivo de FR-011) termina con código de salida 0, confirmando que las excepciones cubren toda la deuda técnica existente.
- **SC-002**: Para cada una de las 6 reglas definidas, introducir un import ilegal sintético de prueba hace que el comando falle reportando exactamente esa regla y el archivo infractor — ninguna otra regla produce falsos positivos en ese mismo escenario.
- **SC-003**: El comando de verificación completa su ejecución en menos de 30 segundos sobre el código actual del backend, sin contar la instalación de dependencias.
- **SC-004**: Eliminar una excepción de deuda técnica hace que el comando reporte exactamente la violación correspondiente, sin alterar el comportamiento ante las demás excepciones ni las reglas generales.
- **SC-005**: El CI rechaza automáticamente (job en estado fallido) cualquier PR que introduzca una nueva dependencia ilegal no cubierta por una excepción registrada.

---

## Assumptions

- El análisis se aplica únicamente al directorio `backend/src/`; el código de frontend y los scripts de infraestructura están fuera del alcance.
- Las dependencias circulares se detectan a nivel de módulos de archivo (no de paquetes npm externos).
- Las importaciones de tipo-only de TypeScript (`import type`) se tratan con la misma regla que las importaciones de valor, dado que pueden indicar acoplamiento conceptual.
- El CI del backend ya tiene un archivo de configuración de pipeline existente donde se puede agregar un nuevo paso sin reestructurar el flujo actual.
- Los archivos de prueba (`*.spec.ts`, `*.e2e-spec.ts`) no se analizan como origen de dependencias (el verificador solo inspecciona código productivo de `src/`).
- La lista de excepciones iniciales cubre toda la deuda técnica actualmente existente; cualquier violación adicional descubierta durante la implementación se considerará un bug nuevo a corregir, no una nueva excepción.
- No se requiere una interfaz gráfica ni un servidor web; el resultado se comunica únicamente vía salida estándar y código de salida del proceso.
- Los directorios de capa que no figuran en las reglas (`auth`, `common`, `health`, `observability`, `players`, `marketplace`, `migrations`) quedan fuera de las Reglas 1 a 4; les aplican igualmente las Reglas 5 y 6.
- Queda fuera de alcance la regla "el dominio no importa librerías de framework": hoy las interfaces de repositorio del dominio importan `EntityManager` de `typeorm`, y blindarlo corresponde a una feature posterior.
- La interpretación de la Regla-2 y la Regla-3 sigue la Constitución (Principio I): los Controllers solo delegan a Services y la persistencia solo es visible desde el dominio.

