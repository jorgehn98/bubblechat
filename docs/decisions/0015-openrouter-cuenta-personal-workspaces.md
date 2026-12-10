---
status: superseded by 0017
date: 2026-12-08
decision-makers: dueño (admin)
supersedes: 0012
revisit-if: el dueño deja de pertenecer a otra organización de OpenRouter, se necesita separar el saldo de créditos, u OpenRouter activa Connect para el proyecto
---
# 0015. Servicios externos: OpenRouter con la cuenta personal y un workspace `bc-<cliente>` por cliente; secretos cifrados

## Contexto
Sustituye a [0012](0012-servicios-externos-openrouter-por-cliente.md), que a su vez sustituyó a [0007](0007-servicios-externos-y-secretos.md). Cambia la organización por la cuenta personal porque la interfaz de OpenRouter solo deja crear una organización a quien no pertenece ya a ninguna (documentación de OpenRouter Connect: la fila Organization muestra Create o Manage), y el dueño ya pertenece a otra. Lo confirmó una inspección de la cuenta del 2026-12-08: no hay control de crear organización, y la cuenta personal ya tiene workspaces. El gasto de IA de cada cliente tiene que salir exacto de OpenRouter ([0013](0013-gasto-por-cliente-v2.md)), y el dueño quiere ver en el panel de OpenRouter la actividad y los registros de cada cliente por separado.

Hechos verificados en la documentación oficial de OpenRouter el 2026-12-08:
- Una cuenta personal puede crear organizaciones (Settings → Preferences → Create Organization). Cada organización tiene su propio saldo de créditos y sus workspaces, uno de ellos "Default".
- Las claves de gestión de la organización pueden crear workspaces (`POST /api/v1/workspaces`) y claves (`POST /api/v1/keys`, con límite opcional y etiquetas) y leer la actividad (`GET /api/v1/activity`, filtrable por clave o workspace, últimos 30 días). Las claves de gestión de un solo workspace no pueden crear workspaces.
- Cada clave informa de su uso (`usage_daily`, `usage_monthly`…).
- El enrutado permite `provider.data_collection: "deny"` y `provider.zdr: true`.

## Decisión
- **Instancia de referencia:** la **cuenta personal** del dueño en OpenRouter, con **un workspace por cliente** llamado `bc-<slug-del-cliente>` (por ejemplo `bc-acme`). Al dar de alta un cliente, la app crea su workspace y su clave con la clave de gestión de la cuenta (`OPENROUTER_MANAGEMENT_KEY`). La clave del cliente se guarda cifrada y se usa en todas las llamadas de sus bots, también en embeddings y analítica. El saldo de créditos se comparte con otros usos personales del dueño, pero el cuadre filtra por las claves de cada cliente. Verificado el 2026-12-09: una clave de gestión personal crea workspaces y claves dentro de ellos, y el workspace se indica con `workspace_id` en el cuerpo de `POST /keys` (véase MDL-D15 en `docs/cores/models.md`).
- **Más adelante:** OpenRouter Connect (beta, hay que pedir que lo activen; exige una organización madre) permitiría una organización por cliente facturada a la madre.
- **Modos para quien instale el proyecto:** con clave de gestión, creación automática; sin ella, el admin pega una clave por cliente; o una sola clave de instancia (`OPENROUTER_API_KEY`) y reparto con los registros propios, sin cuadre exacto.
- **Privacidad por defecto:** `data_collection: "deny"` en todas las peticiones; retención cero (`zdr: true`) opcional por bot. Se guarda el proveedor real de cada respuesta.
- **El negocio no importa el SDK de modelos directamente:** pasa por un módulo propio (el "núcleo de modelos").
- **Herramientas del agente:** webhooks HTTP y cliente MCP. Las herramientas MCP se guardan en caché al guardar o probar el servidor, con tiempo de espera corto. Si el servidor falla, el chat sigue sin sus herramientas y se registra el error. Hay un tope de tamaño para los esquemas.
- **Conector de Railway:** opcional ([0013](0013-gasto-por-cliente-v2.md)), con el token cifrado.
- **Tipo de cambio:** de los tipos de referencia diarios del BCE, que son públicos y no piden clave.
- **No se integran:** email, analítica de terceros, seguimiento de errores externo ni CDN. Los eventos van a una tabla `events`, y los logs se escriben en JSON por la salida estándar.

**Secretos:**
- Cifrado AES-256-GCM con `node:crypto`. El texto cifrado lleva versión (`v1:iv:tag:ct`).
- La clave sale de `BUBBLECHAT_SECRET_KEY` (32 bytes en base64), que es obligatoria: la app no arranca sin ella.
- Se cifran las claves de OpenRouter por cliente, el token de Railway y las cabeceras secretas de webhooks y MCP. Nunca salen hacia el navegador.
- La rotación de la clave de cifrado no se promete en la v1.

## Términos de uso
Los términos de OpenRouter (31-08-2026, §§5 y 7) permiten un producto que use los modelos y prohíben revender el acceso a la API. El cliente consume el widget y el panel, nunca claves ni endpoints. Los términos de algunos proveedores (Anthropic, D.4(a)) restringen la reventa: el admin elige los modelos sabiéndolo, y la documentación del proyecto lo advierte.