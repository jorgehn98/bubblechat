# Núcleo `catalogue`: registro de decisiones

Nivel 3, prefijo `cat_`. Importa solo `bots` (`ownerOf` y `getBot`) y la plataforma (`csv`, `db`, `domain`, `audit`, `events`). Canales: `getCatalogue`, `listRows`, `similarRows`, `getRow`, `exportCsv` (admin y cliente; `listRows`, `similarRows`, `getRow` y `getCatalogue` en el guardián 5), `upsertRow`, `deleteRow`, `updateColumns`, `previewImport`, `reviewImport`, `getImport`, `applyImport` (admin y cliente), `setAgentEnabled` (solo admin), `agentStatus`, `search` y `getByRef` (`agent`), más `CATALOGUE_LIMITS` e `ImportFileError`.

Cada bot tiene como mucho un catálogo: columnas libres que salen de las cabeceras de un CSV, filas con una referencia única y una búsqueda tolerante a erratas y a referencias parciales.

## CAT-D1. Una sola normalización, al escribir y al consultar

`internal/normalize.ts` es el único sitio que decide cómo se normaliza, y lo usan tanto las escrituras como las consultas:

- `ref_norm`: NFKC, minúsculas, espacios colapsados y recortados. Conserva acentos y puntuación. Es único por bot.
- `ref_compact`: la referencia con solo letras y dígitos, en minúsculas y sin acentos (NFKD sin marcas combinantes). Sirve para coincidencias parciales y para el parecido por trigramas.
- `search_text`: los valores de las columnas **buscables y visibles para el agente**, plegados igual (minúsculas, sin acentos, espacios colapsados) y unidos con un espacio. Una columna oculta al agente no se busca nunca, ni en la búsqueda del agente ni en la del panel: si se buscara, el agente podría averiguar qué contiene (un coste, una nota interna) probando textos. Cambiar cualquiera de los dos indicadores de una columna reconstruye el `search_text` de todas las filas (`updateColumns`).

Se calculan en la aplicación y no en columnas generadas (`jsonb_each_text` no vale en una columna generada, y así no hace falta `unaccent`). Un cambio de referencia de una fila (`upsertRow` con `rowId`) reescribe también `ref_norm` y `ref_compact`. Si cambia la normalización, hay que recalcular `ref_norm`, `ref_compact` y `search_text` de todas las filas: es una migración de datos, no solo de código.

Todo texto que entra (celdas, cabeceras, valores del editor) pasa antes por `cleanText`: sin NUL (Postgres no lo admite en `text`) y sin sustitutos sueltos (`jsonb` los rechaza), que se cambian por U+FFFD.

## CAT-D2. Qué se guarda de una fila

`data` (jsonb) guarda solo los valores no vacíos, por clave de columna, **incluida la referencia** bajo la clave de referencia; `ref` repite esa referencia tal como se escribió (sin normalizar ni recortar: la ida y vuelta del CSV tiene que devolver exactamente lo mismo). Una referencia solo de espacios es una fila sin referencia. `content_hash` es el SHA-256 del JSON canónico de `data` (claves ordenadas, sin vacíos).

Las claves de columna son el texto de la cabecera recortado. Una cabecera vacía, de más de 120 caracteres, repetida sin distinguir mayúsculas o igual a `__proto__` es `bad_header` (línea 1). Las demás, incluso `constructor` o `toString`, son columnas normales: toda lectura de `data` va por `Object.hasOwn`.

## CAT-D3. La diferencia es una función pura

`internal/diff.ts` compara las filas del fichero con las del catálogo por `ref_norm`, sin base de datos ni reloj, y devuelve los recuentos, las líneas con error y lo que hay que escribir. Reglas:

