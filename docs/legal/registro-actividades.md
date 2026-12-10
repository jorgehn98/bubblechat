> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Registro de actividades de tratamiento del encargado (art. 30.2 RGPD)

Lo lleva el OPERADOR por escrito. Los datos de cada CLIENTE van en una ficha propia (parte B); la parte A es común. El art. 30.5 exime a empresas de menos de 250 empleados salvo tratamientos no ocasionales, y este servicio lo es. [Un profesional debe confirmar si hay obligación.] Revisar al menos [cada 12 meses] y con cada cambio.

## A. Datos del encargado

- **Operador:** [OPERADOR], NIF [NIF], domicilio [DOMICILIO], contacto [EMAIL]. Delegado de protección de datos: [DPD / NO NOMBRADO].
- **Subencargados y transferencias:** véase `subencargados-y-transferencias.md`.
- **Medidas de seguridad generales (art. 32):** TLS en el borde público (HTTPS, HSTS en el panel) y en llamadas salientes salvo hosts internos declarados, con la base de datos por la red privada del proveedor; claves de cliente y cabeceras secretas cifradas (AES-256-GCM, clave fuera de la base de datos) y contraseñas como hash; aislamiento de datos por cliente; roles separados admin / usuario del cliente; límites de peticiones y de llamadas a herramientas y tope de gasto mensual por bot opcional; protección SSRF en llamadas salientes; saneado del contenido del modelo y CSP en el panel; registro de cambios de configuración; copias programadas del proveedor, diarias (6 días) y semanales (27 días, mensuales desactivadas), y volcados adicionales del operador cifrados y rotados en un máximo de 27 días, con RPO 24 h y RTO 4 h.

## B. Ficha por cliente (copiar una por cada responsable)

| Campo | Contenido |
|---|---|
| Responsable | [NOMBRE DEL CLIENTE], NIF [NIF], contacto de privacidad [EMAIL] |
| Fecha de alta del contrato | [FECHA] |
| Categorías de tratamiento por su cuenta | Alojamiento y proceso de conversaciones del asistente de IA; envío a modelos de IA; captura y envío de contactos (leads) si está activada; analítica informativa de las conversaciones si está activada; exportación y supresión a petición; purga automática; **opcional:** consulta por el OPERADOR desde un asistente de IA propio (acceso MCP de solo lectura) [ELEGIR: NO SE USA / SE USA, CON AUTORIZACIÓN DEL RESPONSABLE] |
| Categorías de interesados | Visitantes de la web del responsable |
| Categorías de datos | Conversaciones (mensajes, texto libre); al proveedor del modelo le llega además el identificador aleatorio (UUID) de la conversación como `session_id`, para el enrutado y la caché, sin ninguna identidad del visitante. Análisis de conversaciones, si la analítica está activada (resumen en español e inglés, intención de una lista cerrada, temas, sentimiento, si quedó resuelta, preguntas sin respuesta y marca; los obtiene un modelo de IA del texto de la conversación). Contactos (email, teléfono, nombre y los campos que el responsable defina). Registros técnicos con identificadores, sin texto: eventos, registro de cambios, llamadas a modelos (modelo, proveedor, tokens, coste) |
| Destinatarios | Subencargados de la lista vigente; destinos del cliente (webhooks, herramientas MCP), por su decisión; si el OPERADOR usa el acceso MCP, el proveedor de su asistente de IA y el del modelo que use: reciben datos seudonimizados (identificadores, fechas, idioma, longitud de los mensajes y etiquetas del análisis) y, solo con datos personales activados en el token, además el texto de los visitantes, los campos de los contactos y, de cada análisis, el resumen, los temas y las preguntas sin respuesta [Un profesional debe confirmar esta calificación.] |
| Transferencias fuera del EEE | EE. UU. (Railway y OpenRouter) y, para los proveedores de modelos, los países de los que el OPERADOR permite en la restricción de proveedores de su cuenta de OpenRouter [PAÍSES], con el Marco de Privacidad o cláusulas contractuales tipo según `subencargados-y-transferencias.md`. [SI NO LA RESTRINGE: cualquier proveedor del modelo, en cualquier país; un profesional debe confirmar la transferencia] |
| Plazos de conservación | Conversaciones: [12] meses, y con ellas sus análisis (al borrar una conversación o a una persona se borran sus análisis; tras la purga de las 03:15 UTC los borra el barrido diario de las 03:30 UTC, y si este falla o no termina, uno posterior). Una pregunta sin respuesta que alguien copie a la base de conocimiento queda allí hasta que se borre el documento. Contactos: [24] meses (configurables por bot), con purga automática. Eventos y registro de cambios: 12 meses, solo identificadores, con purga diaria automática. Registros de uso y coste de las llamadas a modelos: sin plazo de borrado definido (retención indefinida según el ADR 0004), con solo identificadores, tokens y coste, sin texto de conversación; al borrar una persona o una conversación se desvincula su identificador de estos registros (la purga por retención no lo hace: el identificador ya no apunta a nada) |
| Modelos | [data_collection deny por defecto / ZDR sí/no por bot / cuenta de OpenRouter en «ZDR only» sí/no: sin ella, OpenRouter o el proveedor pueden conservar el texto para prevenir abusos («Safety Retention») aunque el bot tenga ZDR; con ella, queda la excepción de material de abuso sexual infantil de la cláusula 6.2 del contrato] |
| Observaciones | Las copias de seguridad programadas y los volcados del operador conservan datos borrados hasta 27 días |

## C. Historial

| Fecha | Cambio | Quién |
|---|---|---|
| [FECHA] | [ALTA / CAMBIO DE SUBENCARGADO / BAJA] | [NOMBRE] |
