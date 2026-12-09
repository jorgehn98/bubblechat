# Núcleo `conversations`: registro de decisiones

Nivel 4, prefijo `cnv_`. Importa `bots` (`ownerOf`, para comprobar que el bot existe al fijar su retención) y `@/platform/*`. Canales y quién los usa:

- `openSession`, `admitSession`, `admitRead`: API del widget.
- `authenticate`: API del widget y `agent`.
- `appendVisitorMessage`, `appendAssistantMessage`, `admitTurn`, `recordToolCall`, `markContactNotice`, `contactNoticeShown`, `countToolCalls`: `agent`.
- `history`: `agent` y API del widget.
- `listConversations`, `transcript`: admin, cliente y MCP del admin (A, C, M).
- `countConversations`: admin y cliente (A, C), para las cifras «30 días» de las listas del panel.
- `deleteConversation`: admin y cliente (A, C), a través de `privacy.deleteConversation` (CNV-D9). `conversationClient`: la comprobación de ámbito de `privacy` antes de borrar (CNV-D14).
- `setRetention`, `retentionFor` y `retentionImpact`: admin (CNV-D13). `purgeExpired`: el trabajo diario de `privacy` (CNV-D13).
- `findPerson`, `exportPerson` y `erasePerson`: admin, dirigidos por `privacy` (CNV-D14).
- `InvalidMessageError`, `ConversationsStoreError` y `MAX_VISITOR_TEXT_LENGTH`.

Las lecturas de analítica llegan más adelante.

## CNV-D1. El cliente tiene clave foránea; bot y apariencia, no

`cnv_conversations.client_id` y `cnv_bot_settings.client_id` son `uuid` con una FK a `cli_clients(id)` `ON DELETE RESTRICT`: no se puede borrar un cliente que tenga conversaciones ni ajustes, y no se puede abrir una sesión de un cliente que no existe. Como `access`, la FK está escrita a mano en la migración y `schema.ts` solo lo comenta, porque este núcleo no puede importar el esquema de `clients`. `openSession`, `admitSession` y `admitTurn` validan `clientId` como uuid.

`bot_id` y `appearance_id` siguen siendo texto validado con `idSchema`, sin FK, porque `bots` y `appearances` aún no existen. Están por debajo de `conversations`, así que una FK hacia ellos no rompería los niveles: queda pendiente valorarla en T04b y T05b, cuando existan. La otra FK es interna: `cnv_messages.conversation_id` apunta a `cnv_conversations` con `on delete cascade`, de modo que borrar una conversación borra sus mensajes.

## CNV-D2. Token opaco, solo el hash, 24 horas y atado a apariencia y bot

`openSession` crea la conversación y devuelve un token de 32 bytes aleatorios en base64url (43 caracteres). En la base de datos solo se guarda su sha256 en hexadecimal (`token_hash`, único, comprobado como 64 dígitos hexadecimales). La sesión dura 24 horas fijas desde que se abre, sin renovarse con el uso, y la base de datos exige `expires_at > created_at`. Solo se llama cuando el visitante abre el chat; que nada se cree antes lo garantiza la ruta del widget.

`authenticate` devuelve la sesión o `null`. La respuesta es la misma para un token mal formado, desconocido, caducado o de otra apariencia u otro bot que los esperados, así que quien llama no puede distinguir los casos. Un token que no cumple `^[A-Za-z0-9_-]{43}$` se descarta sin consultar la base de datos.

**Obligación de T05b.** Las rutas del turno y del historial solo reciben el token: no saben de antemano a qué apariencia ni a qué bot pertenece. Por eso deben llamar primero a `authenticate({ token })`, después autorizar el `Origin` contra `session.appearanceId` y exigir que el bot actual de esa apariencia sea `session.botId`. Si algo de eso falla, responden el mismo 401 que a un token inválido. Esa comprobación es la que impide que un token sirva para otra apariencia o para otro bot; los parámetros opcionales `appearanceId` y `botId` solo ayudan cuando quien llama ya los conoce.

## CNV-D3. Dos escrituras separadas por turno

