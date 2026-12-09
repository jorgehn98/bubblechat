# Núcleo `models`: registro de decisiones

Nivel 1, prefijo `mdl_`. Es el único que importa `ai` y `@openrouter/ai-sdk-provider` (guardián 6). Canales: `streamChat` (`agent`), `checkBudget` (`publication`, `agent`), `resolveCall` y `settleCallJob` (el trabajo, registrado desde `src/instrumentation.ts`), `usageByConversation` (`panel`, solo admin) y los errores `MissingApiKeyError` y `ModelCallError`.

## MDL-D1. Ids de cliente, bot y conversación sin claves foráneas

`mdl_calls` guarda `client_id`, `bot_id` y `conversation_id` como texto, sin FK. Los núcleos `clients`, `bots` y `conversations` aún no existen (llegan en T04b y T05), y además `bots` y `conversations` están por encima de `models`: una FK haría que un núcleo inferior dependiera de las tablas de uno superior. Una FK a `clients` (nivel 0) se puede valorar cuando exista. `conversation_id` admite nulo porque la privacidad lo borra y conserva el coste.

## MDL-D2. La fila previa garantiza que ninguna llamada queda sin registrar

`streamChat` inserta la fila del paso 0 (`started`) en su propia escritura antes de llamar al modelo; si esa escritura falla, lanza el error y no llama. Durante el streaming no hay transacción abierta (core.md, problema 6). Al terminar, fallar o abortarse (también si el consumidor cancela el stream), el cierre escribe una vez el resultado de cada paso. Si esa escritura falla, primero se encola el trabajo de cada paso con id de generación y después se registra el evento `models.record_failed`; cada evento se escribe aparte, así que un fallo no impide los demás, y el texto llega al consumidor igualmente. Si la llamada falla antes de empezar el stream, después de la fila previa, la fila queda `failed` con un código seguro y `streamChat` lanza `ModelCallError`. El stream de texto entrega todos los fragmentos recibidos antes de un error, aunque se lean después.

## MDL-D3. Un solo trabajo, `models.settle-call`, que completa por `GET /generation`

Si un paso no trae coste, proveedor o modelo pero sí id de generación, se encola `models.settle-call` con `{ turnId, step, generationId }` y 10 s de retraso. El trabajo consulta `GET /generation?id=…`, rellena lo que falta y, si la fila no existe, la crea con la atribución del paso 0. Es idempotente y solo avanza: lo ya escrito se conserva, el resultado sale de `started` una vez y el estado del coste pasa de `pending` a `known` o `unavailable`, con `known` siempre por encima, porque el cierre y el trabajo pueden escribir en cualquier orden. Un 404, 408, 429 o 5xx, o una respuesta sin la forma esperada, lanza para que pg-boss reintente: 8 veces, desde 15 s y doblando con algo de azar, entre una y dos horas en total. Otro 4xx marca el coste `unavailable` con un aviso. Agotados los reintentos, el coste se queda `pending`. La petición no sigue redirecciones, porque lleva la clave, y un trabajo cuyo id de generación no coincide con el de la fila se ignora.

El id de generación, el modelo y el proveedor se leen de los chunks crudos de OpenRouter (`include.rawChunks`). Son los mismos valores que el SDK pone en `response.id`, `response.modelId` y `providerMetadata.openrouter.provider`, pero también existen para el paso que se corta a medias (un abort no produce `finish-step`, y OpenRouter puede cobrar lo generado) y nunca son los valores por defecto que el SDK rellena cuando el proveedor no los envía.

Los valores que vienen de OpenRouter no son de fiar: un id de generación de más de 128 caracteres, un modelo o proveedor de más de 200 o con caracteres de control, tokens por encima del máximo de `integer` o un coste que no cabe en la columna se descartan (quedan nulos) en vez de hacer fallar la escritura; el estado del coste sigue entonces las reglas de arriba.

## MDL-D4. Coste en créditos USD, `numeric`, y rotulado como estimación en modo instancia

`cost_usd` es `numeric(18, 12)`, el coste que informa OpenRouter (`usage.cost` del stream o `total_cost` de `/generation`) en créditos, que se usan como USD. Se lee y escribe como texto, nunca con aritmética de coma flotante. En la etapa 1 todas las llamadas usan la clave única de instancia (`key_mode = 'instance'`): ese coste es una estimación propia y no se cuadra con OpenRouter ([0013](../decisions/0013-gasto-por-cliente-v2.md)).

## MDL-D5. `data_collection: "deny"` por defecto

Toda petición lleva `provider.data_collection: "deny"` salvo que quien llama pida `allow`, y `zdr: true` solo si lo pide ([0015](../decisions/0015-openrouter-cuenta-personal-workspaces.md)). Si ningún proveedor cumple, OpenRouter devuelve un error: el stream falla con un código seguro (`http_404`), la fila queda `failed` y se registra `models.call_failed`. Los respaldos van en el ajuste tipado `models` (como mucho 3, el límite que documenta OpenRouter) y el SDK no reintenta (`maxRetries: 0`): OpenRouter ya cambia de modelo y de proveedor.

## MDL-D6. Solo ids y códigos fuera del núcleo

Eventos, trabajos y logs llevan ids, números y códigos (estado HTTP o código de error), nunca el texto de los mensajes, la respuesta del modelo ni el mensaje de error del proveedor, que puede repetir el prompt. Por eso `streamText` recibe un `onError` propio: el de `ai` hace `console.error(error)`, y ese error lleva el cuerpo de la petición (instrucciones y mensajes) y la respuesta del proveedor. La clave no sale del núcleo, y `OPENROUTER_BASE_URL` solo admite `https` (`http` solo en localhost), sin credenciales, query ni fragmento.

## MDL-D7. Topes de entrada como defensa en profundidad

`streamChat` rechaza instrucciones de más de 100 000 caracteres, más de 500 mensajes, mensajes de más de 100 000 caracteres y `maxOutputTokens` por encima de 200 000. Son techos generosos; los límites reales del turno los pone `agent` (T05). `streamChat` solo acepta el pool (`Db`), nunca una transacción: una abierta durante el streaming retendría la fila previa de MDL-D2.

## MDL-D8. Coste por conversación: solo admin, estimación en créditos USD

`usageByConversation(scope, ids)` devuelve, para hasta 100 conversaciones, las llamadas, los tokens, los modelos y el coste. Solo el admin puede leerlo: un ámbito de cliente es `ForbiddenError` y el coste no se carga nunca para un usuario de cliente. Suma todas las finalidades (`chat`, `analytics`, `embedding`) y solo los costes conocidos (`cost_state = 'known'`), con aritmética `numeric` en SQL y devuelta como texto. Es una estimación en créditos USD (MDL-D4), sin convertir de moneda: la conversión llega con `billing` en la E4. `costComplete` es falso si alguna fila está `pending` o `unavailable`, y entonces `costUsd` es una cota inferior (el panel lo rotula `≥`); `costUsd` es nulo si ninguna fila tiene coste conocido. Los ids que no encajan con el patrón de ids se descartan sin error, porque no pueden coincidir, y las conversaciones sin filas no aparecen en el resultado.

## Limitaciones conocidas

- Si el proceso muere a mitad del stream, la fila del paso 0 se queda `started` y `pending` sin id de generación, y nada la recupera todavía. Se resolverá con el cuadre diario (E4).
- Si el trabajo agota sus reintentos, el coste se queda `pending`.