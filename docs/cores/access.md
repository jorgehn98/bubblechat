# Núcleo `access`: decisiones

## ACC-D1. Sin el plugin `admin` de Better Auth (2026-12-09)
Las órdenes de usuarios (`createClientUser`, `setTemporaryPassword`, `disableUser`, `enableUser`, `resetAdmin`, `bootstrapAdmin`) escriben con Drizzle en `acc_user` y `acc_account`, en la misma transacción que su entrada de auditoría, y hashean con `hashPassword` de `better-auth/crypto`, el mismo algoritmo con el que Better Auth verifica. Así no hace falta ninguna función del plugin, que además añadiría rutas HTTP, columnas de baneo e impersonación que no se usan. El resultado de negocio que describe [0006](../decisions/0006-identidad-better-auth.md) (crear usuario y asignar contraseña) es el mismo.

## ACC-D2. Better Auth solo ve iniciar y cerrar sesión
`handleAuthRequest` deja pasar a `auth.handler` únicamente `POST /api/auth/sign-in/email` y `POST /api/auth/sign-out`; cualquier otra ruta o método responde 404 sin tocar Better Auth. El cambio de contraseña va por `changeOwnPassword`, que escribe con Drizzle como las órdenes de ACC-D1 y solo pide a Better Auth la sesión nueva (`auth.api.signInEmail`), nunca por HTTP directo. `role`, `client_id`, `must_change_password` y `disabled_at` son columnas de `access` que Better Auth no conoce: no hay `additionalFields`, y `getScope` las lee con Drizzle en cada llamada.

## ACC-D3. Un usuario desactivado o de un cliente archivado puede abrir sesión, pero no obtiene ámbito
El inicio de sesión no consulta el estado del usuario ni del cliente: `getScope` devuelve `denied` en la primera petición. Así el login no distingue esos casos de una contraseña correcta, y la denegación vive en un solo sitio. Las sesiones abiertas mientras tanto no reviven: `enableUser` las borra, y la composición del restaurado de un cliente llama a `revokeClientSessions` tras `clients.restoreClient`.

## ACC-D4. El tipo `Scope` vive en la plataforma
Desviación pequeña del diseño inicial (que hacía a `access` dueño de `Scope`): `clients` e `instance` (nivel 0) lo reciben y no pueden importar `access` (nivel 1), así que el tipo, `assertAdmin`, `actorOf` y los errores de órdenes están en `src/platform/domain`. `access.getScope` sigue siendo el único que lo fabrica.

## ACC-D5. La IP del límite de intentos sale de la conexión TCP (2026-12-09)
Next.js solo rellena `X-Forwarded-For` con la dirección del socket cuando el cliente no la envía (`??=` en `base-server`), así que, tal como llega, la elige el cliente. La imagen arranca el servidor con un preload (`node --import ./cli/client-ip-preload.mjs server.js`, código en `src/platform/http/client-ip.ts`) que se suscribe a `http.server.request.start` de `diagnostics_channel` y reescribe la cabecera con la dirección del par TCP:
- sin `BUBBLECHAT_TRUSTED_PROXIES`, la cabecera pasa a ser solo esa dirección: expuesta directamente, una cabecera falsificada no cambia el cubo;
- con proxies de confianza, se añade a la cadena recibida y Better Auth (`advanced.ipAddress.trustedProxies`) la recorre desde la derecha hasta la primera dirección que no es de confianza: la del cliente que vio el primer proxy. Así, los proxies que añaden (nginx `$proxy_add_x_forwarded_for`, Traefik) no hacen que todos compartan un cubo.

`BUBBLECHAT_CLIENT_IP_HEADER` queda para proxies que fijan su propia cabecera (`cf-connecting-ip`). Sin preload ni esa variable, el arranque en producción falla: ningún valor por defecto confía en algo que el cliente controla.

## ACC-D6. Sin límite de intentos por cuenta
El límite es solo por dirección (10 intentos cada 5 minutos). Un límite por cuenta permitiría a cualquiera bloquear a voluntad al único admin, y las contraseñas tienen al menos 12 caracteres, lo que hace inútil la fuerza bruta lenta desde unas pocas direcciones.

## ACC-D7. El admin creado por entorno debe cambiar la contraseña
`bootstrapAdmin` lo crea con `must_change_password = true`: `ADMIN_PASSWORD` se queda en el entorno, así que solo sirve para el primer acceso.

## ACC-D8. Límite de prueba de la contraseña actual
`changeOwnPassword` no pasa por el limitador. `acc_user.password_failures` cuenta los fallos seguidos de la contraseña actual; al quinto se cierran todas las sesiones del usuario (auditado como `system`) y el contador vuelve a 0; un acierto también lo pone a 0.