No hay transacción abierta a lo largo del streaming (core.md, problema 6). `appendVisitorMessage` guarda el mensaje del visitante en su propia escritura, confirmada antes de llamar al modelo, así que un turno fallido nunca lo pierde. `appendAssistantMessage` guarda la respuesta en otra escritura cuando termina el stream. Las dos aceptan el pool (`Db`), nunca una transacción del llamante, y en una transacción corta propia insertan el mensaje y adelantan `last_message_at` con `greatest`, que nunca lo hace retroceder.

El texto del visitante se recorta con `trim()` y debe tener entre 1 y 2000 unidades UTF-16 (`.length` de JavaScript, el contrato del widget). Además no puede contener U+0000 (Postgres no lo admite en `text`) ni sustitutos sueltos (se guardarían como U+FFFD y el texto guardado no sería el enviado). Si incumple alguna regla, se lanza `InvalidMessageError`, cuyo mensaje nombra la regla y nunca el texto.

La respuesta del asistente ya se mostró al visitante, así que se repara en vez de rechazarse: se quitan los U+0000, los sustitutos sueltos pasan a U+FFFD (`toWellFormed()`) y solo entonces se mide. `complete` se conserva tal como llega. Si queda vacía, no se crea fila (`null`). Si pasa de 50 000 unidades, se guardan las primeras 50 000 (sin partir un par sustituto) y se marca `complete = false`.

La base de datos repite las reglas como defensa en profundidad: `char_length(text)` entre 1 y 50 000, y como mucho 2000 en los mensajes del visitante. `char_length` cuenta puntos de código y la aplicación cuenta unidades UTF-16, que nunca son menos, así que un texto dentro del límite de la aplicación siempre cumple el de la base de datos.

## CNV-D4. Historial acotado

`history` devuelve, en orden cronológico, los mensajes más recientes que caben a la vez en dos límites: número de mensajes (40 por defecto, 100 como máximo) y caracteres en total (32 000 por defecto, 100 000 como máximo, contados como puntos de código, como `char_length` de Postgres). El mensaje más reciente se incluye siempre, aunque supere él solo `maxChars`, para que `GET /history` nunca devuelva una lista vacía si hay mensajes. Sirve tanto para el prompt de `agent` como para `GET /history`.

La consulta calcula una suma acumulada y un número de fila del más reciente hacia atrás y aplica `LIMIT maxMessages`. Que lea como mucho `maxMessages` filas depende del plan: Postgres puede recorrer `cnv_messages_conversation_idx` hacia atrás, calcular las dos ventanas (mismo orden) a medida que llegan las filas y parar en el `LIMIT`. La consulta no fuerza ese plan; es una suposición, no una garantía.

## CNV-D5. Límites en memoria

`admitSession` y `admitTurn` aplican ventanas fijas, que empiezan con la primera petición de cada clave:

- sesiones: 10 por hora e IP, 50 por hora e IPv6 /48 y 300 por hora y bot (rechazo `limit: "bot"`);
- turnos: 120 por hora e IP, 600 por hora e IPv6 /48, 20 cada 10 minutos por sesión y 1000 por hora y bot;
- lecturas baratas (`GET /config`, `GET /history` y, antes de leer el cuerpo o tocar la base de datos, también `POST /session` y `POST /turn`, canal `admitRead`): 600 por hora e IP y 3000 por hora e IPv6 /48, con los mismos cubos de IP que arriba. No tienen atribución a un cliente ni a un bot, así que un rechazo no registra evento y no hay nada que liberar;
- un solo turno en curso por sesión; un segundo turno simultáneo recibe `limit: "session"` y `retryAfterSeconds: 2`. `release()` libera el turno, es idempotente y solo libera el suyo. Un turno que no se libera deja de contar a los 5 minutos, para que un fallo del llamante no bloquee la sesión para siempre, y los bloqueos caducados se barren cada minuto.

`admitRead` y `admitSession`/`admitTurn` usan contadores separados: agotar las lecturas no consume sesiones ni turnos.

Primero se comprueban todos los límites y solo si todos pasan se consumen, así que una petición rechazada no consume nada. `retryAfterSeconds` son los segundos, redondeados hacia arriba y como mínimo 1, hasta el final de la ventana bloqueante que termina más tarde, y `limit` es el de esa ventana.

