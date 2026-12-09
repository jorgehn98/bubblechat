> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Registro de actividades de tratamiento del encargado (art. 30.2 RGPD)

Lo lleva el OPERADOR por escrito. Los datos de cada CLIENTE van en una ficha propia (parte B); la parte A es común. El art. 30.5 exime a empresas de menos de 250 empleados salvo tratamientos no ocasionales, y este servicio lo es. [Un profesional debe confirmar si hay obligación.] Revisar al menos [cada 12 meses] y con cada cambio.

## A. Datos del encargado

- **Operador:** [OPERADOR], NIF [NIF], domicilio [DOMICILIO], contacto [EMAIL]. Delegado de protección de datos: [DPD / NO NOMBRADO].
- **Subencargados y transferencias:** véase `subencargados-y-transferencias.md`.
- **Medidas de seguridad generales (art. 32):** TLS con HSTS; secretos cifrados en reposo (AES-GCM, con la clave fuera de la base de datos); aislamiento de datos por cliente; roles separados admin / usuario del cliente; límites de peticiones y tope de gasto por bot; protección SSRF en llamadas salientes; saneado del contenido del modelo y CSP en el panel; registro de cambios de configuración; copias de seguridad diarias (6 días) y semanales (27 días) con RPO 24 h y RTO 4 h.

## B. Ficha por cliente (copiar una por cada responsable)

| Campo | Contenido |
|---|---|
| Responsable | [NOMBRE DEL CLIENTE], NIF [NIF], contacto de privacidad [EMAIL] |
| Fecha de alta del contrato | [FECHA] |
| Categorías de tratamiento por su cuenta | Alojamiento y proceso de conversaciones del asistente de IA; envío a modelos de IA; captura y envío de contactos (leads) si está activada; analítica informativa si está activada; exportación y supresión a petición; purga automática |
| Categorías de interesados | Visitantes de la web del responsable |
| Categorías de datos | Conversaciones (mensajes, texto libre). Contactos (email, teléfono, nombre y los campos que el responsable defina). Registros técnicos con identificadores, sin texto: eventos, registro de cambios, llamadas a modelos (modelo, proveedor, tokens, coste) |
| Destinatarios | Subencargados de la lista vigente; destinos del cliente (webhooks, herramientas MCP), por su decisión |
| Transferencias fuera del EEE | EE. UU. (Railway, OpenRouter y proveedores de modelos), con el Marco de Privacidad o cláusulas contractuales tipo según `subencargados-y-transferencias.md` |
| Plazos de conservación | Conversaciones: [12] meses. Contactos: [24] meses (configurables por bot). Eventos y registro de cambios: 12 meses, solo identificadores. Registros de llamadas a modelos: [PLAZO], solo identificadores |
| Modelos | [data_collection deny por defecto / ZDR sí/no por bot] |
| Observaciones | Las copias de seguridad conservan datos borrados hasta 27 días |

## C. Historial

| Fecha | Cambio | Quién |
|---|---|---|
| [FECHA] | [ALTA / CAMBIO DE SUBENCARGADO / BAJA] | [NOMBRE] |
