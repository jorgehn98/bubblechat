> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Textos de privacidad en capas para la web del cliente

Para el CLIENTE (responsable). Cubre el art. 13 RGPD en capas (guía de la AEPD), el aviso previo a recoger contactos y la información sobre el almacenamiento en el navegador (art. 22.2 LSSI).

## 1. Qué muestra el widget y dónde se configura

Cada apariencia del bot guarda, **por idioma (es / en)**, estos campos. Se editan en el panel, en la pestaña de la apariencia:

| Campo | Cuándo se muestra | Límite |
|---|---|---|
| `aiNotice` (aviso de IA) | Desde el primer turno, junto a la etiqueta «IA» fija de la cabecera, que no sale de la configuración | 1–400 caracteres, nunca vacío |
| `privacy` (primera capa) | Antes del primer mensaje | 1–1500 caracteres, nunca vacío |
| `contactNotice` | Cuando el asistente inicia la captura de contacto y, en todo caso, antes de guardar los datos o de enviarlos con una herramienta marcada como de datos personales | hasta 500 caracteres |
| `privacyUrl` | Enlace a la política de privacidad del CLIENTE, junto a la primera capa, al principio de la conversación | https o vacío |
| `legalUrl` | Enlace al aviso legal del CLIENTE (art. 10 LSSI), en el mismo lugar | https o vacío |

Los textos por defecto son neutros. **El CLIENTE debe revisar la primera capa y rellenar `privacyUrl` y `legalUrl` antes de publicar.** El CLIENTE puede reescribir el aviso de IA y la primera capa, pero no puede dejarlos vacíos ni quitar la etiqueta «IA».

### Textos por defecto

**Español**

- `aiNotice`: «Estás hablando con un asistente de inteligencia artificial, no con una persona.»
- `privacy`: «Tus mensajes se envían a un servicio de inteligencia artificial para generar la respuesta y se guardan para poder continuar la conversación. No compartas datos sensibles.»
- `contactNotice`: «Si nos dejas tus datos de contacto, los usaremos solo para responder a tu consulta.» (el widget añade el enlace «Política de privacidad» si hay `privacyUrl`)

**English**

- `aiNotice`: "You are talking to an artificial intelligence assistant, not to a person."
- `privacy`: "Your messages are sent to an artificial intelligence service to generate the answer, and they are stored so the conversation can continue. Please do not share sensitive data."
- `contactNotice`: "If you leave us your contact details, we will use them only to answer your request." (the widget adds the "Privacy policy" link if `privacyUrl` is set)

## 2. Primera capa recomendada (campo `privacy`)

El texto por defecto no identifica al responsable ni los derechos. Se propone ampliarlo (cabe en 1500 caracteres):

**Español.** «Responsable: [NOMBRE DEL CLIENTE]. Usamos un asistente de inteligencia artificial para atender tu consulta. Tus mensajes se envían a un servicio de IA para generar la respuesta, se guardan [12 meses] desde tu último mensaje, y los tratan proveedores tecnológicos que actúan por nuestra cuenta, algunos fuera de la UE con garantías. No compartas datos sensibles. Puedes ejercer tus derechos de acceso, supresión y los demás en [EMAIL]. Más información en nuestra política de privacidad.»

**English.** "Controller: [CLIENT NAME]. We use an artificial intelligence assistant to answer your request. Your messages are sent to an AI service to generate the answer and are kept for [12 months] after your last message; technology providers acting on our behalf process them, some outside the EU with safeguards. Please do not share sensitive data. You can exercise your rights of access, erasure and others at [EMAIL]. More information in our privacy policy."

**Si la analítica de conversaciones está activada**, añadir a la primera capa, antes de la frase de los derechos: «Un sistema de IA analiza además las conversaciones (por ejemplo, el tema, el tono del texto y si quedó resuelta) para informar a [NOMBRE DEL CLIENTE], sin decidir nada sobre ti.» / "An AI system also analyses conversations (for example the topic, the tone of the text and whether it was resolved) to inform [CLIENT NAME], without deciding anything about you." Los textos por defecto del widget **no** mencionan la analítica.

**Si la valoración de respuestas está activada**, añadir a la primera capa, antes de la frase de los derechos: «También guardamos tu valoración de las respuestas (útil o no útil) junto a la conversación.» / "We also store your rating of the answers (helpful or not helpful) with the conversation." Los textos por defecto del widget **no** mencionan la valoración.

Ajustar los plazos al valor real configurado en el bot. Los enlaces a política de privacidad y aviso legal salen de `privacyUrl` y `legalUrl`, no del texto.

## 3. Aviso antes de recoger datos de contacto (campo `contactNotice`)