La clave de IP es la IPv4 tal cual; la IPv6 se agrupa por /64, y una IPv4 mapeada (`::ffff:a.b.c.d`) cuenta como la IPv4. Una IP vacía o inválida va a un único cubo compartido, `unknown`. Las IPv6 tienen además un segundo nivel por /48 (rechazo `limit: "ip"`), porque quien tiene una IPv6 suele tener una /48 entera: sin él, rotando /64 conseguiría 10 sesiones por cada una y llenaría el mapa de /64 para todos los clientes. Como el /48 se comprueba junto con el resto, un /48 agotado no crea claves /64 nuevas. IPv4 y `unknown` no tienen ese nivel. Las IPs no se escriben nunca en la base de datos ni en eventos.

La memoria está acotada: las ventanas caducadas se barren de forma perezosa (como mucho una vez por minuto, o una vez por segundo con el mapa lleno) y cada mapa admite como mucho 50 000 claves. Si sigue lleno tras barrer, una clave nueva se rechaza (falla cerrado) con `retryAfterSeconds: 60` y un aviso en el log como mucho una vez por minuto, sin evento.

Al ser ventanas fijas, en el cambio de ventana se puede llegar al doble del límite en poco tiempo (el final de una y el principio de la siguiente). Se acepta: el techo por hora sigue acotando el abuso y no hace falta la complejidad de una ventana deslizante.

El primer rechazo de cada clave en cada ventana registra el evento `conversations.rate_limited` (nivel `warn`, `clientId`, sujeto `bot` y `data: { limit }`). Los rechazos siguientes de la misma ventana no registran nada, para que un atacante no pueda inundar `plt_events`; tampoco lo hacen el turno en curso ni el mapa lleno. Las ventanas por IP y por /48 se comparten entre clientes, así que su evento queda atribuido al cliente y al bot de la primera petición rechazada, aunque otros clientes también la sufran. Hoy los eventos solo los lee el admin, así que no expone nada a otros clientes. Si el evento no se puede escribir, el rechazo se devuelve igual.

Viven en memoria porque hay una sola réplica (core.md, §8). Si se escala a varias, pasarían a Postgres.

## CNV-D6. Nada de IPs ni texto en logs, eventos y errores

Eventos, errores y logs llevan solo ids y códigos. Ni el token, ni el texto de los mensajes, ni la IP salen del núcleo por esos caminos; `InvalidMessageError` nombra la regla, no el texto.

Los errores de la base de datos sí los llevarían: el mensaje de `DrizzleQueryError` incluye los parámetros de la consulta (el texto) y el error de Postgres trae `detail: Failing row contains (...)`. Por eso `openSession`, `authenticate`, los dos `append` y `history` capturan cualquier error de la base de datos y lanzan `ConversationsStoreError`, que solo lleva `code` (el SQLSTATE o el código del error, según `safeErrorCode`) y no tiene `cause`.

## CNV-D7. Retención por bot con valor por defecto

`cnv_bot_settings` guarda `retention_months` por bot (de 1 a 120, 12 por defecto). Un bot sin fila usa `DEFAULT_RETENTION_MONTHS = 12`. La escribe `setRetention` y la aplica la purga diaria (CNV-D13).

## CNV-D8. Lecturas del panel con ámbito y la misma respuesta para lo que no se ve

`listConversations(scope, input)` y `transcript(scope, id)` siguen el patrón de `access.listUsers`:

