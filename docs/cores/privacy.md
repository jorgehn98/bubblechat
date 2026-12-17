# `privacy` (transversal): registro de decisiones

Dueño de tipo `crosscut` (`src/crosscut/privacy`), sin tablas ni prefijo. Dirige a los núcleos `conversations`, `leads`, `models` y `analytics` a través de sus superficies públicas: la regla de importación ya impide que un núcleo lo importe, y la composición (`src/app`, `src/instrumentation.ts`) sí puede. No guarda nada: pasa ids a canales idempotentes. Superficie (`src/crosscut/privacy/index.ts`), todo solo admin (`ForbiddenError` para un ámbito de cliente, antes de leer o escribir nada) salvo `deleteConversation`:

- `findSubject(scope, { email } | { phone } | { conversationId })`.
- `exportSubject(scope, { leadIds, conversationIds })`.
- `eraseSubject(scope, { leadIds, conversationIds })`.
- `deleteConversation(scope, id)`: admin y usuario del cliente (CNV-D9).
- `purgeDue()` y `purgeDueJob` (`privacy.purge-due`, registrado en `src/instrumentation.ts`).

## PRV-D1. Un director sin tablas que solo pasa ids

`privacy` no tiene estado: cada orden lee de los núcleos, decide el orden y llama a sus canales de borrado, que son idempotentes. Los ids de un lead o de una conversación llegan ya confirmados por el admin (`findSubject` solo propone candidatos). Cada núcleo comprueba el formato (uuid) y el tope (200 por lista); un id mal formado es `InvalidInputError`. Las pantallas de `/privacy` y la ruta de exportación están en `src/app/(panel)/privacy` (PRV-D7).

`findSubject` devuelve `{ leads, conversations, truncated }`:

- **Leads** por `leads.findPerson` (email completo o teléfono normalizado, LED-D18) y los capturados en las conversaciones que coincidieron (`leads.findByConversations`).
- **Conversaciones** por `conversations.findPerson` (texto del visitante, teléfono por dígitos o id, CNV-D14) y las de los leads encontrados que todavía existen (un lead sobrevive a su conversación, LED-D2).
- Sin duplicados: cada candidato sale una vez con todos sus motivos (`email`, `phone`, `id`, `conversation` si un lead se capturó en una conversación que coincidió, `lead` si una conversación es la de un lead encontrado), con `botId` y `clientId`. Los leads, los más recientes primero; las conversaciones, por su último mensaje. `truncated` suma el de las búsquedas (tope de 200 o 10 s agotados).
- Las conversaciones de los leads se buscan por id, una a una: como mucho 200, y en la práctica un puñado, porque un email exacto identifica a pocos leads.

## PRV-D2. La purga diaria

`purgeDue()` es el trabajo `privacy.purge-due`: cron `15 3 * * *` (UTC), `retryLimit: 0` (el día siguiente retoma, y reintentar solo repetiría el lote que falla) y `expireInSeconds: 1800`. Llama a `conversations.purgeExpired({ limit: 500 })` hasta que un lote devuelve menos de 500 o pasan 5 minutos, y después hace lo mismo con `leads.purgeExpired` y con `alerts.purgeExpired` (las alertas de las automatizaciones del operador, 90 días desde su recepción: ALR-D7). Cada lote es una sentencia en su propia transacción corta (CNV-D13, LED-D17), sin ámbito: solo recuentos.

