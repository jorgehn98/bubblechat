> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Contrato de encargo del tratamiento (art. 28 RGPD) y condiciones del servicio de asistente de IA

**En [LUGAR], a [FECHA].**

## Partes

- **EL CLIENTE** (responsable del tratamiento): [NOMBRE DEL CLIENTE], NIF [NIF], domicilio [DOMICILIO], representado por [REPRESENTANTE]. Contacto de privacidad: [EMAIL].
- **EL OPERADOR** (encargado del tratamiento): [OPERADOR], NIF [NIF], domicilio [DOMICILIO], representado por [REPRESENTANTE]. Contacto: [EMAIL].

## 1. Objeto y duración

1.1. El OPERADOR presta al CLIENTE un servicio de asistente conversacional de inteligencia artificial («el bot») para la web del CLIENTE, con las funciones descritas en el documento de finalidad prevista y usos prohibidos (`finalidad-y-usos-prohibidos.md`), que forma parte de este contrato. El servicio se presta con una instancia de BubbleChat alojada en [PROVEEDOR DE ALOJAMIENTO, p. ej. Railway, región UE Oeste] y accedida desde el widget y el panel.

1.2. Este contrato dura lo que dure el servicio, desde [FECHA] hasta [FECHA / INDEFINIDO], y se aplica a todo tratamiento de datos personales que el OPERADOR haga por cuenta del CLIENTE.

## 2. Descripción del tratamiento (art. 28.3 RGPD)

| Concepto | Contenido |
|---|---|
| Naturaleza | Recogida, almacenamiento, consulta, envío a modelos de IA para generar respuestas y, si la analítica está activada, para analizar las conversaciones, envío a los destinos que se configuren a instancia del CLIENTE, recepción de las alertas de fallo de las automatizaciones del OPERADOR que dan servicio a los bots, exportación y supresión (a petición y por plazo de conservación) |
| Finalidad | Atender consultas de los visitantes de la web del CLIENTE, informar sobre su catálogo y, si el CLIENTE lo activa, recoger datos de contacto de personas interesadas. [BORRAR SI NO HAY ANALÍTICA: Dar al CLIENTE información sobre las conversaciones (cláusula 6.5), sin decidir nada sobre las personas.] |
| Interesados | Visitantes de la web del CLIENTE que usan el chat |
| Datos | Mensajes de la conversación (texto libre, que el visitante puede llenar de lo que quiera), datos de contacto que el visitante deje (por ejemplo email, teléfono, nombre), [BORRAR SI NO HAY VALORACIONES: la valoración de las respuestas (útil o no útil),] [BORRAR SI NO HAY ANALÍTICA: los análisis de las conversaciones (cláusula 6.5),] registros técnicos que solo llevan identificadores, y las alertas de las automatizaciones del OPERADOR (cláusula 6.6). Dirección IP del visitante, usada en memoria para limitar peticiones (la aplicación no la guarda con la conversación); el proveedor de alojamiento puede anotarla en sus registros de acceso [VERIFICAR PLAZO] |
| Categorías especiales | No se buscan ni se solicitan. El visitante puede escribirlas por su cuenta; el aviso de privacidad le pide que no lo haga |
| Conservación | Configurable por bot de 1 a 120 meses, con purga automática diaria (03:15 UTC). Por defecto: conversaciones, 12 meses desde el último mensaje; contactos, 24 meses desde su recogida. Los análisis se borran con su conversación (cláusula 6.5). Alertas de automatizaciones: 90 días desde su recepción, no configurable (cláusula 6.6) |

## 3. Obligaciones del OPERADOR

El OPERADOR:

a) Trata los datos solo siguiendo instrucciones documentadas del CLIENTE, incluidas las de este contrato y las que el CLIENTE configure en el panel, **también respecto de las transferencias de datos a un tercer país o a una organización internacional**, salvo que lo exija el Derecho de la Unión o de un Estado miembro aplicable al OPERADOR; en ese caso, le informa de esa exigencia legal antes del tratamiento, salvo que la ley lo prohíba por razones importantes de interés público (art. 28.3.a RGPD). Si cree que una instrucción infringe la normativa, se lo comunica.

b) **No usa los datos para fines propios** (art. 28.10 RGPD): ni para entrenar modelos, ni para estadísticas propias, ni para otro cliente.