- **Iguales:** todas las columnas del fichero (y la referencia tal como está escrita) valen lo mismo que lo guardado. Una referencia que solo cambia en mayúsculas cuenta como **actualizada** y se queda con la grafía nueva.
- **Sin referencia:** se ignoran y se cuentan con su línea. **Más celdas que la cabecera** (`column_count`), **referencia de más de 200 caracteres** (`ref_too_long`, también tras normalizar) y **referencia repetida tras normalizar** (`duplicate_ref`, con todas sus líneas) bloquean la aplicación. Una fila con error, o repetida, no entra en ningún recuento, pero tampoco se considera ausente: no se borra la fila del catálogo con esa referencia. Con **menos celdas** se rellena con vacío y no bloquea; como eso puede vaciar valores guardados (un fichero truncado), la diferencia devuelve las líneas que va a escribir así (`shortLines`, sin las ignoradas ni las que tienen error) y la vista previa avisa de cuántas y cuáles son.
- **Columnas:** una cabecera que solo difiere en mayúsculas de una columna existente escribe en esa columna (no nace otra). Las nuevas se añaden al final con etiqueta igual a la clave, visibles para el agente y buscables. Una columna que el fichero no trae **conserva sus valores**; `removeMissingColumns` la quita del catálogo y de **todas** las filas: la diferencia ya saca las columnas de las filas que reescribe, y `applyImport` pasa después `rewriteRows` sobre el resto (las que el fichero deja igual y las que no trae), que también reconstruye su `search_text`; esas filas no cuentan como actualizadas. El catálogo no puede pasar de 60 columnas tras aplicar.
- **Ausentes:** `deleteMissingRows` borra las filas que el fichero no trae; si son más del 30 % de las actuales (estrictamente más), `applyImport` exige `confirmLargeDelete`. Un fichero con solo la cabecera es válido (0 filas) y, con borrar ausentes, vacía el catálogo previa confirmación.
- **Referencia:** con filas en el catálogo la columna de referencia queda fijada a `ref_key` (un fichero sin ella es `missing_ref_column`); con 0 filas se puede elegir, y cambiar. Por defecto, la cabecera que parece una referencia (`ref`, `referencia`, `reference`, `sku`, `code`, `código`, `cod`, `id`) o la primera. La columna de referencia es siempre visible para el agente y buscable.
- **Atajo por hash:** si el fichero trae todas las columnas del catálogo, «igual» se decide solo con `content_hash` y no se cargan los `data` de las filas actuales; si falta alguna, se comparan las columnas del fichero valor a valor. Los dos caminos tienen que dar lo mismo y hay un test unitario que lo comprueba.

## CAT-D4. Importación preparada, caducidad y obsolescencia

`previewImport` lee el fichero con `platform/csv` (`unescapeFormulas`), calcula la diferencia y guarda **una** importación preparada por bot (`cat_imports.bot_id` es la clave primaria; la siguiente vista previa la sustituye, aplicada o no, y el `id` propio cambia). Guarda las filas ya parseadas, las opciones, la vista previa (que es lo que devuelve `getImport`), la versión base y `expires_at` (una hora, con el reloj de la base de datos). Las preparadas que caducan sin aplicarse las borra un barrido diario (CAT-D14).

- Las lecturas que solo pintan la vista previa (`getImport` y las relecturas tras `previewImport` o `reviewImport`) no cargan `rows` (hasta 20 MB de celdas): solo lo hacen `reviewImport` y `applyImport`, que recalculan. Los `lines` de un `duplicate_ref` se acotan a 20 en la vista previa.
- `stale` se calcula al leer: `expired` si pasó la hora, `changed` si `version` del catálogo ya no es la base, `null` si está aplicada.
- `reviewImport` recalcula con otras opciones contra el catálogo de ahora y mueve la base a la versión actual (es también el «reintentar» tras `changed`). No alarga la hora.
- `applyImport` comprueba, en este orden: `import_expired`, `stale_import`, `options_changed`, `import_blocked`, `too_many_rows`, `catalogue_too_large` y la confirmación del borrado grande (`InvalidInputError({ confirmLargeDelete: "required" })`). Desde `import_blocked` salen de la vista previa guardada; después vuelve a derivar la diferencia de las filas guardadas (la versión no se movió, así que es la misma) y, por si acaso, si los recuentos no coinciden falla con `stale_import` sin escribir nada.
- Aplicada, la fila de `cat_imports` se queda con `status = applied` y el `result`, y vacía `rows`: aplicarla otra vez devuelve el resultado y no cambia nada (aunque lleguen dos aplicaciones a la vez: la segunda espera al bloqueo y encuentra el resultado). Una importación sin aplicar y caducada la borra el barrido diario (CAT-D14).
- Además del contrato: `ImportPreview.exceedsRowLimit` avisa en la vista previa de que el catálogo pasaría de 50.000 filas, y `reviewImport` de una importación ya aplicada es `ConflictError("import_applied")`.

