---
status: superseded by 0014
date: 2026-12-08
decision-makers: dueño (admin)
revisit-if: se añaden canales, pagos o datos sensibles, o cambia el modelo de herramientas
---
# 0009. Seguridad, privacidad y coste: rigor estándar más (API pública)

## Nivel de rigor
Estándar más: aplicación con cuentas y además una API pública consumida desde webs de terceros. Se toma como referencia ASVS nivel 2 y el OWASP Top 10 para aplicaciones con LLM.

## Amenazas principales y respuesta

| Amenaza | Respuesta |
|---|---|
| Usar el widget como proxy gratuito del modelo | Límites por IP, sesión y bot; tope de gasto mensual comprobado antes de cada petición más un techo por hora; longitud de mensaje y de historial acotadas |
| SSRF a través de URLs de webhooks o MCP | Bloqueo de IPs privadas y locales, comprobando también la resolución DNS en cada llamada; sin redirecciones; lista explícita de hosts internos permitidos |
| Inyección de prompt que provoca acciones (por ejemplo, envíos de email masivos a través de n8n) | Máximo de llamadas a herramientas por sesión y por hora; validación en el destino; el prompt marca el contenido de herramientas y conocimiento como no fiable |
| Fuga de datos entre clientes | Capa de consulta con `client_id` obligatorio y tests de autorización por ruta |
| Fuga de secretos | Cifrado ([0007](0007-servicios-externos-y-secretos.md)); la configuración pública no incluye prompt, URLs ni claves; los logs no llevan secretos |
| XSS en el widget o en el panel por Markdown del modelo | Renderizado de Markdown con lista de elementos permitidos y saneado |
| Credential stuffing en el panel | Límite de intentos de Better Auth; mismo mensaje y mismo tiempo de respuesta ante cualquier fallo |

## Antes del lanzamiento (estado)
Todo está pendiente hasta que exista el código: diagrama y amenazas (este registro), revisión del OWASP Top 10, control de acceso denegado por defecto, escaneo de secretos en la CI, cabeceras (HSTS, nosniff, Referrer-Policy, Permissions-Policy, CSP con nonce en el panel), errores controlados, eventos de seguridad, inventario de datos ([0004](0004-datos-postgres-pgvector.md)), restauración probada y presupuesto con alertas.

## Canal de avisos de seguridad
`SECURITY.md` en el repositorio público, con el aviso privado de vulnerabilidades de GitHub activado.

## Privacidad
Minimización: solo los campos de lead que define el bot. Retención: [0004](0004-datos-postgres-pgvector.md). El widget enlaza a la política de privacidad de cada apariencia. `[NEED: legal review]` sobre las funciones de responsable y encargado, y sobre las transferencias a proveedores de modelos.