c) Garantiza que las personas autorizadas a tratar los datos se han comprometido a la confidencialidad.

d) Aplica las medidas de seguridad de la cláusula 4.

e) Respeta las condiciones de subencargo de la cláusula 5.

f) Asiste al CLIENTE en el ejercicio de los derechos de las personas (cláusula 7) y en sus obligaciones de seguridad, notificación de brechas y, si procede, evaluación de impacto (arts. 32 a 36 RGPD).

g) Mantiene un registro de actividades de tratamiento como encargado (art. 30.2 RGPD).

h) Pone a disposición del CLIENTE la información necesaria para demostrar el cumplimiento y permite auditorías (cláusula 10).

## 4. Medidas de seguridad (art. 32 RGPD)

Esta lista describe las medidas de seguridad del producto en la versión instalada; si se instala otra, confírmalas antes de firmar. El OPERADOR no promete medidas que no estén en esta lista:

- Cifrado en tránsito con TLS en el borde público (HTTPS en el panel y en la API del widget, con HSTS en las páginas del panel) y en las llamadas salientes a proveedores de modelos, webhooks y servidores de herramientas, salvo los destinos que el OPERADOR declare como hosts internos, que pueden usar HTTP. La conexión de la aplicación con la base de datos va por la red privada del proveedor de alojamiento, sin TLS propio.
- Claves de OpenRouter por cliente y valores de las cabeceras marcadas como secretas (webhooks de contactos, herramientas y servidores MCP) cifrados en la base de datos con AES-256-GCM, con la clave de cifrado fuera de ella. Las claves de la instancia viven en variables de entorno. Las contraseñas se guardan como hash. La clave de ingesta del CLIENTE, si se crea para que sus automatizaciones actualicen documentos y catálogo, es una por cliente y se puede revocar; de ella se guardan el hash SHA-256 y los 12 primeros caracteres, para reconocerla en el panel, nunca la clave entera. Las URL de los destinos no se cifran, así que no deben llevar credenciales.
- Aislamiento por cliente: lo que ve un usuario del CLIENTE se limita a sus datos, con pruebas de autorización.
- Separación de roles entre administrador del OPERADOR y usuario del CLIENTE.
- Límites de peticiones por IP, sesión y bot; límites de llamadas a herramientas con efectos externos; y tope de gasto mensual por bot, opcional y aproximado (las respuestas en curso y los costes aún no conocidos pueden superarlo).
- Protección frente a SSRF en las llamadas salientes (webhooks y servidores MCP).
- Contenido del modelo saneado antes de mostrarse (prevención de XSS; los textos de los análisis se muestran como texto plano) y política de seguridad de contenido (CSP) en el panel.
- Registro de cambios de configuración (sin texto libre) y de eventos (solo identificadores), conservados 12 meses.
- Copias de seguridad programadas del proveedor de alojamiento: diarias (se guardan 6 días) y semanales (se guardan 27 días); las mensuales están desactivadas. Objetivos de recuperación RPO 24 h y RTO 4 h. Reglas de las copias adicionales en la cláusula 4.1.
- Purga automática diaria según los plazos de conservación.

4.1. **Copias de seguridad.** Las copias son las programadas del proveedor de alojamiento (diarias, 6 días; semanales, 27 días; mensuales desactivadas). Si el OPERADOR hace volcados adicionales de la base de datos, los guarda **cifrados**, con acceso restringido a las personas que los necesiten, y los rota en **un máximo de 27 días**. Los volcados quedan cubiertos por el mismo procedimiento de supresión (cláusulas 7 y 9). El OPERADOR no mantiene copias fuera de estas reglas. [NOTA PARA EL OPERADOR: si eliges una rotación más larga, actualiza todos los «27 días» de estas plantillas: contrato, registro de actividades, procedimiento y textos de privacidad.]

Estas medidas no cubren los sistemas propios del CLIENTE (su web, su n8n, su CRM, sus servidores de herramientas), que son responsabilidad del CLIENTE.

## 5. Subencargados y transferencias internacionales

5.1. El CLIENTE da una **autorización general** para los subencargados de la lista vigente de `subencargados-y-transferencias.md`, que se entrega como anexo.