- **Éxito:** evento `privacy.purged` (`info`) con `data: { conversations, leads, alerts, complete }`. `complete` es `false` si se acabó el tiempo con filas por borrar: el día siguiente sigue.
- **Fallo:** cada paso se intenta aunque el anterior falle. Un fallo registra `privacy.purge_failed` (`error`) con `{ step, code, conversations, leads, alerts, complete }` (el SQLSTATE o el código del error, nunca un mensaje) y al final el trabajo falla con `purge_failed`, para que se vea como fallido en la cola. No se registra `privacy.purged` si algún paso falló. Los recuentos se acumulan lote a lote, así que un fallo informa de lo que ya se había borrado antes del lote que falló, y `complete` es `false`: el paso no terminó y el día siguiente sigue. Escribir un evento no puede ocultar el error ni parar un paso (`noteEvent`: si el insert falla, se registra el código en el log y se sigue); lo mismo vale para `privacy.forget_failed`.
- **Tiempo por lote:** cada lote corre en su transacción con `statement_timeout` de 60 s (CNV-D13, LED-D17), así que una sentencia atascada no retiene sus bloqueos de fila sin límite; el presupuesto de 5 minutos es del bucle, no de una sentencia.
- No suelta los punteros de `mdl_calls` ni audita: un id de una conversación que ya no existe no identifica a nadie, y la retención es una regla, no una petición de una persona.
- `purgeDue({ budgetMs })` admite el tiempo por paso para los tests; el trabajo lo llama sin argumentos.
- **CLI.** `purge-now` llama a la misma `purgeDue` en su proceso, sin cola, y para eso devuelve `{ conversations, leads, alerts, complete }`. Con `dryRun` (`--dry-run`) cuenta con `purgeExpired({ countOnly: true })` de los tres núcleos, que comparten el `WHERE` con su borrado, todo lo vencido y no solo un lote; no borra ni registra eventos. No sirve `retentionImpact`, que mide el efecto de cambiar el plazo de un bot. La CLI y el trabajo a la vez no se estorban: cada lote salta las filas que el otro tiene (`SKIP LOCKED`), así que cada fila se borra y se cuenta una vez, y cada ejecución deja su propio evento con lo que borró ella.
- **Medida.** 100 000 conversaciones sintéticas (180 000 mensajes y un 20 % con una llamada a herramienta; 12 bots de 6 clientes, cuatro con plazo propio de 3, 6, 12 y 24 meses y ocho con los 12 por defecto; un 10 % de sesiones sin mensajes), en una base de datos de usar y tirar del mismo Postgres 19 local, con la máquina cargada por otros trabajos. El bucle de `purgeDue` (lotes de 500 de `conversations.purgeExpired`) borró 64 214 y 64 572 conversaciones vencidas, con sus mensajes y llamadas, en dos ejecuciones: 129 y 130 lotes, **2,9 s y 2,4 s en total (de 22 000 a 27 000 filas por segundo)**. Cada lote tardó de media 22 y 18 ms (p99 46 y 33 ms, máximo 63 y 42 ms); los últimos son más lentos que los primeros (30 ms frente a 16 ms de media en los 50 últimos y los 50 primeros de la primera ejecución) porque la consulta recorre la tabla hasta llenar el lote o agotarla: el lote vacío final lee las 36 000 conversaciones que quedan en unos 16 ms. **Bloqueos:** un lote solo retiene los bloqueos de fila de sus 500 conversaciones lo que dura su sentencia (63 ms como máximo) y no espera por filas que otra transacción tiene (`SKIP LOCKED`). Un escritor en paralelo (un mensaje y la subida de `last_message_at` de una conversación reciente al azar) hizo 272 y 333 transacciones durante la purga, ninguna con error, con p99 de 27 y 15 ms (19 y 17 ms sin purga) y máximo de 49 y 21 ms (24 y 39 ms sin purga): no se ven esperas largas. El plan del lote es un recorrido de `cnv_conversations` que se detiene al llenar el lote, y el borrado entra por la clave primaria (los `DELETE … WHERE id IN (subconsulta)` iniciales añadían un segundo recorrido completo de la tabla por lote; la forma con CTE y `USING` lo evita). Con 1 millón de filas y nada vencido, la consulta vacía diaria leería toda la tabla (unas 10 veces los 16 ms): sigue siendo aceptable una vez al día. Ni índice ni migración nuevos. Script y base de datos fuera del repositorio; la base se borró al terminar.

## PRV-D3. Borrar una conversación desde el panel

`deleteConversation(scope, id)` sustituye a la llamada directa del panel a `conversations.deleteConversation`. Pasos:

1. `conversations.conversationClient(scope, id)`: un id mal formado, desconocido o de otro cliente es `NotFoundError` y no se toca nada. Se usa esta lectura y no `transcript`, que devuelve `null` para una conversación sin mensajes que `deleteConversation` sí puede borrar (CNV-D9): así se conserva exactamente la semántica de CNV-D9 (mismo ámbito, también sesiones vacías) y no se suelta el puntero de una conversación que el ámbito no puede borrar.
2. `models.forgetConversations([id])`. Si falla, **no se borra**: se registra `privacy.forget_failed` (`error`, cliente, sujeto `conversation`, `data: { code }`) y se relanza el error, para que el usuario pueda repetir. El error es un `ModelsStoreError`, que lleva solo el código (MDL-D11): la acción del panel lo registra por su código y muestra su pantalla de error genérica, sin el texto de la consulta de Drizzle.
3. `conversations.deleteConversation(scope, id)`, que audita `conversation.delete` como hasta ahora.

