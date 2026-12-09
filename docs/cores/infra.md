# Núcleo `infra`: registro de decisiones

Nivel 1, prefijo `inf_`. Guarda el uso diario de Railway por proyecto, servicio y medida, la tabla de precios y la fuente del coste de infraestructura de cada cliente (Railway o un importe manual). Todo es del admin: ninguna orden ni lectura con `Scope` acepta un ámbito de cliente (`ForbiddenError`). Depende solo de `clients` (nivel 0) para comprobar que un cliente existe.

Canales: las órdenes `connectRailway`, `disconnectRailway`, `refreshProjects`, `syncNow`, `setClientSource`, `linkClient` y `setPrice`; las lecturas `connection`, `lastSync`, `projects`, `sources` y `priceTable` (solo admin, registradas en `adminOnlyReads` del guardián 5); el canal sin `Scope` `dailyCost` (INF-D8); y el trabajo `syncJob` con su manejador `syncRailway` (registrado desde `src/instrumentation.ts`, y el que llamará la CLI de la etapa 5, que no arranca la cola). `MEASUREMENTS` lista las cinco medidas.

## INF-D1. Cliente GraphQL propio: códigos seguros y el token en ningún sitio

`internal/railway.ts` hace un `POST` a `RAILWAY_API_URL` (por defecto `https://backboard.railway.com/graphql/v2`; `https`, o `http` solo en localhost, sin credenciales, query ni fragmento, como `OPENROUTER_BASE_URL`) con `Authorization: Bearer`, `redirect: "error"` y 15 s de plazo, que cubre también la lectura del cuerpo. No pasa por `platform/outbound`: el host es fijo y no lo escribe nadie salvo quien despliega. La respuesta se valida con Zod (campos de más tolerados, ids con un alfabeto estrecho, nombres recortados a 200 caracteres) y todo fallo es un `RailwayError` con un código: `http_<n>`, `graphql_unauthorized`, `graphql_error`, `rate_limited`, `timeout`, `network`, `invalid_response` o `too_many_projects`.

Railway contesta **200** con `errors` ante una denegación de autorización (comprobado sin token). Solo se compara si el mensaje es exactamente `Not Authorized` (→ `graphql_unauthorized`; cualquier otro error → `graphql_error`): ningún mensaje ni cuerpo del servidor se copia a un error, evento, auditoría, log o lectura, y no se lee el cuerpo de una respuesta no 2xx. Así el token no sale ni aunque el servidor lo repita en sus respuestas; el test de fugas lo comprueba contra un servidor simulado que lo repite en cuerpos y mensajes de error, y busca el token en errores, eventos, auditoría, logs, lecturas y todas las tablas `inf_*` salvo la cifrada.

**`Retry-After`.** Un 429 con `Retry-After` de 0 a 30 segundos (solo segundos enteros) se espera una vez y se reintenta; si falta, es una fecha, es mayor o el reintento vuelve a dar 429, falla con `rate_limited` y la pasada se corta. La espera es inyectable (`syncRailway({ sleep })`) para que el test no duerma.

El texto de las dos consultas (`PROJECTS_QUERY`, `USAGE_QUERY`) está aislado arriba de `railway.ts`; la forma es la confirmada el 2026-12-09 con la introspección pública y la CLI oficial (`usage(workspaceId, startDate, endDate, measurements, groupBy: [PROJECT_ID, SERVICE_ID], includeDeleted: true)`). Si la API deja de aceptar `workspaceId` en `usage` o las unidades no coinciden con 0013, hay que escalar (spec de la T54).

## INF-D2. La conexión: una fila, el token cifrado con AAD, validado al conectar

`inf_connection` tiene una sola fila (`id = 1`, con un `check`). `token_enc` va cifrado con `platform/crypto` y AAD `inf_connection:1:token`; ninguna lectura devuelve el token ni su cifrado (`connection` y `lastSync` proyectan columnas, no la fila).

`connectRailway` valida el token como se usará: lista los proyectos del workspace y pide el uso de un día (ayer UTC). Si cualquiera falla, `InvalidInputError` con `token` igual al código del fallo y nada guardado. Si vale, en una transacción guarda la fila, sustituye la caché de proyectos con la lista ya leída (INF-D4) y audita `infra.connect_railway` con los nombres de campo (`token`, y `workspaceId` si cambió); después encola `infra.sync` (el relleno desde el primer día del mes anterior lo hace el trabajo). Si la cola falla, la conexión ya está hecha y el trabajo horario lo recoge: se registra el código en el log y no se falla la orden.

