# Núcleo `access`: decisiones

## ACC-D1. Sin el plugin `admin` de Better Auth (2026-12-09)
Las órdenes de usuarios (`createClientUser`, `setTemporaryPassword`, `disableUser`, `enableUser`, `resetAdmin`, `bootstrapAdmin`) escriben con Drizzle en `acc_user` y `acc_account`, en la misma transacción que su entrada de auditoría, y hashean con `hashPassword` de `better-auth/crypto`, el mismo algoritmo con el que Better Auth verifica. Así no hace falta ninguna función del plugin, que además añadiría rutas HTTP, columnas de baneo e impersonación que no se usan. El resultado de negocio que describe [0006](../decisions/0006-identidad-better-auth.md) (crear usuario y asignar contraseña) es el mismo.

## ACC-D2. Better Auth solo ve iniciar y cerrar sesión
`handleAuthRequest` deja pasar a `auth.handler` únicamente `POST /api/auth/sign-in/email` y `POST /api/auth/sign-out`; cualquier otra ruta o método responde 404 sin tocar Better Auth. El cambio de contraseña va por `changeOwnPassword` (`auth.api.changePassword`), nunca por HTTP directo. `role`, `client_id`, `must_change_password` y `disabled_at` son columnas de `access` que Better Auth no conoce: no hay `additionalFields`, y `getScope` las lee con Drizzle en cada llamada.

## ACC-D3. Un usuario desactivado o de un cliente archivado puede abrir sesión, pero no obtiene ámbito
El inicio de sesión no consulta el estado del usuario ni del cliente: `getScope` devuelve `denied` en la primera petición. Así el login no distingue esos casos de una contraseña correcta, y la denegación vive en un solo sitio.

## ACC-D4. El tipo `Scope` vive en la plataforma
Desviación pequeña de core.md (que hace a `access` dueño de `Scope`): `clients` e `instance` (nivel 0) lo reciben y no pueden importar `access` (nivel 1), así que el tipo, `assertAdmin`, `actorOf` y los errores de órdenes están en `src/platform/domain`. `access.getScope` sigue siendo el único que lo fabrica.