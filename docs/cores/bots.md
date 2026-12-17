# Núcleo `bots`: registro de decisiones

Nivel 2, prefijo `bot_`. Importa `clients` (`clientStatus`) y `models` (`isModelSlug`, `providerSlugField`). Canales: `createBot`, `updateAgentConfig`, `setAdminStatus`, `setBotLanguages` (admin), `listBots` y `getBot` (admin y cliente), `getAgentSettings` (solo admin), `ownerOf` (núcleos superiores, como `appearances`), `renderSystemPrompt` y `agentConfig` (`agent`), `botStatus` (`publication`), `botLanguages` (solo `appearances` y `leads`, BOT-D14) y `botImageHosts` (solo `appearances`, BOT-D15).

## BOT-D1. `mdl_calls` no gana clave foránea hacia `bot_bots`

`models` es de nivel 1 y `bots` de nivel 2: una FK haría que el núcleo inferior dependiera de la tabla de uno superior. Además las filas de coste deben sobrevivir a cualquier cosa que haya por encima de ellas, como ya se decidió en MDL-D1. `mdl_calls.bot_id` sigue siendo texto sin FK; la atribución la pasa quien llama a `streamChat`.

## BOT-D2. El agente solo se carga para el admin

`Bot` (la lectura de listas y detalle) es `{ id, clientId, name, status, createdAt }` (`getBot` añade los idiomas del visitante, BOT-D14) y nunca lleva el prompt, el modelo, los respaldos ni ZDR. Esos cuatro campos (y los ajustes opcionales de BOT-D12) salen solo de `getAgentSettings`, que hace `assertAdmin` antes de consultar: la capa de datos no los carga para un usuario de cliente, por mucho que la pantalla los oculte. `getBot` y `listBots` filtran por cliente en la consulta; un id ajeno, desconocido o mal formado da `null`, y un filtro `clientId` de otro cliente da la misma página vacía (total 0) que un cliente sin bots. El cursor de un usuario de cliente va ligado a su cliente (guardián 5).

## BOT-D3. Modelo: cualquier id válido de OpenRouter, escrito en un campo de texto

`model` y cada respaldo se validan con el patrón de ids de `models` (`isModelSlug`, que admite `~alias` y sufijos `:free`, `:nitro`…). No se comprueba que el modelo exista en OpenRouter: si no existe, la llamada falla y queda registrada por `models`. El panel no ofrece una lista: el admin escribe o pega el id en un campo de texto (también los respaldos, en tres campos; los vacíos no cuentan), con un enlace a la lista de OpenRouter (`MODELS_CATALOGUE_URL`) para buscarlo, y el servidor quita los espacios de alrededor antes de validarlo. Decisión del 2026-12-09: los ids de OpenRouter cambian cada semana y ninguna lista mantenida en el código sigue ese ritmo (la anterior se quedaba vieja en días). El cambio rige desde el siguiente turno del widget: `agent` lee `agentConfig` de la base de datos en cada turno, sin caché. Test: `tests/integration/model-change.int.test.ts`.

## BOT-D4. Respaldos: de 0 a 3, distintos y distintos del modelo

OpenRouter documenta 3 respaldos como máximo. Los errores son del campo `fallbackModels` con código `too_many`, `duplicate` o `same_as_model`. En una actualización la regla se aplica sobre el valor final (el modelo nuevo contra los respaldos guardados y al revés), no sobre cada campo suelto. La base de datos repite el tope y la regla del modelo con una restricción `CHECK`.

## BOT-D5. Prompt con variables cerradas y la regla de «soy una IA» siempre al final

`renderSystemPrompt(plantilla, { brandName, language })` sustituye exactamente `{{brand_name}}` y `{{language}}` en una sola pasada (un valor que contiene `{{language}}` no se expande otra vez, y `$&` o `$1` en un valor se copian tal cual), deja intacto cualquier otro `{{…}}` y añade siempre al final un bloque fijo en inglés: es una IA, nunca afirma ni insinúa ser una persona, y lo dice si se le pregunta. Ninguna plantilla puede quitarlo ni anularlo, porque va después del texto del cliente y se declara prioritario. El idioma se escribe como nombre inglés y código (`Spanish (es)`) con `Intl.DisplayNames`; si no lo conoce, se queda el código. Solo entra en el prompt un código BCP 47 bien formado (`^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$`, 35 caracteres como máximo); cualquier otra cosa se sustituye por el texto fijo `the visitor's language`, de modo que un valor que venga del visitante no puede escribir en el prompt. Aun así, quien llama (`agent`) debe pasar el idioma ya ajustado por `appearances.brandFor` (uno de los activos del bot, BOT-D14), no el que pide el visitante.

