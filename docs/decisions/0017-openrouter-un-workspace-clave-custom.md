---
status: accepted
date: 2026-12-10
decision-makers: dueño (admin)
supersedes: 0015
revisit-if: OpenRouter ofrece claves de gestión de un solo workspace a las cuentas personales, el dueño pasa a una organización, o hace falta configurar o limitar cada cliente en su propio workspace de OpenRouter
---
# 0017. OpenRouter: un solo workspace para todos los clientes, con una clave por cliente, y una clave de gestión Custom

## Contexto
Sustituye a [0015](0015-openrouter-cuenta-personal-workspaces.md), que creaba un workspace `bc-<cliente>` por cliente con una clave de gestión de la cuenta. Esa clave tiene poder sobre toda la cuenta personal del dueño, que también usa para otros proyectos. Lo que hace falta para el coste exacto es **una clave por cliente**: el cuadre diario (`GET /api/v1/activity` filtrado por `api_key_hash`, [0013](0013-gasto-por-cliente-v2.md)) y el tope de gasto van por clave, no por workspace.

Comprobado el 2026-12-10:
- La documentación de OpenRouter describe claves de gestión limitadas a un workspace, pero en la cuenta personal del dueño el workspace solo ofrece claves de API normales. Una clave de gestión es siempre de la cuenta.
- Al crear una clave de gestión de la cuenta se puede elegir acceso **Custom**, recurso por recurso, sin conceder nada más.

## Decisión
- **Un solo workspace** de OpenRouter para todos los clientes de la instancia (en la de referencia, «Bubblechat»). Su id va en `OPENROUTER_WORKSPACE_ID`. Al dar de alta un cliente, la app crea su clave dentro de ese workspace, sin buscar ni crear workspaces. Un workspace indicado en el panel para un cliente concreto sigue teniendo prioridad. Sin la variable, la app hace lo de 0015 (un workspace por cliente).
- **Clave de gestión Custom** (`OPENROUTER_MANAGEMENT_KEY`) con solo estos permisos: API keys en lectura y escritura (crear, desactivar y borrar la clave de cada cliente), Activity en lectura (el cuadre) y Generations en lectura (cerrar el coste de una llamada, MDL-D15). Nada más: ni créditos, ni workspaces, ni BYOK, ni guardrails, ni destinos de observabilidad. Con fecha de caducidad, que el dueño anota para renovarla.
- **Se mantiene de 0015:** la cuenta personal y su saldo, `data_collection: "deny"` en todas las peticiones y `zdr: true` por bot, los secretos cifrados con `BUBBLECHAT_SECRET_KEY`, el núcleo de modelos y los términos de uso.

## Consecuencias
- Si se filtra la clave de gestión, quien la tenga puede crear, desactivar o borrar claves de API en cualquier workspace de la cuenta, pero no tocar créditos ni ajustes, ni llamar a los modelos, ni desviar conversaciones a terceros. Es menos que la clave de 0015, pero no queda aislada en el workspace.
- En el panel de OpenRouter la actividad de todos los clientes aparece en un workspace y se distingue por el nombre de cada clave (`bubblechat <clientId>`). Un presupuesto en ese workspace limita el gasto de toda la instancia, no el de un cliente; el de cada cliente es el tope de gasto del bot.
- Las claves de otros usos que estén en el mismo workspace no se mezclan en el cuadre, pero sí cuentan en un presupuesto del workspace: mejor tenerlas en otro.
- Cambiar la variable no mueve a los clientes que ya tienen clave: siguen en su workspace.