- **Ámbito.** El usuario de cliente siempre obtiene las conversaciones de su cliente, pase lo que pase en `clientId`. El admin ve las de todos los clientes, o las de uno si lo nombra. El cursor va ligado al id del cliente (o a "todos" para el admin), así que el cursor de un ámbito no sirve en otro.
- **Qué se lista.** Solo conversaciones con al menos un mensaje (`last_message_at` no nulo): una sesión abierta que nunca escribió no aparece. Orden por `last_message_at` descendente y `id` descendente; el total usa el mismo filtro sin el cursor. Como la clave del cursor puede cambiar mientras se pagina (llega un mensaje nuevo), una conversación activa puede saltarse o repetirse entre páginas; es el mismo compromiso de cualquier paginación por clave mutable.
- **Filtros.** `botId`, `appearanceId`, `clientId` (solo el admin), `from` y `to`. Las fechas filtran por el último mensaje y admiten ISO 8601: una fecha (`2026-12-09`, día UTC) o una fecha y hora con desfase (`2026-12-09T10:30:00Z`; sin desfase se rechaza, porque la zona sería ambigua). `from` es inclusivo. `to` con fecha abarca todo ese día UTC, que es lo que manda un `<input type="date">`; con fecha y hora es un final exclusivo. Solo se admiten años de 1970 a 2999. Las fracciones de segundo se cortan a milisegundos (es lo que representa un `Date`). Una fecha mal formada lanza `InvalidInputError` con `invalid`; un id mal formado en un filtro (`clientId`, `botId`, `appearanceId`) devuelve una página vacía, como `listUsers` con un `clientId` que no existe. Una cadena vacía en cualquiera de los cinco filtros (`clientId`, `botId`, `appearanceId`, `from`, `to`) significa "sin filtro": el formulario del panel manda `""` para un `<select>` o una fecha en blanco.
- **Resumen.** Cada elemento lleva `id`, `clientId`, `botId`, `appearanceId`, `language`, `startedAt`, `lastMessageAt`, `messageCount`, `question` (el primer mensaje del visitante) y `answer` (el primer mensaje del asistente posterior a la pregunta, o `null`). Ambos extractos se cortan a 200 unidades UTF-16 sin partir un par sustituto; la base de datos ya los acorta con `left(text, 200)`, así que una respuesta de 50 000 caracteres nunca se carga. Recuento y extractos son subconsultas por fila apoyadas en `cnv_messages_conversation_idx`, no una carga de mensajes. Se escriben con el nombre completo de la tabla porque Drizzle, en un `select` de una sola tabla, imprime las columnas de un fragmento `sql` sin tabla y se enlazarían con la de la subconsulta.
- **Transcripción.** `transcript` devuelve `{ conversation, messages, truncated }` con los mensajes en orden cronológico: los más recientes que caben a la vez en 1000 mensajes y 200 000 caracteres (puntos de código, sumados del más reciente hacia atrás, como `history`), y el más reciente siempre se incluye. `truncated` es `true` si se dejó fuera algún mensaje más antiguo. Resumen, mensajes y `truncated` salen de una sola transacción `repeatable read`, de modo que concuerdan aunque llegue un mensaje mientras se lee. Es `null` para un id mal formado (se comprueba con `isUuid` antes de tocar la base de datos), desconocido, de otro cliente o de una conversación sin mensajes: la misma respuesta en todos los casos. El admin ve todas.
- **Ámbito inválido.** Un ámbito de cliente sin un `clientId` uuid válido (no lo fabrica `access.getScope`, pero un ámbito falsificado o corrupto) no ve nada: página vacía, `null` y `NotFoundError` en las tres funciones, sin llegar a la consulta.
- **Total del admin.** Sin filtrar, el total del admin es un recuento completo de `cnv_conversations`. Es aceptable ahora; si la tabla crece, habrá que cachearlo o acotarlo.
- **Guardián 5.** `conversations.listConversations` está registrada en `scopedReads` y `conversations.transcript` en `scopedLookups`, con marcadores en el texto de pregunta y respuesta para detectar fugas sin ids.

Se añade el índice `(last_message_at, id)` para el listado del admin sin filtrar por cliente.

## CNV-D9. Borrar una conversación

`deleteConversation(scope, id)` borra la conversación y sus mensajes (cascada) y registra en la misma transacción `conversation.delete` en la auditoría (`actorOf(scope)`, sujeto `conversation` con el cliente, solo ids). Puede borrarla el admin y el usuario del cliente dueño; un id mal formado, desconocido o de otro cliente lanza `NotFoundError`, la misma respuesta en los tres casos, y no borra nada. También borra las conversaciones sin mensajes, que ni la lista ni la transcripción muestran: el ámbito es el mismo y el id no se obtiene de ninguna de las dos lecturas, así que no se filtra nada. Al desaparecer la fila también desaparece el hash del token: el token del widget deja de valer, que es la única revocación que hay antes de caducar. Si la entrada de auditoría no se puede escribir (por ejemplo, un `userId` que no es un identificador), la transacción entera se deshace: la conversación y sus mensajes siguen ahí y el error es un `ConversationsStoreError`.

