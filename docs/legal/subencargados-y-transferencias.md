> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Subencargados y transferencias internacionales

Anexo del contrato de encargo. Lista vigente a [FECHA]. Cambios: aviso al cliente según la cláusula 5 del contrato.

## Subencargados del operador

| Subencargado | Servicio | País del tratamiento | Mecanismo de transferencia | Datos |
|---|---|---|---|---|
| Railway [RAZÓN SOCIAL: VERIFICAR] | Alojamiento de la aplicación y de la base de datos, copias de seguridad | Región UE Oeste; empresa con sede en EE. UU. | Marco de Privacidad UE-EE. UU. (Data Privacy Framework). El ADR 0014 lo recoge como válido «hasta el 17-08-2027» [VERIFICAR el estado actual]. Cláusulas contractuales tipo (CCT) como respaldo | Todos los datos del servicio |
| OpenRouter [RAZÓN SOCIAL: VERIFICAR] | Intermediario de acceso a los modelos de IA | EE. UU. | Cláusulas contractuales tipo [VERIFICAR el contrato vigente] | Mensajes del visitante y contexto que se envía al modelo (instrucciones del bot, fragmentos de la base de conocimiento, resultados de herramientas) y las búsquedas en la base de conocimiento hechas a partir de su consulta; si la analítica está activada, además la transcripción que se analiza. Con cada petición de chat (y con la de su análisis, si la hay) va también el identificador aleatorio (UUID) de la conversación, como `session_id`, para el enrutado y la caché de OpenRouter; no deriva de ningún dato del visitante ni lleva su identidad. Si se crea un espacio de trabajo por cliente, su nombre deriva del nombre del cliente |
| Proveedores de modelos elegidos por bot (tabla siguiente) | Generación de la respuesta, vectores de la base de conocimiento y, si se activa, análisis de conversaciones | [PAÍS] | Cláusulas contractuales tipo [VERIFICAR] | Lo mismo que OpenRouter |

El Marco de Privacidad está bajo presión (recurso *Latombe*, T-553/23, y carta del CEPD del 31-07-2026, según el ADR 0014). Por eso Railway puede apoyarse también en cláusulas contractuales tipo. [Un profesional debe confirmar el mecanismo vigente.]

## Proveedores de modelos por bot

Completar al elegir los modelos. Se copia una fila por modelo y bot.

**La lista de proveedores y países la fija el OPERADOR**, restringiéndola para toda su cuenta de OpenRouter en Settings › Privacy (`https://openrouter.ai/settings/privacy`, «Account-Wide Allowed Providers» y «Account-Wide Ignored Providers»): la aplicación no elige ni limita proveedores. Los permitidos ahí son los que se declaran en la tabla. **Si no la restringe**, el texto puede llegar a cualquier proveedor que sirva el modelo, en cualquier país, y así debe declararlo [Un profesional debe confirmar la transferencia.] Una clave pegada de la cuenta de OpenRouter de un cliente sigue los ajustes de esa cuenta.

| Bot | Modelo | Proveedores permitidos | Países | Mecanismo | ZDR |
|---|---|---|---|---|---|
| [BOT] | [MODELO] | [PROVEEDORES / CUALQUIERA DEL MODELO] | [PAÍSES / CUALQUIERA] | CCT | [sí/no] |
| Analítica (todos los bots) [BORRAR SI ESTÁ APAGADA] | [MODELO DE ANALÍTICA] | [PROVEEDORES / CUALQUIERA DEL MODELO] | [PAÍSES / CUALQUIERA] | CCT | La de cada bot |

El proveedor que respondió realmente cada vez queda registrado en la aplicación.

## Medidas de privacidad frente a los modelos

- Todas las peticiones llevan `data_collection: "deny"` por defecto: solo se enrutan a proveedores que declaran no recoger datos.
- **Retención cero (ZDR)** opcional por bot (ADR 0014, punto 6). Si se activa, la aplicación pide a OpenRouter solo endpoints con ZDR.
- **«Safety Retention».** Según OpenRouter, en esos endpoints **OpenRouter o el proveedor** pueden conservar peticiones y respuestas, estén marcadas o no, solo para detectar, investigar y prevenir abusos. Son elegibles sin ZDR (`data_collection: "deny"` no equivale a no conservar) y también con ZDR, salvo que la cuenta esté configurada en «ZDR only» (Settings › Privacy); las cuentas de autoservicio los permiten por defecto. Lo decide el OPERADOR en su cuenta; con una clave pegada de la cuenta de un cliente, «ZDR only» y los proveedores permitidos los decide esa cuenta.
- **Excepción que «ZDR only» no quita.** OpenRouter anunció que desde el 27-10-2026 analiza todas las peticiones, también las ZDR, en busca de material de abuso sexual infantil, y que puede conservar lo marcado para revisión humana, denuncia y conservación exigida por la ley, sin conservación general ni entrenamiento.
- Si algún día se cambia este valor por defecto en una instancia, hay que actualizar esta lista y avisar al CLIENTE.
- La cuenta de OpenRouter es del OPERADOR; cada cliente puede tener un espacio de trabajo y una clave propios [OPCIONAL, SI SE USA EL MODO DE CLAVE POR CLIENTE], lo que separa el consumo, no la responsabilidad de privacidad.

