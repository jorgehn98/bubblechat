---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin)
supersedes: 0009
revisit-if: se añaden voz, canales, pagos o datos sensibles; la Comisión publica criterios de marcado de texto (art. 50.2); cambia el estado del Marco de Privacidad UE-EE. UU.
---
# 0014. Seguridad, privacidad y cumplimiento: rigor estándar más, IA identificada y textos legales como plantillas

## Contexto
Sustituye a [0009](0009-seguridad-privacidad-coste.md). Incorpora la investigación legal del 2026-12-08, hecha con fuentes oficiales: RGPD, LSSI-CE, guía de cookies de la AEPD, Reglamento (UE) 2024/1689 con las directrices C(2026) 7702 sobre el art. 50, AGPL-3.0 y términos de OpenRouter. **No es asesoramiento jurídico** y no hay asesor: el proyecto es experimental.

## Nivel de rigor
Estándar más: aplicación con cuentas y además una API pública consumida desde webs de terceros. Referencia: ASVS nivel 2 y OWASP Top 10 para aplicaciones con LLM.

## Amenazas principales y respuesta

| Amenaza | Respuesta |
|---|---|
| Usar el widget como proxy gratuito del modelo | Límites por IP y sesión; tope de gasto por bot opcional y aviso de gasto anómalo ([0013](0013-gasto-por-cliente-v2.md)); longitud de mensaje y de historial acotadas |
| SSRF a través de URLs de webhooks o MCP | Bloqueo de IPs privadas y locales, comprobando también la resolución DNS en cada llamada; sin redirecciones; lista explícita de hosts internos permitidos |
| Inyección de prompt que provoca acciones (por ejemplo, envíos masivos de email a través de n8n) | Máximo de llamadas a herramientas por sesión y por hora; validación en el destino; el contenido de herramientas y conocimiento se marca como no fiable |
| Fuga de datos entre clientes | Capa de consulta con `client_id` obligatorio y tests de autorización por ruta |
| Fuga de secretos | Cifrado ([0015](0015-openrouter-cuenta-personal-workspaces.md)); la configuración pública no incluye prompt, URLs ni claves; los logs no llevan secretos |
| XSS por el Markdown del modelo | Lista de elementos permitidos y saneado |
| Credential stuffing en el panel | Límite de intentos y mismo mensaje y mismo tiempo de respuesta ante cualquier fallo |

## Requisitos de cumplimiento dentro del producto (v1)