Un turno que sigue haciendo streaming cuando se borra su conversación falla al guardar la respuesta con `ConversationsStoreError` (`code: "23503"`, violación de la FK). T05b debe tratarlo como esperado y no como un error del servidor. El panel ya no llama a `deleteConversation` directamente: pasa por `privacy.deleteConversation`, que comprueba el ámbito con `conversationClient` (CNV-D14), suelta antes el puntero de `mdl_calls.conversation_id` con `models.forgetConversations` y después llama a esta función; si soltar el puntero falla, no se borra (PRV-D3). `deleteConversation` sigue siendo el borrado puro de este núcleo y conserva todo lo anterior.

`ConversationsStoreError` envuelve también los errores de base de datos de estas tres funciones, sin texto ni causa. `NotFoundError` e `InvalidInputError` pasan tal cual, y un cursor inválido sigue siendo `InvalidCursorError`.

## CNV-D10. Llamadas a herramientas

`cnv_tool_calls` guarda una fila por cada llamada que el modelo hace a una herramienta durante un turno: conversación, `turn_id` (el de las filas de `mdl_calls` del mismo turno, sin FK porque la tabla es de `models`), nombre, estado (`ok` o `error`), código, duración en milisegundos, `input`, número de resultados y fecha. **Nunca guarda la salida de la herramienta**, solo cuántos resultados tuvo. `recordToolCall` es el canal de `agent`; no toca `last_message_at`, porque una llamada no es un mensaje.

- **Quién redacta.** `input` llega ya redactado por quien llama (`agent` oculta, por ejemplo, los campos de `save_contact`): este núcleo no sabe qué herramienta es ni qué campos son personales, así que lo guarda tal cual. Debe ser JSON y su `JSON.stringify` no puede pasar de 4000 caracteres, ni contener U+0000 ni un sustituto suelto (jsonb los rechaza). En cualquiera de esos casos, o con un nombre fuera de `^[a-z][a-z0-9_]{0,63}$`, un código fuera de `^[a-z0-9_.-]{1,64}$`, una duración o un recuento negativos o que no quepan en un `int4`, se lanza el error de validación del núcleo (`InvalidRecordError`, que nombra la regla y nunca el valor) y no se escribe nada. El código es obligatorio con `status = "error"` y no puede darse con `ok`.
- **Escritura propia.** Una inserción corta sobre el pool, como los mensajes (CNV-D3): nunca dentro de una transacción del llamante. Un fallo es `ConversationsStoreError`; `23503` si la conversación ya se borró mientras el turno seguía, que es esperado (CNV-D9).
- **Defensa en profundidad.** La base de datos repite las reglas con `CHECK`: patrones de nombre y código, `status`, error ⇔ código, duración y recuento no negativos, y `octet_length(input::text) <= 16000`. Ese tope en bytes cubre las 4000 unidades UTF-16 del límite de la aplicación (a lo sumo 3 bytes cada una) más los espacios que jsonb añade tras `:` y `,`. Un número como `1e300` se amplía al guardarse como jsonb y puede pasar el tope aunque su JSON sea corto: falla con `ConversationsStoreError` `23514`.
- **Transcripción.** `transcript` devuelve además `toolCalls` y `toolCallCount`, en la misma transacción `repeatable read`. Las llamadas son las de la misma ventana que los mensajes: si la transcripción está truncada, solo las que tienen `at` igual o posterior al del mensaje más antiguo devuelto; en cualquier caso, las 1000 más recientes como mucho, ordenadas por `at` y por `id`. `toolCallCount` es el total de la conversación, devuelto o no. El ámbito es el de la conversación (CNV-D8): una conversación que no se ve no devuelve ni llamadas. Admin y cliente ven lo mismo, porque las llamadas no son coste.
- **Cascada.** `conversation_id` tiene FK a `cnv_conversations(id)` con `ON DELETE CASCADE`: borrar una conversación (CNV-D9) borra sus llamadas. El borrado por retención de la etapa 3 hará lo mismo sin trabajo extra.
- **Guardián 5.** El caso `conversations.transcript` siembra una llamada con un marcador en cada conversación y el arnés comprueba que la lectura de cada cliente trae sus marcadores y ninguno del otro.

## CNV-D11. Recuentos agrupados para las listas

