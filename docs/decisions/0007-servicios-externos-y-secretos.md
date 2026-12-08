---
status: superseded by 0012
date: 2026-12-08
decision-makers: dueño (admin), con segunda opinión independiente
revisit-if: un asistente MCP de uso habitual exige OAuth, o hace falta rotar la clave de cifrado
---
# 0007. Servicios externos mínimos y secretos cifrados con la clave de la instancia

## Decisión

**Servicios externos:**
- **Modelos:** solo OpenRouter, integrado. La clave va en la variable de entorno `OPENROUTER_API_KEY`, que en Railway funciona como gestor de secretos, y no se edita en el panel. El negocio no importa el SDK directamente: lo hace a través de un módulo propio. Hay límite de crédito en la propia clave de OpenRouter y, en la app, límites por bot.
- **Herramientas del agente:** webhooks HTTP y cliente MCP. Las herramientas de un servidor MCP se guardan en caché al guardarlo o probarlo, con un tiempo de espera corto al empezar el chat. Si el servidor falla, el chat continúa sin sus herramientas y se registra el evento. Hay un tope de tamaño para los esquemas.
- **No se integran:** email, analítica de terceros, seguimiento de errores externo ni CDN. Los errores y eventos van a una tabla `events`, que se escribe desde un único envoltorio, y a logs JSON por la salida estándar.
- **Streaming:** respuestas por HTTP en streaming (protocolo de mensajes del AI SDK).

**Secretos:**
- Cifrado AES-256-GCM con `node:crypto`. El texto cifrado lleva versión (`v1:iv:tag:ct`).
- La clave sale de `BUBBLECHAT_SECRET_KEY` (32 bytes en base64), que es obligatoria: la app no arranca sin ella. No se genera un fichero de clave en el primer arranque, para no depender de un volumen.
- Rotación: no se promete en la v1. El formato con versión permite añadir un anillo de claves después.
- Las cabeceras secretas de webhooks y MCP se guardan cifradas y nunca salen hacia el navegador.