1. **Identificación como IA** (Reglamento de IA, art. 50.1, aplicable desde el 2-08-2026). Desde el primer turno, el widget informa claramente de que el visitante habla con un asistente de IA, y mantiene una etiqueta visible en la cabecera. El texto se configura por apariencia y ninguna configuración puede quitarlo, tampoco ocultando el "Powered by". El prompt del sistema impide que el bot diga que es humano, y hay un test que lo comprueba. La etiqueta es accesible (ARIA y contraste).
2. **Información en capas** (RGPD art. 13; guía de la AEPD). Antes del primer mensaje se muestra una primera capa breve, con enlaces permanentes a la política de privacidad y al aviso legal del cliente (art. 10 de la LSSI). Antes de pedir datos de contacto se muestra otro aviso. Los textos son configurables por apariencia y por idioma.
3. **Almacenamiento en el navegador** (art. 22.2 de la LSSI; guía de cookies de la AEPD, mayo de 2024). No se crea ningún identificador antes de que el visitante abra el chat. Por defecto el token de la conversación va en `sessionStorage` y caduca al cerrar la pestaña; encaja en la exención de identificador "únicamente de sesión" y no necesita banner de consentimiento. Opcionalmente, por apariencia y desactivado por defecto (APP-D19), el visitante puede activar con un opt-in explícito y reversible en el propio widget que la sesión se amplíe a 30 días fijos desde su inicio y que el token se guarde en `localStorage`, solo `{ token, expiresAt, language? }` y nunca mensajes; toda sesión nace con 24 horas y la ampliación se pide al servidor solo tras el gesto del visitante. Desmarcar retira la entrada de `localStorage` en el acto y pide al servidor acortarla a 24 horas desde el inicio (si la petición no llega, la sesión ampliada sigue hasta su caducidad original). Una entrada `localStorage` caducada o inválida se retira al cargar la configuración del widget, y una de una apariencia sin la opción también. Ese caso no es un identificador únicamente de sesión y se apoya en el consentimiento del visitante y en la política del cliente actualizada, no en la exención. La vista «Probar» del panel no ofrece persistencia.
4. **Derechos de las personas** (RGPD arts. 15 y 17). El admin busca por email o teléfono del lead o por identificador de conversación, exporta en JSON y borra en cascada: mensajes, análisis, llamadas a herramientas y lead. Los datos ya enviados a webhooks externos quedan fuera del control de la app, y se indica.
5. **Conservación** (RGPD art. 5.1.e). Por bot: conversaciones 12 meses y leads 24 meses por defecto, con purga automática. Los eventos y el registro de cambios no guardan texto libre.
6. **Proveedores de modelos.** Por defecto solo proveedores que no recogen datos, con retención cero opcional por bot. Se registra el proveedor real de cada respuesta.
7. **Analítica informativa** (RGPD art. 22). El análisis de sentimiento e intención no decide nada sobre la persona. El sentimiento se extrae del texto, no es reconocimiento de emociones biométrico (Reglamento de IA, art. 3.39).
8. **Código fuente** (AGPL-3.0, §13). Ajuste de instancia con la URL del código que se ejecuta, enlace en el panel y en `/source` con la versión. Solo es obligatorio para quien modifica el programa.
9. **Coste mostrado al cliente**: rotulado como estimación, indicando si incluye impuestos ([0013](0013-gasto-por-cliente-v2.md)).

## Documentos como plantillas (`docs/legal/`, no son asesoría)
Contrato de encargo del art. 28 entre el operador y el cliente (con el reparto proveedor/responsable del despliegue del Reglamento de IA, la aceptación de los términos de los modelos y la prohibición de revender el acceso a la API); lista de subencargados con país y mecanismo de transferencia (Railway en el Marco de Privacidad hasta el 17-08-2027; OpenRouter y los proveedores con cláusulas contractuales tipo); textos de privacidad en capas e información sobre el almacenamiento del navegador para las webs de los clientes; plantilla de aviso legal; guía de una página de alfabetización en IA (art. 4); declaración de finalidad prevista y usos prohibidos (anexo III); registro de actividades del art. 30.2; procedimiento de derechos y de brechas.

## Riesgos aceptados y abiertos
- **Marcado legible por máquina del texto generado (art. 50.2).** No se marca en la v1: no hay una técnica establecida para texto de chat y el Código de Conducta no se ha podido leer. Riesgo abierto, que se revisa cuando haya criterio.
- **Marca blanca.** Si el cliente oculta la marca del operador, puede pasar a ser "proveedor" a efectos del Reglamento de IA. Se reparte por contrato y la identificación como IA se mantiene siempre.
- **Marco de Privacidad UE-EE. UU.** Está bajo presión (*Latombe*, T-553/23, y carta del CEPD del 31-07-2026). Railway puede apoyarse también en cláusulas contractuales tipo.
- Evaluación de impacto (EIPD), art. 28.10 si el operador usa datos para fines propios, y la reventa con modelos de Anthropic: puntos para un profesional si el proyecto pasa de experimento.

## Antes del lanzamiento (estado)
Todo pendiente hasta que exista el código: revisión del OWASP Top 10, control de acceso denegado por defecto, escaneo de secretos y auditoría de dependencias en la CI, cabeceras (HSTS, nosniff, Referrer-Policy, Permissions-Policy, CSP con nonce en el panel), errores controlados, eventos de seguridad, restauración probada y comprobación de los requisitos de cumplimiento 1 a 9 en el widget real.

## Canal de avisos de seguridad
`SECURITY.md` en el repositorio público, con el aviso privado de vulnerabilidades de GitHub activado.