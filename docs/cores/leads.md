# Núcleo `leads`: registro de decisiones

Nivel 5, prefijo `led_`. Importa `bots` (`ownerOf`, `getBot`, `botName`), `appearances` (`brandFor`) e `instance` (`internalHosts`), y usa de la plataforma `crypto`, `outbound`, `csv`, `jobs`, `events` y `audit`. Canales: `defineForm`, `setWebhook`, `getForm` y `testWebhook` (solo admin); `listLeads`, `getLead`, `formLabels`, `exportCsv` y `deleteLead` (admin y cliente, acotados por `Scope`); `formFields` y `captureLead` (`agent`, sin ámbito); `deliverLead` y `deliverLeadJob` (el trabajo `leads.deliver`, que registra `src/instrumentation.ts`). `LEAD_FORM_LIMITS` exporta los límites de los editores (campos, etiquetas, cabeceras, longitudes) con las mismas constantes que aplica el núcleo. Las pantallas del panel y la ruta de exportación se escriben aparte, contra esta superficie.

## LED-D1. Un formulario por bot, un lead por conversación

`led_forms` tiene una fila por bot (`bot_id` es la clave primaria) y nace con los valores por defecto la primera vez que el admin ejecuta una orden sobre el bot: solo el campo `email`, desactivado y sin webhook. `getForm` de un bot sin fila devuelve esos mismos valores sin crearla. `led_leads` tiene `conversation_id` único: capturar de nuevo en la misma conversación actualiza el lead. `bot_id` y `client_id` llevan clave foránea `ON DELETE RESTRICT` hacia `bot_bots` y `cli_clients`, escritas a mano en la migración (un núcleo no puede importar el esquema de otro); el `client_id` se copia siempre del bot con `ownerOf`. `retention_months` vale 24 y no tiene pantalla: la purga llega en la etapa 3.

## LED-D2. Sin clave foránea hacia conversaciones ni apariencias

Los leads tienen su propia retención (24 meses por defecto, frente a 12 de las conversaciones) y deben sobrevivir a que se borre o se purgue la conversación de la que salieron. `conversation_id` y `appearance_id` son uuid sin clave foránea, como `mdl_calls.bot_id` en BOT-D1 pero por la razón contraria: allí el núcleo es inferior, aquí es superior y aun así el dato no debe depender del otro. Un test borra la conversación y comprueba que el lead sigue. `conversation_id` es único, no una referencia: es la identidad del lead.

## LED-D3. Formulario: límites y email fijo

Como mucho 12 campos; clave `^[a-z][a-z0-9_]{0,39}$` y única; tipo `text`, `email`, `phone` o `textarea`; etiquetas en **los dos** idiomas del panel (`es` y `en`), cada una de 1 a 60 caracteres, sin caracteres de control; una etiqueta que falta es un error, no un respaldo. El campo `email` es siempre el primero, de tipo `email` y obligatorio. Si quien llama no lo envía, o lo cambia, **se rechaza** (`fields: email_first`, `fields.0.type: email_type`, `fields.0.required: email_required`) en vez de añadirlo en silencio: el editor del panel muestra el campo fijo, así que un llamante sin él está mal. Los errores llevan el código por ruta (`fields.2.key: duplicate`, `fields: too_many`…). Quitar o renombrar un campo no toca los datos ya guardados: el detalle de un lead los sigue mostrando, pero la exportación solo escribe las columnas del formulario actual (LED-D11).

## LED-D4. Captura: solo lo definido, códigos sin valores

`captureLead({ botId, conversationId, appearanceId, language, fields })` lo llama `agent` cuando el visitante ya vio el aviso (esa garantía es de la T26). Descarta las claves que el formulario no define y los valores `undefined`, `null` o en blanco (un obligatorio en blanco es `required`). Cada campo da un código (`required`, `invalid`, `too_long`) y la respuesta es `{ saved: false, errors }` sin ningún valor. Un formulario desactivado o inexistente responde `{ saved: false, errors: { _form: "disabled" } }`: `_form` no es una clave válida de campo, así que no puede chocar con una. Límites: 500 caracteres por campo y 2.000 en un `textarea`; no se admiten caracteres de control (un NUL haría que Postgres rechazara la fila; en un `textarea` se permiten tabulador y saltos de línea) ni sustitutos sueltos de UTF-16, que `jsonb` tampoco acepta.

Un bot desconocido es `NotFoundError`; una conversación que ya tiene un lead de otro bot es `ConflictError("conversation_taken")`. El primer guardado crea el lead con `revision = 1`; otro guardado con **los mismos datos** (en cualquier orden de claves, con espacios o con otro modo de escribir el teléfono) no hace nada; con datos distintos sube `revision`, pone los intentos a cero y encola el envío. Cada creación y cambio se audita dentro de su transacción con actor `{ type: "system", id: "leads" }` y solo los **nombres** de los campos creados o cambiados.

