# Núcleo `agent`: registro de decisiones

Nivel 6, sin tablas. Importa `publication`, `conversations`, `appearances`, `bots` y `models`, todos por debajo. Canales: `bindSession` (API del widget: `/history` y `/turn`) y `runTurn` (`/turn`). Es el único sitio que ejecuta un turno. En la etapa 1 no hay herramientas, conocimiento ni catálogo: el turno es una sola llamada al modelo.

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

Un texto con NUL o sustitutos sueltos pasa el paso 1 y lo rechaza `appendVisitorMessage` (`InvalidMessageError`): también es `invalid`, pero ya con el turno admitido, que se libera.

## AGT-D3. El mensaje del visitante se guarda antes del modelo y el candado se libera al final del turno

`appendVisitorMessage` se ejecuta antes de llamar al modelo (core.md, problema 6): un turno que falla no pierde lo que escribió el visitante. Cualquier excepción antes de tener el stream (bot desconocido, error de base de datos, `MissingApiKeyError`, `ModelCallError`, fallo del primer registro de `models`) es `failed`, con el mensaje ya guardado si llegó a guardarse. En el log solo va un código (`safeErrorCode`) y el id de la conversación, nunca el texto ni `console.error(error)`.

`release()` se llama exactamente una vez, al final: en el `finally` si el turno termina sin stream, y si hay stream, cuando se ha guardado la respuesta (o ha fallado el guardado). Nunca antes, porque un segundo turno de la misma sesión no debe empezar mientras el primero sigue escribiendo.

## AGT-D4. Constantes de la etapa 1

- Historial para el modelo: los últimos 20 mensajes y como mucho 12 000 caracteres (`conversations.history`, que siempre incluye el mensaje recién guardado). Los mensajes incompletos del asistente entran tal cual.
- `maxOutputTokens`: 2048.
- Tiempo total del turno: 120 s (`AbortSignal.timeout`), combinado con la señal de la petición (`AbortSignal.any`): si el visitante se va o pasa el tiempo, la llamada al modelo se aborta.
- Sin herramientas. Los respaldos del bot (`fallbackModels`) solo se envían si hay.
- El prompt es `bots.renderSystemPrompt(systemPrompt, { brandName, language })` con el idioma ya ajustado por `brandFor` (BOT-D5), no el que pidió el visitante.

## AGT-D5. El stream que ve el widget termina después de guardar la respuesta

`runTurn` no devuelve el stream de `models`, sino uno nuevo que lo envuelve (`highWaterMark: 0`, solo lee cuando le piden):

- Pasa los textos tal cual. Cuando el del modelo termina bien, primero `finish()` y después `close()`: la respuesta ya está guardada y el candado liberado cuando el widget ve el final, así que el siguiente turno encuentra la respuesta en el historial y no recibe un 429 espurio.
- Si el del modelo falla, primero `finish()` y después `controller.error(new Error("model_failed"))`: la capa HTTP aborta la conexión y nunca la cierra limpia.
- Si el visitante se va (`cancel`), se cancela la lectura del modelo, que aborta la llamada, y después `finish()`.
- `finish()` corre una sola vez (la promesa se memoriza): espera `chat.done`, que no rechaza, y guarda la respuesta con `complete = (outcome === "completed")`. Una respuesta vacía no crea fila. `ConversationsStoreError` con código `23503` (la conversación se borró durante el turno, CNV-D9) es esperado y se ignora. Cualquier otro fallo escribe un log con el código y el id, y el evento `agent.answer_not_stored` (nivel `error`, cliente, sujeto `conversation`); en todos los casos termina con `release()`.
- Además `finish()` se dispara cuando `chat.done` se resuelve, aunque nadie lea ni cancele el stream, para que una respuesta abandonada no deje el candado hasta los 5 minutos de su caducidad.

## AGT-D6. Fallos del registro de uso

`models` registra la llamada antes de hacerla (MDL-D2). Si ese primer registro falla, `streamChat` lanza y el turno es `failed`: no hay llamada al modelo y el mensaje del visitante queda guardado. Si lo que falla es el registro final, `models` encola su trabajo de resolución y guarda el evento `models.record_failed`; el stream y la respuesta no se ven afectados. Ambos casos tienen test de integración.

## Fuera de alcance ahora

Herramientas (`tools`), conocimiento, catálogo y leads, máximo de pasos y de llamadas a herramientas y contenido externo marcado como no fiable: llegan con esos núcleos. Si `agent` crece, se divide en "prompt" y "ejecución" sin cambiar sus canales (core.md).