**Reconectar.** Con el mismo `workspaceId` (cambio de token) se conserva el punto de sincronización. Con otro se reinicia (`synced_through = null`) y se sustituye la caché de proyectos, **pero solo si ningún cliente tiene vínculos**: mientras exista alguna fila en `inf_client_links`, `InvalidInputError` en `workspaceId` con el código `workspace_has_links` y no se cambia nada. Los vínculos apuntan a proyectos del workspace anterior y, sin ese rechazo, el relleno del nuevo reescribiría los días de la ventana sin ellos y esos clientes pasarían a 0 en silencio. El admin desvincula primero. El uso guardado del workspace anterior se queda en `inf_usage_daily`: ya no está vinculado a nadie, así que no cuenta para ningún cliente. **Desconectar** borra la fila entera, token incluido: los datos de uso y la tabla de precios se quedan, y sin fila el trabajo no hace nada. Una conexión nueva a un workspace que ya se había sincronizado vuelve a rellenar desde el primer día del mes anterior, sobrescribiendo con lo mismo.

**Hueco de la spec cubierto con lo mínimo:** la spec pide sincronizar «desde el último día sincronizado con éxito» pero `inf_connection` no tenía dónde guardarlo. Se añade `synced_through date`: el último día cuyas filas se guardaron, que la pasada siguiente vuelve a pedir (incluido, porque el día en curso está a medias). Solo avanza (`greatest`).

Si el token ya no se puede descifrar (cambió `BUBBLECHAT_SECRET_KEY`), la sincronización queda `failed` con `token_unreadable`.

## INF-D3. Medidas, unidades y lo que la API devuelve de más

Se piden cinco medidas: `CPU_USAGE` (vCPU·minuto), `MEMORY_USAGE_GB`, `DISK_USAGE_GB` y `BACKUP_USAGE_GB` (GB·minuto) y `NETWORK_TX_GB` (GB). El validador de `measurement` acepta cualquier texto corto, no el enum de Railway, para que una medida nueva (`CPU_USAGE_2`, `NETWORK_RX_GB`...) no rompa la sincronización: lo que no es una de las cinco se ignora y se registra `infra.unknown_measurement` (`warn`), una vez por medida y pasada, con el nombre en `data.measurement` solo si cumple `^[A-Z][A-Z0-9_]{0,63}$` (es texto de un tercero; si no, sin datos).

**Dos pasos por fila.** Primero se lee `measurement`: una fila de una medida que no se pidió se descarta sin mirar su `value` ni sus `tags`, sean cuales sean (negativo, enorme, con una etiqueta fuera del alfabeto), y una medida que no es un texto corto cuenta como desconocida. Solo las filas de las cinco medidas se validan por completo, y fallar ahí es `invalid_response`.