## CAT-D5. Bloqueo por bot y versión

Toda escritura (`upsertRow`, `deleteRow`, `updateColumns`, `setAgentEnabled`, `applyImport`) abre una transacción y toma `pg_advisory_xact_lock(24001, hashtext(botId))` antes de leer nada, y termina subiendo `cat_catalogues.version`. La vista previa y su revisión toman el mismo bloqueo mientras leen las filas y guardan la versión base, para que ambas coincidan. Por eso una edición y una importación nunca se mezclan: la que llega segunda ve la versión nueva (y la importación falla con `stale_import`, no pisa nada). Una orden que no cambia nada (mismo valor, columnas iguales) no escribe, no sube la versión y no audita. **`setAgentEnabled` no sube la versión**: no cambia filas ni columnas, y no debe dejar obsoleta una importación preparada (sí audita cuando cambia el valor).

El registro `cat_catalogues` nace vacío (versión 0) con la primera escritura o la primera vista previa; antes de eso las lecturas devuelven un catálogo vacío por defecto (`agentEnabled: true`).

## CAT-D6. Lecturas del agente sin ámbito

`agentStatus`, `search` y `getByRef` reciben el id del bot y no un `Scope`, como `bots.agentConfig` (BOT-D8): el widget no tiene sesión de panel y llega con un bot que el servidor ya autorizó. **Son solo para `agent`**; ninguna pantalla del panel debe usarlas (las suyas son `getCatalogue`, `listRows` y `getRow`, con ámbito). Por no estar acotadas no van en el guardián 5. Un id mal formado o desconocido da `null` (`agentStatus`) o resultados vacíos. La consulta pasa por `cleanText` (sin NUL ni sustitutos sueltos) y una que se pliega a nada (solo marcas combinantes) no busca; un `limit` que no es un número finito vale el máximo. No miran `agentEnabled`: decide `agent` con `agentStatus` si ofrece la herramienta. Solo ven las columnas visibles para el agente, por su etiqueta (si dos etiquetas coinciden, la segunda lleva su clave entre paréntesis), con valores de hasta 5 000 caracteres (el máximo de una celda, así que no se cortan; antes eran 500, y el dueño lo subió el 2026-12-10) y sin los vacíos.

**Señal de aborto.** `search` y `getByRef` aceptan `abortSignal` (la de la llamada a la herramienta, que `agent` les pasa, como `knowledge.search`): con la señal ya disparada no leen nada y contestan vacío (`{ total: 0, rows: [] }` o `found: false`), y se vuelve a comprobar entre una lectura y la siguiente. Una consulta que ya está corriendo no se cancela, porque `cancel()` del controlador no es accesible a través de drizzle: la acota el `statement_timeout` de `search`. Si deja de bastar, el camino es cancelar el backend con `pg_cancel_backend` desde otra conexión.

`agentStatus` devuelve además `language: "es" | "en" | null`: el catálogo no tiene campo de idioma (ni se añade una migración o un ajuste), así que se **adivina** con `guessLanguage` (función pura, `internal/language.ts`) a partir de las etiquetas visibles y de los valores visibles de las primeras 10 filas por `ref_norm` (un recorrido de índice con `limit 10` y el mismo `statement_timeout` local que `search`, en paralelo al recuento; si esa lectura falla o salta el tiempo, `language` es `null` y el turno sigue). Es una **heurística**, no un detector de idiomas: cuenta palabras funcionales y de catálogo de cada idioma (las que valen igual en los dos, como «a», «on» o «color», no están). Un texto solo es español si tiene al menos una palabra que el portugués, el catalán y el francés no comparten (`con`, `sin`, `los`, `las`, `negro`, `acero`…, sin «y», que en inglés es una letra de códigos como «Y-piece»), una ñ, «¿» o «¡»; las palabras que sí comparten (`de`, `la`, `el`, `un`, `una`, `para`, `por`…) y las vocales con tilde solo suman peso cuando eso se cumple. Gana el idioma que tenga al menos 2 palabras y el doble que el otro. Si no, o si el agente no usa el catálogo (`enabled: false`), es `null` y la descripción de `search_catalogue` lleva la instrucción genérica (AGT-D11). Solo se devuelve español o inglés, los idiomas del producto: un catálogo en otro idioma suele quedar en `null`, pero no está garantizado. `agent` lo usa para decir en la descripción de `search_catalogue` en qué idioma escribir la consulta (AGT-D11).

