# Núcleo `tools`: registro de decisiones

Nivel 3, prefijo `tol_`. Guarda las herramientas que el admin da a un bot y las ejecuta por `agent`. Esta parte son las herramientas **webhook**; los servidores MCP (`tol_mcp_servers`) llegan con la T33 y comparten nombres, límite de activas y claves. Importa `bots` (`ownerOf`) e `instance` (`internalHosts`), y usa de la plataforma `crypto`, `outbound` (también las cabeceras con secretos), `events` y `audit`. Canales:

- **Admin** (reciben un `Scope`; un ámbito de cliente es `ForbiddenError`): `listTools`, `getHttpTool`, `upsertHttpTool`, `deleteHttpTool` y `testHttpTool`.
- **`agent`** (por id de bot, sin ámbito): `toolset` y `callTool`.
- `TOOL_LIMITS`: los límites de los editores, con las mismas constantes que aplica el núcleo.

Las pantallas del panel (TOL-D12) se escriben aparte, contra esta superficie.

## TOL-D1. Solo admin, y qué se guarda

El usuario del cliente no ve las herramientas (sí las llamadas en la transcripción, T22). Cada lectura y cada orden hace `assertAdmin` y después comprueba el bot con `bots.ownerOf` contra el `Scope`; un id mal formado, uno desconocido y el de un bot que el ámbito no ve son el mismo `NotFoundError`. `tol_http_tools` lleva `bot_id` y `client_id` con clave foránea `ON DELETE RESTRICT` escrita a mano en la migración (como `leads`); el `client_id` se copia siempre del bot. `created_by` y `updated_by` guardan el id del usuario admin, sin clave foránea y sin copiar el nombre (como `kno_documents.created_by`). Un índice `(bot_id)` y otro único `(bot_id, name)` más los `CHECK` de nombre, descripción, método y tiempo son defensa en profundidad: las reglas viven en la aplicación.

## TOL-D2. Nombres, unicidad y límite de activas

El nombre que ve el modelo es `^[a-z][a-z0-9_]{0,47}$` (`invalid`). Los de las herramientas integradas (`search_knowledge`, `search_catalogue`, `get_catalogue_item`, `begin_contact`, `save_contact`) están reservados (`reserved`): la lista es de `tools`, que no puede importar `agent`. Dentro de un bot el nombre es único (`duplicate`). Esa regla, y el máximo de **20 herramientas activas por bot** (`enabled: too_many_active`; las inactivas no cuentan y una activa guardada de nuevo no se cuenta a sí misma), se comprueban en la aplicación dentro de una transacción que toma `pg_advisory_xact_lock(hashtextextended('tools:<botId>', 0))`. El bloqueo es por bot, no por tabla, para que la T33 amplíe la misma comprobación a los nombres de MCP (que viven en JSONB). Un test lanza cuatro altas simultáneas con el mismo nombre y exige que gane una.

`upsertHttpTool` informa de todos los campos erróneos que puede en una sola respuesta (`InvalidInputError`): primero los del Zod de entrada (que se lanzan solos), después, juntos, `name: reserved`, `inputSchema`, `recordFields`, `url`, `name: duplicate`, `enabled` y las cabeceras.

## TOL-D3. Esquema de entrada: subconjunto, normalización y errores

El admin escribe JSON Schema como **texto** (hasta 32.000 caracteres). Se acepta solo un subconjunto, que se normaliza al guardar; lo que se guarda en `input_schema` es la forma normalizada, y de ella salen el Zod que valida y el JSON que ve el modelo (`z.toJSONSchema` del Zod; un test lo comprueba), con un convertidor propio (`internal/input-schema.ts`). No se usa `z.fromJSONSchema` ni ninguna expresión regular que escriba un tercero.