**Aviso de una medida desconocida, una sola vez.** Las medidas ya avisadas se guardan en `inf_connection.reported_measurements` (`text[]`, hasta 50): el aviso se reclama con un solo `update` que añade la medida a la lista si no estaba, y solo quien la añade registra el evento, así que dos pasadas a la vez lo registran una vez. Dura lo que dure la conexión (desconectar borra la fila). Todas las medidas de forma extraña (que no cumplen `^[A-Z][A-Z0-9_]{0,63}# Núcleo `infra`: registro de decisiones

Nivel 1, prefijo `inf_`. Guarda el uso diario de Railway por proyecto, servicio y medida, la tabla de precios y la fuente del coste de infraestructura de cada cliente (Railway o un importe manual). Todo es del admin: ninguna orden ni lectura con `Scope` acepta un ámbito de cliente (`ForbiddenError`). Depende solo de `clients` (nivel 0) para comprobar que un cliente existe.

Canales: las órdenes `connectRailway`, `disconnectRailway`, `refreshProjects`, `syncNow`, `setClientSource`, `linkClient` y `setPrice`; las lecturas `connection`, `lastSync`, `projects`, `sources` y `priceTable` (solo admin, registradas en `adminOnlyReads` del guardián 5); el canal sin `Scope` `dailyCost` (INF-D8); y el trabajo `syncJob` con su manejador `syncRailway` (registrado desde `src/instrumentation.ts`, y el que llamará la CLI de la etapa 5, que no arranca la cola). `MEASUREMENTS` lista las cinco medidas.

## INF-D1. Cliente GraphQL propio: códigos seguros y el token en ningún sitio

`internal/railway.ts` hace un `POST` a `RAILWAY_API_URL` (por defecto `https://backboard.railway.com/graphql/v2`; `https`, o `http` solo en localhost, sin credenciales, query ni fragmento, como `OPENROUTER_BASE_URL`) con `Authorization: Bearer`, `redirect: "error"` y 15 s de plazo, que cubre también la lectura del cuerpo. No pasa por `platform/outbound`: el host es fijo y no lo escribe nadie salvo quien despliega. La respuesta se valida con Zod (campos de más tolerados, ids con un alfabeto estrecho, nombres recortados a 200 caracteres) y todo fallo es un `RailwayError` con un código: `http_<n>`, `graphql_unauthorized`, `graphql_error`, `rate_limited`, `timeout`, `network`, `invalid_response` o `too_many_projects`.

Railway contesta **200** con `errors` ante una denegación de autorización (comprobado sin token). Solo se compara si el mensaje es exactamente `Not Authorized` (→ `graphql_unauthorized`; cualquier otro error → `graphql_error`): ningún mensaje ni cuerpo del servidor se copia a un error, evento, auditoría, log o lectura, y no se lee el cuerpo de una respuesta no 2xx. Así el token no sale ni aunque el servidor lo repita en sus respuestas; el test de fugas lo comprueba contra un servidor simulado que lo repite en cuerpos y mensajes de error, y busca el token en errores, eventos, auditoría, logs, lecturas y todas las tablas `inf_*` salvo la cifrada.

**`Retry-After`.** Un 429 con `Retry-After` de 0 a 30 segundos (solo segundos enteros) se espera una vez y se reintenta; si falta, es una fecha, es mayor o el reintento vuelve a dar 429, falla con `rate_limited` y la pasada se corta. La espera es inyectable (`syncRailway({ sleep })`) para que el test no duerma.

El texto de las dos consultas (`PROJECTS_QUERY`, `USAGE_QUERY`) está aislado arriba de `railway.ts`; la forma es la confirmada el 2026-12-09 con la introspección pública y la CLI oficial (`usage(workspaceId, startDate, endDate, measurements, groupBy: [PROJECT_ID, SERVICE_ID], includeDeleted: true)`). Si la API deja de aceptar `workspaceId` en `usage` o las unidades no coinciden con 0013, hay que escalar (spec de la T54).

## INF-D2. La conexión: una fila, el token cifrado con AAD, validado al conectar

`inf_connection` tiene una sola fila (`id = 1`, con un `check`). `token_enc` va cifrado con `platform/crypto` y AAD `inf_connection:1:token`; ninguna lectura devuelve el token ni su cifrado (`connection` y `lastSync` proyectan columnas, no la fila).

`connectRailway` valida el token como se usará: lista los proyectos del workspace y pide el uso de un día (ayer UTC). Si cualquiera falla, `InvalidInputError` con `token` igual al código del fallo y nada guardado. Si vale, en una transacción guarda la fila, sustituye la caché de proyectos con la lista ya leída (INF-D4) y audita `infra.connect_railway` con los nombres de campo (`token`, y `workspaceId` si cambió); después encola `infra.sync` (el relleno desde el primer día del mes anterior lo hace el trabajo). Si la cola falla, la conexión ya está hecha y el trabajo horario lo recoge: se registra el código en el log y no se falla la orden.

**Reconectar.** Con el mismo `workspaceId` (cambio de token) se conserva el punto de sincronización. Con otro se reinicia (`synced_through = null`) y se sustituye la caché de proyectos, **pero solo si ningún cliente tiene vínculos**: mientras exista alguna fila en `inf_client_links`, `InvalidInputError` en `workspaceId` con el código `workspace_has_links` y no se cambia nada. Los vínculos apuntan a proyectos del workspace anterior y, sin ese rechazo, el relleno del nuevo reescribiría los días de la ventana sin ellos y esos clientes pasarían a 0 en silencio. El admin desvincula primero. El uso guardado del workspace anterior se queda en `inf_usage_daily`: ya no está vinculado a nadie, así que no cuenta para ningún cliente. **Desconectar** borra la fila entera, token incluido: los datos de uso y la tabla de precios se quedan, y sin fila el trabajo no hace nada. Una conexión nueva a un workspace que ya se había sincronizado vuelve a rellenar desde el primer día del mes anterior, sobrescribiendo con lo mismo.

**Hueco de la spec cubierto con lo mínimo:** la spec pide sincronizar «desde el último día sincronizado con éxito» pero `inf_connection` no tenía dónde guardarlo. Se añade `synced_through date`: el último día cuyas filas se guardaron, que la pasada siguiente vuelve a pedir (incluido, porque el día en curso está a medias). Solo avanza (`greatest`).

Si el token ya no se puede descifrar (cambió `BUBBLECHAT_SECRET_KEY`), la sincronización queda `failed` con `token_unreadable`.

## INF-D3. Medidas, unidades y lo que la API devuelve de más

Se piden cinco medidas: `CPU_USAGE` (vCPU·minuto), `MEMORY_USAGE_GB`, `DISK_USAGE_GB` y `BACKUP_USAGE_GB` (GB·minuto) y `NETWORK_TX_GB` (GB). El validador de `measurement` acepta cualquier texto corto, no el enum de Railway, para que una medida nueva (`CPU_USAGE_2`, `NETWORK_RX_GB`...) no rompa la sincronización: lo que no es una de las cinco se ignora y se registra `infra.unknown_measurement` (`warn`), una vez por medida y pasada, con el nombre en `data.measurement` solo si cumple `^[A-Z][A-Z0-9_]{0,63}$` (es texto de un tercero; si no, sin datos).

) comparten una clave y un evento sin datos, para no guardar texto de un tercero. Una pasada registra como mucho 10; el resto se avisa en las siguientes. Pasadas 50 medidas distintas, no se avisa de más.