## BOT-D6. Cliente archivado

`createBot` rechaza un cliente desconocido o mal formado con `NotFoundError` y uno archivado con `ConflictError("client_archived")`. Un bot ya existente de un cliente archivado se puede seguir editando y pausando: el estado público lo decide `publication`, no este núcleo. La comprobación del cliente está fuera de la transacción de la inserción (otro núcleo no se puede bloquear desde aquí): un archivado concurrente podría dejar pasar un bot, que `publication` mostraría igualmente como no disponible.

## BOT-D7. Auditoría y órdenes sin efecto

Cada orden llama a `audit.record` en su transacción, con sujeto `{ type: "bot", id, clientId }` y acciones `bot.create`, `bot.update_agent` (campos cambiados, con el nombre del campo y nunca el valor: también `reasoningEffort` y cada límite de BOT-D12), `bot.update_languages` (`languages`, `defaultLanguage`, BOT-D14), `bot.pause` y `bot.resume`. Una actualización que no cambia nada, o pausar un bot ya en pausa, no escribe ni audita. `updateAgentConfig` acepta un parche: las claves ausentes conservan su valor.

## BOT-D8. Dos lecturas por id para los núcleos superiores, sin ámbito

`agentConfig(botId)` devuelve `{ clientId, status, systemPrompt, model, fallbackModels, zdr, reasoningEffort, maxOutputTokens, turnTimeoutSeconds, toolTimeoutSeconds, maxSteps, maxToolCalls, historyMessages, mcpConcurrentCalls }` (los ocho últimos, BOT-D12, son `null` si el admin no los ha puesto) y `botStatus(botId)` devuelve `{ clientId, status }`; las dos dan `null` para un id mal formado o desconocido. No reciben `Scope` porque su consumidor no tiene sesión de panel: el widget llega con un bot ya autorizado por el servidor (la apariencia y la sesión). **`agentConfig` es solo para `agent`** y `botStatus` solo para `publication`; ninguna pantalla del panel debe usarlas, porque esas leen el agente con `getAgentSettings`, que hace `assertAdmin`, y el prompt y el modelo nunca llegan a un usuario de cliente. Como no están acotadas por cliente, no se registran en el guardián 5 (no devuelven datos de un cliente a otro: quien llama ya tiene el id y es un núcleo de nivel superior). El estado que devuelven es el administrativo (activo o en pausa); el público lo decide `publication`.

## BOT-D9. `botName`: el nombre de un bot para los trabajos de los núcleos superiores

`botName(botId)` devuelve el nombre del bot o `null` para un id mal formado o desconocido, sin `Scope`. Existe porque `leads` pone el nombre del bot en el cuerpo de su webhook desde un trabajo, que no tiene sesión, y la única otra lectura del nombre es `getBot`, que exige un ámbito (y un ámbito solo sale de `access`: fabricar uno fuera rompe la regla de `platform/domain/scope.ts`). Como BOT-D8: es solo para núcleos de nivel superior que ya tienen el id, nunca para pantallas del panel, que usan `getBot` con su ámbito; no se registra en el guardián 5 porque no devuelve datos de un cliente a otro. No devuelve nada más que el nombre, que `Bot` ya muestra a quien lo ve.

## BOT-D10. Lecturas agrupadas para las listas del panel

Dos lecturas con `Scope` para que una página de lista (hasta 100 filas) pida lo que sus filas necesitan en una consulta por núcleo, en lugar de una por fila (mismo patrón que CNV-D11):
- `botsOfClients(scope, { clientIds, perClient })` devuelve, por cliente, sus `perClient` bots más nuevos (el orden de `listBots`) y cuántos tiene en total: `{ [clientId]: { items: Bot[], total } }`. Una sola lectura con funciones de ventana (`row_number` y `count` por `client_id`). El usuario de cliente solo ve su cliente, aunque nombre otros ids. Un cliente sin bots no aparece (se lee como sin elementos y total 0).
- `agentModels(scope, { botIds })` devuelve `{ [botId]: model }`. Es solo para el admin (`assertAdmin`, como `getAgentSettings`: BOT-D2) y no carga el prompt.