## LED-D5. Webhook: URL, cabeceras y secretos

`setWebhook` valida la URL con `outbound.validateTargetUrl` y `instance.internalHosts()`; una URL vacía solo borra el webhook y exige `enabled: false`. Cabeceras: como mucho 10; nombre con la gramática de un token HTTP (hasta 64 caracteres), único sin distinguir mayúsculas; valor de hasta 1.000 caracteres, solo ASCII visible (sin CR, LF, NUL ni nada por encima de U+007E). Se rechazan los nombres que `outbound` ya prohíbe (`Host`, `Content-Length`, `Transfer-Encoding`, `Connection`, `Keep-Alive`, `TE`, `Upgrade`, `Trailer`, `Proxy-*`) y los dos que pone el envío (`Content-Type`, `Idempotency-Key`), con el código `forbidden`.

Un valor secreto se cifra con `platform/crypto` y AAD `led_forms:<botId>:header:<nombre en minúsculas>`. **El nombre va en minúsculas** porque los nombres de cabecera no distinguen mayúsculas: renombrar `X-Token` a `x-token` no debe volver ilegible el secreto guardado. Un secreto enviado sin valor (o con valor vacío) conserva el texto cifrado del secreto guardado con el mismo nombre; si no existe, el error es `headers.<i>.value: required`. Una cabecera no secreta guarda su valor en claro y lo exige. `getForm` devuelve `{ name, secret: true, configured: true }` para un secreto, nunca el valor ni el texto cifrado, y `{ name, secret: false, value }` para el resto; la URL sí vuelve al admin, que es quien la escribió. La auditoría guarda `webhookUrl`, `headers` y `webhookEnabled` como nombres de campo cuando cambian, nunca la URL, los nombres de las cabeceras ni los valores; guardar sin cambios no escribe nada.

`testWebhook` envía un lead de ejemplo (`test: true`, el mismo cuerpo y las mismas cabeceras que un envío real, con `Idempotency-Key` `00000000-0000-0000-0000-000000000000:0`) a la URL guardada aunque el webhook esté desactivado, para poder probarlo antes de activarlo. Devuelve `{ ok: true, status, durationMs }` con cualquier 2xx o `{ ok: false, code, durationMs? }` (`http_<n>`, `timeout`, `blocked_address`, `secret_unreadable`, `no_webhook`…); nunca lee el cuerpo de la respuesta (`maxResponseBytes: 0`). Cada prueba queda en la auditoría (`leads.test_webhook`).

## LED-D6. Email y teléfono

El email se valida con la gramática de direcciones del estándar HTML exigiendo un punto en el dominio (`ana@localhost` no es un contacto), hasta 254 caracteres; se guarda tal como lo escribió el visitante (recortado) y `email_norm` es ese valor en minúsculas. El teléfono se normaliza quitando espacios, guiones, puntos y paréntesis, y un `00` inicial pasa a `+`; el resultado debe ser `+` y de 6 a 20 dígitos. **Un número sin `+` ni `00` se rechaza** (`invalid`): sin prefijo no se sabe el país y adivinarlo daría números falsos que luego buscaría la privacidad de la E3. En `data` el teléfono se guarda ya normalizado; `phone_norm` es el del **primer** campo de tipo `phone` que se rellenó.

## LED-D7. Envío al webhook

`leads.deliver` (carga `{ leadId }`, y nada más) envía `POST` con cuerpo `{ event, lead: { id, revision, createdAt, updatedAt, language, fields }, bot: { id, name }, brand: { appearanceId, name }, conversationId }`. `event` es `lead.created` mientras no se haya entregado ninguna revisión y `lead.updated` después (un lead cuya primera revisión falló y luego se corrigió sigue siendo nuevo para el receptor). Cabeceras: las configuradas con los secretos descifrados justo ahí, y después `Content-Type: application/json` e `Idempotency-Key: <leadId>:<revision>`, que ninguna cabecera configurada puede sustituir. Va por `outbound.request` con `instance.internalHosts()`, 10 s de plazo total y sin leer la respuesta. Envía siempre la revisión vigente en el momento de enviar.