## CAT-D7. Límites

`CATALOGUE_LIMITS`: 20 MB, 50.000 filas, 60 columnas, celdas de 5.000 caracteres, referencias de 200, etiquetas de 120 y 80 MB de datos por catálogo (CAT-D16). Los cuatro primeros los aplica `parseCsv` (el que llama debe además acotar el cuerpo antes de leerlo entero) y salen como `ImportFileError` (`too_large`, `too_many_rows`, `too_many_columns`, `cell_too_long`); `CsvError` `empty` es `empty_file` y `unsupported_encoding`, `bad_encoding`. `upsertRow` y `applyImport` rechazan pasar de 50.000 (`too_many_rows`); la base repite el tamaño de la referencia con un `CHECK`. La vista previa de una cabecera nueva que llevaría el catálogo por encima de 60 columnas es `too_many_columns`.

## CAT-D8. Exportar y volver a importar da todo «igual»

`exportCsv` escribe con `toCsvRecords` (BOM, CRLF, comillas y neutralización de fórmulas con un `'`; los números como `-5` no se tocan) las claves de columna como cabecera, la referencia primero, y las filas por `ref_norm`. La importación deshace ese único `'`. Un test hace la ida y vuelta con `=HYPERLINK(…)`, `-5`, `'=…`, `;`, `,`, tabuladores, saltos de línea y acentos en los tres separadores. Antes de la primera importación no hay columnas y `exportCsv` lanza `ConflictError("no_columns")` (para un bot que el ámbito no ve devuelve `null`). El nombre es `catalogue-<bot>.csv` en ASCII.

## CAT-D9. Búsqueda del agente por niveles

`search` es una sola consulta con seis niveles, de mejor a peor; una fila cuenta una vez, en su mejor nivel, y cada nivel trae como mucho 100 candidatos:

1. `ref_norm` igual a la consulta normalizada.
2. `ref_compact` igual a las letras y dígitos de la consulta.
3. `ref_compact` que empieza por ellas (ordenado por longitud).
4. `ref_compact` que las contiene (índice trigramas, con 3 o más caracteres).
5. `search_text` contiene todas las palabras (las 8 primeras; el tope es solo de este nivel: el 6 compara la consulta entera), ordenadas por `word_similarity` y no por referencia.
6. `word_similarity` de la consulta contra `search_text` ≥ 0,4 (`set_config('pg_trgm.word_similarity_threshold', '0.4', true)` dentro de la transacción), que perdona una o dos erratas.

Una fila que contiene todas las palabras es mejor respuesta que una solo parecida, así que el nivel 5 va antes que el 6 (al revés, el difuso llenaba siempre las 8 plazas con otras potencias, temperaturas y colores, y las filas con todas las palabras no entraban: pasó con «downlight negro 15W 3000K» en el catálogo real). El difuso rellena lo que falte con la guarda de siempre, y una consulta con errata, que no tiene ninguna fila con todas sus palabras, se contesta solo con él.