Un corte entre 2 y 3 deja el puntero suelto y la conversación en pie: repetir lo completa. El orden contrario dejaría un puntero a una conversación que ya no existe, que no identifica a nadie pero incumple lo acordado.

## PRV-D4. Auditoría y registros: ids y claves, nunca valores

La auditoría de la plataforma solo admite acción y nombres de campo (la única excepción, los hosts internos añadidos y quitados, no son datos personales: INS-D4). Lo que se registra:

- `privacy.search`: **una** entrada por búsqueda, sujeto `{ type: "privacy_request", id: <uuid aleatorio> }` y `fields` con la clave usada (`["email"]`, `["phone"]` o `["conversationId"]`). Nunca el valor buscado. Se escribe antes de buscar: si no se puede auditar, no se busca. Antes se valida lo mismo que rechazarían los núcleos (un email entero con `@` y 3 caracteres como mínimo, un teléfono de 7 a 20 dígitos, un uuid, y exactamente una clave): una búsqueda que se va a rechazar no deja entrada, porque la auditoría dice que se hizo una búsqueda.
- `privacy.export` y `privacy.erase`: **una entrada por lead y por conversación** (tipo `lead` o `conversation`, su id y su `clientId`), sin campos. Solo de lo que existía al empezar. Se escriben en **una transacción con una sola conexión**, que el driver encadena sin esperar (`Promise.all` sobre `record(…, tx)`): una petición de 200 conversaciones es una ronda de escrituras, no 200. No se cambia `platform/audit`, que no admite números ni valores.
- **Antes de actuar:** el borrado audita antes de borrar, así que un corte no pierde el rastro; un reintento tras un corte lo escribe otra vez (es el registro de las peticiones, no de sus efectos). La exportación audita antes de devolver el objeto: si no se puede auditar, no sale nada.
- Eventos: `privacy.purged`, `privacy.purge_failed` y `privacy.forget_failed`, solo ids, recuentos y códigos. Los trabajos llevan solo ids por construcción (`platform/jobs`). Los tests buscan en `plt_events` y `plt_audit_log` enteros el texto, el email y el teléfono sembrados y no deben aparecer.
- Las etiquetas `es`/`en` de estos códigos se añaden al catálogo de eventos cuando llegue; hoy no existe en la base.

## PRV-D5. Exportar y borrar a una persona

**`exportSubject`** devuelve un objeto listo para `JSON.stringify`: `{ format: 1, exportedAt, leads, conversations, analyses, external }`.

- `leads`: los campos, el estado de envío, `deliveredAt` y los minutos ahorrados que informó el webhook (LED-D18). `conversations`: cada una con todos sus mensajes (incluida la valoración `feedback` y `feedbackAt` si la hay) y llamadas a herramientas, con los minutos que informó cada una (CNV-D14), sin salidas, que nunca se guardan.
- `analyses`: lo que guarda `ana_analyses` de esas conversaciones, incluidos los intentos fallidos (PRV-D8).
- `external`: `deliveredLeads` (`{ leadId, deliveredAt }` de los leads que el webhook aceptó) y `externalToolCalls` (`{ conversationId, name, at }`, sin la entrada). Una herramienta es **externa** si su nombre no es una de las integradas: `search_knowledge`, `search_catalogue`, `get_catalogue_item`, `begin_contact` y `save_contact`. `agent` no exporta esos nombres y `privacy` solo puede importar su superficie, así que la lista es una constante (`BUILTIN_TOOLS` en `internal/external.ts`) y un test lee el código de `agent/internal/builtin` y falla si la lista y las herramientas definidas dejan de coincidir. **Solo cuenta lo que pudo salir:** se excluye una llamada cuyo código garantiza que ninguna petición con sus datos llegó a nadie (`NEVER_SENT`): `notice_required`, `rate_limited`, `call_limit` y `not_retried` (`agent` no la ejecuta), `not_found`, `unavailable`, `invalid_input` y `secret_unreadable` (`tools` la rechaza antes de enviar), e `invalid_url`, `invalid_request`, `blocked_address` y `dns_failed` (`outbound` no abre la conexión). Cualquier otro código se queda, incluidos `timeout`, `network` y `redirect_refused`, que es la respuesta a una petición que sí llegó: sobrar un aviso es mejor que callar un destinatario. El registro de llamadas de la conversación exportada las conserva todas. Lo mismo vale para el informe del borrado.
- El objeto se construye para quien llama y no se guarda. La ruta que lo descarga (comprobación de `Origin`, `Cache-Control: no-store`) es de la pantalla.