**Español.** «Si nos dejas tus datos de contacto ([EMAIL, TELÉFONO…]), [NOMBRE DEL CLIENTE] los usará solo para responder a tu consulta [y para ofrecerte información comercial: ELIMINAR SI NO]. Puedes pedirnos que los borremos en [EMAIL].»

**English.** "If you leave us your contact details ([EMAIL, PHONE…]), [CLIENT NAME] will use them only to answer your request [and to send you commercial information: DELETE IF NOT]. You can ask us to delete them at [EMAIL]."

Si se usan los datos para comunicaciones comerciales, hace falta una base adecuada (consentimiento específico y separado, art. 21 LSSI). [REVISAR.]

## 4. Segunda capa: párrafos para la política de privacidad del cliente

Añadir a la política de privacidad de la web del CLIENTE, completando los corchetes:

**Asistente conversacional de IA.** [NOMBRE DEL CLIENTE], con NIF [NIF] y domicilio en [DOMICILIO], es responsable del tratamiento de los datos que se traten a través del asistente conversacional de inteligencia artificial de esta web. Contacto: [EMAIL]. [DELEGADO DE PROTECCIÓN DE DATOS, si lo hay.]

**Finalidades y base jurídica.** (a) Atender las consultas que escribas en el chat y facilitarte información sobre nuestros productos o servicios: [medidas precontractuales o interés legítimo, art. 6.1.b o 6.1.f RGPD: ELEGIR]. (b) Si nos dejas datos de contacto, gestionar tu solicitud y contactar contigo: [art. 6.1.b o 6.1.a: ELEGIR]. (c) [BORRAR SI NO HAY ANALÍTICA: Analizar las conversaciones con inteligencia artificial (resumen, intención, temas, sentimiento deducido del texto, si quedó resuelta, preguntas sin respuesta y avisos para que alguien la revise) para conocer qué se pregunta y mejorar el asistente: interés legítimo u otra base, ELEGIR Y JUSTIFICAR.] (d) [Otros usos: ELEGIR Y JUSTIFICAR].

**Decisiones automatizadas.** El asistente genera respuestas con inteligencia artificial, pero no toma decisiones que produzcan efectos jurídicos sobre ti ni te afecten de modo significativo (art. 22 RGPD). Los análisis de la conversación (por ejemplo sentimiento o tema) son informativos, pueden equivocarse y se obtienen solo del texto escrito; no son reconocimiento de emociones a partir de datos biométricos. [BORRAR la frase si no hay analítica.]

**Datos tratados.** El contenido de tus mensajes, los datos de contacto que nos dejes, [BORRAR SI NO HAY VALORACIONES: tu valoración de las respuestas (útil o no útil),] [BORRAR SI NO HAY ANALÍTICA: los análisis de la conversación,] y registros técnicos con identificadores, sin texto.

**Destinatarios y encargados.** Proveedores que actúan por nuestra cuenta: [OPERADOR] (gestión del asistente), su proveedor de alojamiento (Railway) y los proveedores de modelos de IA a través de OpenRouter, que por defecto no recogen datos [y, si procede: nuestras herramientas, CRM, etc.]. [Otros destinatarios.]

[BORRAR SI EL BOT NO TIENE SERVIDORES DE IMÁGENES: **Imágenes.** Cuando el asistente te enseña una foto, tu navegador la pide directamente al servidor que la aloja ([SERVIDOR Y TITULAR]), que recibe tu dirección IP. [SI ESTÁ FUERA DEL EEE: PAÍS Y MECANISMO DE TRANSFERENCIA.]]

**Transferencias internacionales.** Algunos proveedores están en EE. UU. [ELEGIR según la restricción de proveedores de la cuenta de OpenRouter — CON RESTRICCIÓN: Los proveedores de modelos de IA que pueden recibir tus mensajes están en [PAÍSES]. Las transferencias se apoyan en el Marco de Privacidad UE-EE. UU. o en cláusulas contractuales tipo. — SIN RESTRICCIÓN (un profesional debe validarlo): Tus mensajes pueden llegar a cualquier proveedor del modelo de IA que usamos, en cualquier país.]

**Conservación.** Las conversaciones se conservan [12 meses] desde el último mensaje y los datos de contacto [24 meses] desde su recogida, salvo que antes pidas su supresión; después se borran automáticamente. [BORRAR SI NO HAY ANALÍTICA: Los análisis se borran con su conversación (tras el borrado automático, en una limpieza diaria posterior).] Puede quedar copia de seguridad hasta 27 días más. Lo que ya se haya enviado a nuestras herramientas [CRM, automatizaciones] se conserva según sus propios plazos.

