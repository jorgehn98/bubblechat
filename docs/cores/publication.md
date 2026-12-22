# Núcleo `publication`: registro de decisiones

Nivel 5, sin tablas. Importa `appearances` (`statusMessages`, `defaultTexts`), `clients` (`clientStatus`), `bots` (`botStatus`) y `models` (`checkBudget` y `reserveTurn`). Canales: `publicStatus`, que usa la API del widget (`/config`, `/session` y `/history`), y `admitPublicTurn`, que usa `agent`.

## PUB-D1. Una sola decisión del estado público, calculada al leer

`publicStatus({ appearanceId, language })` devuelve `{ state, message? }` con `state` en `active`, `paused`, `unavailable` o `limit_reached`. No hay tabla ni caché: cada llamada lee el estado actual de `clients`, `bots` y `models`, de modo que archivar un cliente, pausar un bot o agotar el tope se nota en la siguiente petición. Es el único sitio que decide qué ve el visitante; el widget y `agent` no repiten la regla.

`admitPublicTurn({ appearanceId, language })` es la misma decisión para empezar un turno, con el mismo orden y los mismos textos. Solo cambia el paso del presupuesto: usa `models.reserveTurn` (MDL-D12), que no pasa por la caché de 30 s y cuenta los turnos en marcha del bot. Devuelve `{ status, reservation? }`; `reservation` solo existe si el estado es `active`, y `agent` la libera en cuanto la llamada al modelo queda registrada, o antes si el turno no llega a hacerla.

## PUB-D2. Orden de precedencia

El primero que se cumple gana:

1. La apariencia no existe (id desconocido o mal formado) → `unavailable`, con el texto `statusUnavailable` por defecto del idioma más cercano (`es` o `en`).
2. El cliente no está activo (archivado, o no existe) → `unavailable` con el texto `statusUnavailable` de la apariencia.
3. El bot no existe → `unavailable`; el bot está en pausa → `paused` con `statusPaused`.
4. `models.checkBudget` (o `models.reserveTurn`, al empezar un turno) no permite llamar: con `reason: "cap"` (el bot llegó a su tope de gasto o a su techo por hora) → `limit_reached` con `statusLimit`; con `reason: "account"` (el cliente tiene una cuenta de OpenRouter que aún no está lista, MDL-D12) → `unavailable` con `statusUnavailable`: no es un límite y el bot sencillamente no está. Sin motivo, como `cap`.
5. Si no, `{ state: "active" }`, sin mensaje.

Un cliente archivado gana a un bot en pausa y este gana al presupuesto, y las consultas posteriores no se hacen cuando una anterior ya decide. `publication.int.test.ts` simula la respuesta de `checkBudget`; `budget.int.test.ts` usa el presupuesto real de punta a punta (gasto sembrado sobre el tope, y una cuenta pendiente).

## PUB-D3. Nunca el motivo interno

El visitante recibe el estado y un texto en su idioma, nunca la causa (tampoco el `reason` de `checkBudget`: una cuenta no lista y un cliente archivado dan el mismo `unavailable`). Un cliente archivado, un cliente inexistente y un bot inexistente dan la misma respuesta (`unavailable` con el `statusUnavailable` de la apariencia), y una apariencia desconocida da `unavailable` con el texto por defecto del idioma: nunca una causa. Los dos textos pueden diferir si el cliente personalizó el suyo, así que quien conozca un id podría distinguir "apariencia existente" de "desconocida" por el texto; no abre un camino para enumerar ids, porque `/config` y `/session` autorizan la apariencia por `Origin` antes y responden igual (403) a un id desconocido. Los textos son los de la apariencia (`statusPaused`, `statusUnavailable`, `statusLimit`), con el texto por defecto de ese idioma cuando el guardado queda vacío tras `trim()` (APP-D13): el mensaje nunca está vacío en un estado no activo.

## PUB-D4. Tipo duplicado con un test que lo ata

`PublicStatus` replica el de `widget/src/api/types.ts`, que un núcleo no puede importar. `tests/unit/public-config-contract.test.ts` lo compara en los dos sentidos con `expectTypeOf`. El guardián 7 (`tests/guardians/public-config.ts`) escanea un estado no activo con su mensaje (`publication.publicStatus`) y el cuerpo completo de `GET /config`, que es `{ ...publicConfig, status }`, para cubrir lo que el widget recibe de verdad.

## PUB-D5. Concurrencia entre lecturas

Las cuatro lecturas no comparten transacción: entre dos de ellas puede cambiar el estado (se archiva un cliente justo después de leerlo, por ejemplo). El efecto es de milisegundos, el mismo que ya tiene cualquier petición que llegue un instante antes del cambio, y `agent` vuelve a consultar el estado en cada turno.
