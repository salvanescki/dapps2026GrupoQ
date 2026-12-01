# Feature Specification: Protección de Endpoints de Métricas del Backend

**Feature Branch**: `022-secure-metrics-endpoints`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Feature: secure-metrics-endpoints — Implement authentication and authorization protection for all metrics-related endpoints in the backend. Requirements: Identify all existing metrics endpoints and determine which ones are currently exposed without proper protection. Ensure that only authorized requests can access these endpoints. Reuse the existing authentication and authorization mechanisms whenever possible. Preserve the current endpoint behavior and response formats for authorized clients. Return appropriate HTTP status codes for unauthorized and forbidden requests. Avoid introducing unnecessary authentication mechanisms or dependencies. Define acceptance criteria covering endpoint protection, authorized access, unauthorized access, and regression testing. Do not implement anything yet. Only produce the specification."

## Alcance e Inventario de Endpoints de Métricas

A partir de la revisión integral de la superficie HTTP expuesta por el backend, se determinó el siguiente inventario de endpoints relacionados con métricas y observabilidad:

| Endpoint | Categoría | Estado de Protección Actual | En Alcance |
| --- | --- | --- | --- |
| `GET /metrics` | Endpoint de métricas (formato estándar Prometheus con telemetría de ejecución y métricas de negocio) | **Expuesto públicamente sin autenticación ni autorización** | **Sí — requiere protección** |
| `GET /health/ready` | Sonda de salud (Readiness Probe) | Público (consumido por orquestadores y balanceadores) | No — fuera de alcance (no es un endpoint de métricas) |
| `GET /health/live` | Sonda de salud (Liveness Probe) | Público (consumido por orquestadores) | No — fuera de alcance (no es un endpoint de métricas) |

No existen otros endpoints dedicados a la exposición de métricas en el backend. Los demás endpoints administrativos del sistema (`GET /admin/transactions`, `PUT /quotes/strategy`, `POST /quotes/recalculate` y `POST /team-of-the-week/generate`) ya aplican autenticación mediante token Bearer y autorización restringida al rol `ADMIN`.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Protección de Endpoints de Métricas y Bloqueo de Accesos No Autorizados (Priority: P1)

Como responsable de seguridad y administración de la plataforma, quiero que todos los endpoints de métricas del backend bloqueen cualquier solicitud no autenticada, con credenciales inválidas o proveniente de usuarios sin privilegios administrativos, para impedir que terceros o usuarios estándar accedan a telemetría operativa y métricas sensibles del negocio (volumen transaccional, actividad de órdenes, intentos de autenticación, cuotas de integraciones externas y consumo interno del servidor).

**Why this priority**: Actualmente `GET /metrics` está completamente expuesto al público. Cerrar esta brecha de confidencialidad es el objetivo de seguridad principal de la feature y evita la divulgación de información operativa y comercial sensible.

**Independent Test**: Puede verificarse de forma independiente enviando solicitudes HTTP a `GET /metrics` sin credenciales, con un token malformado o expirado, con un token de cuenta inactiva y con un token válido de un usuario con rol `USUARIO`, comprobando en cada caso el código HTTP esperado (`401` o `403`), un mensaje de error claro en español y la ausencia total de datos de métricas en el cuerpo de respuesta.

**Acceptance Scenarios**:

1. **Given** el backend en ejecución con el endpoint `GET /metrics` protegido, **When** un cliente realiza una solicitud a `GET /metrics` sin encabezado de autorización, **Then** el sistema rechaza la solicitud con estado `HTTP 401 Unauthorized` y no expone ninguna métrica en la respuesta.
2. **Given** un cliente con un token Bearer malformado, con firma inválida o expirado, **When** solicita `GET /metrics`, **Then** el sistema rechaza la solicitud con estado `HTTP 401 Unauthorized` y no expone ninguna métrica en la respuesta.
3. **Given** un cliente con un token estructuralmente válido asociado a una cuenta inexistente o desactivada, **When** solicita `GET /metrics`, **Then** el sistema rechaza la solicitud con estado `HTTP 401 Unauthorized` con mensaje informativo en español y sin exponer métricas.
4. **Given** un usuario autenticado y activo cuyo rol es `USUARIO`, **When** solicita `GET /metrics` enviando su token Bearer vigente, **Then** el sistema deniega el acceso con estado `HTTP 403 Forbidden`, devuelve un mensaje de error en español indicando permisos insuficientes y no expone ninguna métrica en el cuerpo de la respuesta.