5.2. El OPERADOR avisará al CLIENTE de cualquier alta o sustitución con [15] días de antelación, por [MEDIO]. El CLIENTE puede oponerse por escrito y de forma motivada; si no hay acuerdo, cualquiera de las partes puede resolver el servicio sin penalización. En los proveedores de modelos, la lista de proveedores y países es la que el OPERADOR fija en la restricción de proveedores de su cuenta de OpenRouter, y es la que declara; permitir uno nuevo es un alta. Si no la restringe, la lista debe decir que puede ser cualquier proveedor del modelo, en cualquier país [Un profesional debe confirmar esa transferencia.]

5.3. El OPERADOR impone a cada subencargado obligaciones equivalentes a estas y responde ante el CLIENTE de su cumplimiento (art. 28.4 RGPD). Las transferencias fuera del EEE se apoyan en el mecanismo indicado en esa lista.

5.4. Los destinos propios del CLIENTE (webhooks, su n8n o sus servidores MCP) no son subencargados del OPERADOR. El OPERADOR los configura en el panel solo por instrucción del CLIENTE, que decide qué datos se envían y responde de ese destino.

## 6. Modelos de IA: términos de uso y reventa

6.1. Las respuestas del bot las genera un modelo de terceros a través de OpenRouter, con una cuenta de OpenRouter del OPERADOR y, [SI SE USA EL MODO DE CLAVE POR CLIENTE, OPCIONAL: un espacio de trabajo y una clave propios del CLIENTE dentro de ella]; si no, con una clave de la instancia y reparto del gasto con los registros propios del OPERADOR. El CLIENTE **acepta los términos de OpenRouter y los de los proveedores de modelos** que se usen (en su versión vigente) en lo que le sea aplicable como usuario final del servicio, y el OPERADOR le informa de los modelos elegidos.

6.2. Por defecto solo se usan proveedores que declaran no recoger datos (`data_collection: "deny"` en cada petición). **Eso no equivale a que no se conserve nada:** según OpenRouter, siguen siendo elegibles los endpoints con «Safety Retention», en los que **OpenRouter o el proveedor** pueden conservar peticiones y respuestas, estén marcadas o no, solo para detectar, investigar y prevenir abusos. El CLIENTE puede pedir por bot la opción de retención cero (ZDR), que puede reducir los modelos disponibles: con ella la aplicación pide a OpenRouter solo endpoints con ZDR, pero los de «Safety Retention» siguen entrando salvo que la cuenta de OpenRouter esté configurada en «ZDR only» (Settings › Privacy); las cuentas de autoservicio los permiten por defecto. En la cuenta del OPERADOR lo decide el OPERADOR [ELEGIR: LA CUENTA ESTÁ EN «ZDR only» / NO LO ESTÁ]. Con una clave pegada de la cuenta de OpenRouter del CLIENTE, «ZDR only» y los proveedores permitidos los decide esa cuenta, no el OPERADOR. Hay además una excepción que ni la ZDR ni «ZDR only» quitan: OpenRouter anunció que desde el 27-10-2026 analiza todas las peticiones, también las ZDR, en busca de material de abuso sexual infantil, y que puede conservar lo marcado para revisión humana, denuncia y conservación exigida por la ley, sin que eso permita una conservación general ni entrenar modelos. El OPERADOR registra qué proveedor respondió cada vez.

6.3. **Está prohibido revender el acceso a la API de modelos.** El CLIENTE usa el widget y el panel; no recibe claves de modelos ni acceso a los endpoints, y no puede ofrecer el servicio como acceso genérico a un modelo. Algunos proveedores de modelos restringen además la reventa de sus servicios; el OPERADOR elige los modelos sabiéndolo.

6.4. Cualquier importe de consumo que el OPERADOR comunique al CLIENTE es una **estimación, no una factura**, e indica si incluye impuestos. Los usuarios del CLIENTE ven en el inicio del panel un total del mes en curso hasta hoy, una previsión a fin de mes y los totales de meses anteriores, **sin desglose**, con la mención «Impuestos no incluidos» (por defecto) o «Impuestos incluidos». Esa mención es un ajuste de la instancia que elige el OPERADOR: la aplicación no calcula impuestos. Una cifra puede faltar («Sin dato») mientras no haya datos suficientes, y la de un mes anterior puede cambiar si es provisional o si el OPERADOR lo recalcula. El precio del servicio es el pactado en [ANEXO ECONÓMICO / PRESUPUESTO].