**`eraseSubject`** hace en cada intento, en este orden:

1. Lee los leads y las conversaciones que van a desaparecer y calcula el informe (leads entregados y llamadas externas).
2. Audita `privacy.erase` por sujeto (PRV-D4).
3. `models.forgetConversations`: suelta los punteros y conserva el coste (MDL-D11), y `analytics.forgetConversations`: borra los análisis (PRV-D8).
4. `conversations.erasePerson`.
5. `leads.erasePerson`, **al final**, y otra vez `models.forgetConversations` y `analytics.forgetConversations` (lo que un turno o un análisis en vuelo escribió después).

Antes de borrar nada se leen los leads que tienen esas conversaciones (`leads.findByConversations`, que no necesita que la conversación exista). Después de borrarlas se vuelve a leer y se borran solo los que no estaban ni entre esos ni entre los marcados: lo que apareció durante el borrado. Un lead de una conversación borrada que el admin **no marcó** estaba ya en la primera lectura y se queda, también en un reintento tras un corte, y los punteros de `mdl_calls` se sueltan otra vez al final. Un turno en vuelo cuando llegó la orden puede escribir después de la primera lectura: una herramienta `save_contact` puede capturar un lead antes de que la conversación se borre (nunca después: `captureLead` la retiene mientras escribe, LED-D19), y un paso de modelo puede volver a poner el puntero. Esos leads se auditan (`privacy.erase`), cuentan en `erased.leads` y entran en el informe (lo entregado, lo posiblemente entregado). Pasar de 200 con ellos no es un problema: se borran en una llamada aparte.

Cada paso es idempotente. Si el proceso se corta entre 3 y 5, se repite la orden: los leads siguen, y el informe de las entregas a webhooks sigue saliendo completo (test con un fallo simulado en el borrado de conversaciones y otro en el de leads). Una entrega aceptada entre la lectura y el borrado se suma al informe con lo que devuelve `leads.erasePerson`. Límite conocido: las llamadas a herramientas externas viven en las conversaciones, así que un reintento tras el borrado de estas ya no las puede listar. El informe de `analyticsProvider` se calcula con lo que había antes de borrar, así que un reintento tras el borrado ya no lo puede decir (PRV-D8).

Devuelve:

```ts
{
  erased: { leads, conversations },
  outside: {
    deliveredLeads: [{ leadId, deliveredAt }], // lo que ya recibió el webhook
    possiblyDeliveredLeads: [{ leadId, lastAttemptAt }], // envío en curso al borrar: puede haber llegado
    externalToolCalls: [{ conversationId, name, at }], // lo que recibieron las herramientas externas
    providers: true, // los proveedores de modelos recibieron el texto (data_collection: "deny" por defecto, zdr opcional)
    analyticsProvider: boolean, // alguna de esas conversaciones se había analizado: el proveedor del modelo de analítica recibió su transcripción (PRV-D8)
    backups: true, backupDays: 27, // las copias de seguridad de Railway conservan lo borrado hasta 27 días
    idRecords: true, // plt_events, plt_audit_log y mdl_calls solo llevan ids
    browserSession: true, // el token del navegador del visitante: sessionStorage o, con opt-in, localStorage
  },
}
```

**Envíos en curso.** `leads.erasePerson` devuelve, por lead borrado, `delivery` y `lastAttemptAt`. Un lead `pending` cuyo último intento cae dentro de la ventana de caducidad del propio trabajo de envío (`deliverLeadJob.options.expireInSeconds`, 60 s, la constante del trabajo y no un número aparte) puede tener una petición saliendo: el trabajo no encontrará la fila y no reintentará, pero la petición que ya salió puede haber llegado al receptor sin que la app viera la respuesta. Se informa como «posiblemente entregado» (`possiblyDeliveredLeads`), aparte de los entregados con certeza, y no se repite en estos. Un `pending` con un último intento más viejo está esperando un reintento: no hay nada en camino.

Conocimiento y catálogo no son datos de visitantes y no entran.

