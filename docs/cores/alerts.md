# Núcleo `alerts`: registro de decisiones

Nivel 3, prefijo `alr_`. Recibe los fallos que las automatizaciones del operador (un flujo de errores de n8n, un escenario de Make) envían a `POST /api/alerts` con la clave de un cliente, y los guarda para que el admin los vea en Actividad junto a los errores propios de BubbleChat (issue #15). Importa `clients` (`clientStatus`) y `bots` (`ownerOf`), y usa de la plataforma `events`, `audit` y `db`. Canales:

- **Admin** (reciben un `Scope`; un ámbito de cliente es `ForbiddenError`): `createAlertKey`, `regenerateAlertKey`, `revokeAlertKey` y `alertKeyStatus` (la clave de un cliente); `getAlert`, `alertSummaries` y `deleteAlert` (las alertas).
- **Ingesta** (sin ámbito, la credencial es la clave): `ingestAlert`, que llama la ruta `src/app/api/alerts/route.ts`.
- **Purga** (solo `privacy`): `purgeExpired`.

La guía para conectar n8n y el contrato HTTP están en [docs/guides/alerts.md](../guides/alerts.md).

## ALR-D1. Un núcleo propio y no `plt_events` (2026-12-13)

Una alerta trae texto libre (título, detalle, URL) que puede llevar datos personales: el correo que rebotó, una fila de una hoja. Los eventos solo admiten ids y códigos (`src/platform/events/codes.ts`) y los textos legales lo prometen, así que el texto vive solo en `alr_alerts`. Para que la alerta aparezca en Actividad con los filtros de siempre, y en «Qué falla hoy» (`countRecentErrors`) sin tocar esas lecturas, cada alerta nueva escribe además un evento de solo ids (ALR-D4). La fila de Actividad toma el origen y el título con `alertSummaries` (hasta 200 ids por lectura) y el detalle completo con `getAlert`; las dos son solo del admin. Se descartó una vista de alertas aparte: el contador de la portada y su enlace dejarían de coincidir.

Solo el admin ve alertas y claves: ningún canal admite un ámbito de cliente, ni para su propio cliente.

## ALR-D2. Una clave por cliente, como los tokens MCP (2026-12-13)

`alr_endpoints` tiene una fila por cliente (índice único en `client_id`), activa o revocada. La clave es `bcalr_` más 32 bytes aleatorios en base64url (como ACC-D14); se guardan su SHA-256 y sus 12 primeros caracteres (`bcalr_` y 6 aleatorios) para reconocerla en el panel. Solo existe en claro en la respuesta de `createAlertKey` y `regenerateAlertKey` (`{ key }`); `alertKeyStatus` devuelve estado, prefijo, creación, última recepción y revocación, nunca la clave ni el hash, y `null` si el cliente nunca tuvo una.

- **Crear** con una clave activa es `ConflictError("key_exists")`; sobre una revocada la sustituye (un `insert … on conflict (client_id) do update … where revoked_at is not null`). Un cliente que no existe es `NotFoundError`. Un cliente archivado puede tener clave: la ingesta lo rechaza igualmente.
- **Regenerar** sustituye el hash de la clave activa en una sola sentencia: la anterior deja de valer al instante. Sin clave activa, `NotFoundError`. Pone a cero la última recepción y la fecha de creación es la de la clave nueva.
- **Revocar** es definitivo; revocar una revocada no cambia nada ni audita.
- **Última recepción:** se escribe como mucho una vez por minuto, con un `update` condicionado, como `last_used_at` de los tokens MCP, después de guardar la alerta. Si esa escritura falla se registra solo su código y la respuesta sigue siendo `accepted`: un error haría que el remitente reintentase y contase la alerta dos veces.
- La clave va en `Authorization: Bearer`, nunca en la URL, que quedaría en los registros de acceso. Una ruta para todos los clientes: la clave dice de quién es.

## ALR-D3. La ingesta y el cuerpo (2026-12-13)

`ingestAlert({ key, body })` comprueba en este orden: la clave (el patrón antes de consultar la base; ausente, mal formada, desconocida, revocada o de un cliente que no está activo dan el mismo `unauthorized`), el límite de la clave (ALR-D5), el cuerpo y el bot. Devuelve `accepted` con el id, `unauthorized`, `invalid` con los campos y sus códigos, `bot_not_found` o `limited` con los segundos de espera. Al restaurar un cliente archivado su clave vuelve a valer.

El cuerpo es un objeto estricto (un campo desconocido es `input: invalid`). Un campo obligatorio ausente, o un `source` o `title` vacío tras limpiar, es `required`; presente con otro tipo, `null` incluido, o un `level` que no es uno de los tres (también vacío), `invalid`:

| Campo | Regla |
|---|---|
| `level` | `error`, `warning` (se guarda como `warn`, el nivel de los eventos) o `info` |
| `source` | 1 a 100 caracteres |
| `title` | 1 a 200 caracteres |
| `detail` | opcional, hasta 4.000 caracteres; vacío tras limpiar es «sin detalle» |
| `url` | opcional, `http` o `https` con host y sin usuario ni contraseña (`invalid_url` si no), hasta 2.000 caracteres ya normalizada |
| `at` | opcional, ISO 8601 con zona (`Z` o desfase); solo informativo. Si su año en UTC no está entre 1970 y 2999 (la fecha vacía de .NET, por ejemplo), la alerta se guarda sin hora declarada: Postgres no admite algunas de esas fechas y perder la alerta sería peor |
| `botId` | opcional, uuid de un bot del cliente de la clave |

El texto se limpia antes de medirlo: se quitan los caracteres de control C0 y C1 (NUL incluido) salvo tabulador y salto de línea, y los controles bidireccionales (U+061C, U+200E, U+200F, U+202A a U+202E y U+2066 a U+2069), que harían que el panel mostrase un título en otro orden del que tiene; los demás caracteres de formato se quedan (el ZWJ une emoji). Después se recorta. Se limpia en vez de rechazar porque un mensaje de error con `\r\n` o un carácter raro no debe hacer que se pierda la alerta. La URL se guarda como la escribe el analizador de URL (`URL.href`: esquema y host en minúsculas, ruta normalizada, codificada), que es justo lo que se comprobó, y el límite de 2.000 caracteres se aplica a esa forma; una URL con usuario o contraseña es `invalid_url`, para que no se guarden credenciales en el panel. Un `botId` que no existe y uno de otro cliente dan el mismo `bot_not_found` (se comprueba con `bots.ownerOf`). Los límites están también como `CHECK` en la tabla, como defensa en profundidad.

## ALR-D4. Agrupación por hora y un evento por grupo (2026-12-13)

Un flujo que falla cada minuto llenaría Actividad y el contador de la portada. Cada alerta lleva una huella (SHA-256 del cliente, el bot, el nivel, el origen y el título) y la hora UTC de su recepción (`date_trunc('hour', now(), 'UTC')`, con el reloj de la base). El índice único `(fingerprint, hour)` y un `insert … on conflict do update` suman `occurrences`, guardan el último detalle, URL y hora declarada (también si vienen vacíos) y la última recepción. La fila que devuelve el upsert dice si se creó (`occurrences = 1`): solo esa escribe, en la misma transacción, el evento obligatorio

`{ level, code: "alerts.received", clientId, subjectType: "alert", subjectId: <id>, data: { botId } }`

(sin `botId` si la alerta no nombra bot). `events.record` no lanza si el insert falla (devuelve `false`, en un savepoint), pero aquí un grupo sin su evento no llegaría nunca a Actividad ni al contador: si devuelve `false`, `ingestAlert` lanza, la transacción entera se deshace, la ruta responde 500 y el remitente puede reintentar sin que quede nada a medias. Así «Qué falla hoy» cuenta grupos por hora, no repeticiones, y dos llegadas a la vez no crean dos filas ni pierden una cuenta (lo prueba un test con 20 llamadas simultáneas). Por eso la guía pide un título estable, sin valores que cambien en cada ejecución.

## ALR-D5. Límite por clave (2026-12-13)

120 peticiones por minuto y clave, en una ventana fija en memoria (una réplica, como CNV-D5), por el id de la fila de la clave. Cuenta toda petición con una clave válida, también la que después se rechaza por el cuerpo o por el bot: el límite va antes de leerlos. Solo no cuenta la que rechaza el propio límite. El mapa guarda hasta 10.000 claves y, lleno, desaloja la ventana más antigua en vez de rechazar una clave nueva. El primer rechazo de cada ventana registra `alerts.rate_limited` (`warn`, `clientId`, sujeto `alert_key` con el id de la clave, sin datos); los siguientes de la misma ventana, nada. No es un techo sobre visitantes ni sobre el trabajo del modelo: limita una credencial del operador. No hay límite por IP para claves inválidas, como en el MCP: 256 bits no se adivinan.

## ALR-D6. Claves foráneas en cascada (2026-12-13)

`client_id` (en las dos tablas) referencia `cli_clients(id)` y `bot_id` referencia `bot_bots(id)`, escritas a mano en la migración, **con `ON DELETE CASCADE`**. Hoy la aplicación no borra clientes ni bots (solo archiva y pausa) y los demás núcleos usan `RESTRICT`; aquí se eligió cascada porque la clave y las alertas no tienen sentido sin su cliente o su bot, y así un borrado manual del operador (la devolución de datos al terminar el contrato) no tiene que acordarse de estas tablas. Es el mismo criterio que `kno_documents` con su bot. Un test borra un cliente sin bots y comprueba que su clave y sus alertas desaparecen.

## ALR-D7. Conservación de 90 días y fuera de la búsqueda por persona (2026-12-13)

Una alerta se conserva 90 días desde su recepción (`received_at`, con índice). `purgeExpired({ limit })` borra hasta 500 por lote, una sentencia `with picked as (… for update skip locked) delete … using picked` en su propia transacción con `statement_timeout` de 60 s (`set_config(…, true)`, como CNV-D13 y LED-D17), así que una sentencia atascada no retiene sus bloqueos sin límite; `purgeExpired({ countOnly: true })` cuenta lo vencido con el mismo predicado. `privacy.purgeDue` la encadena como tercer paso, tras conversaciones y contactos (PRV-D2), y `purge-now --dry-run` la cuenta.

Las alertas no entran en las solicitudes de derechos (búsqueda, exportación y borrado de una persona): su texto no permite encontrar a alguien con fiabilidad. Las limitan los 90 días, el acceso solo del admin y el borrado manual (`deleteAlert`). La guía de n8n pide enviar el nombre del flujo, el nodo, un mensaje corto y la URL de la ejecución, nunca los datos de entrada. No se redactan correos ni teléfonos del texto: daría una falsa seguridad. Así lo dicen los textos de `docs/legal/`.

## ALR-D8. Nada de texto fuera de `alr_alerts` (2026-12-13)

Ni la clave ni el cuerpo llegan a logs, eventos ni auditoría. La ruta solo registra `safeErrorCode` de un fallo inesperado. Se auditan, en la transacción y sin valores: `alerts.key_create` y `alerts.key_regenerate` (sujeto `alert_key`, campo `key`), `alerts.key_revoke` (campo `revokedAt`) y `alerts.delete` (sujeto `alert`). Al borrar o purgar una alerta su evento queda (12 meses, solo ids): Actividad la muestra como eliminada.

## ALR-D9. La ruta `POST /api/alerts` (2026-12-13)

Lee el cuerpo con un tope de 16 KiB, declarado o recibido, antes de parsearlo (el lector `readBody` es el mismo que usa `/api/mcp`, en `src/app/api/widget/_lib/request.ts`). Respuestas: 202 `{ id }`, 400 `{ error: "invalid_body", fields }` (también para un cuerpo que no es JSON: `fields: { input: "invalid" }`), 401 `{ error: "unauthorized" }` con `WWW-Authenticate: Bearer`, 413 `{ error: "too_large" }`, 422 `{ error: "bot_not_found" }`, 429 `{ error: "rate_limited" }` con `Retry-After`, 500 `{ error: "internal" }`. Siempre `Cache-Control: no-store` y sin CORS: la llama un servidor, no un navegador. Los demás métodos, 405 con `Allow: POST`. Sin comprobación de `Host` ni `Origin`, a diferencia del MCP: no hay sesión ni navegador que proteger, y la clave basta.