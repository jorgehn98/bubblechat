# Núcleo `ingest`: registro de decisiones

Nivel 4, prefijo `ing_`. Es la puerta de entrada de las automatizaciones de un cliente (n8n, Make) para la API de carga. La credencial es una clave por cliente gestionada solo por el administrador; los recursos que usan los canales de `knowledge` y `catalogue` (nivel 3) importan esos núcleos; por eso vive en nivel 4. Importa `clients` (`clientStatus`), `knowledge` y `catalogue`; usa de la plataforma `audit`, `events`, `db`, `domain` y el limitador de ventana fija.

Canales actuales: los de administración `createIngestKey`, `regenerateIngestKey`, `revokeIngestKey` e `ingestKeyStatus` (reciben `Scope`, solo admin), los de ingesta `beginIngest`, `ingestDocument` e `ingestCatalogue` (sin `Scope`, la clave es la credencial) y `IngestUnauthorizedError`.

## ING-D1. Un núcleo propio, separado de `alerts` (2026-12-17)

La clave de ingesta es un ciclo de vida distinto de la clave de alertas: revocar una no revoca la otra, y la ingesta necesita llamar a `knowledge` y `catalogue`. Un núcleo nuevo de nivel 4 puede importar esos núcleos (nivel 3) y `clients` (0), y así la lógica de autenticación, límite y orquestación vive en un núcleo testeable, no en la ruta. `alerts` está en nivel 3 y no puede importar `knowledge` ni `catalogue`; `clients` está en nivel 0 y tampoco puede. Las rutas de composición no declaran tablas.

La tabla `ing_endpoints` tiene una fila por cliente y se escribe en una migración del owner `ingest`. `client_id` referencia `cli_clients(id)` con `ON DELETE CASCADE` escrito a mano en la migración (un núcleo no importa el esquema de otro): la clave no tiene sentido sin su cliente y un borrado manual del cliente no tiene que acordarse de ella.

## ING-D2. Una clave por cliente, como la de alertas (2026-12-17)

Cada cliente tiene como mucho una clave de ingesta, activa o revocada. Es `bcing_` más 32 bytes aleatorios en base64url (patrón `^bcing_[A-Za-z0-9_-]{43}$`); se guardan SHA-256 y los 12 primeros caracteres para reconocerla en el panel. Solo existe en claro en la respuesta de `createIngestKey` y `regenerateIngestKey` (`{ key }`); `ingestKeyStatus` devuelve estado, prefijo, creación, último uso y revocación, nunca la clave ni el hash, y `null` si el cliente nunca tuvo una.

- Crear con una clave activa es `ConflictError("key_exists")`; sobre una revocada la sustituye. Un cliente inexistente o mal formado es `NotFoundError`.
- Regenerar sustituye el hash de la clave activa en una sola sentencia y pone a cero el último uso; sin clave activa, `NotFoundError`.
- Revocar es definitivo e idempotente: revocar una revocada no cambia nada ni audita. Después se puede crear otra.
- El cliente archivado puede tener clave, pero la ingesta lo rechaza igual que una clave desconocida; al restaurarlo vuelve a valer.
- La clave va en `Authorization: Bearer`, nunca en la URL. Ni la clave ni su hash llegan a logs, eventos ni auditoría. Se auditan `ingest.key_create` y `ingest.key_regenerate` (campo `key`) e `ingest.key_revoke` (campo `revokedAt`), con sujeto `ingest_key` y el id de la fila.

## ING-D3. La credencial no es un `Scope`; `beginIngest` autentica y limita (2026-12-17)

Un `Scope` solo lo produce `access` y representa una sesión de panel con un usuario. Para la API no hay usuario de panel: se añade `ClientCredential { clientId, keyId }` en `src/platform/domain/credential.ts`, que no se llama `Scope` ni es asignable a él. Fabricar un `Scope` de cliente con el id de la clave mezclaría claves con usuarios del panel en `created_by` y en la auditoría; añadir un `kind` nuevo a `Scope` haría que los controles `scope.kind === "client"` existentes tratasen el tipo nuevo como admin.

