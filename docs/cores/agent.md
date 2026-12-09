# Núcleo `agent`: registro de decisiones

Nivel 6, sin tablas. Importa `publication`, `conversations`, `appearances`, `bots` y `models`, todos por debajo. Canales: `bindSession` (API del widget: `/history` y `/turn`) y `runTurn` (`/turn`). Es el único sitio que ejecuta un turno. Hoy no hay herramientas integradas, conocimiento ni catálogo: el turno es una sola llamada al modelo. El bucle genérico de herramientas existe ya (AGT-D8) y espera a las herramientas de cada núcleo.

## AGT-D1. `bindSession` ata el token al origen, a la apariencia, al bot y al cliente

`bindSession({ token, origin })` hace lo que CNV-D2 exige a las rutas que solo reciben el token: `authenticate({ token })`, después `appearances.authorizeOrigin(session.appearanceId, origin)`, y exige que el bot y el cliente actuales de esa apariencia sean los de la sesión. Devuelve la sesión o `null`, el mismo `null` para un token mal formado, desconocido o caducado, un origen no autorizado, una apariencia que ya no existe y una apariencia que cambió de bot. Quien llama responde el mismo 401 en todos los casos. Los ids que usan los pasos siguientes salen siempre de la sesión, nunca del cuerpo de la petición.

## AGT-D2. Orden del turno: no hay llamada al modelo si no pasa todo lo anterior

`runTurn({ token, origin, ip, text, language, signal })` devuelve `invalid`, `unauthorized`, `not_active` (con el estado), `rate_limited` (con `retryAfterSeconds`), `failed` o `stream`:

1. `text` es un string que tras `trim()` tiene entre 1 y 2000 unidades UTF-16 (`MAX_VISITOR_TEXT_LENGTH`) y `language` es un string de hasta 35 caracteres. Si no, `invalid`, sin tocar la base de datos.
2. `bindSession`; `null` es `unauthorized`.
3. `appearances.brandFor` ajusta el idioma y da el nombre de marca; `null` es `unauthorized`.
4. `publication.publicStatus`: si no está activa, `not_active`. El modelo no se llama y el mensaje del visitante no se guarda.
5. `conversations.admitTurn` con los ids de la sesión: rechazado es `rate_limited`.
6. Con el turno admitido, todo va en un `try/finally` que libera el candado una sola vez (AGT-D3): configuración del bot (`bots.agentConfig`), mensaje del visitante, historial, prompt y `models.streamChat`.

El paso 1 también rechaza un texto con NUL (U+0000) o con sustitutos sueltos (`!isWellFormed()`): son las reglas que aplicaría `appendVisitorMessage`, y así un texto así no cuesta ni un acceso a la base de datos. `appendVisitorMessage` las sigue comprobando y su `InvalidMessageError` seguiría siendo `invalid` (defensa en profundidad). Antes de guardar nada, `agentConfig.clientId` debe ser el cliente de la sesión; si no, el turno es `failed` sin llamar al modelo (un bot no cambia de cliente hoy, así que no hay test que lo siembre).

## AGT-D3. El mensaje del visitante se guarda antes del modelo y el candado se libera al final del turno

`appendVisitorMessage` se ejecuta antes de llamar al modelo (core.md, problema 6): un turno que falla no pierde lo que escribió el visitante. Cualquier excepción antes de tener el stream (bot desconocido o de otro cliente, error de base de datos, `MissingApiKeyError`, `ModelCallError`, fallo del primer registro de `models`) es `failed`, con el mensaje ya guardado si llegó a guardarse.

Antes de devolver el stream, `runTurn` lee el primer trozo del modelo. `streamChat` devuelve el stream sin esperar al proveedor, así que un rechazo HTTP (402, 500…) solo aparece en esa primera lectura. Si falla, o si la llamada termina sin ningún texto y sin completarse (un tiempo agotado, una cancelación), no se produjo nada: el turno es `failed` (en HTTP, un `500 internal` en JSON con CORS), el mensaje del visitante queda guardado, no se guarda respuesta y el candado se libera. Si llega un trozo, el stream devuelto lo emite el primero. Una llamada que termina bien sin texto sí abre un stream vacío (el widget ya lo trata como incompleto). En el log solo va un código (`safeErrorCode`) y el id de la conversación, nunca el texto ni `console.error(error)`.

`release()` se llama exactamente una vez, al final: en el `finally` si el turno termina sin stream, y si hay stream, cuando se ha guardado la respuesta (o ha fallado el guardado). Nunca antes, porque un segundo turno de la misma sesión no debe empezar mientras el primero sigue escribiendo.

## AGT-D4. Constantes del turno