6.5. **Analítica de conversaciones** [BORRAR LA CLÁUSULA SI LA ANALÍTICA ESTÁ APAGADA]. Con la analítica activada, un modelo de IA lee las conversaciones que llevan un tiempo sin mensajes (de 10 a 240 minutos; 30 por defecto) y obtiene un resumen en español e inglés, la intención (de una lista cerrada), temas, el sentimiento deducido del texto, si la consulta quedó resuelta, las preguntas sin respuesta y, si procede, una marca para que alguien la revise. Se le envían los mensajes más recientes que caben en 100.000 caracteres, sin límite en el número de mensajes (en la mayoría de los casos, la conversación entera), sin las salidas de las herramientas [BORRAR SI NO HAY VALORACIONES: y con la valoración que el visitante haya dado a cada respuesta]; cada conversación se analiza como máximo 3 veces (si continúa después de analizada, o si el análisis falla). Las peticiones llevan `data_collection: "deny"` y, si el bot tiene la opción de retención cero, piden solo endpoints con ZDR, con la salvedad de la cláusula 6.2. El resultado es informativo, puede contener errores y no cambia nada ni decide nada sobre nadie. Se pide al modelo que no copie datos personales en el resultado, pero **no se garantiza**. Lo ven los usuarios del CLIENTE y el administrador del OPERADOR. Si el OPERADOR usa el acceso MCP con un token que incluya datos personales, ese acceso devuelve también el resumen, los temas y las preguntas sin respuesta, que llegan al proveedor de su asistente de IA y al del modelo que use. Los análisis se borran al borrar su conversación o a la persona; tras la purga por conservación, en un barrido diario posterior. La excepción es lo que un usuario copie a mano: una pregunta sin respuesta añadida a la base de conocimiento queda allí, con la respuesta que se escriba, hasta que se borre ese documento; antes de guardarla hay que quitar cualquier dato personal. La analítica es un ajuste de **toda la instancia** del OPERADOR (no se activa por cliente ni por bot) y al activarla se analizan también las conversaciones de los 7 días anteriores. El OPERADOR no la activa sin la instrucción del CLIENTE. La transcripción la recibe alguno de los proveedores permitidos en la restricción de la cláusula 5.2 o, sin restricción, cualquiera que sirva el modelo, en cualquier país. Activar la analítica, o permitir un proveedor nuevo, es un alta o sustitución de subencargado (cláusula 5.2).

6.6. **Alertas de las automatizaciones del OPERADOR.** Las herramientas de un bot pueden correr en la plataforma de automatización del OPERADOR (por ejemplo, n8n). Cuando uno de esos flujos falla, puede enviar a la aplicación una alerta con una clave propia del CLIENTE: origen, título, un mensaje corto y el enlace a la ejecución. Es texto libre que puede contener datos personales (por ejemplo, la dirección de un correo que rebotó). El OPERADOR configura sus flujos para enviar solo el nombre del flujo y del nodo, un mensaje corto y el enlace, nunca los datos de entrada de la ejecución. Las alertas solo las ve el administrador del OPERADOR (no los usuarios del CLIENTE), se conservan **90 días** desde su recepción y se borran con la purga diaria; el administrador puede borrarlas antes. No entran en la búsqueda, exportación ni supresión de una persona, porque su texto no permite encontrarla con fiabilidad; ante una petición de derechos, el OPERADOR revisa las alertas de las fechas relevantes y borra a mano las que la nombren (`procedimiento-derechos-y-brechas.md`). El registro de eventos guarda de cada alerta solo identificadores.

## 7. Derechos de las personas

7.1. El CLIENTE responde a las personas; el OPERADOR le asiste. Si una persona se dirige al OPERADOR, este se lo traslada al CLIENTE en [3] días hábiles sin responder por su cuenta.

7.2. El OPERADOR localiza, exporta y borra los datos de una persona según el procedimiento de `procedimiento-derechos-y-brechas.md`, en [5] días hábiles desde la petición del CLIENTE, para que este cumpla el plazo de un mes del art. 12.3 RGPD.

7.3. El OPERADOR informa de lo que **queda fuera de su control o del borrado automático**: datos ya enviados a destinos del CLIENTE, datos que recibieron los proveedores de modelos, textos copiados a mano a la base de conocimiento (cláusula 6.5), y copias de seguridad hasta que caduquen (hasta 27 días, incluidos los volcados del OPERADOR, cláusula 4.1).

