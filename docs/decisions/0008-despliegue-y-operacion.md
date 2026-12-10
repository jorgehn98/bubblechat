---
status: superseded by 0011
date: 2026-12-08
decision-makers: dueño (admin)
revisit-if: el gasto de Railway supera 20 $/mes, o una hora de caída pasa a tener coste contractual
---
# 0008. Imagen en GHCR por versión, instancia de referencia en Railway EU West junto a los servicios de automatización existentes

## Decisión
- **Distribución:** GitHub Actions construye y publica la imagen en `ghcr.io` en cada etiqueta de versión. Hay un `docker-compose.yml` de ejemplo con la app y `pgvector/pgvector`. La CI ejecuta typecheck, lint, tests y build en cada PR.
- **Instancia de referencia:** Railway (PaaS), en el mismo proyecto que los servicios de automatización existentes, que se llaman por la red privada (`*.railway.internal`, en la lista de hosts internos permitidos) y región EU West. Se despliega fijando la etiqueta de la imagen, nunca `latest`.
- **Entornos:** local con compose y producción. No hay previsualizaciones por PR: el proyecto es autoalojado y no hay infraestructura compartida que previsualizar.
- **Rollback:** volver a la etiqueta anterior. Las migraciones siguen expandir y contraer para que la versión anterior siga funcionando, y el rollback se prueba una vez antes del lanzamiento.
- **Coste (estimación):** precios de Railway de 10 $/GB de RAM al mes y 20 $/vCPU al mes; plan Hobby de 5 $ con 5 $ de uso incluidos (https://docs.railway.app/pricing, leído el 2026-12-08). La app y Postgres en reposo deberían quedar por debajo de 10–15 $/mes. Se activa un límite de uso en Railway y un límite de crédito en la clave de OpenRouter. `[NEED: fijar los importes de ambos límites]`
- **Observabilidad, nivel medio-bajo:** `/healthz` con comprobación de la base de datos y del latido del worker, logs JSON, tabla de eventos visible en el panel y alertas de despliegue de Railway. Una sonda externa es opcional: la guía de despliegue recomienda apuntar una gratuita a `/healthz`.
- **Dominio:** no hace falta. La instancia de referencia puede usar el dominio de Railway o un subdominio del dueño.