- **Raíz:** `type: "object"` obligatorio; `properties` de 1 a 20; `required` (nombres que existan, sin repetir); `additionalProperties` solo `false` (siempre se guarda `false`). Se admiten y se descartan `$schema`, `title` y `description`.
- **Propiedad** (nombre `^[A-Za-z_][A-Za-z0-9_]{0,63}$`, sin `__proto__`): `type` `string`, `number`, `integer` o `boolean`, `description` (hasta 500 caracteres, recortada; vacía = ninguna) y, según el tipo: `enum` (1 a 50 valores del tipo; cadenas de hasta `maxLength`; no en `boolean`), `minimum`/`maximum` (números y enteros; el mínimo no supera el máximo), `format: "email"` y `maxLength` (cadenas; 500 por defecto, de 1 a 2.000). Se admite y se descarta `title`.
- Todo lo demás (`$ref`, `allOf`/`anyOf`/`oneOf`/`not`, objetos anidados, arrays, `pattern`, `default`, claves desconocidas, texto que no es JSON) es rechazado. Un texto con NUL o con sustitutos sueltos también, porque `jsonb` no los admite.
- **Zod:** `z.strictObject`; `.describe()` con la descripción (el modelo la lee, también en una propiedad opcional); opcional lo que no está en `required`; `z.email()` para `format: "email"`; `z.int()` para `integer`; `z.literal([...])` para un `enum`.
- **Error:** `InvalidInputError` con `inputSchema: "invalid_schema"` y **`"inputSchema.path"`: la ruta JSON Pointer del problema** (`/properties/foo/pattern`; vacía si el texto entero no sirve, como un JSON roto; los `~` y `/` de una clave se escapan como `~0` y `~1`). El valor de `inputSchema.path` es un dato, no un código a traducir; la pantalla muestra el texto de `invalid_schema` con la ruta al lado.

Cambiar el esquema puede dejar `record_fields` apuntando a una propiedad que ya no existe: no se limpia en silencio, la orden se rechaza con `recordFields: invalid` para que el admin lo vea.

## TOL-D4. Descripción, método, tiempo y URL

La descripción es lo que el modelo lee como instrucciones del dueño del bot: recortada, de 1 a 2.000 caracteres (`required`, `too_long`; `models` rechaza el turno entero si una herramienta no lo cumple), sin NUL ni sustitutos sueltos. Método `POST` o `GET`. `timeoutMs` de 1.000 a 20.000 (`invalid` fuera de rango), 10.000 si no llega. La URL pasa por `validateTargetUrl` con `instance.internalHosts()` (`required`, `too_long`, `invalid`, `blocked_address`, como en LED-D5) y se guarda ya normalizada (`href`).

## TOL-D5. Campos de contexto y campos guardados

`contextFields` es un mapa cerrado de hasta 4 claves (mismo patrón que las propiedades, `too_many` si hay más) a `conversation_id`, `language`, `bot_id` o `appearance_id`. Al llamar, su valor sale del contexto de la llamada y **gana** si la clave choca con una propiedad del esquema (pensado para flujos que esperan un identificador de conversación que el modelo no debe inventar). `recordFields` es un subconjunto sin repetir de los nombres de propiedad (`invalid`): `agent` guarda el valor solo de esos campos en el registro de llamadas, y de los demás solo el nombre. `personalData` (booleano) lo lee `agent` para exigir el aviso de contacto (T34).

## TOL-D6. Cabeceras y secretos

Las reglas son las de LED-D5, ahora en `platform/outbound/headers.ts` (con el AAD como parámetro). AAD: **`tol_http_tools:<id>:header:<nombre en minúsculas>`**; el id se genera en la aplicación antes de cifrar al crear. Un secreto enviado sin valor conserva el texto cifrado del secreto guardado con el mismo nombre. Ninguna lectura devuelve un valor secreto ni su texto cifrado: la vista es `{ name, secret: true, configured: true }`. La llamada descarta además `Content-Type` e `Idempotency-Key` de las guardadas, sea cual sea su mayúscula, por si una fila se escribió saltándose la orden.

**Cambio de host.** Si el esquema, el host o el puerto de la URL (su `origin`) cambian en una actualización, los secretos guardados se descartan: se actualiza con la lista de cabeceras sin ellos (`previous = []`) y cualquier secreto enviado **sin valor nuevo** falla con `headers.<i>.value: secrets_reentry_required` en vez de `required`. La orden rechazada no cambia nada. Así un secreto nunca llega a un host distinto del que tenía al guardarse; cambiar solo la ruta o la query no lo toca. Un test comprueba que el valor viejo no llega al servidor nuevo y que no se puede recuperar volviendo al host antiguo sin escribirlo.

