# Núcleo `appearances`: registro de decisiones

Nivel 3, prefijo `app_`. Importa `bots` (`ownerOf`). Canales: `createAppearance`, `updateAppearance`, `setAppearanceImage`, `setDefaultBranding`, `getDefaultBranding` (admin), `listAppearances`, `getAppearance` (admin y cliente), `appearanceImage`, `authorizeOrigin`, `publicConfig` (API del widget) y `embedSnippet`.

## APP-D1. Idiomas fijos: `es` y `en`

Toda apariencia tiene los dos idiomas, y el primero (`es`) es el predeterminado. El panel y los textos por defecto existen solo en esos dos. La columna `languages` ya es un array para poder dar idiomas por apariencia más adelante sin migrar los datos; hoy ningún comando la cambia.

## APP-D2. Dominios

Cada entrada es un nombre de host en minúsculas, normalizado con el analizador de URL de WHATWG (IDN a punycode), sin esquema, puerto, ruta, credenciales ni comodín; `localhost` es el único host sin punto y las IP (y grafías como `127.1` o `0x7f000001`) se rechazan. De 1 a 20 entradas, sin duplicados. Una entrada `example.com` autoriza ese host y cualquier subdominio, y nunca `badexample.com` ni `example.com.evil.net`.

## APP-D3. Validación del origen

`authorizeOrigin(appearanceId, origin)` exige que `origin` sea exactamente la serialización de un origen (`url.origin === origin`): sin ruta, credenciales, consulta ni mayúsculas, y `null` o ausente se deniegan. El esquema es `https`; el puerto se ignora. `http` solo se acepta si `NODE_ENV !== "production"`, con host `localhost`, `127.0.0.1` o `[::1]` y únicamente si la apariencia tiene la entrada `localhost`. Una apariencia desconocida o con id mal formado devuelve `null`, igual que un origen no autorizado, para que no se puedan enumerar ids (contrato del widget). `NODE_ENV` se lee en cada llamada. La tabla de casos está en `internal/domains.test.ts`.

## APP-D4. El usuario del cliente solo edita textos (y falla cerrado)

`updateAppearance` con ámbito de cliente solo admite la clave `texts`: cualquier otra clave con valor, también si viene junto a `texts` o si no existe, es `ForbiddenError` antes de tocar nada. Una clave con valor `undefined` cuenta como ausente. Con las claves ausentes se conserva el valor guardado: nunca se interpreta como «borrar», porque un `fieldset disabled` no envía sus campos. Un id ajeno, desconocido o mal formado es `NotFoundError`.

## APP-D5. Textos por idioma

Se validan con zod y sus límites son: bienvenida 500 caracteres, hasta 6 botones (etiqueta 1–40; `message` de 1–200; `link` con URL https pública, sin credenciales y de hasta 2048), aviso de IA 1–400, primera capa de privacidad 1–1500, aviso previo al contacto 500, tres mensajes de estado 300 cada uno, y `privacyUrl` y `legalUrl` https opcionales (cadena vacía = ninguna). El aviso de IA y la primera capa **nunca** quedan vacíos: se rechazan al guardar (`required`) y `publicConfig` repite la garantía con el texto por defecto. `texts` de un parche se funde por idioma y por campo (los botones se reemplazan enteros); los errores se nombran `texts.<idioma>.<campo>` (`texts.en.buttons.0.value`). Los textos por defecto son neutros: el cliente debe revisar la primera capa de privacidad antes de publicar. `launcherLabel` y `inputPlaceholder` no se guardan: salen de los valores por defecto del núcleo.

## APP-D6. Imágenes en `bytea` con versión que solo crece

Logo y avatar se validan como el logo de la instancia (PNG, JPEG o WebP por firma de bytes, nunca SVG, 256 KB), con el error en el campo `logo` o `avatar`. Cada cambio sube `version`; quitar una imagen conserva la fila con `bytes` nulos y también sube la versión, así que una URL con una versión antigua nunca nombra bytes nuevos aunque se vuelva a subir otra imagen. La URL pública es `${BUBBLECHAT_PUBLIC_URL}/appearance-images/<id>/<logo|avatar>?v=<versión>`; `appearanceImage` no lleva ámbito porque las imágenes son públicas en la web del cliente.

## APP-D7. Powered by

Modos `inherit` (nombre y enlace por defecto de la instancia), `override` (nombre y enlace propios, https) y `hide`. Fuera de `override` el nombre y el enlace se guardan nulos. El valor por defecto vive en `app_defaults` (una fila, como `ins_settings`): sin configurar es `BubbleChat` y el repositorio del proyecto; `setDefaultBranding` acepta `name` y `url` (https), las claves ausentes se conservan y `null` restaura el valor de fábrica.

## APP-D8. La configuración pública sale de una función pura que elige campo a campo

`toPublicConfig` copia cada campo del contrato y nada más, de modo que una columna nueva no llega al widget por accidente: no hay prompt, modelo, ids de bot o cliente, dominios ni claves (guardián 7, con un productor de una apariencia completa). El idioma es el exacto, después el subtag primario y si no el primero de `languages`. Los textos opcionales vacíos se omiten y no se emiten `subtitle` ni `style.density`. `AppearancePublicConfig` replica `PublicConfig` sin `status` porque un núcleo no puede importar `widget/`; `tests/unit/public-config-contract.test.ts` falla al compilar si los tipos se separan y comprueba en ejecución las claves de una configuración real. `status` lo añade `publication` (T05b).

## APP-D9. Claves foráneas escritas a mano y `client_id` copiado

`bot_id` y `client_id` apuntan a `bot_bots` y `cli_clients` con `ON DELETE restrict`, escritas a mano en la migración porque un núcleo no puede importar el esquema de otro. `client_id` se copia de `bots.ownerOf` al crear (un bot nunca cambia de cliente) y permite filtrar por cliente sin unir tablas. No se comprueba que el cliente esté activo al crear una apariencia: eso lo decide `publication`.

## APP-D10. Radio por defecto `lg`

Es el radio por defecto del widget real (`--w-radius`), y el que recibe una apariencia creada sin radio.

## APP-D11. Validadores compartidos en `platform/validation`

El color `#rrggbb`, la URL https pública y la validación de imágenes viven en `src/platform/validation/` y `instance` los usa sin cambiar de comportamiento. `src/ui/` conserva sus propias comprobaciones, porque no puede importar la plataforma.

## Fuera de alcance ahora

Borrar una apariencia, idiomas por apariencia, tipografía e icono del lanzador (no están en el contrato del widget), y `brandFor` con la lectura de los mensajes de estado para T05b (los textos `statusPaused`, `statusUnavailable` y `statusLimit` ya se guardan).