---

### User Story 2 - Acceso Autorizado Preservando Comportamiento y Formato de Métricas (Priority: P1)

Como administrador de la plataforma o cliente autorizado con credenciales administrativas, quiero consultar el endpoint de métricas autenticándome con el mecanismo de sesión ya existente y recibir exactamente la misma respuesta en formato Prometheus que antes de la protección, para continuar monitoreando el negocio y la infraestructura sin romper herramientas ni consumidores autorizados.

**Why this priority**: Proteger el endpoint solo aporta valor operativo si los clientes legítimos con rol `ADMIN` siguen obteniendo la totalidad de las métricas con el formato, encabezados y semántica intactos.

**Independent Test**: Puede verificarse autenticándose como un usuario activo con rol `ADMIN`, consultando `GET /metrics` con su token Bearer y validando que la respuesta devuelva `HTTP 200 OK`, el encabezado `Content-Type` de texto plano estándar de Prometheus y tanto las métricas de ejecución como las métricas personalizadas de dominio actualizadas tras operaciones reales.

**Acceptance Scenarios**:

1. **Given** un usuario autenticado y activo con rol `ADMIN`, **When** realiza una solicitud a `GET /metrics` incluyendo su token Bearer válido, **Then** el sistema responde con `HTTP 200 OK`, encabezado `Content-Type` compatible con el formato texto plano de Prometheus (`text/plain; version=0.0.4`) y el conjunto completo de métricas de ejecución y métricas personalizadas de dominio.
2. **Given** que se ejecutan operaciones de negocio instrumentadas (órdenes y transacciones del marketplace, recálculo de cotizaciones, scraping, consultas de caché o intentos de autenticación), **When** un administrador autenticado consulta `GET /metrics`, **Then** los contadores, histogramas y gauges reflejan exactamente los valores actualizados sin cambios en nombres de métricas, etiquetas ni estructura del payload.
3. **Given** múltiples solicitudes consecutivas o concurrentes a `GET /metrics` por parte de administradores autorizados, **When** son procesadas por el backend, **Then** cada solicitud se evalúa de manera stateless y responde consistentemente `HTTP 200 OK` con el estado vigente de las métricas.

---

### User Story 3 - Cobertura Completa de Protección, Reutilización de Seguridad y Consistencia de Contratos API (Priority: P2)

Como arquitecto o operador de la plataforma, quiero que la protección aplicada a todos los endpoints de métricas reutilice estrictamente la infraestructura de autenticación y autorización existente (sin añadir mecanismos paralelos ni dependencias innecesarias) y quede fielmente reflejada en la documentación OpenAPI y en la colección Postman del proyecto, para mantener una postura de seguridad uniforme, auditable y fácil de operar.

**Why this priority**: Evitar mecanismos de autenticación duplicados reduce la superficie de ataque y el costo de mantenimiento, mientras que mantener sincronizados OpenAPI y Postman garantiza que todos los consumidores conozcan el contrato de seguridad actualizado.

**Independent Test**: Puede verificarse revisando que ningún endpoint de métricas del backend quede sin protección, comprobando que el flujo de acceso utiliza únicamente el esquema Bearer + rol `ADMIN` vigente en la plataforma y validando que la especificación OpenAPI y la colección Postman documentan los requisitos de autenticación y las respuestas `200`, `401` y `403` de `GET /metrics`.

**Acceptance Scenarios**:

1. **Given** la superficie completa de endpoints del backend, **When** se auditan todos los endpoints de métricas identificados (`GET /metrics`), **Then** el 100% de ellos exige autenticación válida y rol `ADMIN`, sin rutas de métricas alternativas expuestas públicamente.
2. **Given** el diseño de seguridad de la plataforma, **When** se evalúa el mecanismo de protección aplicado a los endpoints de métricas, **Then** se reutilizan únicamente la autenticación Bearer y la autorización por rol `ADMIN` existentes, sin introducir claves estáticas nuevas, esquemas de autenticación paralelos ni dependencias externas adicionales.
3. **Given** la documentación OpenAPI y la colección Postman del repositorio, **When** un operador inspecciona la definición de `GET /metrics`, **Then** ambas reflejan el requisito de autenticación Bearer y documentan los códigos de estado `200`, `401` y `403` junto con sus validaciones correspondientes.

---

### User Story 4 - Pruebas de Regresión sobre Observabilidad, Sondas de Salud y Flujos de Negocio (Priority: P2)

Como equipo de ingeniería, quiero contar con cobertura de pruebas de regresión que verifique que la protección del endpoint de métricas no rompe las sondas de salud, la recolección interna de métricas ni el funcionamiento del resto de los endpoints del backend, para garantizar una evolución segura sin efectos colaterales.

**Why this priority**: Los cambios de seguridad sobre módulos transversales de observabilidad pueden afectar inadvertidamente sondas de infraestructura, instrumentación de servicios o pruebas existentes. La verificación explícita de no regresión asegura estabilidad operativa.

**Independent Test**: Puede verificarse ejecutando las pruebas automatizadas de seguridad de métricas junto con pruebas de las sondas de salud y de los módulos instrumentados, confirmando que `GET /health/ready` y `GET /health/live` siguen accesibles sin credenciales, que la instrumentación de servicios sigue registrando métricas y que todas las suites pasan cumpliendo los umbrales de cobertura del proyecto.

**Acceptance Scenarios**:

1. **Given** la protección activa sobre `GET /metrics`, **When** un orquestador o cliente consulta `GET /health/ready` y `GET /health/live` sin credenciales, **Then** ambas sondas responden normalmente según el estado de salud del sistema sin devolver `401` ni `403`.
2. **Given** la protección activa sobre `GET /metrics`, **When** se ejecutan operaciones estándar de negocio (autenticación, catálogo, marketplace, cotizaciones, equipo de la semana y scraping), **Then** todas operan sin errores ni degradación y continúan actualizando internamente las métricas correspondientes.
3. **Given** la suite de pruebas automatizadas del backend, **When** se ejecutan las pruebas de autorización, acceso autorizado y no regresión sobre el endpoint de métricas, **Then** se validan de forma reproducible los escenarios `200`, `401` y `403`, la integridad del formato Prometheus y la ausencia de impacto en los módulos existentes, respetando la política de inmutabilidad de tests del proyecto.

---

### Edge Cases