**Un cambio nunca pisa una contraseña temporal emitida mientras tanto.** La contraseña actual se comprueba y la nueva se hashea antes de la transacción, porque es lento. Después, con la fila de `acc_user` bloqueada (el mismo bloqueo que toman `setTemporaryPassword` y `resetAdmin`), el cambio solo se escribe si el hash guardado es el que se comprobó y la sesión que lo pidió sigue viva; si no, `ForbiddenError` sin escribir nada. La contraseña, el borrado de las sesiones, el fin de la obligación y la auditoría van en esa transacción. No se usa `auth.api.changePassword` porque escribe sin volver a comprobar el hash.

La sesión nueva y su cookie las crea `auth.api.signInEmail` tras el commit: Better Auth usa otra conexión y su inserción esperaría a ese bloqueo. Si una contraseña temporal llega antes de ese inicio de sesión, falla con `ForbiddenError`; si llega mientras se completa, la sesión puede quedar abierta, como en cualquier inicio de sesión simultáneo, pero la obligación se conserva y `getScope` no le da ámbito. Si ese inicio de sesión falla por un error del servidor, el cambio ya está hecho y se entra con la contraseña nueva. La sesión nueva respeta la elección de `rememberMe` de la anterior: si la petición trae la cookie `dont_remember` de Better Auth, la cookie nueva también termina al cerrar el navegador.

## ACC-D9. El panel entra y sale por `signIn` y `signOut`, a través de `auth.handler` (2026-12-09)
El formulario de acceso es una Server Function, y `auth.api.signInEmail` no pasa por el limitador de Better Auth. `signIn(headers, { email, password })` construye una petición `POST /api/auth/sign-in/email` hacia `handleAuthRequest`, con `Origin` = `BETTER_AUTH_URL` y, de las cabeceras entrantes, solo la de la dirección del cliente (`x-forwarded-for` tal como la deja el preload, o `BUBBLECHAT_CLIENT_IP_HEADER`). Si entra, copia las `Set-Cookie` de la respuesta a `cookies()` de `next/headers` con `parseSetCookieHeader` y `toCookieOptions` de `better-auth/cookies/utils`, lo mismo que hace `nextCookies`, que no actúa en las peticiones del router. Devuelve `ok`, `invalid` (400 o 401: cualquier fallo de credenciales) o `rate_limited` (429, que depende solo de la dirección); cualquier otro estado es un fallo del servidor y se lanza. `signOut` sigue el mismo camino con la cookie de la petición, para que las dos cookies se escriban igual y se puedan probar sin Next.
`getScope` devuelve además `account` (nombre y email de la sesión) para pintar la cuenta en el panel; la autorización sigue yendo solo por `scope`.

## ACC-D10. Las órdenes sobre un usuario nombran también su cliente (2026-12-09)
`setTemporaryPassword`, `disableUser` y `enableUser` reciben `{ clientId, userId }`: un usuario de otro cliente responde `NotFoundError`, igual que uno que no existe, aunque el ámbito admin pueda verlo. Así una página de cliente no puede actuar sobre usuarios de otro por un id cambiado en el formulario. `createClientUser` y `setTemporaryPassword` devuelven el email guardado (recortado y en minúsculas), que es el que muestra el aviso de un solo uso.
`signIn` copia además el `user-agent` entrante (la sesión lo guarda), y si Better Auth no responde ok al cerrar sesión, caduca igualmente la cookie de sesión en la respuesta y lanza el error.

## ACC-D11. `countUsers` para la lista de clientes

`countUsers(scope, { clientIds })` devuelve `{ [clientId]: n }` con los usuarios (rol `user`, nunca el admin; los desactivados cuentan, igual que el total de `listUsers`) de cada cliente nombrado, en un `group by` en lugar de una `listUsers` con `limit: 1` por fila. El usuario de cliente solo cuenta su propio cliente, aunque nombre otros ids (a diferencia de `listUsers`, que ignora el id pedido, aquí el ajeno da `{}`, como en CNV-D11). Un cliente sin usuarios no aparece (se lee como 0). Hasta 200 ids (más lanza `InvalidInputError`); sin ids o con ids mal formados devuelve `{}` sin consultar. Guardián 5: registrada en `scopedLookups`.

## ACC-D12. `userNames` para el panel de cambios (2026-12-09)

`userNames(scope, ids)` devuelve `{ id, name, kind: "admin" | "user" }[]` con los usuarios (el admin incluido) cuyos ids se piden, en una sola lectura para una página del registro de cambios. Es solo del admin: `assertAdmin` y un ámbito de cliente recibe `ForbiddenError`, porque nombra a cualquier usuario de cualquier cliente. el primer diseño la describía «sin ámbito», pero la regla de acceso exige que sea solo del admin; recibe el `Scope` para que el guardián 5 lo compruebe (registrada en `adminOnlyReads`). Hasta 200 ids (más lanza `InvalidInputError`); los que no son uuid se ignoran y los de usuarios que ya no existen no aparecen (el panel muestra «usuario borrado»).

## ACC-D13. El bloqueo del límite deja un evento de seguridad (2026-12-09)