**Cantidad y unidad.** El texto guardado no tiene una forma fija para «15 W»: puede venir como «15 W» en una columna y como «15W» en una descripción. Por eso `queryTerms` (en `internal/normalize.ts`) da a cada palabra de la consulta que sea un número seguido de letras (hasta 4), pegado («15w») o en dos palabras («15 w»), sus dos grafías, y los niveles 5 y 6 las prueban: el 5 con «contiene la pegada o la separada» por cada cantidad y el 6 con la consulta entera escrita de las dos maneras (cuenta la mejor puntuación; el 5 puntúa igual). Es solo de la consulta: `search_text` no cambia y no hace falta recalcular filas. Cuesta una segunda comparación de trigramas cuando las dos grafías difieren (unos 250 ms frente a unos 150 ms en 7.000 filas sintéticas para el peor caso, con 100 candidatos). Un número seguido de una palabra corta («2 led») también se prueba pegado («2led») además de tal cual. El predicado de cada nivel va entre paréntesis dentro de su CTE (`candidatesOf`), junto al filtro del bot y la guarda: `sql.join` no añade paréntesis, y un nivel con un `or` sin ellos se saltaba el filtro del bot (filtraba filas de otro bot; un test con dos bots lo cubre). La consulta corre con `statement_timeout` local de 3 s (`SEARCH_STATEMENT_TIMEOUT_MS`, puesto con `set_config(…, true)` como el umbral de trigramas): una consulta pensada para casar muchas filas recorre hasta 50.000 en los niveles difusos, y los 10 s de la herramienta del agente solo dejan de esperar, no cancelan la consulta en Postgres. Si salta, `search` lanza `Error("Catalogue search failed: 57014")` (solo el código, sin la consulta del visitante, que el error del driver llevaría) y la herramienta lo convierte en `tool_failed` (AGT-D8). Sigue sin distinguir «15 w» dentro de «115 w»: es una subcadena, como el resto del nivel.

Un nivel solo se ejecuta mientras los anteriores sumen menos de 8 filas distintas (un filtro de una vez en la propia consulta: no se escanea, no solo se vacía), de modo que una referencia exacta no paga la búsqueda difusa. Una consulta que normaliza a menos de 3 caracteres solo usa los niveles 1 a 3. `total` son los candidatos de los niveles que se ejecutaron: es un mínimo cuando un nivel llega a 100. **`similarRows`** es la lectura con ámbito para el «quizás quisiste decir» del panel: hasta 20 filas por parecido de trigramas de `ref_compact` (umbral 0,3) o de `search_text` (`word_similarity` ≥ 0,4), con las mismas reglas y columnas que el agente (de ahí que no vea las ocultas), sin cursor ni total. La página la usa solo cuando `listRows` con búsqueda no da filas en la primera página, y avisa de que no son coincidencias. Una búsqueda de menos de 3 caracteres, un bot que el ámbito no ve o sin parecidos dan una lista vacía. `getByRef` busca por `ref_norm` exacto y, si no, sugiere hasta 3 referencias por `similarity` de `ref_compact` (umbral 0,3, con 3 o más caracteres).

## CAT-D10. Ámbito, cursores y totales

Cada orden y lectura del panel comprueba el bot con `bots.ownerOf(botId)` contra el `Scope` fuera de la transacción (es tabla de otro dueño; un bot no cambia de cliente ni desaparece): un bot desconocido, mal formado o de otro cliente es `NotFoundError` en las órdenes y `null`, página vacía con total 0 o `null` en las lecturas, idéntico en los tres casos. `getRow` saca el cliente del `cat_catalogues` de la fila en la misma consulta. El cursor de `listRows` es `[ref_norm, id, "<cliente>:<bot>"]` en base64url: ligado al cliente del usuario (vacío para el admin) y al bot, con el id comprobado como uuid antes de llegar a Postgres; uno ajeno o mal formado es `InvalidCursorError` (el de la plataforma), con el bot visible o no. La búsqueda de `listRows` es una subcadena normalizada de `ref_norm` o de `search_text`, escapada con `containsPattern`; el orden es el de la intercalación de la base de datos sobre `ref_norm`, no el binario. Guardián 5: `catalogue.listRows` en `scopedReads`; `catalogue.getRow`, `catalogue.getCatalogue` y `catalogue.similarRows` en `scopedLookups` (esta última no es paginada: se registra por el id del bot, con una búsqueda que coincide con todo lo sembrado, y un bot ajeno o mal formado tiene que responder igual que uno inexistente).

## CAT-D11. Auditoría y eventos

Cada orden que cambia algo llama a `audit.record` en su transacción, con sujeto `{ type: "catalogue", id: botId, clientId }` y solo nombres de campo fijos: `catalogue.row_create`, `row_update`, `row_delete` (`row`), `catalogue.columns_update` (`columns`, `removedColumns`), `catalogue.agent_enable` y `agent_disable` (`agentEnabled`) y `catalogue.import_apply` (`rows`, y `columns` si hubo columnas nuevas o quitadas). Nunca valores ni claves de columna (son texto libre). Los recuentos de la importación van como datos de un evento `info` `catalogue.import_applied` (`platform/events`, en la misma transacción), con `inserted`, `updated`, `unchanged`, `deleted`, `ignored` y `durationMs`, sin valores. `previewImport` y `reviewImport` no auditan: solo preparan, no cambian el catálogo.