**Cantidades acotadas.** El `value` de una medida conocida va de 0 a 1e11 (la columna admite hasta 1e12) y la suma de las filas con la misma clave se comprueba contra el mismo tope antes de llegar a la base. Un valor fuera de rango es `invalid_response`: la pasada se corta, el día no se guarda, la conexión queda `failed` con su evento y la frescura lo muestra. Un dato corrupto no se guarda ni se salta, porque saltarlo infracobraría en silencio.

- Una fila sin `projectId` no es de ningún cliente: se ignora sin evento (no hay a quién atribuirla ni qué corregir).
- Un `serviceId` nulo se guarda como `''`, el mismo marcador que «todo el proyecto» en los vínculos, de modo que un vínculo de proyecto entero la cuenta y uno de servicio no.
- Las filas de un día con la misma clave (proyecto, servicio, medida) se suman antes de guardar; un valor negativo o por encima del tope, `invalid_response` (arriba).
- `quantity` es `numeric(20,8)`: el `Float` de la API pasa a texto y Postgres redondea a 8 decimales.

## INF-D4. La caché de proyectos se sustituye entera

`inf_projects` guarda cada proyecto y su lista de servicios (JSONB `[{ id, name, deleted }]`) para que el admin elija sin teclear ids. Se pide con `includeDeleted: true`: un proyecto o servicio borrado puede tener uso facturable del mes y debe poder vincularse. **Desviación de §3.3:** los servicios llevan `deleted`, para poder marcarlos en el panel sin descartarlos. Cada lectura (al conectar o con `refreshProjects`) sustituye la caché entera en una transacción; los vínculos que apuntan a un proyecto que ya no aparece se conservan. La lista de proyectos se sigue por `pageInfo` de 100 en 100, con un tope de 20 páginas (`too_many_projects`). Los nombres (de proyecto y de servicio) son texto de un tercero: se les quitan los caracteres de control (un NUL no cabe en un `text` de Postgres) y los sustitutos sueltos, y se cortan a 200 caracteres sin partir un par. Los servicios de un proyecto no se paginan: si un proyecto tuviera más de los que la API devuelve por defecto, se podría vincular el proyecto entero, que cuenta todo su uso, pero no los servicios que falten.

## INF-D5. Vínculos: nada se cobra dos veces