| Resultado | Qué pasa |
|---|---|
| 2xx | `delivered`, `delivered_revision = revision`, código de error vacío. Si entró una corrección mientras se enviaba, el lead vuelve a `pending` para el trabajo de su nueva revisión |
| 408, 429, 5xx, `timeout`, `dns_failed`, `network` | Se guarda el código y el trabajo lanza un error con ese código para que pg-boss reintente |
| Otro 4xx, `blocked_address`, `invalid_url`, `invalid_request`, `redirect_refused` | `failed` sin reintento |
| Un secreto que no se puede descifrar (`secret_unreadable`) | `failed` sin reintento ni envío |
| Webhook desactivado o borrado después de encolar (`webhook_disabled`) | `failed` sin enviar. Se marca como fallido y no como `none` porque el lead se capturó con webhook y no llegó: el admin debe poder encontrarlo con el filtro «sin entregar». No hay reenvío manual |

Solo trabaja un lead en `pending` con una revisión sin entregar: un trabajo repetido, o uno que llega después de un fallo definitivo, no envía nada. Los eventos son `leads.delivery_slow` (nivel `warn`, más de 5 s, con cualquier resultado) y `leads.delivery_failed` (nivel `error`, una vez al final), con sujeto `lead` y solo `botId`, el código y los intentos o la duración. Ni el log ni el trabajo ni los eventos llevan la URL, las cabeceras, el cuerpo ni el email.

## LED-D8. Reintentos: unas dos horas, una sola entrega pendiente por lead y último intento exacto

La cola se crea con `retryLimit: 6`, `retryBackoff: true` y `retryDelay: 75`. pg-boss 12 espera `retryDelay · 2ⁿ · (1 + azar)` segundos antes del reintento número n+1 (n de 0 a 5; el azar va de 0 a 1), es decir de 79 a 158 minutos en total entre el primer envío y el último, unas dos horas de media. A eso se suman los 60 s iniciales. Siete ejecuciones en total.

**Una entrega pendiente por lead.** La cola usa la política `stately` de pg-boss (opción `policy` de `registerJob`, que solo se aplica al crear la cola: pg-boss no la cambia después y el arranque falla si la cola existe con otra). `stately` admite un trabajo por estado (en cola, esperando reintento, en ejecución) y `singletonKey`. Como `singletonKey = leadId`, las correcciones del visitante mientras hay un envío en cola o esperando reintento **se fusionan** con él: `sendJob` devuelve `null`, no hace falta nada más y ese trabajo envía siempre la revisión vigente cuando le toca. Una corrección que llega con un envío **en ejecución** encola un segundo trabajo (el hueco de "en cola" está libre), que espera a que termine el primero y envía la revisión nueva.

**Último intento.** El manejador recibe de la plataforma `{ retryCount, retryLimit }` tal como los cuenta pg-boss (la primera ejecución tiene `retryCount` 0; la última, `retryCount === retryLimit`). Un fallo reintentable con `retryCount < retryLimit` lanza para que pg-boss reintente; en la última ejecución el lead pasa a `failed`, se registra `leads.delivery_failed` y el trabajo termina sin lanzar. `attempts` solo se sigue guardando como información para el admin. Un test arranca el worker real de pg-boss con un servidor que responde 503 y comprueba las siete llamadas, el `failed` final y el trabajo `completed`.

**Un reintento descartado no deja un lead huérfano.** Con `stately`, si un trabajo falla y su reintento choca con otro trabajo de la misma clave que ya espera reintento, pg-boss descarta el reintento (`ON CONFLICT DO NOTHING`) y cierra ese intento como `failed` en su propia tabla. El trabajo que ya esperaba sigue vivo y enviará la revisión vigente, y es él quien detecta su último intento, así que a una clave siempre le queda un trabajo hasta que se agotan los intentos. Se eligió esto frente a `standard` (que no fusiona y dejaba el último intento dependiente de un contador) porque el único coste es que un intento descartado no reintenta por su cuenta.

Entrega «al menos una vez»: cada revisión se envía como mucho una vez por trabajo y nunca una revisión ya entregada, pero un fallo entre el envío y la escritura que lo registra (o el vencimiento del trabajo) puede repetir el mismo `Idempotency-Key`, y el receptor debe tolerarlo; es el motivo de la cabecera.

## LED-D9. Nombres del bot y de la apariencia desde el trabajo

El cuerpo lleva el nombre del bot y el de la apariencia, y el trabajo no tiene sesión. El de la apariencia sale de `appearances.brandFor(appearanceId, language)`, que ya devuelve el nombre por id sin ámbito (APP-D13). Para el del bot, `bots` ofrece `botName(botId)` (BOT-D9), una lectura mínima por id sin ámbito para núcleos superiores. Una versión anterior llamaba a `getBot` con un `Scope` de cliente fabricado en `leads`, y se descartó: un ámbito solo sale de `access` (`platform/domain/scope.ts`). `testWebhook` sí usa `getBot`, con el ámbito real del admin. Si el bot o la apariencia desaparecieran, el nombre va vacío en vez de fallar el envío.