## CAT-D12. Claves foráneas y datos del cliente

`cat_catalogues.bot_id` y `client_id` apuntan a `bot_bots` y `cli_clients` con `ON DELETE restrict`, escritas a mano en la migración (un núcleo no importa el esquema de otro); `client_id` se copia de `bots.ownerOf` al crear. `cat_rows` y `cat_imports` cuelgan de `cat_catalogues` con borrado en cascada (misma tabla de dueño, así que van en el esquema). El catálogo no es dato personal, pero un cliente puede haber metido cualquier cosa en las celdas: ningún log, evento ni auditoría lleva valores.

## CAT-D13. El usuario del cliente decide qué columnas ve el agente

Qué columnas del catálogo ve el agente lo decide el usuario del cliente, con «Visible para el agente» en el diálogo de columnas (`agentVisible`); confirmado por el dueño el 2026-12-09 (T41, hallazgo H-27 del recorrido de T28). El cliente conoce su catálogo y sabe qué columnas son útiles o sensibles (costes, notas internas); el agente solo lee lo que se le deja ver y no propone ni cambia columnas, y si el catálogo se ofrece o no al agente lo decide el admin con `setAgentEnabled`. Por eso el sistema no oculta ni muestra columnas por su cuenta (ni por el nombre ni por el contenido): la única columna siempre visible es la de referencia (CAT-D2).

## CAT-D14. Barrido de las importaciones caducadas

El trabajo `catalogue.purge-stale-imports` (`purgeStaleImports`, cron `45 3 * * *` UTC, sin reintentos) borra las importaciones **preparadas** cuyo `expires_at` ya pasó, con la fecha calculada por la base (`now()`), y con ellas el fichero parseado (hasta 20 MB). Solo registra cuántas borró. Es un canal de trabajo: sin ámbito, devuelve `{ deleted }`.

- **Las aplicadas se quedan**, aunque hayan caducado (el diseño de etapa decía «las filas cuyo `expires_at` ya pasó»). Ya tienen `rows` vacío, hay como mucho una por bot y la siguiente vista previa la sustituye; sin ella, la página de su resultado diría que no se aplicó nada, porque para el panel una importación que no está es una caducada.
- **Una preparada borrada se comporta como caducada:** `getImport` devuelve `null` y revisar o aplicar es `import_expired`; la pantalla ya pinta las dos cosas igual y manda a subir el fichero otra vez.
- **No espera a nadie ni pisa trabajo en curso.** Vista previa, revisión y aplicación toman el bloqueo del bot (CAT-D5) y solo bloquean la fila de la importación en su última escritura: el barrido intenta ese mismo bloqueo (`pg_try_advisory_xact_lock`) y salta el bot si está ocupado, además de saltar las filas bloqueadas (`FOR UPDATE SKIP LOCKED`). Lo saltado se borra al día siguiente.

## CAT-D15. La exportación va por lotes y es de una sola versión

`exportCsv` devuelve el nombre y un generador: primero el BOM y la cabecera y después lotes de 1.000 filas por `ref_norm` (única por bot, así que basta como cursor y usa su índice). El permiso, la visibilidad del bot y `no_columns` se deciden antes de devolverlo, de modo que la ruta responde 404 o redirige antes de empezar el fichero; en memoria hay como mucho un lote.

Entre lotes no se mantiene ninguna transacción. Una `REPEATABLE READ` daría una foto fija, pero retendría una de las 10 conexiones del proceso mientras el navegador descarga, y un cliente lento podría agotarlas. En su lugar, después de leer cada lote se comprueba que `version` no se ha movido: si hubo una escritura (una edición, una importación, un cambio de columnas), el generador lanza, el stream falla y el navegador marca la descarga como fallida. Nunca sale un fichero que mezcle dos estados, que reimportado con «borrar las filas que no aparecen» podría borrar filas; el precio es repetir la descarga. Como la respuesta ya empezó, el fallo no puede llevar un texto: queda en el log del servidor.