**La exportación no tiene tope de tamaño.** Solo la pide el admin y está acotada por los 200 ids de cada tipo; con conversaciones muy largas el JSON puede pesar, y se construye en memoria para esa respuesta. Si hace falta, el tope sería por mensajes, no por ids.

## PRV-D6. Qué prueba qué

`privacy.int.test.ts` (Postgres), con textos y marcadores únicos para comprobar que no están en los registros: candidatos por email, teléfono e id sin duplicados; la auditoría sin la consulta; forma del JSON y ausencia de salidas; el borrado en cascada con el coste intacto; idempotencia; reintento tras un corte entre pasos (disparadores de prueba que fallan el borrado de conversaciones o de leads) con el informe de entregas completo; ámbito de cliente rechazado en las tres órdenes sin tocar nada; `deleteConversation` para admin y cliente propio, `NotFoundError` sin cambios para una conversación ajena y conversación intacta con `privacy.forget_failed` si soltar el puntero falla; el repaso tras una conversación borrada (un lead y un puntero que aparecen con un disparador de prueba) y la clasificación de «posiblemente entregado»; la búsqueda rechazada antes de auditar; un evento que no se puede escribir sin ocultar el error; la purga con plazos distintos, con el tiempo agotado, con un paso que falla, con más de un lote lleno en conversaciones y en leads, y con el fallo del segundo lote contando el primero. `internal/external.test.ts`: la lista de herramientas integradas contra `agent`.

Guardián 5: `privacy` es un dueño `crosscut` y el guardián solo recorre las superficies de los núcleos, así que sus órdenes no se registran en `scoped-reads.ts` (daría `stale-registration`): el rechazo del ámbito de cliente y de una conversación ajena lo prueba `privacy.int.test.ts`. Los canales de los núcleos que `privacy` usa sí están registrados (CNV-D14, LED-D18).

## PRV-D7. Las pantallas

- **`/privacy`** (solo admin: un usuario de cliente recibe el 404 de cualquier página de admin; entrada «Privacidad» en el menú del admin, icono `shield`). Una sola acción de servidor (`privacyAction`) con el campo oculto `intent` (`search`, `erase`, `reset`) y un estado que lleva los candidatos ya como texto (nombres de bot y cliente, fechas, motivos): el valor buscado viaja en el cuerpo de un POST y no está en ninguna URL, ni en la auditoría ni en los logs; solo vive en el estado de la pantalla, para repintar el formulario, y tras un borrado correcto se descarta (la acción devuelve solo el informe, sin `values`: el email o el teléfono de la persona borrada no se queda en el formulario). Cada búsqueda lleva un `searchId` que se conserva cuando un borrado se rechaza: la pantalla decide con él si los candidatos son los mismos (y se mantiene la selección) o nuevos, y no por la identidad del objeto, que un viaje al servidor no conserva. Un fallo de la base de datos de un núcleo se registra solo con su código y sale por la pantalla de error genérica.
- **Candidatos sin marcar.** Nada llega seleccionado: el admin marca cada contacto y cada conversación que ha comprobado, o todos con la casilla de la cabecera. Cada casilla de fila tiene un nombre propio (bot · fecha o «sin mensajes» · motivos; «Desconocido» si no se pudo leer el nombre del bot) para que un lector de pantalla distinga las filas. Cada fila enlaza a su contacto (`/contacts/<id>`) o a su transcripción (`/conversations/<id>`) en una pestaña nueva (`rel="noopener"`), con los motivos de la coincidencia. Si la búsqueda se cortó (200 o 10 s) lo dice un aviso.
- **Exportar.** `POST /privacy/export` (`route.ts`), con los ids en el cuerpo del formulario y no en la URL; solo admin; rechaza con 403, antes de leer o auditar nada, una petición que el navegador dice que viene de otro sitio (`Sec-Fetch-Site: cross-site` o `same-site`, como la exportación de contactos); exige `Content-Length` (411 si falta) y 64 KB como máximo (413); 400 si no hay ids, alguno no es uuid o hay más de 200 de un tipo. Responde `application/json` con `Content-Disposition: attachment; filename="privacy-export-<fecha>.json"`, `Cache-Control: no-store` y `X-Content-Type-Options: nosniff`. Nunca se guarda en el servidor.
- **Borrar.** El botón «Borrar…» abre un diálogo donde hay que escribir una palabra fija por idioma (`BORRAR` / `DELETE`); el botón del diálogo no se activa hasta que coincide y el servidor la vuelve a comprobar. Si se rechaza (palabra, selección vacía o ids mal formados) los candidatos y la selección siguen donde estaban y no se borra nada. El informe sustituye a los candidatos: lo borrado y lo que se queda fuera (PRV-D5), incluidos los envíos posiblemente entregados.
- **Ajustes del bot.** La conservación de conversaciones y de contactos se edita en la pestaña «Ajustes» del bot (`?tab=settings`, solo admin: a un usuario de cliente le sale el resumen), en una tarjeta propia (`RetentionCard`, acción `retentionAction`). Bajar un plazo que borraría algo no guarda a la primera: la acción responde con la pregunta y el número que sale de `retentionImpact` («borrará N conversaciones en la próxima purga diaria»), y guarda cuando vuelve el mismo plazo confirmado; subirlo, dejarlo o bajarlo sin nada que borrar (impacto 0) guarda al momento. El formulario de contacto del bot muestra el plazo de los contactos como texto con un enlace a esa tarjeta, y el detalle de un contacto dice, al admin y al cliente, a partir de qué fecha lo borra la purga (fecha en UTC, como la calcula la purga).
- **Cabeceras.** `src/proxy.ts` trata `/privacy` y `/privacy/export` como datos personales: `Cache-Control: private, no-store` y `Referrer-Policy: no-referrer`, como las conversaciones y los contactos.

