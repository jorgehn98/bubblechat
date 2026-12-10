> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Subencargados y transferencias internacionales

Anexo del contrato de encargo. Lista vigente a [FECHA]. Cambios: aviso al cliente según la cláusula 5 del contrato.

## Subencargados del operador

| Subencargado | Servicio | País del tratamiento | Mecanismo de transferencia | Datos |
|---|---|---|---|---|
| Railway [RAZÓN SOCIAL: VERIFICAR] | Alojamiento de la aplicación y de la base de datos, copias de seguridad | Región UE Oeste; empresa con sede en EE. UU. | Marco de Privacidad UE-EE. UU. (Data Privacy Framework). El ADR 0014 lo recoge como válido «hasta el 17-08-2027» [VERIFICAR el estado actual]. Cláusulas contractuales tipo (CCT) como respaldo | Todos los datos del servicio |
| OpenRouter [RAZÓN SOCIAL: VERIFICAR] | Intermediario de acceso a los modelos de IA | EE. UU. | Cláusulas contractuales tipo [VERIFICAR el contrato vigente] | Mensajes del visitante y contexto que se envía al modelo (instrucciones del bot, fragmentos de la base de conocimiento, resultados de herramientas) y las búsquedas en la base de conocimiento hechas a partir de su consulta. Si se crea un espacio de trabajo por cliente, su nombre deriva del nombre del cliente |
| Proveedores de modelos elegidos por bot (tabla siguiente) | Generación de la respuesta, vectores de la base de conocimiento y, si se activa, análisis de conversaciones `[REQUIERE ETAPA 4 — CONFIRMAR EN LA VERSIÓN EN USO]` | [PAÍS] | Cláusulas contractuales tipo [VERIFICAR] | Lo mismo que OpenRouter |

El Marco de Privacidad está bajo presión (recurso *Latombe*, T-553/23, y carta del CEPD del 31-07-2026, según el ADR 0014). Por eso Railway puede apoyarse también en cláusulas contractuales tipo. [Un profesional debe confirmar el mecanismo vigente.]

## Proveedores de modelos por bot

Completar al elegir los modelos. Se copia una fila por modelo y bot.

| Bot | Modelo | Proveedor real | País | Mecanismo | ZDR |
|---|---|---|---|---|---|
| [BOT] | [MODELO] | [PROVEEDOR] | [PAÍS] | CCT | [sí/no] |

El proveedor que respondió realmente cada vez queda registrado en la aplicación.

## Medidas de privacidad frente a los modelos

- Todas las peticiones llevan `data_collection: "deny"` por defecto: solo se enrutan a proveedores que declaran no recoger datos.
- **Retención cero (ZDR)** opcional por bot (ADR 0014, punto 6). Si se activa, solo responden proveedores compatibles.
- Si algún día se cambia este valor por defecto en una instancia, hay que actualizar esta lista y avisar al CLIENTE.
- La cuenta de OpenRouter es del OPERADOR; cada cliente puede tener un espacio de trabajo y una clave propios [OPCIONAL, SI SE USA EL MODO DE CLAVE POR CLIENTE], lo que separa el consumo, no la responsabilidad de privacidad.

### Analítica de conversaciones `[REQUIERE ETAPA 4 — CONFIRMAR EN LA VERSIÓN EN USO]`

Si el administrador de la instancia configura un modelo de analítica, cada conversación inactiva se envía **una vez** a ese modelo (los últimos 30 mensajes, hasta 12.000 caracteres, sin salidas de herramientas) para obtener un resumen, la intención, el sentimiento y si quedó resuelta. Es una transferencia más a OpenRouter y al proveedor del modelo elegido, con las mismas medidas que arriba (`data_collection: "deny"` y ZDR si el bot la tiene activada). El modelo de analítica es un ajuste de la instancia y puede ser distinto del de los bots: [MODELO DE ANALÍTICA Y PROVEEDOR]. Sin modelo configurado, no se envía nada. Los resultados son datos personales y se conservan, exportan y borran con su conversación.

## Acceso MCP del OPERADOR (opcional)

El administrador de la instancia puede conectar un asistente de IA propio a un acceso MCP de solo lectura. **Siempre que se use**, el asistente y el proveedor del modelo que use son destinatarios: aun sin datos personales activados reciben datos seudonimizados (identificadores, fechas, idioma, longitud de los mensajes y etiquetas del análisis). **La marca de datos personales** del token (desactivada por defecto) solo añade categorías: texto de los visitantes (conversaciones, resúmenes del análisis y entradas de herramientas) y campos de los contactos. Usarlo es decisión del OPERADOR y supone un destinatario y una transferencia más: antes hay que añadirlos a la tabla siguiente y avisar al CLIENTE según la cláusula 5 del contrato. Lo recibido por el asistente queda fuera de los plazos de conservación y de la supresión de la aplicación. [Un profesional debe confirmar si es subencargado también sin datos personales activados.]

| Asistente (cliente MCP) | Proveedor del modelo | País | Mecanismo | Datos personales activados |
|---|---|---|---|---|
| [CLIENTE MCP / NO SE USA] | [PROVEEDOR] | [PAÍS] | [CCT / OTRO: VERIFICAR] | [sí/no] |

## Fuera de esta lista

Los destinos que el CLIENTE conecte (webhooks de contactos, n8n, servidores MCP, CRM) son **encargados o destinatarios propios del CLIENTE**. El OPERADOR no responde de ellos ni los puede borrar: lo que se envía allí sale del control de la aplicación. El CLIENTE debe tener con ellos su propio contrato del art. 28 y su propia base para la transferencia.

## Histórico de cambios

| Fecha | Cambio | Aviso enviado |
|---|---|---|
| [FECHA] | [ALTA/BAJA/SUSTITUCIÓN] | [FECHA Y MEDIO] |