## CAT-D16. Tope de bytes por catálogo

Los `data` de un catálogo suman como mucho 80 MB (`maxDataBytes`), medidos como `sum(octet_length(data::text))`. El valor es cuatro veces el fichero máximo: `data` repite la clave de cada columna en cada fila, y un fichero de 20 MB ocupa guardado entre 1,5 y 3 veces eso. Una tabla de 60 columnas con valores muy cortos puede pasarse aunque el fichero quepa: la vista previa lo dice.

- **Solo se rechaza lo que crece:** una escritura se niega si deja más del tope **y** más de lo que había (`exceedsDataLimit`). Un catálogo que ya pasaba el tope se sigue leyendo, buscando, exportando y borrando, y admite ediciones e importaciones que lo dejen igual o más pequeño.
- **Dónde:** `upsertRow` (solo suma el catálogo si la fila crece) y la importación, cuya diferencia calcula el tamaño resultante: `ImportPreview.exceedsSizeLimit` bloquea en la vista previa, donde todavía se puede marcar «borrar ausentes» o «quitar columnas», y `applyImport` responde `catalogue_too_large`. No es un `ImportFileError` porque depende de las opciones. `updateColumns` no comprueba nada: solo quita claves de `data`.
- **Sin contador:** el agregado no carga filas en la aplicación y con 50.000 filas y 70 MB tarda unos 90 ms, así que no hace falta mantener un total ni una migración. `storedBytes` calcula lo mismo en la aplicación para las filas que aún no están escritas (un test lo compara con Postgres).

## Códigos que debe tratar quien llama

- `ImportFileError(code, line)`: `too_large`, `too_many_rows`, `too_many_columns`, `cell_too_long`, `bad_encoding`, `empty_file`, `bad_header`, `unterminated_quote`, `missing_ref_column`.
- `ConflictError`: `no_columns`, `columns_changed`, `import_expired`, `import_applied`, `stale_import`, `options_changed`, `import_blocked`, `too_many_rows`, `catalogue_too_large`.
- `InvalidInputError.fields`: por clave de columna (`required`, `too_long`, `duplicate_ref`, `unknown_column`), `label.<clave>` (`required`, `too_long`), `remove` (`confirm_required`, `ref_column`, `invalid`), `refColumn` (`invalid`, `locked`), `confirmLargeDelete` (`required`), `search` (`too_long`).

## Medidas (local, Postgres 127.0.0.1:55432, datos sintéticos de 8 columnas)

Con 7.000 filas (CSV con `;`, saltos de línea y acentos): vista previa de 150 a 210 ms y aplicación de 500 a 820 ms la primera vez; la segunda importación del mismo fichero da 0 insertadas y 0 actualizadas (vista previa unos 90 ms y aplicación unos 50 ms); exportar, 20 a 45 ms. Con 50.000 filas: vista previa de 0,8 a 1,7 s y aplicación de 4,3 a 4,6 s. El test de integración `import-timing.int.test.ts` repite lo de 7.000 y exige menos de 30 s entre vista previa y aplicación.

## Limitaciones conocidas

- La comparación de una importación carga en memoria las filas actuales (hasta 50.000 y, si el fichero no trae todas las columnas, con sus `data`, acotados por CAT-D16). La exportación va por lotes.
- Los niveles 5 (todas las palabras) y 6 (difuso) calculan la similitud de todos los candidatos del nivel. Con 50.000 filas casi idénticas (todas con las mismas palabras) tardó de 1 a 2 s; con 7.000, unos 150 a 400 ms. Una referencia exacta o parcial tarda unos 5 ms. La herramienta del agente tiene 10 s.
- `total` de `search` es un mínimo cuando un nivel llega a 100 candidatos.
- La ruta de subida del panel procesa como mucho 2 ficheros a la vez por proceso: el resto se redirigen sin leer su cuerpo con `error=busy` (un código de la página, no del núcleo).
- Una importación preparada y caducada conserva sus filas hasta el barrido diario (CAT-D14) o hasta que otra vista previa la sustituya.
- Cambiar la columna de referencia exige vaciar antes el catálogo (la referencia es la identidad de las filas).