- **Encabezado de autorización con esquema inválido o malformado**: Si una solicitud incluye un encabezado `Authorization` vacío, sin prefijo `Bearer` o usando un esquema distinto (por ejemplo, `Basic`), el sistema MUST responder `HTTP 401 Unauthorized` sin revelar métricas.
- **Cambio de rol en tiempo real con token aún vigente**: Si un usuario poseía un token vigente y su rol es degradado de `ADMIN` a `USUARIO` antes de la expiración del token, la siguiente solicitud a `GET /metrics` MUST ser rechazada con `HTTP 403 Forbidden` al verificarse el rol vigente en el estado persistido de la cuenta.
- **Desactivación de cuenta administradora con token aún vigente**: Si una cuenta `ADMIN` es desactivada mientras su token sigue vigente, el sistema MUST rechazar la solicitud a `GET /metrics` con `HTTP 401 Unauthorized`.
- **Variaciones de URL o parámetros de consulta**: Solicitudes dirigidas a `/metrics` con parámetros de consulta arbitrarios (por ejemplo, `/metrics?foo=bar`) o barra final (`/metrics/`) MUST seguir protegidas bajo las mismas reglas de autenticación y autorización, sin posibilidad de evasión.
- **No divulgación de datos en respuestas de error**: Ninguna respuesta `401` o `403` proveniente de `/metrics` puede incluir fragmentos de texto de métricas, encabezados sensibles, credenciales ni trazas internas del servidor.
- **Múltiples encabezados o encabezados `Accept` alternativos**: Independientemente del valor enviado en el encabezado `Accept`, la validación de autenticación y autorización MUST ejecutarse antes de generar o serializar cualquier contenido de métricas.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: El sistema MUST mantener identificado y cubierto el inventario completo de endpoints de métricas del backend, siendo `GET /metrics` el único endpoint de métricas existente actualmente expuesto sin protección.
- **FR-002**: El sistema MUST exigir autenticación válida mediante el mecanismo existente de credenciales Bearer para toda solicitud dirigida a `GET /metrics` (y a cualquier endpoint de métricas del backend).
- **FR-003**: El sistema MUST exigir autorización basada en roles reutilizando el control de acceso existente, permitiendo el acceso a los endpoints de métricas exclusivamente a cuentas activas con rol `ADMIN`.
- **FR-004**: El sistema MUST responder `HTTP 401 Unauthorized` con un mensaje de error en español cuando una solicitud a un endpoint de métricas carezca de credenciales, presente credenciales malformadas, inválidas o expiradas, o corresponda a una cuenta inexistente o inactiva.
- **FR-005**: El sistema MUST responder `HTTP 403 Forbidden` con un mensaje de error en español cuando una solicitud a un endpoint de métricas provenga de un usuario autenticado y activo que no posea el rol `ADMIN` (por ejemplo, rol `USUARIO`).
- **FR-006**: El sistema MUST NOT exponer ningún fragmento de métricas de ejecución ni de métricas de negocio en el cuerpo o encabezados de respuestas rechazadas (`401` o `403`).
- **FR-007**: El sistema MUST preservar íntegramente el comportamiento actual de `GET /metrics` para clientes autorizados (`ADMIN`), manteniendo la ruta `/metrics`, el código `HTTP 200 OK`, el `Content-Type` estándar de Prometheus (`text/plain; version=0.0.4`) y la estructura, nombres, etiquetas y valores de todas las métricas de runtime y de dominio.
- **FR-008**: El sistema MUST reutilizar los mecanismos de autenticación y autorización ya existentes en la plataforma y MUST NOT introducir nuevos esquemas de autenticación (como API keys estáticas, Basic Auth o tokens paralelos) ni nuevas dependencias de seguridad.
- **FR-009**: El sistema MUST mantener sin cambios el comportamiento y accesibilidad de los endpoints que no son de métricas, incluyendo explícitamente las sondas de salud (`GET /health/ready` y `GET /health/live`) y los endpoints de negocio existentes.
- **FR-010**: La verificación de autenticación y autorización sobre los endpoints de métricas MUST ejecutarse de manera completamente stateless, consistente con el resto de los endpoints protegidos del backend.
- **FR-011**: El contrato documentado en OpenAPI (Swagger) y la colección Postman del repositorio MUST actualizarse para reflejar el requisito de autenticación Bearer y los códigos de respuesta `200`, `401` y `403` en `GET /metrics`, incluyendo validaciones consistentes con los contratos REST vigentes.
- **FR-012**: La feature MUST incluir pruebas automatizadas de seguridad y no regresión que cubran: acceso autorizado (`200` con formato y contenido Prometheus íntegros), acceso sin credenciales o con credenciales inválidas/expiradas/inactivas (`401`), acceso con usuario autenticado sin rol `ADMIN` (`403`) y continuidad operativa de sondas de salud y recolección de métricas de negocio.

### Key Entities