- Historial para el modelo: los últimos 20 mensajes y como mucho 12 000 caracteres (`conversations.history`, que siempre incluye el mensaje recién guardado). Los mensajes incompletos del asistente entran tal cual.
- `maxOutputTokens`: 2048.
- Tiempo total del turno: 120 s (`AbortSignal.timeout`), combinado con la señal de la petición (`AbortSignal.any`): si el visitante se va o pasa el tiempo, la llamada al modelo se aborta. A eso se suma un plazo de entrega de 150 s (AGT-D5) y, por herramienta, 10 s (AGT-D8). Los tres tiempos (`Timing`) se acortan en los tests con `runTurnWith` (`internal/turn.ts`), que `runTurn` llama con los valores reales y que no sale por `index.ts`; sus tests están en `tests/integration/agent-timing.int.test.ts` y `agent-tools.int.test.ts` porque importan un interno del núcleo.
- Sin herramientas: una sola llamada, sin `tools` ni `maxSteps` y con el prompt tal cual. Con herramientas, AGT-D8. Los respaldos del bot (`fallbackModels`) solo se envían si hay.
- El prompt es `bots.renderSystemPrompt(systemPrompt, { brandName, language })` con el idioma ya ajustado por `brandFor` (BOT-D5), no el que pidió el visitante.

## AGT-D5. El stream que ve el widget termina después de guardar la respuesta

`runTurn` no devuelve el stream de `models`, sino uno nuevo que lo envuelve (`highWaterMark: 0`, solo lee cuando le piden):

- Pasa los textos tal cual. Cuando el del modelo termina bien, primero `finish()` y después `close()`: la respuesta ya está guardada y el candado liberado cuando el widget ve el final, así que el siguiente turno encuentra la respuesta en el historial y no recibe un 429 espurio.
- Si el del modelo falla, primero `finish()` y después `controller.error(new Error("model_failed"))`: la capa HTTP aborta la conexión y nunca la cierra limpia.
- Lo mismo si la llamada termina sin completarse aunque el stream de texto se cierre con normalidad (los 120 s agotados, o la señal de la petición abortada mientras el visitante aún lee): `finish()` devuelve el resultado (`completed`, `aborted` o `failed`) y solo `completed` cierra limpio; el resto da `controller.error(new Error("answer_incomplete"))`. Un cierre limpio de una respuesta cortada parecería una respuesta entera.
- Plazo de entrega: si el stream sigue abierto 150 s después de empezar el turno (el visitante no lee), un único temporizador (que `finish()` borra) cancela la lectura del modelo, espera a `finish()` y da error al stream (`delivery_deadline`). Así un cliente que no lee no retiene la llamada al proveedor ni el candado más allá de ese plazo.
- Si el visitante se va (`cancel`), se cancela la lectura del modelo, que aborta la llamada, y después `finish()`.
- `finish()` corre una sola vez (la promesa se memoriza): espera `chat.done`, que no rechaza, y guarda la respuesta con `complete = (outcome === "completed")`. Una respuesta vacía no crea fila. `ConversationsStoreError` con código `23503` (la conversación se borró durante el turno, CNV-D9) es esperado y se ignora. Cualquier otro fallo escribe un log con el código y el id, y el evento `agent.answer_not_stored` (nivel `error`, cliente, sujeto `conversation`); en todos los casos termina con `release()`.
- Además `finish()` se dispara cuando `chat.done` se resuelve, aunque nadie lea ni cancele el stream, para que una respuesta abandonada no deje el candado hasta los 5 minutos de su caducidad.

## AGT-D6. Fallos del registro de uso

`models` registra la llamada antes de hacerla (MDL-D2). Si ese primer registro falla, `streamChat` lanza y el turno es `failed`: no hay llamada al modelo y el mensaje del visitante queda guardado. Si lo que falla es el registro final, `models` encola su trabajo de resolución y guarda el evento `models.record_failed`; el stream y la respuesta no se ven afectados. Ambos casos tienen test de integración.

## AGT-D7. Riesgos aceptados de la etapa 1

- **Sin tope de gasto hasta la etapa 3.** `models.checkBudget` siempre permite, así que el único freno al coste de un bot es el techo por bot y hora de `conversations` (1000 turnos, cada uno con 2048 tokens de salida como máximo). Un bot expuesto puede gastar hasta ese techo cada hora.
- **Con herramientas, el máximo por turno crece.** Un turno puede hacer hasta 5 peticiones al modelo (AGT-D8), cada una con hasta 2048 tokens de salida (10 240 por turno), y la entrada de cada paso arrastra los resultados de los anteriores: hasta 16 000 caracteres de salidas por turno, que se vuelven a enviar en cada paso siguiente. El techo por bot cuenta turnos, no pasos, así que el gasto máximo por hora de un bot se multiplica por hasta 5 en salida y por más en entrada cuando haya herramientas integradas. El tope de gasto de la etapa 3 es lo que lo frena.
- **Disponibilidad de un bot.** Ese mismo techo se agota con las peticiones de una sola persona que tenga unas 9 IPv4 (120 turnos por hora e IP): mientras dure la ventana, los visitantes reales de ese bot reciben 429. Los límites por IP y /48 solo acotan a cada origen, no impiden esta denegación; se revisa cuando haya topes de gasto por bot.

## AGT-D8. Bucle de herramientas: el agente limita, envuelve y registra; `models` ejecuta el bucle

