# Núcleo `conversations`: registro de decisiones

Nivel 4, prefijo `cnv_`. Solo importa `@/platform/*`. Canales: `openSession` y `admitSession` (API del widget), `authenticate` (API del widget y `agent`), `appendVisitorMessage`, `appendAssistantMessage` y `admitTurn` (`agent`), `history` (`agent` y API del widget), y `InvalidMessageError` y `MAX_VISITOR_TEXT_LENGTH`. Las lecturas del panel (`listConversations`, `transcript`), `deleteConversation`, `setRetention`, la purga y el registro de llamadas a herramientas llegan más adelante.

## CNV-D1. Ids de cliente, bot y apariencia sin claves foráneas

`cnv_conversations` guarda `client_id`, `bot_id` y `appearance_id` como texto validado con `idSchema`, sin FK, igual que `cnv_bot_settings`. Los núcleos `clients`, `bots` y `appearances` aún no existen. `clients`, `bots` y `appearances` están por debajo de `conversations`, así que una FK hacia ellos no rompería los niveles: queda pendiente valorarla en T04b y T05b, cuando existan. La única FK es interna: `cnv_messages.conversation_id` apunta a `cnv_conversations` con `on delete cascade`, de modo que borrar una conversación borra sus mensajes.

## CNV-D2. Token opaco, solo el hash, 24 horas y atado a apariencia y bot

`openSession` crea la conversación y devuelve un token de 32 bytes aleatorios en base64url (43 caracteres). En la base de datos solo se guarda su sha256 en hexadecimal (`token_hash`, único, comprobado como 64 dígitos hexadecimales). La sesión dura 24 horas fijas desde que se abre, sin renovarse con el uso. Solo se llama cuando el visitante abre el chat; que nada se cree antes lo garantiza la ruta del widget.

`authenticate` devuelve la sesión o `null`. La respuesta es la misma para un token mal formado, desconocido, caducado o de otra apariencia u otro bot que los esperados, así que quien llama no puede distinguir los casos. Un token que no cumple `^[A-Za-z0-9_-]{43}$` se descarta sin consultar la base de datos. Pasar `appearanceId` y `botId` es lo que impone que un token no sirva para otra apariencia ni para otro bot.

## CNV-D3. Dos escrituras separadas por turno

No hay transacción abierta a lo largo del streaming (core.md, problema 6). `appendVisitorMessage` guarda el mensaje del visitante en su propia escritura, confirmada antes de llamar al modelo, así que un turno fallido nunca lo pierde. `appendAssistantMessage` guarda la respuesta en otra escritura cuando termina el stream. Las dos aceptan el pool (`Db`), nunca una transacción del llamante, y en una transacción corta propia insertan el mensaje y adelantan `last_message_at` con `greatest`.

El texto del visitante se recorta con `trim()` y debe tener entre 1 y 2000 unidades UTF-16 (`.length` de JavaScript, el contrato del widget); si no, se lanza `InvalidMessageError`, cuyo mensaje nombra la regla y nunca el texto. Una respuesta vacía no crea fila (`null`). Una respuesta de más de 50 000 unidades se guarda truncada a las primeras 50 000 (sin partir un par sustituto) y marcada `complete = false`: ya se mostró al visitante y no se rechaza ni se pierde. La base de datos impone el mismo techo con `char_length(text) <= 50000`.

## CNV-D4. Historial acotado

`history` devuelve, en orden cronológico, los mensajes más recientes que caben a la vez en dos límites: número de mensajes (40 por defecto, 100 como máximo) y caracteres en total (32 000 por defecto, 100 000 como máximo, contados como puntos de código, como `char_length` de Postgres). La consulta recorre los mensajes del más reciente hacia atrás con una suma acumulada y se detiene en el límite de mensajes, así que nunca carga la conversación entera. Sirve tanto para el prompt de `agent` como para `GET /history`.

## CNV-D5. Límites en memoria

`admitSession` y `admitTurn` aplican ventanas fijas, que empiezan con la primera petición de cada clave:

- sesiones por IP: 10 por hora;
- turnos por IP: 120 por hora;
- turnos por sesión: 20 cada 10 minutos;
- turnos por bot: 1000 por hora;
- un solo turno en curso por sesión; un segundo turno simultáneo recibe `limit: "session"` y `retryAfterSeconds: 2`. `release()` libera el turno, es idempotente y solo libera el suyo. Un turno que no se libera deja de contar a los 5 minutos, para que un fallo del llamante no bloquee la sesión para siempre.

Primero se comprueban todos los límites y solo si todos pasan se consumen, así que una petición rechazada no consume nada. `retryAfterSeconds` son los segundos, redondeados hacia arriba y como mínimo 1, hasta el final de la ventana bloqueante que termina más tarde, y `limit` es el de esa ventana.

La clave de IP es la IPv4 tal cual; la IPv6 se agrupa por /64, y una IPv4 mapeada (`::ffff:a.b.c.d`) cuenta como la IPv4. Una IP vacía o inválida va a un único cubo compartido, `unknown`. Las IPs no se escriben nunca en la base de datos ni en eventos.

La memoria está acotada: las ventanas caducadas se barren de forma perezosa (como mucho una vez por minuto, o una vez por segundo con el mapa lleno) y cada mapa admite como mucho 50 000 claves. Si sigue lleno tras barrer, una clave nueva se rechaza (falla cerrado) con `retryAfterSeconds: 60` y un aviso en el log como mucho una vez por minuto, sin evento.

El primer rechazo de cada clave en cada ventana registra el evento `conversations.rate_limited` (nivel `warn`, `clientId`, sujeto `bot` y `data: { limit }`). Los rechazos siguientes de la misma ventana no registran nada, para que un atacante no pueda inundar `plt_events`; tampoco lo hacen el turno en curso ni el mapa lleno. Si el evento no se puede escribir, el rechazo se devuelve igual.

Viven en memoria porque hay una sola réplica (core.md, §8). Si se escala a varias, pasarían a Postgres.

## CNV-D6. Nada de IPs ni texto en logs y eventos

Eventos, errores y logs llevan solo ids y códigos. Ni el token, ni el texto de los mensajes, ni la IP salen del núcleo por esos caminos; `InvalidMessageError` nombra la regla, no el texto.

## CNV-D7. Retención por bot con valor por defecto

`cnv_bot_settings` guarda `retention_months` por bot (de 1 a 120, 12 por defecto). Un bot sin fila usa `DEFAULT_RETENTION_MONTHS = 12`. Todavía no hay quien escriba ni quien purgue: `setRetention` y la purga llegan en la etapa 3.

## Limitaciones conocidas

- Los límites se reinician al reiniciar el proceso y no se comparten entre réplicas.
- La ruta debe obtener la IP del cliente de una cabecera de un proxy de confianza (T05b). Si pasa la IP del proxy o una cabecera que controla el visitante, los límites por IP no sirven.
- Si el mensaje más reciente supera por sí solo `maxChars`, `history` no devuelve nada. En el turno no ocurre, porque el último es el del visitante (como mucho 2000), pero `GET /history` podría quedarse vacío si la última respuesta es muy larga y `maxChars` es pequeño.
- La sesión no se puede revocar antes de caducar; llegará con `deleteConversation`.