## LED-D10. Lecturas y visibilidad

`listLeads(scope, { botId?, appearanceId?, delivery?, from?, to?, q?, cursor?, limit })` ordena de más nuevo a más antiguo (`created_at`, `id`), con el cursor de un usuario de cliente ligado a su cliente (guardián 5) y un total que respeta los filtros. Un id mal formado en `botId` o `appearanceId` da la misma página vacía que uno desconocido, y un filtro de otro cliente, la de un cliente sin leads. `delivery` acepta `none`, `pending`, `delivered`, `failed` y `undelivered` (todo menos `delivered`, que usa la pantalla del cliente). `from` es inclusivo y `to` exclusivo; ambos aceptan una fecha o un texto ISO. `q` busca por email: contiene, sin distinguir mayúsculas, con `%`, `_` y `\` literales (`containsPattern`).

`attempts`, `lastErrorCode` y `lastAttemptAt` (cuándo se llamó por última vez al webhook, sea cual sea la respuesta) **solo los selecciona la consulta del admin**: para un usuario de cliente no existen en el modelo de lectura (un test lo comprueba también en la exportación), por mucho que la pantalla los oculte. El cliente ve el estado (`none`, `pending`, `delivered`, `failed`), nada de por qué, y `deliveredAt` (cuándo aceptó el webhook la última revisión entregada; `null` si ninguna), que también ve el admin. `led_leads.last_attempt_at` lo fija la misma sentencia que reclama el trabajo y suma el intento; `delivered_at`, la que registra la entrega. `getLead` da `null` para un id ajeno, desconocido o mal formado (guardián 5).

## LED-D11. Exportación

`exportCsv(scope, filtros, { locale })` usa los filtros de `listLeads` sin paginar y `platform/csv.toCsv` (BOM, CRLF, neutralización de fórmulas, `;` en español y `,` en inglés). Las columnas son la unión de los campos de los formularios de los bots que salen en el resultado (el orden del primer formulario primero, así que `email` va el primero), con su etiqueta en el idioma del panel o la clave si no hay; después fecha (ISO 8601 en UTC), bot (nombre), conversación y envío (texto en el idioma). Un valor de un campo que el formulario ya no tiene no se exporta. El tope es de 50.000 filas, las más nuevas: si hay más, `truncated` es `true`. Un resultado cortado lo marca `truncated`, y la ruta de exportación del panel lo traslada a la cabecera `X-Export-Truncated: 1` y al nombre del fichero (`contacts-<fecha>-truncated.csv`). Se audita como `leads.export` con los **nombres** de los filtros usados y sujeto `leads` (el cliente del usuario, o el bot filtrado, o `all`). Quien puede listar un lead puede exportarlo, y nadie más: el `Scope` filtra la misma consulta.

## LED-D12. Borrado

`deleteLead` borra el lead que el ámbito ve (el admin, cualquiera; el cliente, los suyos) y lo audita (`leads.delete`, sujeto `lead` con su cliente, sin campos). Un id ajeno, desconocido o mal formado es `NotFoundError`. Lo que ya se envió a un webhook queda fuera de este control, como dice la 0014.

## LED-D13. Encolado fuera de la transacción

El trabajo se encola después de confirmar el lead, para que lo encuentre. Si la cola no está en marcha o falla, el lead pasa a `failed` con `enqueue_failed` y se registra `leads.delivery_failed` en vez de quedarse `pending` para siempre: guardar el contacto del visitante nunca falla por la cola. Que `sendJob` devuelva `null` (ya hay un envío en cola, LED-D8) no es un fallo.

## LED-D14. `formLabels`: las etiquetas para las pantallas del cliente

`formLabels(scope, botId)` devuelve `[{ key, labels }]` del formulario de un bot, **esté activado o no**, para el admin y para el cliente dueño del bot. Nada más del formulario viaja: ni tipo, ni obligatorio, ni webhook. Un bot que el ámbito no ve, uno desconocido y un id mal formado dan `null` (se comprueba con `ownerOf` contra el `Scope`, y está registrado en el guardián 5 como lectura por id); un bot sin formulario aún da el campo `email` por defecto. Existe porque `formFields` es el canal del agente, devuelve `null` con el formulario desactivado y no tiene ámbito: con él, un cliente veía las claves en bruto en cuanto el admin desactivaba el formulario aunque conservara leads. Las pantallas lo usan para el cliente; el admin sigue leyendo `getForm`, que además trae el tipo.

## Fuera de alcance ahora

La purga por retención, `findPerson`, `exportPerson` y `erasePerson` (etapa 3), el reenvío manual de un lead fallido, la edición de un lead desde el panel y la pantalla de `retention_months`.