## 8. Violaciones de seguridad

El OPERADOR notifica al CLIENTE **sin dilación indebida** y, como objetivo interno, en [48 HORAS] desde que tenga constancia, con la información disponible (art. 33.2 y 33.3 RGPD) y la completa por fases. El CLIENTE decide si notifica a la AEPD (72 horas desde que él tenga constancia, art. 33) y a los interesados (art. 34). Procedimiento en `procedimiento-derechos-y-brechas.md`.

## 9. Fin del servicio

A elección del CLIENTE, el OPERADOR le devuelve los datos y/o los borra. La aplicación exporta los contactos en CSV (por tramos si son muchos) y, en JSON, las conversaciones (con sus análisis) y los contactos que se seleccionen en la página de privacidad (hasta 200 de cada tipo por vez). **No tiene una exportación ni un borrado completos de un cliente en un solo paso**: el OPERADOR los realiza directamente sobre la base de datos [DESCRIBIR EL MÉTODO] en [30] días y lo confirma por escrito, y borra las copias existentes salvo obligación legal de conservarlas. Archivar el cliente desactiva el servicio, pero no borra sus datos. Las copias de seguridad programadas caducan en un máximo de 27 días y los volcados del OPERADOR rotan en el mismo máximo (cláusula 4.1); durante ese tiempo no se usan salvo restauración tras un incidente.

## 10. Auditorías

El OPERADOR atenderá las solicitudes razonables de información y permitirá auditorías del CLIENTE o de un auditor designado, con [30] días de preaviso, en horario laborable y sin acceso a datos de otros clientes. Los costes de la auditoría corren a cargo de [CLIENTE / reparto].

## 11. Reglamento de IA (UE) 2024/1689: reparto de papeles

11.1. **Reparto propuesto.** El OPERADOR actúa como **proveedor** (art. 3.3) del sistema de IA en la forma en que lo pone a disposición del CLIENTE, y el CLIENTE como **responsable del despliegue** (art. 3.4) en su web. [REVISAR: el reparto concreto debe confirmarlo un profesional.]

11.2. **Identificación como IA (art. 50.1).** El widget informa desde el primer turno de que el visitante habla con una IA y mantiene una etiqueta visible. Ninguna configuración puede quitarla. El CLIENTE no la ocultará, no hará que el bot se presente como humano y no ocultará el aviso de IA por otros medios (diseño de la web, CSS propio…).

11.3. **Marca blanca.** Si el CLIENTE oculta o sustituye la marca del OPERADOR, puede pasar a ser considerado proveedor a efectos del Reglamento, con las obligaciones que eso implica. [ELEGIR: el CLIENTE no lo hará / lo hará y asume esas obligaciones por escrito].

11.4. **Uso conforme a la finalidad.** El CLIENTE usa el bot solo para la finalidad prevista y no para los usos prohibidos de `finalidad-y-usos-prohibidos.md`, que incluyen las prácticas del art. 5 y los usos de alto riesgo del anexo III. Si lo hiciera, el OPERADOR puede suspender el servicio y el CLIENTE asume las consecuencias.

11.5. **Alfabetización en IA (art. 4).** Cada parte forma a su personal con `alfabetizacion-ia.md` o equivalente.

11.6. **Marcado legible por máquina del texto (art. 50.2).** La versión actual no lo incluye. [Revisar cuando haya criterio de la Comisión.]

## 12. Responsabilidad y otras condiciones

[RESPONSABILIDAD: límites e indemnizaciones.] [PRECIO.] [CONFIDENCIALIDAD.] [LEY APLICABLE Y JURISDICCIÓN.] El CLIENTE responde de la licitud del contenido que carga en la base de conocimiento del bot y de la información legal de su web (política de privacidad y aviso legal, art. 10 LSSI).

## Firmas

EL CLIENTE: [NOMBRE, CARGO, FECHA]   EL OPERADOR: [NOMBRE, CARGO, FECHA]

## Anexos

- A. Lista de subencargados vigente (`subencargados-y-transferencias.md`).
- B. Finalidad prevista y usos prohibidos (`finalidad-y-usos-prohibidos.md`).
- C. Procedimiento de derechos y brechas (`procedimiento-derechos-y-brechas.md`).
- D. Económico: [CUOTA, IMPUESTOS, FORMA DE PAGO].