- **Endpoint de Métricas**: Recurso HTTP del backend que expone telemetría de ejecución y métricas agregadas de negocio en formato Prometheus (`GET /metrics`). Está sujeto a control de acceso restringido a cuentas administrativas activas.
- **Credencial de Sesión (Token Bearer)**: Credencial de autenticación emitida por el sistema de autenticación existente que identifica al solicitante en cada petición stateless.
- **Cuenta de Usuario y Rol**: Identidad persistida en la plataforma con estado de actividad (`activo`/`inactivo`) y nivel de privilegio (`ADMIN` o `USUARIO`), utilizada para resolver la autorización de acceso.
- **Respuesta de Telemetría**: Representación en texto plano estándar de Prometheus devuelta únicamente ante solicitudes autenticadas y autorizadas, preservando nombres, etiquetas y valores vigentes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: El 100% de los endpoints de métricas identificados en el backend (`GET /metrics`) rechazan solicitudes sin credenciales o con credenciales inválidas/expiradas/inactivas devolviendo `HTTP 401 Unauthorized` y cero bytes de datos de métricas.
- **SC-002**: El 100% de las solicitudes a endpoints de métricas realizadas por usuarios autenticados con rol distinto de `ADMIN` (rol `USUARIO`) son rechazadas devolviendo `HTTP 403 Forbidden` y cero bytes de datos de métricas.
- **SC-003**: El 100% de las solicitudes válidas realizadas por cuentas activas con rol `ADMIN` reciben `HTTP 200 OK` con el formato Prometheus íntegro y sin pérdida de métricas de ejecución ni de dominio respecto del comportamiento previo.
- **SC-004**: Cero mecanismos de autenticación nuevos y cero dependencias externas de seguridad se incorporan al proyecto para cumplir la protección solicitada.
- **SC-005**: El 100% de las sondas de salud (`GET /health/ready`, `GET /health/live`) y los flujos de negocio instrumentados continúan operando sin regresiones verificables tras activar la protección.
- **SC-006**: El 100% de la documentación de contrato aplicable (OpenAPI y colección Postman) refleja fielmente el requisito de autenticación y las respuestas `200`, `401` y `403` para `GET /metrics`.
- **SC-007**: Las pruebas nuevas incorporadas para validar protección, acceso autorizado, rechazo y no regresión alcanzan al menos un 80% de cobertura en líneas y bifurcaciones sin reducir la cobertura global del backend.

## Assumptions

- **Política de rol autorizado**: Dado que la plataforma posee dos roles (`ADMIN` y `USUARIO`), todos los endpoints administrativos existentes exigen rol `ADMIN`, y el panel de observabilidad existente ya declara acceso exclusivo para cuentas administradoras, la política de autorización para endpoints de métricas se establece en usuarios activos autenticados con rol `ADMIN`.
- **Exclusión de sondas de salud**: Los endpoints `GET /health/ready` y `GET /health/live` son sondas de disponibilidad/vitalidad para orquestadores y balanceadores de carga, no endpoints de métricas; por lo tanto, permanecen fuera del alcance de restricción de esta feature.
- **Consumidores existentes fuera del alcance backend**: El alcance de esta especificación cubre la protección en el backend y los contratos de API (OpenAPI y Postman). Se registra como dependencia conocida que el cliente de observabilidad del frontend actualmente consulta `GET /metrics` sin enviar encabezado `Authorization`; dicho cliente deberá enviar las credenciales de sesión del administrador autenticado para continuar visualizando métricas una vez desplegada esta protección (ya sea en una tarea coordinada o en una feature separada del frontend).
- **Consumidores automatizados futuros**: Actualmente no existe un servidor Prometheus automatizado configurado en el entorno local del repositorio. Si en el futuro se integra un recolector automatizado, deberá autenticarse reutilizando el mecanismo Bearer vigente con una cuenta autorizada con rol `ADMIN` (o gestionarse en una decisión arquitectónica posterior).
- **Política de inmutabilidad de tests existentes**: El repositorio cuenta con pruebas de integración previas que invocan `GET /metrics` sin credenciales porque fue diseñado inicialmente como endpoint público. En estricto cumplimiento de la Constitución del proyecto (Principio IV), ninguna prueba existente podrá modificarse o eliminarse sin autorización explícita previa del usuario; durante la planificación deberá definirse y consensuarse con el usuario el manejo de esas pruebas preexistentes frente a las nuevas pruebas de seguridad y regresión.