### Aceptado y no hecho (ronda de revisión 2)

- El reloj del servidor en «posiblemente entregado»: la comparación usa la hora de la aplicación contra `last_attempt_at` de la base de datos; con un desfase pequeño se puede errar por unos segundos, en un informe que es una advertencia.
- Una pestaña en blanco si el formulario nativo de exportación recibe un 403 o un 400: el navegador muestra la respuesta vacía; el formulario no puede producirlos salvo manipulándolo.

## PRV-D8. Los análisis de `analytics` siguen a su conversación

Un análisis es un dato de su conversación (ANA-D5): misma exportación, mismo borrado y misma retención.

- **Borrar.** `eraseSubject` y `deleteConversation` llaman a `analytics.forgetConversations` **antes** de borrar la conversación, justo después de `models.forgetConversations`. Si falla, no se sigue y se puede repetir la orden: `deleteConversation` lo registra con `privacy.forget_failed` (ids y código) y relanza el error, como con el puntero de `models` (PRV-D3); `eraseSubject` lo lanza sin más, como el resto de sus pasos. Los dos lo repiten **después** de borrar, porque un análisis puede terminar mientras se borra la conversación (solo guarda para una conversación que existía al preguntar). En `eraseSubject` un fallo de esa segunda llamada se lanza y la orden se repite entera. En `deleteConversation` la conversación ya no existe y repetir el id daría `NotFoundError`, así que el fallo se registra con `privacy.forget_failed` (ids y código) sin lanzar, y el barrido diario de `analytics` borra lo que quede.
- **Exportar.** `exportSubject` añade `analyses` (`analytics.exportConversations`). `format` sigue en 1: el campo es nuevo y quien lee un export anterior no lo echa en falta.
- **Retención.** `purgeDue` no cambia: borra conversaciones y los análisis de las conversaciones purgadas los borra el barrido de `analytics` (`analytics.purge-orphans`, 03:30 UTC), porque `purgeExpired` devuelve un recuento y no ids.
- **Lo que queda fuera.** El informe de `eraseSubject` añade `outside.analyticsProvider`: `true` si alguna de las conversaciones se había analizado, es decir, si el proveedor del modelo de analítica (que puede no ser el del bot) recibió su transcripción, con `data_collection: "deny"` y la `zdr` del bot. Se lee antes de borrar, por lo que un reintento tras un corte que ya borró los análisis dice `false`, el mismo límite que las llamadas externas (PRV-D5). La pantalla del panel lo redacta (hoy no se muestra).
- **Tests** (`privacy.int.test.ts`): borrar una persona y una conversación borra sus análisis y deja los de otra; si el borrado de análisis falla (disparador de prueba), la conversación y los leads siguen y la orden repetida termina; la exportación los incluye; el informe dice `analyticsProvider`; un análisis que aparece justo después de borrar la conversación (disparador de prueba) también se borra, y si esa última liberación falla (otro disparador) el borrado no falla y queda `privacy.forget_failed`.