`countConversations(scope, { by, since, ids?, botId? })` devuelve cuántas conversaciones tuvieron un mensaje en `since` o después, por cliente, bot o apariencia (`by`), en una sola lectura agrupada de `cnv_conversations` (`select <columna>, count(*) … where last_message_at >= $since [and client_id = ámbito] group by <columna>`). No toca `cnv_messages`. Existe para que una página de lista (hasta 100 filas) pida todas sus cifras de una vez, en lugar de una `listConversations` con `limit: 1` por fila: dos consultas con subconsultas de mensajes que se tiraban.

- **Ámbito.** Como en CNV-D8: el usuario de cliente solo cuenta lo de su cliente, aunque nombre ids de otro; el admin cuenta todo. Un ámbito de cliente sin `clientId` uuid válido no ve nada (`{}`).
- **Filtros.** `ids` deja solo esos grupos (hasta 200) y `botId` solo las conversaciones de ese bot, para las apariencias de la página de un bot. `since` es un `Date`: el instante exacto, inclusivo. Una conversación sin mensajes (`last_message_at` nulo) nunca cuenta.
- **Sin `ids` ni `botId`.** La lectura cuenta todos los grupos del ámbito: la del usuario de cliente, los suyos; la del admin, **los de toda la instancia, sin cota** (una fila por cliente, bot o apariencia que tenga conversaciones en la ventana). Hoy ningún llamador lo hace: las páginas de lista pasan `ids` y la del bot pasa `botId`. Quien lo haga con el admin debe acotarlo antes.
- **Resultado.** Un objeto de id a cifra. Un grupo sin conversaciones no aparece: quien llama lo lee como 0. Un id mal formado cuenta cero, igual que uno que no existe y que uno que el ámbito no ve: la respuesta es la misma, `{}`. Una entrada que no es válida (`since` que no es una fecha, más de 200 ids) lanza `InvalidInputError`; un fallo de la base de datos, `ConversationsStoreError`.
- **Guardián 5.** `conversations.countConversations` está registrada en `scopedLookups`: el arnés pide el recuento de un id propio, de uno ajeno, de uno inexistente y de uno mal formado, en los tres `by`, y exige que los tres últimos den lo mismo. Pide además las lecturas sin `ids` en los tres `by` y la de apariencias con `botId`, y exige que el resultado propio no contenga el id del otro cliente: el ámbito no puede depender de que haya `ids`.

## CNV-D12. El aviso de contacto y el recuento de llamadas, para `agent`

`cnv_conversations.contact_notice_at` (`timestamptz`, nula) guarda cuándo se mostró por primera vez el aviso de contacto del visitante en esa conversación (T26; la columna nace con la migración 0012 y las conversaciones anteriores quedan en `null`).

- `markContactNotice(conversationId)` → `{ firstTime }`: `UPDATE … SET contact_notice_at = now() WHERE id = $1 AND contact_notice_at IS NULL RETURNING`, atómico. De varias llamadas concurrentes exactamente una recibe `firstTime: true`; las demás reciben `false` y no mueven la fecha. Una conversación inexistente (o borrada durante el turno, CNV-D9) es `NotFoundError` y no `false`, para que no se lea como «ya mostrado»; un id mal formado es el error de validación del núcleo.
- `contactNoticeShown(conversationId)` → `Date | null`: la fecha, o `null` si no se mostró o la conversación no existe. `agent` la lee una vez por turno: solo con una fecha previa a ese turno puede guardar un lead.
- `countToolCalls({ conversationId, name, status?, withResults? })` → número de llamadas registradas de esa herramienta en la conversación, opcionalmente solo las de un estado y solo las que dejaron `result_count >= 1` (`withResults`). Cuenta las filas ya escritas: una llamada en curso no está.

Los tres toman ids y no un `Scope`, como `recordToolCall`: su consumidor es `agent`, que sabe a qué conversación pertenece la sesión. Qué significa «mostrado» y quién puede guardar un lead (AGT-D13) es de `agent`; este núcleo solo guarda la marca. `agent` llama a `markContactNotice` al terminar el turno, solo después de guardar la respuesta que contiene el aviso, nunca desde una herramienta: una marca escrita antes de que el aviso llegue al visitante dejaría guardar leads sin aviso si la llamada se corta. Tests: `contact-notice.int.test.ts`.