**Derechos.** Puedes ejercer los derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad escribiendo a [EMAIL]. Si no estás de acuerdo, puedes reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).

**Identificación de la IA.** El asistente se identifica como inteligencia artificial en todas las conversaciones.

## 5. Información sobre el almacenamiento en el navegador

El CLIENTE debe publicar en su política de cookies / de privacidad el texto que corresponda a cada apariencia (art. 22.2 LSSI).

### 5.1 Apariencia sin persistencia de conversación (por defecto)

> **Almacenamiento del chat.** El asistente no guarda nada en tu dispositivo hasta que abres el chat. Al abrirlo, guarda en el almacenamiento de sesión (`sessionStorage`) del navegador un identificador de la conversación, necesario para que el chat funcione y para que puedas continuar donde lo dejaste. Desaparece al cerrar la pestaña. No se usa para publicidad ni para seguirte entre webs.

**Por qué no hace falta banner de consentimiento (solo en este caso).** Es un identificador solo de sesión, estrictamente necesario para prestar el servicio que el usuario pide al abrir el chat; encaja en la exención del art. 22.2 LSSI según la guía de cookies de la AEPD (mayo de 2024). Esto solo vale mientras el chat no use nada más: **si el CLIENTE añade al chat analítica, publicidad o cualquier otro identificador, este texto y la exención dejan de valer.** (La analítica de conversaciones del propio asistente se hace en el servidor y no guarda nada más en el navegador.) [REVISAR.]

**Eventos del widget para la web.** El widget avisa a la página en la que está (abierto, cerrado, conversación iniciada, contacto guardado; `docs/widget-api.md`, «JavaScript API») sin datos de la persona, y él mismo no los envía a nadie. Si la web del CLIENTE los reenvía a analítica o publicidad (Google Analytics, píxel de Meta, Google Tag Manager), ese tratamiento es de la web, no del chat: necesita su propia base jurídica y, si usa cookies o identificadores parecidos, el consentimiento del visitante en el banner de la web. Es uno de los casos en que la exención de arriba no cubre lo que añade el CLIENTE. [REVISAR.]

### 5.2 Apariencia con persistencia de conversación (opt-in del visitante)

La persistencia se activa por apariencia y está desactivada por defecto. No es un identificador «únicamente de sesión»: no se ampara en la exención del art. 22.2 LSSI, sino en el consentimiento previo, informado, específico y reversible del visitante, que se recoge con un control desmarcado por defecto en el propio widget y debe reflejarse en la política del CLIENTE. Si la apariencia usa persistencia, el CLIENTE sustituye el texto de 5.1 por el de 5.2 y revisa con un profesional si necesita además el banner o la configuración de consentimiento de su web. [REVISAR.]

> **Recordar la conversación.** El asistente no guarda nada en tu dispositivo hasta que abres el chat. Al abrirlo, guarda en el almacenamiento de sesión (`sessionStorage`) del navegador el identificador de la conversación, necesario para que el chat funcione; esa sesión dura 24 horas desde su inicio. Además, si esta web ha activado la opción de recordar la conversación, el chat te ofrece un control desmarcado por defecto; solo si lo activas se pedirá ampliar la sesión a un máximo de 30 días desde el inicio de la conversación y se guardará en el almacenamiento local (`localStorage`) de este navegador el identificador de la conversación, su fecha de caducidad y, si eliges una, tu idioma, para que puedas continuar la conversación en otra pestaña o al volver. Si desactivas el control, se borra en el acto de `localStorage`, la conversación sigue en esta pestaña con su plazo anterior y se pide al servidor acortar la sesión al plazo normal de 24 horas desde su inicio (cuando lo confirma, se actualiza la fecha); si esas 24 horas ya han pasado, la sesión termina. Si esa petición al servidor no se completa, la sesión ampliada sigue siendo válida en el servidor hasta su caducidad original, aunque ya no esté guardada en `localStorage`. Volver a activarlo no amplía más allá de 30 días desde el inicio. No se guarda el texto de tus mensajes ni tus datos de contacto: siguen en el servidor. Si la sesión caduca, su identificador deja de valer; se borra de `localStorage` la próxima vez que se cargue el widget (o antes si el navegador lo borra), porque no hay un borrado en el instante de caducar. Al iniciar una conversación nueva o si la web desactiva la opción también se borra de `localStorage` (en este último caso, la próxima vez que el widget cargue su configuración). No se usa para publicidad ni para seguirte entre webs.

Si el bot tiene servidores de imágenes, comprobar que no ponen cookies al servir una foto (`curl -sL -D - -o /dev/null <url>` de una de ellas, sin ningún `Set-Cookie`): si las ponen, los textos de arriba dejan de valer y hay que revisar el consentimiento.