Cuando el limitador rechaza un inicio de sesión (429), `handleAuthRequest` registra `access.sign_in_rate_limited` (nivel `warn`), venga del formulario del panel o de la ruta HTTP. **Uno por ventana del límite (5 minutos) para toda la instancia**, bloquee a quien bloquee: el evento no identifica a nadie (ni email, ni IP, ni cliente), así que uno por dirección solo serviría para que quien tenga muchas direcciones llene el registro. Su `data` es `{ refusedSincePrevious }`: cuántos inicios de sesión se han rechazado desde el evento anterior, este incluido (los de la última ventana de un ataque que cesa no llegan a contarse). El estado vive en memoria (una réplica; un reinicio puede registrar otra vez la misma ventana). No se espera a la escritura, así que el mensaje y el tiempo de respuesta del login no cambian. De dónde vino el bloqueo solo se puede mirar en los registros de acceso del alojamiento.

## ACC-D14. Tokens de solo lectura para el MCP del admin (2026-12-10)

`acc_mcp_tokens` guarda las credenciales del MCP; las órdenes son `createMcpToken` y `revokeMcpToken` y las lecturas `listMcpTokens` (las cuatro cosas, solo del admin) y `validMcpToken`.
- **Se muestra una vez.** El token es `bcmcp_` más 32 bytes aleatorios en base64url y solo existe en claro en la respuesta de `createMcpToken`. Se guardan su SHA-256 y sus 12 primeros caracteres (`bcmcp_` y 6 aleatorios), para reconocerlo en el panel. El primer diseño decía 8, pero con `bcmcp_` quedaban solo 2 aleatorios y dos tokens podían verse iguales; ni el token ni el hash salen en lecturas ni en la auditoría. Con 256 bits aleatorios no hace falta un hash lento.
- **Como mucho 10 activos** (ni revocados ni caducados): `createMcpToken` bloquea la fila del admin antes de contar, así que dos creaciones simultáneas no pasan del tope (`ConflictError("too_many_tokens")`). El tope se publica en `MCP_TOKEN_LIMITS` para que el panel no lo repita. La caducidad es opcional, de 1 a 365 días.
- **El ámbito sale de `created_by`.** `validMcpToken` no recibe `Scope` (el token es la credencial) y devuelve el de admin de quien lo creó; un token de un usuario desactivado o que no es el admin no vale. Cualquier rechazo es `null`, sin motivo.
- **Sobreviven al cambio de contraseña y a `reset-admin`**, que actualiza la fila del admin en vez de crear otra: son credenciales aparte y se revocan explícitamente. Borrar la fila del usuario se los lleva (`on delete cascade`).
- **`last_used_at`** se escribe como mucho una vez por minuto, con un solo `update` condicionado.
- **`personal_data`** es falso por defecto: dar datos personales de visitantes a un cliente MCP se elige token a token.

## ACC-D15. El cuerpo de `/api/auth` se lee con un tope de 16 KiB (2026-12-22)

Better Auth lee el cuerpo entero antes de validar nada, así que la ruta (`src/app/api/auth/[...all]/route.ts`) lo lee antes con `readBody`, el mismo lector que usan `/api/mcp` y `/api/alerts`: si pasa de 16 KiB, declarado o recibido, responde `413 { "error": "too_large" }` y deja de leer. Vale para entrar y para salir. Si no pasa, `handleAuthRequest` recibe una petición nueva con la misma URL, cabeceras y bytes; un cuerpo vacío se pasa como ausente, porque cerrar sesión no lleva cuerpo. El tope vive en la ruta y no en `handleAuthRequest` porque `signIn` y `signOut` (ACC-D9) construyen ellos mismos su petición. Un `413` no cuenta para el límite de intentos: no llega a comprobar ninguna contraseña.

## ACC-D16. La sesión solo se renueva donde se puede escribir su cookie (2026-12-23)

Better Auth alarga una sesión de más de un día en la primera lectura, y tiene que hacerlo a la vez en la fila y en la cookie. Una página no puede escribir cookies: si renueva ella, la fila avanza, la cookie del navegador conserva su caducidad de 7 días y la renovación del día queda gastada, así que alguien que entra a diario acababa en el login a la semana. Por eso `getScope` no renueva salvo que se le pida (`{ renew: true }`), y solo lo piden una Server Action (`_auth/access.ts` la reconoce por la cabecera `next-action`) y un route handler (`requireScope({ routeHandler: true })` y la vía «Probar» de `/api/widget`). La duración sigue siendo la de Better Auth: 7 días desde la última renovación.

- **Límite aceptado.** Quien pase 7 días solo leyendo páginas, sin guardar, exportar ni enviar nada, vuelve a entrar. Un formulario enviado sin JavaScript no lleva `next-action` y tampoco renueva.
- **No relaja nada.** La cabecera la pone quien llama, pero solo puede alargar su propia sesión, que ya es válida, y la fila sigue mandando: una sesión revocada o caducada no pasa.
- Tests: `sign-in.int.test.ts` (la fila y la cookie avanzan juntas o no avanza ninguna) y `_auth/access.test.ts` (quién renueva).