## CNV-D13. Retención por bot y purga diaria

- **Fijar.** `setRetention(scope, botId, months)` (solo admin; `ForbiddenError` para un cliente) acepta un entero de 1 a 120 (`InvalidInputError` con `too_small`, `too_large` o `invalid`), comprueba el bot con `bots.ownerOf` (`NotFoundError` si no existe) y hace un `upsert` en `cnv_bot_settings` con el cliente del bot. Audita `conversations.set_retention` con el campo `retentionMonths`, solo si el valor cambia (el `upsert` lleva `setWhere`, así que repetir el mismo plazo no escribe ni audita). `retentionFor(scope, botId)` (solo admin) devuelve el plazo, 12 si el bot no tiene fila.
- **Impacto.** `retentionImpact(scope, botId, months)` (solo admin) cuenta las conversaciones **con mensajes** del bot cuya última actividad es anterior a ese plazo: la misma fecha y el mismo `now()` que la purga. No cuenta las sesiones sin mensajes, que la purga borra con cualquier plazo (abajo) y que el panel nunca lista, para que el número que ve el admin al bajar el plazo sea el de conversaciones que puede ver. Usa `created_at < corte` además de `last_message_at < corte`: siempre se cumple la primera cuando se cumple la segunda, y deja que `cnv_conversations_bot_created_idx` acote las filas.
- **Purga.** `purgeExpired({ limit })` es un canal de trabajo, sin ámbito, que devuelve `{ deleted }` y nunca datos. Un lote es **una sola sentencia**: `WITH picked AS (SELECT … LIMIT n FOR UPDATE OF c SKIP LOCKED) DELETE FROM cnv_conversations d USING picked p WHERE d.id = p.id`, con `n` de 1 a 500 (la forma con CTE hace que el borrado entre por la clave primaria; con `WHERE id IN (subconsulta)` el plan añadía un recorrido completo de la tabla por lote). Borra las conversaciones con `coalesce(last_message_at, created_at) < now() - make_interval(months => <plazo de su bot, o 12>)` (la unión con `cnv_bot_settings` es por `bot_id`, así que cada bot usa solo su plazo) y las sesiones sin mensajes (`last_message_at` nulo) cuyo token caducó hace más de un día (`expires_at < now() - interval '1 day'`; el token dura 24 horas, así que una sesión vacía vive unos dos días). Mensajes y llamadas a herramientas caen por la cascada. Las fechas se calculan en la base de datos con `now()`, nunca con un instante de la aplicación. `SKIP LOCKED` hace que no espere ni choque con una conversación que otra transacción está escribiendo: la deja para el día siguiente. Quien la llama (`privacy.purgeDue`) repite mientras devuelva un lote lleno. No se audita ni se registra qué filas se borraron; el recuento va en el evento `privacy.purged`. No suelta los punteros de `mdl_calls`: el id de una conversación que ya no existe no identifica a nadie.
- **Sin migración.** La consulta recorre la tabla y se detiene al llenar el lote; la medida con 100 000 conversaciones está en `docs/cores/privacy.md` (PRV-D2). No hay índice sobre `coalesce(last_message_at, created_at)`: el plazo cambia por bot, y un índice por fecha obligaría a releer una y otra vez las filas más antiguas de un bot con plazo largo.
- **Un turno que sigue** cuando se borra su conversación falla al guardar la respuesta con `ConversationsStoreError` `23503`, esperado (CNV-D9). Los tests: `retention.int.test.ts`.

## CNV-D14. Buscar, exportar y borrar a una persona

Los canales son de admin (`ForbiddenError` para un cliente, antes de leer nada) y los dirige `privacy`. Los ids son uuid, como mucho 200 (`InvalidInputError` si no); cualquier error de la base de datos es `ConversationsStoreError` con solo el código, porque la consulta de una búsqueda lleva un email o un teléfono. No auditan: lo hace `privacy` por cada sujeto (PRV-D4).