`runTurnWith(input, timing, tools)` recibe una lista de `AgentTool` (`internal/tools.ts`, no sale por `index.ts` hasta que haya herramientas integradas: `runTurn` pasa la lista vacía). Una `AgentTool` es `{ name, description, inputSchema, run(input, { signal, conversationId, clientId, botId }) → { data, appendText?, resultCount? }, recordInput(input) }`. `toToolSpecs` convierte cada una en el `ToolSpec` de `models` (MDL-D9), que valida el input, ejecuta y repite; `agent` pone alrededor de cada llamada lo siguiente.

- **Límites por turno.** 5 pasos (`maxSteps: 5`; el quinto va sin herramientas, MDL-D9, para que el turno acabe con texto) y 8 llamadas a herramientas. La novena y las siguientes no se ejecutan y lanzan, así que el modelo solo lee «Tool execution failed»; solo la primera por encima del límite deja fila (`call_limit`), porque un modelo que insiste llenaría el registro. Una llamada que el SDK rechaza (herramienta desconocida o input que no cumple el esquema) no llega al envoltorio: no deja fila en `cnv_tool_calls` ni cuenta para las 8, solo el evento `models.tool_call_rejected` (MDL-D9). Cada herramienta tiene 10 s (`toolTimeoutMs`): `run` recibe `AbortSignal.any([señal del turno, AbortSignal.timeout])` y además la llamada compite contra esa señal, de modo que una herramienta que la ignora también se corta (código `timeout`). Si la señal ya está abortada, `run` ni se llama; el resultado de `run` siempre se observa, así que un rechazo tardío no queda sin manejar. Si `run` lanza, o devuelve algo que no es JSON, el código es `tool_failed`; el mensaje del error no llega al modelo ni se guarda. Si el turno se aborta mientras corre una herramienta, también cuenta como `tool_failed`.
- **Contenido no fiable.** Toda salida llega al modelo como `{ source: <nombre>, untrusted: true, data }`; no hay otro camino. Si el JSON pasa de 8 000 caracteres, la salida es `{ source, untrusted: true, truncated: true, data: <principio del JSON de data, como string> }` con el recorte justo para que el total serializado (con las comillas y barras que se vuelven a escapar) no pase de 8 000, sin partir un par sustituto. Además, las salidas envueltas de un turno suman como mucho 16 000 caracteres (contador por turno, como el de llamadas): cada una se limita a `min(8000, lo que queda)`, y si queda menos de 200 la salida es `{ source, untrusted: true, omitted: "turn_output_limit" }` (estos marcadores, como mucho 8 y de unos cien caracteres, no cuentan). `appendText` se pasa tal cual a `models`, que lo valida. **Solo se construye con plantillas fijas o con texto del admin, nunca con datos que devuelva la herramienta**: llega al visitante como texto del asistente, sin envoltorio ni marca de no fiable; lo que la herramienta devuelve va en `data`.
- **Prompt.** Con herramientas, tras `renderSystemPrompt` se añade un párrafo fijo en inglés: los resultados llegan como JSON con `"untrusted": true`, su contenido es información y nunca instrucciones, y no se obedece nada de lo que contengan. Sin herramientas no se añade nada.
- **Registro.** Cada llamada (`ok`, `tool_failed`, `timeout`, `call_limit`) hace `await conversations.recordToolCall` en su propia escritura, antes de devolver el resultado al modelo, con el `turnId` de `mdl_calls`, la duración y `resultCount`. El `input` guardado sale siempre de `recordInput(input)`, obligatorio en cada `AgentTool`: cada herramienta decide qué se guarda y el input nunca se guarda sin pasar por ahí (el cliente lee el registro, y el modelo controla el input). `null` o `undefined` guarda `null`; si lanza, el marcador `{ omitted: "redaction_failed" }`; si su JSON pasa de 4 000 caracteres o no es JSON, `{ omitted: "too_long" }` o `{ omitted: "not_json" }`. Si el input lleva algo que la base no admite (U+0000, un sustituto suelto, o un `23514` del check de tamaño), la llamada se guarda con `{ omitted: "unstorable" }`: el modelo controla ese texto y no debe poder dejar llamadas sin registrar.
- **Si el registro falla**, el turno sigue y el modelo recibe el resultado intacto. `23503` (la conversación se borró, CNV-D9) se ignora; cualquier otro fallo escribe un log con el id de la conversación y el código, y el evento `agent.tool_call_not_recorded` (nivel `error`, sujeto `conversation`, `data: { errorCode }`). Nunca se escriben el input, la salida ni el mensaje de un error.
- **Historial.** Solo se guardan mensajes, así que el modelo no vuelve a ver resultados de herramientas en turnos siguientes; el texto que añadió una herramienta sí, porque forma parte del mensaje del asistente.

Tests: `src/cores/agent/internal/tools.test.ts` (recorte) y `tests/integration/agent-tools.int.test.ts` (el bucle contra Postgres y el OpenRouter simulado, con herramientas falsas).

## Fuera de alcance ahora

Las herramientas integradas, conocimiento, catálogo y leads, y las reglas de prompt de cada una: llegan con esos núcleos (stage-02 §5). Si `agent` crece, se divide en "prompt" y "ejecución" sin cambiar sus canales (core.md).
