---
status: superseded by 0013
date: 2026-12-08
decision-makers: dueño (admin)
revisit-if: hace falta emitir facturas desde la app, cambia el modelo de precios de Railway u OpenRouter, o un cliente necesita ver el desglose
---
# 0010. Gasto por cliente: cuota fija más infraestructura más IA, con margen, en la moneda de la instancia

## Contexto
El admin cobra a cada cliente fuera de la app y quiere que el importe se calcule solo. Un cliente cuesta dinero de dos formas, y las dos crecen con el uso: la IA (OpenRouter, en dólares, con coste por llamada) y la infraestructura propia del cliente (por ejemplo su n8n en Railway, que cobra por CPU, memoria, red y disco). Esto sustituye la decisión inicial de que el coste solo lo viera el admin. Sigue sin haber pagos ni facturas dentro de la app.

## Opciones consideradas
* Que la cuota fija cubra toda la infraestructura.
* Conectar con Railway y repartir el coste de un proyecto compartido.
* Importe manual mensual repartido entre clientes.

## Decisión

**Fórmula del mes por cliente:** cuota fija + (coste de infraestructura del cliente + coste de IA del cliente) × (1 + margen %). La cuota fija y el margen se configuran por cliente, con un valor por defecto en los ajustes de la instancia. El coste del proyecto compartido de BubbleChat no se reparte: lo cubre la cuota fija.

**Coste de IA:** todas las llamadas a modelos (chat, embeddings, analítica y las futuras) pasan por un único módulo, que guarda en cada llamada el modelo, los tokens, el coste que devuelve OpenRouter, el bot y el cliente. No hay que consultar nada después: el total está siempre al día.

**Coste de infraestructura:** fuentes por cliente.
- **Conector de Railway (opcional).** El token de API se guarda cifrado. Cada cliente se vincula a uno o varios proyectos o servicios de Railway. La app lee el uso cada hora con la API pública de Railway (consulta de uso por proyecto, agrupable por servicio) y hay un botón de actualizar ahora. El coste se calcula con una tabla de precios de Railway editable en los ajustes, inicializada con los precios publicados (10 $/GB de RAM al mes, 20 $/vCPU al mes, 0,05 $/GB de salida, 0,15 $/GB de volumen al mes; https://docs.railway.app/pricing, leído el 2026-12-08).
  - **Verificado el 2026-12-08 contra la cuenta real del dueño:** la consulta GraphQL `usage(workspaceId, startDate, endDate, measurements: [CPU_USAGE, MEMORY_USAGE_GB, NETWORK_TX_GB, DISK_USAGE_GB, BACKUP_USAGE_GB], groupBy: [PROJECT_ID, SERVICE_ID])` devuelve CPU en vCPU·minuto, memoria y disco en GB·minuto y red en GB. Con los precios anteriores (mes = 43.200 minutos), la suma coincide al céntimo con el importe que muestra Railway: 8,98 $ en el periodo del 15-nov al 15-dic. Consultar por `projectId` en lugar de `workspaceId` devolvió cifras incompletas, así que se usa `workspaceId`. `estimatedUsage` respondió "Not Authorized" con el token de la CLI, y el conector no lo usa.
  - **La API solo guarda 90 días de uso**, así que el conector guarda totales diarios por servicio para conservar el histórico. El periodo de facturación de Railway va del día 15 al 15, pero la app consulta por meses naturales UTC usando `startDate` y `endDate`.
  - Resuelto al implementar: la consulta funciona con un token de workspace. Railway no ofrece un token de solo lectura, así que no hay un mínimo de permisos posible; la guía [`docs/guides/railway.md`](../guides/railway.md) lo advierte.
- **Importe manual mensual** por cliente, para quien despliegue en otro sitio.

**Moneda:** el admin elige la moneda de la instancia (EUR o USD). Los costes en dólares se convierten con el tipo de referencia diario del Banco Central Europeo, que se guarda por día; los días sin publicación usan el último tipo disponible. Los meses se cuentan en UTC, igual que OpenRouter.

**Qué ve cada uno:**
- **Cliente:** el total acumulado del mes en curso, sin desglose, y el total cerrado de cada mes anterior.
- **Admin:** el desglose por cliente, bot y modelo (cuota, infraestructura, IA a coste real y margen).

**Protección ante abusos sin límites duros:**
- No hay límite duro en Railway ni en OpenRouter. La alerta de Railway no se configura por ahora, por decisión del dueño.
- Se usa una clave de OpenRouter dedicada a BubbleChat, sin límite de crédito.
- Siempre activos: límites por IP y por sesión, y máximo de llamadas a herramientas.
- Tope de gasto mensual por bot opcional, desactivado por defecto.
- Aviso de gasto anómalo en el panel y en el MCP del admin cuando un bot gasta en un día muy por encima de su media.

### Consecuencias
* Bien: el admin ve en todo momento cuánto le cuesta cada cliente y cuánto le va a cobrar, sin hojas de cálculo.
* Mal: el conector de Railway es una integración más (token, consulta horaria, tabla de precios que puede quedar desfasada). Es opcional y la alternativa manual siempre existe.
* Neutral: el cálculo es una estimación para cobrar fuera. La factura oficial de Railway y la de OpenRouter siguen siendo la referencia.