---
status: accepted
date: 2026-12-11
decision-makers: dueño (admin)
revisit-if: Railway ofrece tokens de solo lectura, deja de aceptar `usage(projectId)` con un token de proyecto, o un token caído retrasa en la práctica el cierre de los demás clientes
---
# 0018. Railway: un token de proyecto por cliente para el coste de infraestructura

## Contexto
El coste de infraestructura de cada cliente sale del uso de Railway ([0013](0013-gasto-por-cliente-v2.md)), y cada cliente tiene su propio proyecto ([0011](0011-topologia-railway-por-cliente.md)). Hasta ahora la instancia lo leía con **un token de workspace**. Railway no tiene tokens de solo lectura: ese token puede modificar todos los proyectos del workspace, incluido el que ejecuta BubbleChat en producción. Quien obtenga la base de datos y `BUBBLECHAT_SECRET_KEY` obtiene ese poder.

Railway tiene también **tokens de proyecto**, limitados a un entorno de un proyecto, que se envían en la cabecera `Project-Access-Token`. Comprobado el 2026-12-11 con un token real:
- `projectToken { projectId environmentId }` devuelve su proyecto y su entorno.
- `usage(projectId: <el suyo>, …, groupBy: [PROJECT_ID, SERVICE_ID], includeDeleted: true)` devuelve el uso por proyecto y servicio; con otro proyecto responde `Not Authorized`.
- `estimatedUsage(projectId: <el suyo>)` funciona.
- `project(id)` devuelve el nombre real del proyecto y sus servicios.

Sin comprobar: si el uso que devuelve es el de todo el proyecto o solo el de su entorno.

## Decisión
- **Tokens de proyecto como opción recomendada**, uno por proyecto de cliente, creados en el proyecto → Settings → Tokens, en el entorno de producción. Se añaden, sustituyen y quitan en Ajustes → Railway. El token de workspace sigue disponible como alternativa, con su aviso de riesgo.
- **Los dos modos no conviven**: con un workspace conectado no se añaden tokens de proyecto, y con tokens de proyecto no se conecta un workspace. Así cada día de uso tiene una sola fuente y no se cuenta dos veces.
- Cada token se valida como se usará (su identidad, un día de uso de su proyecto y el proyecto), se guarda cifrado y la sincronización horaria lee cada proyecto con su propio token. Si Railway no dejara leer el proyecto (un camino defensivo: leerlo funciona), se guarda con su id como nombre y con los servicios que aparezcan en ese día de uso; los que aparezcan después en su uso, o con un token nuevo, se añaden sin quitar ninguno.
- Un token que falla no detiene a los demás, y se avisa una vez por token hasta que vuelve a funcionar.
- No cambian la caché de proyectos para vincular clientes, los vínculos, los precios, el cálculo diario del coste ni la facturación. El detalle está en [INF-D10](../cores/infra.md#inf-d10-tokens-de-proyecto-la-alternativa-recomendada-al-token-de-workspace).

## Consecuencias
- Si se filtra un token de proyecto, quien lo tenga solo puede actuar sobre ese proyecto de cliente, no sobre BubbleChat ni sobre los demás clientes.
- Hay que crear y renovar un token por cliente, en vez de uno para todo. Un token nuevo del mismo proyecto continúa la sincronización donde estaba.
- Las peticiones a Railway crecen con el número de clientes: en régimen, dos por token y hora.
- El punto hasta el que la facturación da por leído Railway es el del token más atrasado entre los proyectos vinculados: un token caído retrasa el cierre de todos los clientes con Railway hasta que se sustituya o se desvincule su proyecto. Es un límite aceptado; hacerlo por cliente cambiaría la facturación.
- Un proyecto con varios entornos: si el uso de un token de proyecto fuera solo el de su entorno, los demás entornos no se contarían. Se crea el token en el entorno que se factura.