Las dos aceptan hasta 200 ids (más lanza `InvalidInputError`); sin ids, o con ids mal formados, devuelven `{}` sin consultar. Guardián 5: `botsOfClients` está en `scopedLookups` (el id de otro cliente, uno inexistente y uno mal formado responden lo mismo, `{}`, y el resultado propio trae los nombres sembrados y ninguno del otro); `agentModels` está en `adminOnlyReads`.

`ownersOf(botIds)` es `ownerOf` por lote, también sin ámbito y para núcleos superiores: `{ [botId]: clientId }` en una consulta, sin los ids mal formados o desconocidos. Lo usa `leads.formLabelsOfBots` (LED-D14).

## BOT-D12. Esfuerzo de razonamiento y límites opcionales del agente: todos apagados por defecto

**Orden del propietario de 2026-12-10**, que sustituye a los límites fijos de un turno (AGT-D4, AGT-D5, AGT-D8) y a la regla «no se envía `reasoning`». El principio: el modelo trabaja con sus herramientas y sin topes; lo único que se queda como límite sin pedirlo es el gasto opcional por bot (`models.setBotSpendCap`) y los límites contra abuso. Lo que antes era un tope fijo es ahora un ajuste del bot que el admin puede activar, y apagado no se envía ni se aplica nada.

`bot_bots` gana ocho columnas, todas `NULL` por defecto (que significa «sin ajuste»), con un CHECK cada una que repite el rango de `internal/limits.ts` (`BOT_LIMITS`):

| Campo | Qué hace | Rango |
| --- | --- | --- |
| `reasoningEffort` | Se envía como `reasoning: { effort }` tal cual; vacío, no se envía `reasoning` y decide el modelo | `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none` (los de OpenRouter) |
| `maxOutputTokens` | Se envía como `max_tokens` | 100 a 200 000 |
| `turnTimeoutSeconds` | La llamada al modelo se aborta pasado ese tiempo | 5 a 3 600 |
| `toolTimeoutSeconds` | Lo que puede tardar una llamada a un webhook o a una herramienta MCP | 1 a 600 |
| `maxSteps` | Peticiones al modelo por turno; la última va sin herramientas | 2 a 100 |
| `maxToolCalls` | Llamadas a herramientas por turno | 1 a 100 |
| `mcpConcurrentCalls` | Llamadas a la vez a cada servidor MCP del bot, de todos los visitantes; las que pasan responden `unavailable` sin red (TOL-D19); vacío, sin límite | 1 a 100 |
| `historyMessages` | Solo los últimos N mensajes de la conversación van al modelo, sin los del asistente con que abriría la ventana (empieza por un mensaje del visitante); vacío, va entera (AGT-D4) | 1 a 1 000 |

Reglas:
- **Validación en el servidor** (`agentPatchSchema`): un valor que no es un entero, o un nivel que no está en la lista, es `invalid`; fuera de rango, `too_small` o `too_large`; `null` lo quita y una clave ausente lo conserva. La lista de niveles es `REASONING_EFFORTS` de `models` (un solo sitio; el CHECK de la tabla la repite y `bots.int.test.ts` comprueba que aceptan los mismos). `createBot` no los recibe: un bot nace sin ajustes y se ponen en su pestaña Agente.
- **Solo el admin** los cambia (`updateAgentConfig` hace `assertAdmin`) y solo `getAgentSettings` (admin) y `agentConfig` (`agent`) los leen (BOT-D2, BOT-D8). Cada cambio se audita como el resto de ajustes del agente (BOT-D7), con el nombre del campo.
- **Panel.** En la pestaña Agente (`/bots/[id]?tab=agent`), debajo del prompt y los modelos: un selector «Esfuerzo de razonamiento» (primera opción «Lo que decida el modelo», que no envía nada) y el bloque «Límites» con un campo numérico por límite, vacío = sin límite. La ayuda avisa de que no todos los modelos aceptan todos los niveles y de que «Ninguno» apaga el razonamiento donde el modelo lo permite. Un campo vacío es `null`; lo escrito se valida tal cual en el núcleo (`app/(panel)/bots/[id]/_agent-form.ts`), así que un valor no válido vuelve con su error en el campo y lo escrito.
- **Dónde se aplica.** `agent` los lee con `agentConfig` al empezar cada turno (un cambio vale desde el siguiente mensaje) y los pasa a `models.streamChat` (`reasoningEffort`, `maxOutputTokens`, `maxSteps`), a la señal del turno (`turnTimeoutSeconds`), a `toToolSpecs` y `tools.callTool` (`toolTimeoutSeconds`, `maxToolCalls`) y a `conversations.conversationMessages` (`historyMessages`). Tests: `bots.int.test.ts` (validación, persistencia, auditoría, CHECK), `app/(panel)/bots/actions.int.test.ts` (la acción), `app/api/widget/turn.int.test.ts` y `tests/integration/agent-*.int.test.ts` (solo se envía o aplica lo que el bot tiene).
- **El prompt del sistema pasa de 20 000 a 200 000 caracteres** (`promptChars`, el CHECK `bot_bots_prompt_check` y la validación; el techo de `models` para las instrucciones sube a 250 000).