## TOL-D7. La llamada webhook

`callTool` y `testHttpTool` comparten `sendWebhook` (`internal/call.ts`), que descifra las cabeceras justo ahí y en ningún otro sitio. `POST`: cuerpo JSON `{ ...entrada, ...contexto }`, con `Content-Type: application/json`. `GET`: la entrada y el contexto planos en la query, puestos con `searchParams.set` en el orden URL, entrada, contexto (un nombre repetido se sustituye); un valor `undefined` no se envía. En los dos, `Idempotency-Key` y las cabeceras guardadas. Va por `outbound.request` con `instance.internalHosts()`, el `timeout_ms` de la herramienta y `maxResponseBytes` de 64 KB. Una URL de `GET` que pase de 2.048 caracteres da `invalid_url`.

| Resultado | Respuesta de `callTool` |
|---|---|
| 2xx | `{ ok: true, data }`: el JSON si se parsea, si no el texto UTF-8 (vacío si no hay cuerpo) |
| otro estado | `{ ok: false, code: "http_<n>" }`, **sin el cuerpo** |
| fallo de `outbound` | su código: `timeout`, `network`, `dns_failed`, `blocked_address`, `invalid_url`, `response_too_large`, `redirect_refused`… |
| secreto ilegible (clave cambiada, fila copiada) | `secret_unreadable`, sin enviar nada |

## TOL-D8. `toolset` y `callTool`

La **clave** de una herramienta es `http:<id>` (la T33 añadirá `mcp:<serverId>:<nombreRemoto>`). `toolset(botId)` devuelve las activas, de la más antigua a la más reciente, como `{ key, kind: "http", name, description, inputSchema: { zod }, timeoutMs, personalData, recordFields }`: nunca la URL ni las cabeceras. Un id mal formado no tiene herramientas.

`callTool({ botId, key, input, context: { conversationId, turnId, toolCallId, language, appearanceId }, signal })` → `{ ok: true, data } | { ok: false, code }` y **nunca lanza**: un error inesperado se registra solo con su código (`safeErrorCode`) y responde `internal`. Vuelve a comprobar en el momento de la llamada que la clave es una herramienta **de ese bot y activa** (el bot forma parte de la consulta); si no, `not_found`, sin red y sin evento. Valida la entrada con el Zod del esquema guardado (`invalid_input`, sin red, y sin último error ni evento: es un fallo del modelo, no de la herramienta). `Idempotency-Key` es `<turnId>:<toolCallId>`. La señal de aborto se mira antes de enviar (`aborted`): `outbound.request` no acepta una señal, así que una llamada ya enviada termina en su propio `timeoutMs` (máximo 20 s). Otros códigos de `callTool`: `not_found`, `aborted`, `invalid_input`, `internal`.

## TOL-D9. `testHttpTool`

`testHttpTool(scope, id, input)` hace una llamada **real** aunque la herramienta esté desactivada: la entrada se valida con el Zod guardado (si no encaja, `{ ok: false, code: "invalid_input", durationMs: 0, issues }` sin enviar nada; `issues` va de propiedad a `required`, `unknown` o el código de incidencia de Zod: `invalid_type`, `too_small`, `too_big`, `invalid_value`, `invalid_format`), el contexto son marcadores (`conversation_id` y `appearance_id` el uuid nulo, `language` `en`, `bot_id` el real) y `Idempotency-Key` es `test:<uuid>`. Devuelve `{ ok, status?, code?, durationMs, preview? }`: `preview` son los primeros 4 KB de la respuesta como texto, cortados donde empieza un carácter, con cualquier estado (solo lo ve el admin, que escribió el destino). **No** toca el último error ni registra eventos; cada llamada enviada queda en la auditoría como `tools.test_http_tool` sin valores. La pantalla debe avisar de que una prueba puede tener efectos reales.

## TOL-D10. Eventos, auditoría y último error

