---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin)
supersedes: 0010
revisit-if: hace falta emitir facturas desde la app, cambian los precios o las APIs de uso de Railway u OpenRouter, o un cliente necesita ver el desglose
---
# 0013. Gasto por cliente: cuota fija más infraestructura más IA, con margen, en la moneda de la instancia

## Contexto
El admin cobra a cada cliente fuera de la app y quiere que el importe se calcule solo. Un cliente cuesta dinero de dos formas, y las dos crecen con el uso: la IA (OpenRouter, en dólares, con coste por llamada) y la infraestructura propia del cliente (por ejemplo su n8n en Railway, que cobra por CPU, memoria, red y disco). Sustituye a [0010](0010-gasto-por-cliente.md), cambiando la fuente del coste de IA, y a su vez sustituye la decisión inicial de que el coste solo lo viera el admin. Sigue sin haber pagos ni facturas dentro de la app.

## Opciones consideradas
* Que la cuota fija cubra toda la infraestructura.
* Conectar con Railway y repartir el coste de un proyecto compartido.
* Importe manual mensual repartido entre clientes.

## Decisión

**Fórmula del mes por cliente:** cuota fija + (coste de infraestructura del cliente + coste de IA del cliente × (1 + comisión de OpenRouter %)) × (1 + margen %). La comisión de compra de créditos de OpenRouter se configura en los ajustes de la instancia, con 5,5 % por defecto. En el plan PayGo Standard, OpenRouter cobra un 5,5 % (mínimo 0,80 $) al comprar créditos con tarjeta, añadido encima del importe, y el coste por uso que informa la API no incluye esa comisión (FAQ oficial, leído el 2026-12-08). La cuota fija y el margen se configuran por cliente, con un valor por defecto en los ajustes de la instancia. El coste del proyecto compartido de BubbleChat no se reparte: lo cubre la cuota fija.

**Modo de clave única de instancia:** cuando no hay clave por cliente, el coste es solo una estimación propia, se rotula así y no se cuadra con OpenRouter. No se hace relleno hacia atrás: el cuadre exacto empieza cuando el cliente tiene su propia clave. El cliente de referencia usa clave propia desde su activación.

**Coste de IA:** todas las llamadas a modelos (chat, embeddings, analítica y las futuras) pasan por un único módulo, que usa la clave de OpenRouter del cliente ([0015](0015-openrouter-cuenta-personal-workspaces.md)) y guarda en cada llamada el modelo, el proveedor real, los tokens, el coste si viene en la respuesta, el identificador de generación, el bot y el cliente. Con eso se muestra una **estimación en directo**, repartida por bot. **Una vez al día**, y con el botón de actualizar ahora, la app cuadra la estimación con la actividad real de la clave del cliente en OpenRouter (`GET /api/v1/activity` filtrado por clave: datos por día y modelo de los últimos 30 días, documentación oficial leída el 2026-12-08). Los días ya cuadrados y los meses cerrados usan siempre la cifra de OpenRouter. Es necesario porque la documentación de embeddings solo indica tokens, no coste. El reparto por bot de un día cuadrado es proporcional a la estimación.

**Coste de infraestructura:** fuentes por cliente.
- **Conector de Railway (opcional).** El token de API se guarda cifrado. Cada cliente se vincula a uno o varios proyectos o servicios de Railway. La app lee el uso cada hora con la API pública de Railway (consulta de uso por proyecto, agrupable por servicio) y hay un botón de actualizar ahora. El coste se calcula con una tabla de precios de Railway editable en los ajustes, inicializada con los precios publicados (10 $/GB de RAM al mes, 20 $/vCPU al mes, 0,05 $/GB de salida, 0,15 $/GB de volumen al mes; https://docs.railway.app/pricing, leído el 2026-12-08).
  - **Verificado el 2026-12-08 contra la cuenta real del dueño:** la consulta GraphQL `usage(workspaceId, startDate, endDate, measurements: [CPU_USAGE, MEMORY_USAGE_GB, NETWORK_TX_GB, DISK_USAGE_GB, BACKUP_USAGE_GB], groupBy: [PROJECT_ID, SERVICE_ID])` devuelve CPU en vCPU·minuto, memoria y disco en GB·minuto y red en GB. Con los precios anteriores (mes = 43.200 minutos), la suma coincide al céntimo con el importe que muestra Railway: 8,98 $ en el periodo del 15-nov al 15-dic. Consultar por `projectId` en lugar de `workspaceId` devolvió cifras incompletas, así que se usa `workspaceId`. `estimatedUsage` respondió "Not Authorized" con el token de la CLI, y el conector no lo usa.
  - **La API solo guarda 90 días de uso**, así que el conector guarda totales diarios por servicio para conservar el histórico. El periodo de facturación de Railway va del día 15 al 15, pero la app consulta por meses naturales UTC usando `startDate` y `endDate`.
  - Resuelto al implementar: la consulta funciona con un token de workspace. Railway no ofrece un token de solo lectura, así que no hay un mínimo de permisos posible; la guía [`docs/guides/railway.md`](../guides/railway.md) lo advierte.
- **Importe manual mensual** por cliente, para quien despliegue en otro sitio.

**Moneda:** el admin elige la moneda de la instancia (EUR o USD). Los costes en dólares se convierten con el tipo de referencia diario del Banco Central Europeo, que se guarda por día; los días sin publicación usan el último tipo disponible. Los meses se cuentan en UTC, igual que OpenRouter.

**Qué ve cada uno:**
- **Cliente:** el total acumulado del mes en curso y la previsión a fin de mes (aprobada por el dueño el 2026-12-08), sin desglose, y el total cerrado de cada mes anterior. Se rotula como estimación de consumo, no como factura, e indica si incluye impuestos (art. 10.1.f de la LSSI).
- **Admin:** el desglose por cliente, bot y modelo (cuota, infraestructura, IA a coste real y margen).

**Protección ante abusos sin límites duros:**
- No hay límite duro en Railway ni en OpenRouter. La alerta de Railway no se configura por ahora, por decisión del dueño.
- Las claves de OpenRouter por cliente se crean sin límite de crédito.
- Siempre activos: límites por IP y por sesión, y máximo de llamadas a herramientas.
- Tope de gasto mensual por bot opcional, desactivado por defecto.
- Aviso de gasto anómalo en el panel y en el MCP del admin cuando un bot gasta en un día muy por encima de su media.

### Consecuencias
* Bien: el admin ve en todo momento cuánto le cuesta cada cliente y cuánto le va a cobrar, sin hojas de cálculo.
* Mal: el conector de Railway es una integración más (token, consulta horaria, tabla de precios que puede quedar desfasada). Es opcional y la alternativa manual siempre existe.
* Neutral: el cálculo es una estimación para cobrar fuera. La factura oficial de Railway y la de OpenRouter siguen siendo la referencia.