Quedan fuera de este ajuste y siguen siendo del propietario: los 10 contactos guardados por conversación (AGT-D14), el tope de gasto por bot (MDL, que también se comprueba entre los pasos de un turno, MDL-D12), el fusible de 2 000 000 de caracteres de la conversación que lee el modelo (AGT-D4) y los límites de ritmo (CNV-D5).

## BOT-D13. Un proveedor de OpenRouter opcional para los modelos del bot

**Orden del propietario de 2026-12-11.** `bot_bots` gana `provider` (texto, nulo por defecto: OpenRouter elige, como siempre) y `provider_only` (booleano, `false` por defecto), con un CHECK que no deja `provider_only` sin proveedor (migración `bots_model_provider`). `updateAgentConfig` acepta `provider` (el slug, recortado y en minúsculas, validado con `models.providerSlugField`, el mismo esquema que usan el proveedor de los embeddings y del reordenador (KNO-D6, KNO-D14) y el de la analítica (ANA-D8); `null` lo quita) y `providerOnly`; quitar el proveedor apaga también `providerOnly`. `getAgentSettings` y `agentConfig` los devuelven; `agent` los pasa a `streamChat` solo si hay proveedor (MDL-D27). Se auditan por nombre de campo como los demás ajustes.

- **Uno para el bot, no uno por modelo.** OpenRouter admite un solo objeto `provider` por petición y se aplica al modelo principal y a los de respaldo (MDL-D27); un proveedor por respaldo no se puede expresar.
- **Por defecto, «preferirlo».** Es lo más seguro para que el bot siga respondiendo: si ese proveedor cae, no sirve un respaldo o la cuenta no lo permite, OpenRouter usa otro. «Solo este» es para cuando un proveedor concreto no debe usarse nunca, a costa de que cualquiera de esos casos deje al visitante sin respuesta; el texto del panel lo dice. Un proveedor que da problemas se evita mejor fijando uno bueno con «solo este».
- **El panel** (pestaña Agente, solo admin) tiene un campo de texto para el slug (el par de campos compartido `ProviderFields`, el mismo de la analítica y de los embeddings y el reordenador del conocimiento), con un enlace a la página de proveedores del modelo guardado en OpenRouter (`models.providersPageUrl`, MDL-D27), y un selector «Preferirlo (si falla, otros)» / «Solo este proveedor». No se ofrece una lista de los proveedores del modelo: obligaría a la página a llamar a OpenRouter al pintarse (la CSP del panel no deja hacerlo al navegador) para algo que el enlace ya resuelve; queda como mejora posible. El formulario de bot nuevo no lo pide: se fija después, en la pestaña Agente.

Tests: `bots.int.test.ts` (validación, minúsculas, quitarlo, auditoría y el CHECK), `BotDetailScreen.test.tsx` (el campo, el selector, el enlace y la lectura del formulario).

## BOT-D14. Idiomas del visitante: del bot, elegidos por el admin, con predeterminado explícito