### Analítica de conversaciones

Está **apagada** hasta que el administrador de la instancia configura un modelo de analítica; sin él no se envía nada. Con él, las conversaciones con alguna respuesta del bot que llevan un tiempo sin mensajes (30 minutos por defecto) se envían a ese modelo (los mensajes más recientes que caben en 100.000 caracteres, sin límite en el número de mensajes, sin salidas de herramientas y, si el bot tiene activada la valoración de respuestas, con la valoración de cada una) para obtener un resumen, la intención, los temas, el sentimiento, si quedó resuelta, las preguntas sin respuesta y una marca para revisar. Una misma conversación se envía como máximo **3 veces**: si continúa después de analizada o si el análisis falla. Es una transferencia más a OpenRouter y al proveedor del modelo elegido, con las mismas medidas que arriba (`data_collection: "deny"` y ZDR si el bot la tiene activada). El modelo es un ajuste de toda la instancia (no se elige por cliente ni por bot) y puede ser distinto del de los bots; al activarlo se analizan también las conversaciones de los 7 días anteriores. Los resultados son datos personales: se exportan y borran con su conversación.

## Servicios consultados que no reciben datos de visitantes

No figuran como subencargados de este tratamiento. [Un profesional debe confirmarlo.]

- **API de uso de Railway** (solo si el OPERADOR conecta Railway para calcular el coste de infraestructura): la aplicación consulta, con un token del OPERADOR, los proyectos, los servicios y el consumo de su espacio de trabajo. No envía conversaciones, contactos ni datos de visitantes. Railway ya figura arriba como proveedor de alojamiento.
- **Banco Central Europeo:** la aplicación solo descarga los tipos de cambio de referencia publicados. La petición lleva un intervalo de fechas y el nombre y la versión del programa; ningún dato personal.

## Acceso MCP del OPERADOR (opcional)

El administrador de la instancia puede conectar un asistente de IA propio a un acceso MCP de solo lectura. **Siempre que se use**, el asistente y el proveedor del modelo que use son destinatarios: aun sin datos personales activados reciben datos seudonimizados (identificadores, fechas, idioma, longitud de los mensajes y etiquetas del análisis). **La marca de datos personales** del token (desactivada por defecto) solo añade categorías: texto de los visitantes (conversaciones, resumen, temas y preguntas sin respuesta del análisis, y entradas de herramientas) y campos de los contactos. Usarlo es decisión del OPERADOR y supone un destinatario y una transferencia más: antes hay que añadirlos a la tabla siguiente y avisar al CLIENTE según la cláusula 5 del contrato. Lo recibido por el asistente queda fuera de los plazos de conservación y de la supresión de la aplicación. [Un profesional debe confirmar si es subencargado también sin datos personales activados.]

| Asistente (cliente MCP) | Proveedor del modelo | País | Mecanismo | Datos personales activados |
|---|---|---|---|---|
| [CLIENTE MCP / NO SE USA] | [PROVEEDOR] | [PAÍS] | [CCT / OTRO: VERIFICAR] | [sí/no] |

## Fuera de esta lista

Los destinos que el CLIENTE conecte (webhooks de contactos, n8n, servidores MCP, CRM) son **encargados o destinatarios propios del CLIENTE**. El OPERADOR no responde de ellos ni los puede borrar: lo que se envía allí sale del control de la aplicación. El CLIENTE debe tener con ellos su propio contrato del art. 28 y su propia base para la transferencia.

Lo mismo vale para los **servidores de imágenes** de un bot: el OPERADOR los anota en el panel por indicación del CLIENTE, y es el navegador del visitante quien les pide las fotos, así que reciben su dirección IP sin pasar por la aplicación.

## Histórico de cambios

| Fecha | Cambio | Aviso enviado |
|---|---|---|
| [FECHA] | [ALTA/BAJA/SUSTITUCIÓN] | [FECHA Y MEDIO] |