`beginIngest({ key })` comprueba en este orden: el patrón de la clave antes de consultar la base, que la clave exista y no esté revocada (`endpointOf`), que el cliente esté activo (`clientStatus`), y el límite por clave. Ausente, mal formada, desconocida, revocada o de cliente archivado dan el mismo `unauthorized`. Si pasa, devuelve una sesión con `ClientCredential` más el hash de la clave autenticada y anota el último uso con una escritura condicionada al mismo hash, a una fila no revocada y como mucho una vez por minuto; si esa escritura falla se registra solo el código y la petición sigue. La ruta llama a `beginIngest` antes de leer el cuerpo, para no gastar memoria ni plazas de subida con claves no autorizadas. Justo antes de encargar la escritura de un documento o una importación, el núcleo vuelve a comprobar con `sessionIsActive` que la fila siga activa, con el mismo hash y con el cliente activo; si ya no vale, lanza `IngestUnauthorizedError` y la ruta responde `401` sin escribir nada.

## ING-D4. Límite por clave y ventana fija compartida (2026-12-17)

120 peticiones por minuto y clave, en una ventana fija en memoria (una réplica, como CNV-D5), por el id de la fila de la clave. Cuenta toda petición con una clave válida que pase el límite, también la que después se rechaza por el cuerpo o el bot; solo no cuenta la que rechaza el propio límite. El mapa guarda hasta 10.000 claves y, lleno, desaloja la ventana más antigua en vez de rechazar una clave nueva. El primer rechazo de cada ventana registra `ingest.rate_limited` (`warn`, `clientId`, sujeto `ingest_key` con el id de la fila, sin datos); los siguientes de la misma ventana, nada. No hay límite por IP para claves inválidas: 256 bits no se adivinan.

La mecánica de ventana fija se extrae a `src/platform/rate-limit.ts` y la usan `alerts` (que conserva su API y sus valores) e `ingest`. No es un techo sobre visitantes ni sobre el trabajo del modelo: limita una credencial del operador.

## ING-D5. La API de documentos (2026-12-17)

`ingestDocument(session, input)` recibe la sesión de `beginIngest`, revalida la sesión justo antes de escribir (`sessionIsActive`; `IngestUnauthorizedError` → `401`) y llama a `knowledge.addFileForIngest` o `addTextForIngest` (KNO-D15) con el fichero o el texto; el núcleo de conocimiento comprueba el dueño del bot, aplica las reglas del panel y audita con actor de sistema. La ruta `POST /api/ingest/documents` es fina: comprueba la clave y el límite con `beginIngest` antes de leer el cuerpo, aplica tamaño y plazo (`20 MiB + 64 KiB` multipart, `2 MiB` JSON, 60 s), toma la plaza por clave y el turno de recepción compartidos con el panel (`src/app/api/_lib/upload.ts`) para ambas ramas (multipart y JSON), valida la forma (`400 invalid_body` con campos), mapea los errores del comando (`413 too_large`, `429 too_many_queued`, `409 extraction_busy`, `401 unauthorized`, `422 <código>`, `422 bot_not_found`) y responde `202 { id }`. En PDF/DOCX solo son síncronos los fallos de forma, `unsupported_type`, `docx_rejected` y `too_large`; los de extracción quedan en el estado del documento. Todas las respuestas llevan `Cache-Control: no-store`, sin CORS; la clave y el cuerpo no se loguean.

## ING-D6. La API de catálogo (2026-12-17)

`ingestCatalogue(session, input)` recibe la sesión de `beginIngest`, revalida la sesión justo antes de importar (`sessionIsActive`; `IngestUnauthorizedError` → `401`) y llama a `catalogue.importCsvForIngest` (CAT-D20): un solo canal que hace vista previa y aplicación en la misma petición con `deleteMissingRows = false`, `removeMissingColumns = false` y `refColumn` opcional. La ruta `POST /api/ingest/catalogue` repite el orden de comprobaciones de documentos (clave y límite antes del cuerpo; tope `20 MiB + 64 KiB`, también para `Content-Length` de 16+ dígitos; 60 s; campos sin prototipo; `400 invalid_body`; `422 bot_not_found`), mapea `IngestUnauthorizedError` a `401` y usa la misma plaza de catálogo compartida con el panel (`uploadSlots`) desde antes de leer el cuerpo hasta terminar la aplicación; sin plaza responde `409 catalogue_busy`. Devuelve `200` con los recuentos planos y `durationMs`; `422 import_blocked` lleva solo `errorCount` y `errors: [{ line, code, lines? }]` (con `short_line` y las líneas de cada referencia repetida); los errores de fichero y conflictos se mapean a `422`/`413`/`409` con su código. No expone muestras, referencias ni celdas, y no registra el cuerpo ni la clave.