`inf_client_links` es único por `(project_id, service_id)`, con `''` para el proyecto entero. `linkClient` **reemplaza** los vínculos del cliente, en una transacción que bloquea con `for update` primero la fila de `inf_connection` y después las filas de `inf_projects` de los proyectos implicados, en orden de id, antes de leer los vínculos de los demás: así dos vínculos concurrentes se ordenan y el segundo ve el primero. `connectRailway` y `refreshProjects` toman también primero la fila de la conexión antes de sustituir la caché, con el mismo orden para todos: ni se esperan en círculo (deadlock) ni un vínculo ve la caché a medio sustituir (un `unknown_project` espurio). Reglas, con su error en `links.<i>.projectId` o `links.<i>.serviceId`:

- el proyecto debe estar en la caché (`unknown_project`) y el servicio en su lista (`unknown_service`);
- un proyecto entero de un cliente excluye que otro cliente vincule el proyecto o cualquier servicio suyo (`project_taken`), y al revés; un servicio no va a dos clientes (`service_taken`);
- **dentro del mismo cliente** tampoco se mezclan un proyecto entero y un servicio suyo (`mixed`), ni se repite un vínculo (`duplicate`): el SQL de `dailyCost` uniría dos veces las filas de ese servicio. La spec solo habla de otros clientes; esto es lo mínimo para que la suma no se duplique.

El cliente debe tener la fuente `railway` (`source: not_railway`): vincular sin fuente dejaría vínculos que `dailyCost` ignora. `setClientSource` con `manual` **borra los vínculos del cliente** en la misma transacción (y los nombra, `links`, en la auditoría): contarían para nada pero seguirían reservando sus proyectos frente a otros clientes. `linkClient` lee la fuente con `for share`, así que si ambas órdenes coinciden la segunda espera a la primera y no quedan vínculos bajo una fuente manual. Con `railway` el importe y la moneda manuales son `unexpected`. El importe manual es un texto decimal de 0 a 10 cifras enteras y hasta 2 decimales, y `EUR` o `USD`; se guarda en `numeric(12,2)` y se compara normalizado a 2 decimales (`49.9` y `49.90` son lo mismo, y no se audita un guardado sin cambios).

## INF-D6. La sincronización: por día, una transacción cada uno

`syncRailway({ sleep?, now? })` pide el uso de cada día UTC (`startDate` = el día a las 00:00Z, `endDate` = el siguiente) desde el **día anterior** a `synced_through`, o desde el primer día del mes anterior si no hay, hasta hoy, y reescribe cada día en su transacción: bloquea la fila de `inf_connection`, comprueba que sigue siendo el mismo workspace que se leyó, borra y vuelve a insertar las filas del día y avanza `synced_through`. Si la conexión desapareció o cambió de workspace mientras se leía, no escribe nada y la pasada acaba sin tocar el estado. El bloqueo ordena dos pasadas a la vez (la segunda reescribe tras la primera); la lectura es anterior a la transacción, así que si dos pasadas leyeran en momentos distintos, la última en escribir gana, aunque su dato sea el más viejo. Es un límite aceptado: el trabajo es `stately` (una pasada en cola o en curso absorbe el envío siguiente, del cron o de `syncNow`), y solo dos llamadas directas a `syncRailway` (la CLI) podrían cruzarse.

**Tope de 62 días.** Una pasada pide como mucho 62 días (el mes anterior y el actual suman 62 como máximo) y nunca anteriores a hoy − 61: Railway solo garantiza 90 días, y pedir uno más viejo de lo que guarda lo reescribiría vacío. **Por qué el día anterior.** Railway puede completar los datos de un día después de que acabe, y la pasada de las 00:20 deja `synced_through` en el día que acaba de empezar: sin volver un día atrás, el último rato del día anterior quedaría como estaba a las 23:20 para siempre. Es lo mismo que hace el cuadre de OpenRouter, que vuelve a cuadrar anteayer. La ventana sigue acotada por el tope de 62 días y por hoy. Un hueco mayor es un dato perdido, no uno que haya que seguir intentando.

**Fallos.** Un error de Railway (o de la base de datos: `internal`) corta la pasada, conserva los datos, deja la conexión `failed` con `last_error_code` y registra `infra.sync_failed` (`warn`, con el código) solo si no estaba ya `failed`: una vez hasta el siguiente éxito. La pasada siguiente sigue desde el último día bueno. Un éxito completo la deja `ready` y sin código. El manejador no lanza por lo que hagan Railway o la base (leer la conexión, pedir y guardar cada día y la marca final de éxito están dentro del mismo manejo): devuelve `{ days, failed? }`, con `internal` si fue la base; si ni la conexión se puede leer, no hay fila donde dejar el estado, y solo queda el código en el log.

