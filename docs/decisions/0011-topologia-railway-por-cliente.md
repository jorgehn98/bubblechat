---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin)
supersedes: 0008
revisit-if: el gasto del proyecto compartido de Railway supera 20 $/mes, o una hora de caída pasa a tener coste contractual
---
# 0011. Imagen en GHCR por versión; en Railway, un proyecto BubbleChat compartido y un proyecto por cliente

## Contexto
Sustituye a [0008](0008-despliegue-y-operacion.md). El coste de infraestructura de cada cliente tiene que poder separarse ([0010](0010-gasto-por-cliente.md)), y Railway factura y mide el uso por proyecto.

## Decisión
- **Distribución:** GitHub Actions construye y publica la imagen en `ghcr.io` en cada etiqueta de versión. Hay un `docker-compose.yml` de ejemplo con la app y `pgvector/pgvector`. La CI ejecuta typecheck, lint, tests, build y una auditoría de dependencias en cada PR.
- **Topología de la instancia de referencia:**
  - Proyecto de Railway **BubbleChat**, compartido: la app y Postgres con pgvector, en la región EU West, con la etiqueta de la imagen fijada (nunca `latest`).
  - **Un proyecto por cliente** con sus servicios propios, como su n8n. El proyecto actual del cliente de referencia ya sigue este modelo.
  - BubbleChat llama al n8n de cada cliente por su URL pública, con una cabecera de autenticación guardada cifrada. Ya no hace falta red privada entre proyectos. La lista de hosts internos permitidos sigue existiendo para instalaciones con compose.
- **Entornos:** local con compose y producción. No hay previsualizaciones por PR.
- **Rollback:** volver a la etiqueta anterior de la imagen. Las migraciones siguen expandir y contraer, y el rollback se prueba una vez antes del lanzamiento.
- **Coste:** la estimación del proyecto compartido es de 10 a 15 $/mes. No hay límite duro ni alerta de Railway por ahora, por decisión del dueño. El gasto de IA y el de infraestructura de cada cliente se repercuten según [0010](0010-gasto-por-cliente.md).
- **Observabilidad:** `/healthz` con comprobación de la base de datos y del latido del worker, logs JSON, tabla de eventos en el panel y una sonda externa gratuita (UptimeRobot) contra `/healthz` con aviso por email. El dueño crea la cuenta durante el despliegue.
- **Antes del lanzamiento:** confirmar la región EU West al crear el servicio, y restaurar la última copia de Railway en un servicio temporal, midiendo que se recupera en menos de 4 h.