- **Auditoría** (solo nombres de campo, nunca valores, URL ni nombres de cabecera; sujeto `tool` con el id de la herramienta y el cliente): `tools.create_http_tool` (sin campos), `tools.update_http_tool` (los campos que cambiaron: `name`, `description`, `url`, `method`, `headers`, `inputSchema`, `contextFields`, `timeoutMs`, `personalData`, `recordFields`, `enabled`), `tools.delete_http_tool` y `tools.test_http_tool`. Guardar sin cambios no escribe nada ni toca `updated_at`.
- **Eventos** (sujeto `tool`, solo ids y códigos): `tools.call_failed` (`warn`, `{ botId, code }`, una vez por llamada real fallida) y `tools.call_slow` (`warn`, `{ botId, durationMs }`, más de 5 s con cualquier resultado). Escribir un evento o el estado nunca cambia lo que responde la llamada. Ni la URL, ni las cabeceras, ni la entrada, ni la respuesta llegan a un evento, a la auditoría ni a un log.
- **Último error, desviación de stage-03 §3.1:** `tol_http_tools` lleva además `last_error_code` y `last_error_at`, que no estaban en el diseño. La lista del Agente necesita enseñar el último error sin recorrer el registro de eventos. Una llamada real fallida los pone; el siguiente éxito los borra con una actualización condicionada (`where last_error_code is not null`, que no escribe si no hay nada que borrar). `invalid_input`, `not_found`, `aborted` y las pruebas no los tocan.

## TOL-D11. Lecturas del admin

`listTools(scope, botId)` devuelve, de la más antigua a la más reciente, `{ kind: "http", id, name, description, method, host, enabled, lastErrorCode, lastErrorAt, updatedAt }`, donde `host` es solo el host de la URL (con su puerto). `getHttpTool(scope, id)` devuelve además la URL (la escribió el admin), las cabeceras en vista (TOL-D6), el esquema normalizado como JSON con sangría (el editor lo muestra y lo reenvía tal cual) y los campos de contexto, el tiempo, `personalData`, `recordFields`, `enabled` y las fechas. La lista no está paginada: la crea solo el admin.

## TOL-D12. Pantallas del panel

Solo admin (`requireAdmin`: un usuario de cliente recibe 404, como en el formulario de contacto). La lista de webhooks va en la pestaña Agente, debajo de las integradas, y el editor está en `/bots/<id>/tools/new` y `/bots/<id>/tools/<toolId>`, con sus acciones de servidor al lado (`src/app/(panel)/bots/[id]/tools/`). Las acciones comprueban además que la herramienta es del bot de la ruta (si no, 404), porque `getHttpTool`, `deleteHttpTool` y `testHttpTool` solo reciben el id de la herramienta.

- **Estado en la lista:** "con error" es una herramienta activa con `lastErrorCode`; una inactiva es "inactiva" y conserva su línea de último error.
- **Cabeceras y secretos:** el editor reutiliza las filas de cabeceras del formulario de contacto (`Headers`, con otro prefijo). Un secreto guardado solo se muestra como "Guardado · no se muestra" y envía `keep=1`; nunca hay un campo de valor relleno. Tras un rechazo, un secreto escrito (o descartado por el cambio de host, `secrets_reentry_required`) vuelve como *pendiente*: campo de contraseña vacío, con el error debajo. Si el host, esquema o puerto de la URL cambia en el editor y hay secretos guardados, avisa antes de guardar.
- **Esquema:** texto JSON en monoespaciado; el error de `invalid_schema` se muestra con su ruta (`inputSchema.path`, un dato y no un código). Una herramienta nueva empieza con un ejemplo, **desactivada**.
- **Campos guardados:** las casillas salen de las propiedades del texto del esquema actual (se leen en el navegador); solo se envían las que existen, así que cambiar el esquema no deja nunca un campo huérfano.
- **Prueba:** hace una llamada real a lo **guardado** (avisa de los efectos), con una entrada JSON que empieza como un ejemplo del esquema; muestra estado, código, duración, las incidencias por propiedad cuando la entrada no encaja y la vista previa **como texto**, nunca como HTML.
