---
status: accepted
date: 2026-12-11
decision-makers: dueño (admin)
revisit-if: el panel y la API del widget dejan de compartir origen, la cookie de sesión deja de ser SameSite=Lax, algún navegador objetivo deja de enviar `Sec-Fetch-Site`, o una prueba hace falta sin gasto real
---
# 0019. «Probar»: el widget real dentro del panel, con conversaciones marcadas como prueba

## Contexto
Para probar un bot había que incrustar el widget en una web de un dominio permitido. El editor de apariencia solo tiene una imagen estática (`WidgetPreview`), que no es el widget de Preact ni habla con el bot. El dueño pidió (2026-12-11) una vista «Probar» por apariencia que monte el widget real, con la misma autorización que ver esa apariencia en el panel, y que lo que se pruebe ahí no ensucie las cifras del cliente sin dejar de ser gasto real.

El riesgo está en el origen. La API del widget autoriza por `Origin` contra los dominios de la apariencia (APP-D3), y el panel sirve también `/widget.js` y `/api/widget/*`. Si el origen del panel pasara a ser un origen permitido, cualquiera que supiera un id de apariencia podría abrir sesiones desde él, y un token abierto en el panel serviría en otras webs o al revés.

## Decisión
- **Vista.** `/bots/<bot>/appearances/<apariencia>/try`, enlazada con «Probar» desde el editor de apariencia. La ven el admin y los usuarios del cliente dueño, con la misma comprobación que el editor (`getBot` y `getAppearance` con su ámbito; lo ajeno es 404). Carga `/widget.js` con el atributo `data-appearance`, como cualquier web; usa lo último guardado de la apariencia y el idioma del panel.
- **El origen del panel nunca es un origen de sitio.** Las rutas del widget distinguen el origen del panel (el de `BUBBLECHAT_PUBLIC_URL`) antes de mirar los dominios: para él no se llama a `authorizeOrigin`, aunque una apariencia liste `localhost` en desarrollo. Una petición desde el panel solo se atiende si lleva una sesión de panel válida (`access.getScope`, la cookie de Better Auth) cuyo usuario puede ver la apariencia (`appearances.getAppearance` con su ámbito). Si no, la respuesta es el mismo `403 origin_denied` que recibe un origen ajeno, y una apariencia de otro cliente responde igual que una inexistente: no hay enumeración.
- **Cómo se reconoce el origen del panel.** El `Origin` de la petición, exacto. Un navegador no envía `Origin` en un GET del mismo origen, así que sin `Origin` cuenta como del panel solo si `Sec-Fetch-Site: same-origin`, una cabecera que pone el navegador y que ninguna página puede cambiar. El `Origin` del panel en una petición que el navegador no marca como del mismo origen se rechaza como si no lo tuviera.
- **CSRF.** Una web ajena no puede hacer una petición que llegue al camino del panel: el navegador pone su propio `Origin` y `Sec-Fetch-Site: cross-site`, y la cookie de sesión es `SameSite=Lax`, así que en un `fetch` o un POST de otro sitio ni siquiera viaja. Una web de otro subdominio (`same-site`) sí llevaría la cookie, y por eso se exige el origen exacto y no el sitio.
- **El widget envía cookies solo a su propio origen.** Sus peticiones pasan de `credentials: "omit"` a `"same-origin"`: desde cualquier web el resultado es el mismo (sin cookies, porque la API es de otro origen) y solo en el panel, que es el mismo origen que la API, viaja la sesión. Ninguna respuesta lleva `Access-Control-Allow-Credentials`.
- **Sesiones de prueba.** La sesión que abre el panel se guarda con `cnv_conversations.test = true` (CNV-D18). Su token solo sirve desde el panel y con un usuario que siga pudiendo ver la apariencia (`agent.bindSession`, AGT-D17); un token de visitante no sirve en el panel, ni siquiera al admin, y un token de prueba no sirve en la web del cliente aunque su dominio esté autorizado. El resto de la atadura del token (apariencia, bot y cliente, CNV-D2) no cambia.
- **Límites.** Los mismos que un visitante, en el mismo orden: lecturas, sesiones y turnos por IP, /48 y sesión. La lectura de la sesión de panel va después de la lectura barata por IP.
- **Estado.** Real: un bot en pausa, un cliente archivado o un bot en su tope muestran su mensaje también en «Probar» (`publication.publicStatus`, sin excepción para pruebas).
- **Gasto.** Cada respuesta es una llamada real con la clave de OpenRouter del cliente: cuenta en el gasto del cliente, en el tope del bot y en los tokens de sus cifras, como cualquier otra (`mdl_calls` no sabe de pruebas).
- **Qué no cuenta.** Las conversaciones de prueba salen en Conversaciones con la etiqueta «Prueba» / «Test», pero no cuentan en `countConversations` ni en `countMessages` (resúmenes, inicio, listas, métricas) y nunca se analizan (`idleForAnalysis`), así que no aparecen en la analítica ni en las preguntas sin respuesta.
- **Contactos.** Un contacto dejado en una conversación de prueba se guarda y se entrega al webhook como uno real (es como el cliente prueba su webhook), con `led_leads.test = true` (LED-D22): la etiqueta «Prueba» en Contactos y en su ficha, la columna «Prueba» / «Test» de la exportación CSV, y fuera de `countLeads`. El cuerpo del webhook es el de un visitante con una sola clave más en la raíz, `"test": true`, la misma que ya lleva la prueba de envío; el de un contacto real no cambia en nada. Así el receptor puede apartar las pruebas sin adivinarlo (decisión del dueño del 2026-12-11, que corrige la primera versión, en la que el cuerpo no cambiaba).
- **CSP del panel.** No se relaja. El script del widget lleva el nonce del documento, leído de un script que Next.js marcó al cargar la página (tras una navegación en el cliente, el nonce del render ya no es el del documento), y el widget pasa el nonce de su `<script>` al `<style>` de su Shadow DOM, que la política del panel bloquearía sin él. Fuera del panel el script no lleva nonce y el estilo tampoco.
- **Ciclo de vida.** El panel es una aplicación de una sola página: al salir de «Probar» se quitan el script y el widget, y un script que aún se estuviera descargando pierde su `data-appearance` y no monta nada.

## Alternativas descartadas
- **Permitir el origen del panel en todas las apariencias.** Convertía el panel en un sitio más desde el que cualquiera abre sesiones de cualquier apariencia conocida, con gasto del cliente.
- **Un ticket firmado en la página que el widget enviara al abrir la sesión.** Más código en el widget y otra pieza de criptografía, para lo que la cookie de sesión, `SameSite` y `Origin` ya resuelven.
- **Un `iframe` con la página del widget.** Aislaba el ciclo de vida, pero obligaba a abrir `frame-ancestors` del panel y a una página fuera de su marco.
- **No guardar las conversaciones de prueba.** El dueño las quiere ver, y el gasto es real.

## Consecuencias
- Una apariencia que liste el dominio de la propia instancia ya no funciona como sitio desde ese origen: allí es siempre «Probar».
- El widget necesita navegadores que envíen `Sec-Fetch-Site` para los GET del panel (Chrome/Edge 80+, Firefox 90+, Safari 16.4+), dentro de lo que el panel ya exige (DESIGN.md §4).
- La misma pestaña guarda el token por apariencia en `sessionStorage`; otro usuario del mismo cliente en esa pestaña podría continuar la conversación de prueba, que de todos modos ve en Conversaciones.
- Los tokens gastados en «Probar» salen en las cifras de tokens del mes, aunque sus conversaciones no.