- **`findPerson(scope, { email?, phone?, conversationId? }, options?)`.** Al menos una clave. El **email** (de 3 a 254 caracteres, con `@`; si no, `InvalidInputError`) es un trozo del texto de los mensajes del **visitante**, sin distinguir mayúsculas (`ILIKE` con `containsPattern`, que escapa `%`, `_` y `\`). El **teléfono** se reduce a sus dígitos (de 7 a 20, si no `InvalidInputError`) y se busca en el texto del visitante sin sus separadores (espacios, puntos, guiones, paréntesis, barras y `+`): "600 123-456" y "+34 (600) 123456" son los mismos dígitos. Los dígitos van tal como se escriben: un teléfono con prefijo de país no encuentra un mensaje que lo da sin prefijo. No se busca en las respuestas del asistente. El **id** devuelve esa conversación, tenga mensajes o no. Cada elemento lleva `id`, `botId`, `clientId`, `startedAt`, `lastMessageAt` y `reasons` (`email`, `phone`, `id`), la unión si coincide por varias claves.
- **Tope y tiempo.** Cada búsqueda en texto corre en su propia transacción con `statement_timeout` de 10 s (`set_config(..., true)`, el equivalente con parámetro de `SET LOCAL`) y pide 201 filas, las más recientes primero (índice por `last_message_at`); el resultado es como mucho 200 y `truncated` es `true` si alguna búsqueda tuvo más, si algún total pasó de 200 o si una agotó el tiempo (`57014`). Una búsqueda cortada por tiempo no aporta nada (la transacción se pierde) y las demás siguen: el resultado es lo que se encontró, posiblemente vacío, con `truncated: true`. `options.statementTimeoutMs` lo baja en un test para forzar el corte; en producción es siempre 10 s. Si la búsqueda en texto pasa de 10 s con un volumen real, la salida es un índice de trigramas sobre los mensajes del visitante (decisión posterior con datos, stage-03 §9).
- **`exportPerson(scope, ids)`** → por conversación: `conversation` (`id`, `botId`, `clientId`, `appearanceId`, `language`, `startedAt`, `lastMessageAt`), **todos** los `messages` (`role`, `text`, `complete`, `at`; sin el tope de la transcripción) y todas las `toolCalls` (`name`, `status`, `code`, `durationMs`, `input` tal como se grabó, `resultCount`, `at`). Las salidas de las herramientas no existen (CNV-D10). Todo sale de una transacción `repeatable read`. Un id que no existe se omite.
- **`erasePerson(scope, ids)`** → número de conversaciones borradas. Idempotente: un id que ya no existe cuenta 0 y no falla.
- **`conversationClient(scope, id)`** → el `clientId` de la conversación si el ámbito puede borrarla (el admin cualquiera, el usuario del cliente las suyas), o `null` para un id mal formado, desconocido o ajeno: la misma respuesta. A diferencia de `transcript` ve también las conversaciones sin mensajes, que `deleteConversation` puede borrar (CNV-D9); `privacy.deleteConversation` lo usa para no soltar el puntero de coste de una conversación que el ámbito no puede borrar. Está registrada en `scopedLookups` del guardián 5. Un ámbito de cliente sin `clientId` válido recibe `null`.
- **Guardián 5.** `findPerson`, `exportPerson`, `erasePerson`, `retentionFor` y `retentionImpact` están en `adminOnlyReads`; `setRetention` en `scopedExempt`.
- Tests: `person.int.test.ts` (email y teléfono con mayúsculas y separadores, comodines literales, tope de 200, corte por tiempo simulado, forma de la exportación, idempotencia) y `panel.int.test.ts` (`conversationClient`).

## Limitaciones conocidas

- Los límites se reinician al reiniciar el proceso y no se comparten entre réplicas.
- La ruta debe obtener la IP del cliente de una cabecera de un proxy de confianza: lo hace `clientIp` de `platform/http` (`BUBBLECHAT_CLIENT_IP_HEADER` o el extremo derecho de `x-forwarded-for` sin los proxies de `BUBBLECHAT_TRUSTED_PROXIES`) y las rutas fallan cerradas si da `null`. Si se configura mal y llega la IP del proxy, los límites por IP no sirven.
- Las rutas del turno y del historial comprueban apariencia y bot de la sesión como dice CNV-D2 en `agent.bindSession` (AGT-D1); el núcleo no puede hacerlo por ellas.
- Hasta que haya un cierre de sesión del visitante, la sesión solo se revoca borrando la conversación (CNV-D9).