`infra.sync`: `cron` `20 * * * *` (a los :20 de cada hora), `stately`, sin reintentos (la hora siguiente retoma), caduca a la hora.

## INF-D7. Precios con vigencia

`inf_prices` (`measurement`, `usd_per_unit numeric(16,12)`, `effective_from`) se inicializa en la migración con los precios publicados convertidos con exactitud a la unidad de cada medida y redondeados a 12 decimales por la columna: CPU 20/43.200 = 0,000462962963 por vCPU·minuto, memoria 10/43.200 = 0,000231481481 por GB·minuto, disco y copias 0,15/43.200 = 0,000003472222 por GB·minuto y salida 0,05 por GB, todos con `effective_from = 1970-01-01` para que el relleno hacia atrás tenga precio (0013). El precio de un día es el último cuyo `effective_from` no pasa de ese día.

`setPrice` solo acepta medidas conocidas, un importe como texto decimal con hasta 12 decimales (4 enteros) y una fecha real; `effectiveFrom` no puede ser anterior al primer día del mes UTC en curso (`past_month`), para no tocar meses cerrados. Una fecha igual a una existente la sustituye. Se audita con los nombres de campo, no el precio.

## INF-D8. `dailyCost`: el canal sin `Scope` de `billing`

`dailyCost({ from, to, clientIds })` no recibe `Scope`: `billing` comprueba el ámbito antes y solo entrega al cliente su total (la misma regla que `models.dailyCostByClient`, MDL-D8). Devuelve una entrada por cliente pedido, en el orden pedido:

- `{ source: "none" }`: sin fuente, o con fuente `railway` pero sin ningún vínculo todavía. No es 0: la infraestructura no se conoce, y un cliente a medio configurar no debe pasar por coste real;
- `{ source: "manual", amount, currency }`: el importe mensual en su moneda, para contarlo entero en el mes;
- `{ source: "railway", days: [{ day, usd }] }`, con al menos un vínculo: por cada día con uso, cantidad × precio vigente ese día, sumado en SQL con `numeric` y devuelto como texto. `usd` es **nulo** si alguna medida usada ese día no tiene precio vigente: el día está «sin precio» y nunca vale 0. Un día sin uso no aparece y vale 0.

Un vínculo de proyecto entero cuenta todas las filas del proyecto (las de `service_id = ''` incluidas); uno de servicio, solo las de ese servicio. El rango es de 1 a 366 días UTC, ambos incluidos. El dinero nunca pasa por `Number`.

**Pendiente de la T52:** el mecanismo `consumers` de `owners.json` lo añade la T52, aún sin integrar. Hasta entonces `dailyCost` está declarado como un canal normal y nadie fuera de `infra` lo importa; al rebasar sobre la T52 hay que declararlo `consumers: ["billing"]`.

## INF-D9. Ámbito, auditoría y eventos

Cada orden y lectura con `Scope` empieza por `assertAdmin`. Las órdenes que cambian configuración llaman a `audit.record` dentro de su transacción, con nombres de campo y nunca valores, importes ni el token: `infra.connect_railway` y `infra.disconnect_railway` (sujeto `railway_connection`), `infra.set_client_source` y `infra.link_client` (sujeto `infra_client`, con el cliente) e `infra.set_price` (sujeto `infra_price`, con la medida). `refreshProjects` y `syncNow` no cambian configuración y no se auditan. Los eventos son `infra.sync_failed` y `infra.unknown_measurement`; todos tienen etiqueta `es`/`en`. Los errores de las órdenes llevan solo códigos.

## Tests

`infra.int.test.ts` corre el núcleo contra Postgres y un Railway simulado (`internal/test-kit.ts`: comprueba el `Authorization`, responde proyectos paginados y el uso por día, 429 con `Retry-After`, la denegación con 200 y un modo que repite el token). Cubre: conexión válida e inválida, sincronización desde el último día bueno tras un hueco, relleno inicial con el precio de 1970, tope de 62 días, fallo con evento único, 429 con `Retry-After` sin dormir, medida desconocida, vínculos que se pisan (también dos a la vez), precios con vigencia, importe manual en EUR y USD, `dailyCost` con dos clientes, un día sin precio y la fuga del token. El guardián 5 comprueba las lecturas de solo admin; los metatests de importaciones, tablas, migraciones y canales cubren el resto de la estructura.
