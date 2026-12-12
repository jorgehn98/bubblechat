# Núcleo `appearances`: registro de decisiones

Nivel 3, prefijo `app_`. Importa `bots` (`ownerOf`, `botLanguages`) y `clients` (`clientStatus`). Canales: `createAppearance`, `updateAppearance`, `setAppearanceImage`, `setDefaultBranding`, `getDefaultBranding` (admin), `listAppearances`, `getAppearance` (admin y cliente), `appearanceImage`, `authorizeOrigin`, `publicConfig` (API del widget), `brandFor` (`agent`), `statusMessages` (`publication`), `embedSnippet`, `defaultTexts` (textos de serie de los seis idiomas, para la pantalla de nueva apariencia), `SHARED_HOSTING_SUFFIXES` (aviso de dominio compartido, APP-D16), `inputPlaceholderFor` (el texto del campo del widget, para la vista previa del editor).

## APP-D1. Los idiomas son los del bot; los textos se guardan solo de los idiomas editados

**Decisión de Jorge (issue #8), que sustituye a «idiomas fijos `es` y `en`».** Una apariencia no tiene idiomas propios: usa los idiomas activos de su bot y su predeterminado (BOT-D14), que valen para todas sus apariencias. La columna `app_appearances.languages`, que nunca cambió de `{es,en}`, deja de leerse pero se conserva con su valor por defecto: la versión anterior la lee y tiene que seguir funcionando sobre este esquema si se vuelve atrás (expand and contract, decisión 0011); se borra en la versión siguiente. Los bots existentes quedaron con `es` y `en` y predeterminado `es`, así que nadie ve un cambio.

- **Textos por idioma del catálogo** (`es`, `en`, `fr`, `pt`, `de`, `it`). `texts` guarda **siempre `es` y `en` completos**, los ofrezca el bot o no (`ALWAYS_STORED`): la versión anterior lee `texts.es` y `texts.en` sin comprobarlos (su editor y su `mergeTexts`), y las filas que ya existían los tienen. De los demás idiomas guarda solo los que se han guardado; un idioma activo sin textos guardados usa los de serie de ese idioma (`defaultTexts`, en los seis). Un parche que deja uno de esos otros idiomas sin guardar igual que sus textos de serie no lo guarda (guardar una pestaña que nadie tocó no cambia nada y ese idioma sigue los textos de serie). Crear una apariencia guarda `es` y `en` (los de serie con lo que traiga `input.texts` encima) y los otros idiomas que nombre `input.texts`.
- **Desactivar un idioma no borra sus textos**: siguen guardados y vuelven al reactivarlo. Guardar los idiomas activos no toca los demás, porque el parche se funde por idioma.
- **`textsPatchSchema` acepta cualquier idioma del catálogo**, activo o no; qué se ofrece al visitante lo deciden los idiomas del bot. Un código fuera del catálogo es `invalid`.
- **`getAppearance`** devuelve `languages` (los activos del bot, el predeterminado primero: el orden de las pestañas del editor) y, en `texts`, los de cada idioma activo tal como los lee el visitante (guardados o de serie); los de un idioma desactivado no se muestran.
- **Registro de los textos de serie**: el mismo contenido en todos, con tuteo donde el idioma lo usa con naturalidad en la web («tú», `du`, `tu` en italiano y portugués europeo, sin «você») y `vous` en francés. La primera capa de privacidad es neutra y el cliente la revisa (APP-D5).
- **Editor del panel** (apariencia nueva y existente, admin y usuario del cliente): una pestaña por idioma activo del bot, en el orden de `languages` (el predeterminado primero) y con su nombre en el idioma del panel; la de un idioma sin textos guardados muestra los de serie. La acción lee los textos de cualquier idioma del catálogo que el formulario envíe (`readTexts`) y el núcleo los valida; como el editor solo tiene las pestañas de los activos, los demás no se envían y conservan lo guardado.
- Una apariencia cuyo bot no se encuentra responde como un id desconocido en `getAppearance`, `publicConfig`, `brandFor`, `statusMessages` y `contactNotice` (no ocurre: `bot_id` tiene clave foránea y los bots no se borran).

## APP-D2. Dominios

Cada entrada es un nombre de host en minúsculas, normalizado con el analizador de URL de WHATWG (IDN a punycode), sin esquema, puerto, ruta, credenciales ni comodín; `localhost` es el único host sin punto y las IP (y grafías como `127.1` o `0x7f000001`) se rechazan. Al menos una entrada y sin duplicados; no hay máximo (hasta la decisión del dueño del 2026-12-10 eran 20: `MAX_DOMAINS`, el error `too_many` y el `CHECK` `between 1 and 20`, que la migración 0028 deja en `>= 1`). Una entrada `example.com` autoriza ese host y cualquier subdominio, y nunca `badexample.com` ni `example.com.evil.net`.

## APP-D3. Validación del origen

`authorizeOrigin(appearanceId, origin)` exige que `origin` sea exactamente la serialización de un origen (`url.origin === origin`): sin ruta, credenciales, consulta ni mayúsculas, y `null` o ausente se deniegan. El esquema es `https`; el puerto se ignora, salvo un puerto explícito no estándar (`https://example.com:443` escrito así no coincide, porque `url.origin` lo omite; los navegadores nunca lo envían). `https://example.com:8443` sí autoriza a `example.com`. `http` solo se acepta si `NODE_ENV !== "production"`, con host `localhost`, `127.0.0.1` o `[::1]` y únicamente si la apariencia tiene la entrada `localhost`. Una apariencia desconocida o con id mal formado devuelve `null`, igual que un origen no autorizado, para que no se puedan enumerar ids (contrato del widget). `NODE_ENV` se lee en cada llamada. La tabla de casos está en `internal/domains.test.ts`. `authorizeOrigin` devuelve el `appearanceId` guardado (`row.id`), no el recibido: un uuid en mayúsculas no produce otra clave para la misma apariencia, y los consumidores pueden usar el valor como clave (límites, sesiones, caché).

## APP-D4. El usuario del cliente solo edita textos e imágenes (y falla cerrado)

Las imágenes van aparte: `setAppearanceImage` admite al usuario del cliente en sus apariencias.

`updateAppearance` con ámbito de cliente solo admite la clave `texts`: cualquier otra clave con valor, también si viene junto a `texts` o si no existe, es `ForbiddenError` antes de tocar nada. Una clave con valor `undefined` cuenta como ausente. Con las claves ausentes se conserva el valor guardado: nunca se interpreta como «borrar», porque un `fieldset disabled` no envía sus campos. Un id ajeno, desconocido o mal formado es `NotFoundError`.

## APP-D5. Textos por idioma

Se validan con zod y sus límites son: bienvenida 500 caracteres, hasta 6 botones (etiqueta 1–40; `message` de 1–200; `link` con URL https pública, sin credenciales y de hasta 2048), aviso de IA 1–400, primera capa de privacidad 1–1500, aviso previo al contacto 500, tres mensajes de estado 300 cada uno, y `privacyUrl` y `legalUrl` https opcionales (cadena vacía = ninguna). El aviso de IA y la primera capa **nunca** quedan vacíos: se rechazan al guardar (`required`) y `publicConfig` repite la garantía con el texto por defecto. `texts` de un parche se funde por idioma y por campo (los botones se reemplazan enteros); los errores se nombran `texts.<idioma>.<campo>` (`texts.en.buttons.0.value`). Los textos por defecto son neutros: el cliente debe revisar la primera capa de privacidad antes de publicar. `launcherLabel` y `inputPlaceholder` no se guardan: salen de los valores por defecto del núcleo, en los seis idiomas.

**Elección del idioma (`fitLanguage`).** `lang` de `/config` trae candidatos separados por comas en orden de preferencia (el widget envía `<html lang>` y después los idiomas del navegador); un solo valor funciona igual. Se leen como mucho los 8 primeros y se saltan los vacíos y los de más de 35 caracteres, así que una lista larga o maliciosa no rompe la respuesta ni cuesta más. Gana el primer candidato que encaje con un idioma activo del bot, exacto o por su subtag primario (`fr-CA` → `fr`), sin distinguir mayúsculas y con `_` como `-`; el orden es preferencia, así que `fr-CA,en` da `fr` aunque `en` sea exacto. Si ninguno encaja, o el valor no es una cadena, el predeterminado del bot. `brandFor`, `statusMessages` y `contactNotice` usan la misma función con los mismos idiomas, así que el idioma de un turno (que el widget envía con el valor que eligió `/config`) es el de los textos.

## APP-D6. Imágenes en `bytea` con versión que solo crece

Logo y avatar se validan como el logo de la instancia (PNG, JPEG o WebP por firma de bytes, nunca SVG, 256 KB), con el error en el campo `logo` o `avatar`. Cada cambio sube `version`; quitar una imagen conserva la fila con `bytes` nulos y también sube la versión, así que una URL con una versión antigua nunca nombra bytes nuevos aunque se vuelva a subir otra imagen. La URL pública es `${BUBBLECHAT_PUBLIC_URL}/appearance-images/<id>/<logo|avatar>?v=<versión>`; `appearanceImage` no lleva ámbito porque las imágenes son públicas en la web del cliente.

## APP-D7. Powered by

Modos `inherit` (nombre y enlace por defecto de la instancia), `override` (nombre y enlace propios, https) y `hide`. Fuera de `override` el nombre y el enlace se guardan nulos. El valor por defecto vive en `app_defaults` (una fila, como `ins_settings`): sin configurar es `BubbleChat` y el repositorio del proyecto. `setDefaultBranding({ name, url })` va **siempre en pareja**: los dos con valor (https el enlace) o los dos `null` para restaurar el valor de fábrica; uno solo es `required` en el campo que falta. Así nunca se muestra un nombre que enlaza a otro sitio, y no hay un `null` que restaure un campo sin que se note.

## APP-D8. La configuración pública sale de una función pura que elige campo a campo

`toPublicConfig` copia cada campo del contrato y nada más, de modo que una columna nueva no llega al widget por accidente: no hay prompt, modelo, ids de bot o cliente, dominios ni claves (guardián 7, con un productor de una apariencia completa). El idioma se elige con `fitLanguage` (APP-D5) entre los activos del bot; `languages` lleva los activos con el predeterminado primero y el resto en el orden del catálogo, y la forma del contrato no cambia. Los textos opcionales vacíos se omiten y no se emiten `subtitle` ni `style.density`. `AppearancePublicConfig` replica `PublicConfig` sin `status` porque un núcleo no puede importar `widget/`; `tests/unit/public-config-contract.test.ts` falla al compilar si los tipos se separan y comprueba en ejecución las claves de una configuración real. `status` lo añade `publication`.

## APP-D9. Claves foráneas escritas a mano y `client_id` copiado

`bot_id` y `client_id` apuntan a `bot_bots` y `cli_clients` con `ON DELETE restrict`, escritas a mano en la migración porque un núcleo no puede importar el esquema de otro. `client_id` se copia de `bots.ownerOf` al crear (un bot nunca cambia de cliente) y permite filtrar por cliente sin unir tablas. Crear una apariencia exige un cliente activo (APP-D12); el estado público de las ya creadas lo decide `publication` (PUB-D1).

## APP-D10. Radio por defecto `lg`

Es el radio por defecto del widget real (`--w-radius`), y el que recibe una apariencia creada sin radio.

## APP-D11. Validadores compartidos en `platform/validation`

El color `#rrggbb`, la URL https pública y la validación de imágenes viven en `src/platform/validation/` y `instance` los usa sin cambiar de comportamiento. `src/ui/` conserva sus propias comprobaciones, porque no puede importar la plataforma.

## APP-D12. Decisiones aceptadas tras la revisión de seguridad

- **El usuario del cliente puede reescribir el aviso de IA y la primera capa de privacidad** (solo se exige que no queden vacíos). Es parte de que el cliente edite sus textos. Queda mitigado porque el widget muestra siempre la etiqueta «IA» fija de la cabecera, que no sale de la configuración.
- **No hay Public Suffix List.** Una entrada como `co.uk` autoriza todo ese sufijo y se guarda sin más. Solo la escribe el admin, así que es un riesgo de configuración y no de seguridad frente a terceros. Los alojamientos compartidos más habituales sí avisan (APP-D16).
- **`http://localhost` se acepta cuando `NODE_ENV !== "production"`**, y solo con la entrada `localhost`. Next fija `NODE_ENV=production` en `next start` y en el build standalone, por lo que no se activa en un despliegue; en desarrollo y en tests sí.
- **`createAppearance` rechaza un bot cuyo cliente está archivado** (`ConflictError("client_archived")`), como `createBot`. La comprobación está fuera de la transacción de la inserción (BOT-D6).
- **`defaultTexts()`** devuelve copias nuevas de los textos de serie de cada idioma del catálogo (`Record<VisitorLanguage, LangTexts>`). La pantalla de nueva apariencia muestra los de los idiomas activos del bot.
- **`createAppearance` acepta `texts` opcional** (el mismo parche que `updateAppearance`) y lo funde sobre los textos de serie de cada idioma que nombra (APP-D1) en la misma transacción de la inserción. Si algo es inválido no se crea nada y el `InvalidInputError` trae las rutas completas (`texts.es.privacyUrl`). La acción de la pantalla hace una sola llamada, así que un fallo no deja una apariencia a medias y un reintento no la duplica.

## APP-D13. Dos lecturas por id para `agent` y `publication`, sin ámbito

- `brandFor(appearanceId, language)` devuelve `{ brandName, language }`: el nombre de la apariencia (el mismo valor que `brand.name` de `publicConfig`) y el idioma ajustado con la misma `fitLanguage` y los idiomas del bot (APP-D5: primer candidato que encaje, si no el predeterminado del bot). Consumidor: `agent`, que pasa ese idioma ya ajustado a `renderSystemPrompt` (BOT-D5).
- `statusMessages(appearanceId, language)` devuelve `{ botId, clientId, language, messages: { paused, unavailable, limit_reached } }` en el idioma ajustado, a partir de `statusPaused`, `statusUnavailable` y `statusLimit`. Un texto guardado vacío tras `trim()`, o un idioma sin textos guardados, cae al texto por defecto de ese idioma, así que `publication` nunca devuelve un mensaje vacío en ninguno de los seis idiomas. Consumidor: `publication`, que necesita además el bot y el cliente a los que pertenece la apariencia.

Las dos dan `null` para un id mal formado o desconocido y no reciben `Scope`: el widget no tiene sesión de panel y lee por id. Por eso no se registran en el guardián 5 (no están acotadas por cliente y no devuelven nada que `publicConfig` no publique ya, salvo `botId` y `clientId` de `statusMessages`, que solo usa `publication` y que nunca salen en una respuesta HTTP).

## APP-D14. `contactNotice` para `agent`

`contactNotice(appearanceId, language)` devuelve `{ language, text, privacyUrl? }`: el texto `contactNotice` y la URL `privacyUrl` del idioma ajustado con la misma `fitLanguage` y los mismos idiomas del bot que `brandFor` y `statusMessages`. Un texto guardado vacío tras `trim()`, o un idioma sin textos guardados, cae al texto por defecto de ese idioma, así que nunca es vacío; `privacyUrl` solo está si hay una guardada (la validación https de APP-D5 ya la dejó normalizada). `null` para un id mal formado o desconocido. Como `brandFor`, se lee por id y sin `Scope`, y no entra en el guardián 5: lo que devuelve es lo que `publicConfig` ya publica. Consumidor: `agent` (AGT-D12), que formatea el aviso para el renderizador del widget; este núcleo no sabe de Markdown.

## APP-D15. `appearancesOfBots` para la lista de bots

`appearancesOfBots(scope, { botIds, perBot })` devuelve `{ [botId]: AppearanceSummary[] }`: las `perBot` apariencias más nuevas de cada bot, en el orden y con los campos de `listAppearances`, en una sola lectura con `row_number` por `bot_id`. Sustituye a una `listAppearances` por fila en la página de bots y también en la pestaña de bots de un cliente y en los nombres de las listas de conversaciones y contactos. El usuario de cliente solo ve las de sus bots, aunque nombre otros; un bot sin apariencias no aparece (se lee como lista vacía). Hasta 200 ids (más lanza `InvalidInputError`); sin ids o con ids mal formados devuelve `{}` sin consultar. Guardián 5: registrada en `scopedLookups` por el id del bot (uno ajeno, uno inexistente y uno mal formado responden `{}`).

## APP-D16. Aviso para un dominio que es un alojamiento compartido

Una entrada autoriza todos sus subdominios (APP-D2), así que `github.io` dejaría cargar el widget a cualquier web de GitHub Pages. `internal/domains.ts` guarda una lista corta y a mano, sin dependencia: `github.io`, `vercel.app`, `netlify.app`, `pages.dev`, `web.app`, `firebaseapp.com`, `herokuapp.com`, `up.railway.app`, `onrender.com`, `fly.dev` y `azurewebsites.net`. Se avisa cuando el dominio es uno de esos sufijos o es más amplio que uno (`railway.app` cubre todos los `*.up.railway.app`); un sitio propio bajo un sufijo (`me.github.io`) o un dominio que solo se le parece (`notgithub.io`, `github.io.evil.com`) no. La regla es `coveredSharedSuffix` (`src/ui/templates/appearance/shared-suffix.ts`), que devuelve el sufijo afectado para que el aviso ponga como ejemplo una dirección válida. **Es un aviso y nunca bloquea:** se guarda igual, las apariencias ya guardadas siguen funcionando y la política de origen (APP-D3) no cambia. El editor lo muestra junto a los dominios mientras se editan y siempre que se abra la apariencia, solo a quien puede cambiarlos (el admin). Como el editor se ejecuta en el navegador y no puede importar el núcleo, la regla vive en `src/ui` y la página le pasa `SHARED_HOSTING_SUFFIXES`.

## APP-D17. «Probar» desde el editor

El editor de una apariencia guardada enlaza la vista «Probar» ([0019](../decisions/0019-panel-probar-widget-real.md)), que monta el widget real con lo último guardado. `authorizeOrigin` no cambia: la API del widget nunca lo llama para el origen del propio panel, que solo se atiende con una sesión de panel cuyo usuario ve la apariencia (`getAppearance` con su ámbito). Una apariencia que liste el dominio de la instancia no hace de él un origen de sitio.

## Fuera de alcance ahora

Borrar una apariencia, idiomas por apariencia (son del bot, APP-D1), traducción automática de los textos editados por el cliente, tipografía e icono del lanzador (no están en el contrato del widget).