**Decisión de Jorge (issue #8).** Los idiomas que ofrece el widget son del bot, no de la apariencia: valen para todas sus apariencias (APP-D1) y para el formulario de contacto (LED-D3), que ya es por bot. Solo el admin los cambia, como el prompt o los dominios.

- **Catálogo cerrado** `es`, `en`, `fr`, `pt`, `de`, `it`, en ese orden, en `platform/i18n/visitor-languages.ts` (`VISITOR_LANGUAGES`, `VisitorLanguage`, `isVisitorLanguage`): lo usan varios núcleos y `platform` no importa ninguno. No es `Locale` (los idiomas del panel, `es` y `en`), que no cambia. Añadir un idioma es añadir su código aquí y sus textos de serie en `appearances`, `leads` y `agent`.
- **Columnas** `languages text[] not null default '{es,en}'` y `default_language text not null default 'es'` en `bot_bots` (migración `bots_languages`). Los bots que ya existían quedan con `es` y `en` y predeterminado `es`, que es lo que veían (el primero de la apariencia era el predeterminado). El CHECK `bot_bots_languages_check` exige al menos uno, todos del catálogo (sale de la constante de TypeScript), ninguno repetido (un CHECK no admite subconsultas, así que cuenta cada código con `array_positions`) y el predeterminado entre ellos.
- **`setBotLanguages(scope, botId, { languages, defaultLanguage })`**: `assertAdmin` antes de leer nada (un usuario de cliente recibe `ForbiddenError` aunque el bot sea suyo); id mal formado o desconocido, `NotFoundError`. Errores de campo: `languages` `required` (ninguno), `invalid` (fuera del catálogo, también `es-ES`), `duplicate` o `too_many`; `defaultLanguage` `invalid` o `not_active` (no está entre los marcados; no se informa si la lista ya tiene error). Un error no cambia nada. Se guarda en el orden del catálogo, sea cual sea el recibido. Se audita como `bot.update_languages` con los campos cambiados; repetir lo que ya tiene no escribe ni audita.
- **Lecturas.** `getBot` devuelve también `languages` y `defaultLanguage` (al admin y al usuario del cliente, que edita los textos de cada idioma activo de sus apariencias). `botLanguages(botId)` los da por id y sin ámbito, con `null` para un id mal formado o desconocido: es para `appearances` y `leads` (consumidores declarados en `owners.json`), que sirven al widget y a sus turnos, que no tienen sesión (`agent` recibe el idioma ya ajustado por `appearances` y las etiquetas ya elegidas por `leads`); como BOT-D8, ninguna pantalla del panel la usa. En las dos, `languages` lleva el predeterminado primero y el resto en el orden del catálogo, que es el orden que ven el widget (`languages` de `/config`) y las pestañas del editor.

- **Panel.** La tarjeta «Idiomas del widget» de la pestaña Ajustes (solo admin; un usuario del cliente no tiene esa pestaña) lleva una casilla por idioma del catálogo, con su nombre en el idioma del panel, y el selector del predeterminado, que solo ofrece los marcados: al desmarcar el predeterminado queda vacío y obligatorio, así que el navegador no envía el formulario hasta elegir otro, y si llega igual el núcleo responde `not_active`. Un error se muestra en su campo y la tarjeta conserva lo marcado (se vuelve a montar tras cada resultado, porque React reinicia el formulario al acabar la acción). La ayuda dice que un idioma recién marcado empieza con los textos de serie y que conviene revisarlos en cada apariencia y poner sus etiquetas en el formulario de contacto. Acción: `app/(panel)/bots/[id]/languages-actions.ts`.

Tests: `internal/rules.test.ts` (validación y orden), `bots.int.test.ts` (valor de los bots existentes, orden guardado y leído, auditoría, errores sin cambios, ámbito, ids, CHECK), `app/(panel)/bots/[id]/languages.int.test.ts` (la acción para el admin y el cliente, la tarjeta solo en Ajustes del admin, las pestañas de los editores) y `LanguagesScreen.dom.test.tsx` (el predeterminado entre los marcados y lo marcado tras un error).

## BOT-D15. Servidores de imágenes: de dónde carga el widget las fotos de una respuesta

**Decisión de Jorge del 2026-12-14 (issue #13).** Un bot puede enseñar fotos (`![descripción](https://…)`) y el navegador del visitante las pide **directamente** a su servidor, solo a los que el admin liste. `bot_bots` gana `image_hosts` (`text[]`, vacío por defecto, hasta 32 con un CHECK; migración `bots_image_hosts`) y `updateAgentConfig` acepta `imageHosts`.

- **Vacío por defecto: sin fotos.** El prompt no las menciona y el widget muestra como enlace cualquier imagen que el modelo escriba.
- **Hosts exactos**, normalizados con `normalizeDomain` (`platform/validation`, la misma regla que los dominios de una apariencia): sin esquema, puerto, ruta, comodín ni IP; los repetidos se quitan. A diferencia de un dominio de apariencia, uno no autoriza sus subdominios: aquí cada host es un tercero que recibe la IP del visitante, y el admin sabe cuál es.
- **Por qué una lista.** Cargar una imagen avisa a su servidor. Sin lista, una instrucción colada en un documento o en el resultado de una herramienta podría hacer que el bot escribiera la URL de un tercero, con datos de la conversación en la ruta.
- **Límite de la lista.** Acota a quién se pide la foto, no adónde redirige ese servidor ni quién más publica en él. Un almacenamiento compartido (`s3.amazonaws.com`), un servidor con redirecciones abiertas o un proxy de imágenes por URL anulan el punto anterior, y si el host es la propia web del cliente la petición lleva las cookies del visitante, así que una URL que haga algo con un GET lo haría sin un clic. Por eso la ayuda pide servidores dedicados a imágenes cuyo contenido controle el cliente; no se bloquea ninguno, porque una lista de esos servicios nunca estaría completa.
- **Es del bot, no de la apariencia**: las URL salen de su catálogo, sus herramientas o su prompt, que son del bot.
- **Quién lo lee.** `agentConfig` (la regla del prompt, AGT-D18), `getAgentSettings` (la pestaña Agente, solo admin) y `botImageHosts(botId)`, por id y sin ámbito, solo para que `appearances` los ponga en la configuración pública del widget.

**Descartado: servir las fotos a través de BubbleChat.** Ocultaba la IP del visitante al servidor de las fotos, a cambio de más tráfico, una caché y otra salida a URL externas que proteger. El coste aceptado es que ese servidor ve la IP (sin la página de origen: `referrerpolicy="no-referrer"`) y podría poner una cookie suya: la ayuda del campo y `docs/legal/textos-privacidad-en-capas.md` lo dicen.

Tests: `bots.int.test.ts`, `BotDetailScreen.test.tsx`, `src/markdown/render.test.ts` (qué se carga y qué es un enlace) y `widget/src/widget.test.tsx`.

## BOT-D16. Valoración de respuestas por bot

`bot_bots.feedback_enabled` (`boolean not null default false`, migración `bots_feedback_enabled`) activa o desactiva, por bot y para todas sus apariencias, los botones de pulgar arriba/abajo bajo cada respuesta del asistente en el widget. Nace desactivado en todos los bots, presentes y futuros.

- **Comandos y lecturas.** `setBotFeedbackEnabled(scope, botId, enabled)` es solo admin (`assertAdmin` antes de leer), valida el booleano y actualiza con `withBot`; si el valor guardado coincide no escribe ni audita; si cambia audita `bot.update_feedback` con `fields: ["feedbackEnabled"]`, nunca el valor. `getFeedbackSetting(scope, botId)` es la lectura de admin para la pestaña Ajustes (`{ enabled }`, `NotFoundError` si no existe o está mal formado). `botFeedbackEnabled(botId)` es la lectura por id sin ámbito para `appearances` y la ruta del widget (composición), con `null` para id mal formado o desconocido; `appearances.publicConfig` la copia a `feedbackEnabled` y `POST /api/widget/feedback` rechaza la valoración si el bot la tiene apagada.
- **Panel.** Tarjeta «Valoración de respuestas» en la pestaña Ajustes (solo admin), con una casilla y su acción propia `feedbackAction` (`FeedbackScreen`/`FeedbackCard`, `useFormAction`); un usuario de cliente no tiene esa pestaña ni puede llamar a la acción.
- **Privacidad y pruebas.** Es un booleano de configuración, no un dato del visitante; la auditoría solo guarda el nombre del campo. Tests: `bots.int.test.ts`, `appearances.int.test.ts`, `feedback.int.test.ts` de la página/acción y los guardianes de ámbito y canales.

## Fuera de alcance ahora

Renombrar, reasignar a otro cliente y borrar un bot. Un bot no cambia de cliente nunca (`appearances` copia `client_id` al crearse).
