# 00 — Brief

Fecha: 2026-12-08. El alcance funcional completo está en un PRD de trabajo que no se versiona; este documento solo fija lo que condiciona la arquitectura.

## Propósito

Producto open source y autoalojado para que una persona o agencia pequeña ofrezca a sus clientes chatbots de IA incrustables en sus webs, con agente, herramientas (integradas, webhook HTTP y MCP), conocimiento, catálogo, leads y analítica, gestionados desde un panel de admin y un panel de cliente.

- **Tipo:** aplicación con cuentas (dos paneles tras login) + widget público incrustado en webs de terceros + API pública del widget + endpoint MCP para el admin.
- **Vida útil:** producto de larga duración (open source mantenido).
- **Uso comercial:** sí. Quien despliega cobra a sus clientes fuera de la app. El proyecto se publica con licencia AGPL-3.0.

## Usuarios, escala y dispositivos

- Un admin por instancia, varios usuarios por cliente (panel, escritorio sobre todo) y visitantes anónimos en el widget (móvil y escritorio, incluida red móvil: el peso del widget importa).
- **Escala de la instancia de referencia a 12-18 meses (confirmada por el dueño):** hasta unos 20 clientes, unos 50 bots y algunos cientos de conversaciones al día en total. Hoy el bot de referencia recibe unos 12 mensajes por semana.
- **Máquina mínima para quien instale el proyecto (confirmada):** 1 vCPU y 1 GB de RAM para la app y Postgres juntos.

## Datos y sensibilidad

- Conversaciones de visitantes (texto libre, puede contener datos personales), leads (nombre, email, teléfono, mensaje), usuarios del panel (email y hash de contraseña), contenido de los clientes (conocimiento, catálogo, imágenes), secretos (clave de OpenRouter, cabeceras de webhooks y MCP), uso y coste.
- No se tratan datos de salud ni de menores, ni pagos.
- Retención configurable por bot (12 meses por defecto) con borrado automático.

## Funciones que condicionan la arquitectura

- Streaming de respuestas del modelo con llamadas a herramientas en varios pasos.
- Widget en páginas de terceros: aislamiento, peso y validación de dominio.
- Búsqueda vectorial (conocimiento) y tolerante a erratas (catálogo).
- Trabajo en segundo plano: analítica por inactividad, purga por retención e ingesta de documentos.
- Subida de ficheros: logos, avatares, PDF y DOCX.
- Llamadas salientes a URLs configuradas por el admin (SSRF) y cliente MCP.
- Servidor MCP propio (lectura) para el admin.

## Restricciones

- Una imagen Docker y Postgres con pgvector como único servicio externo. Sin Redis obligatorio.
- Solo OpenRouter como proveedor de modelos.
- TypeScript y Vercel AI SDK.
- **Hosting de la instancia de referencia:** Railway, en el mismo proyecto que n8n (red privada). Presupuesto máximo de 20 $/mes para app y Postgres, sin contar el gasto en modelos.
- Sin dependencia de Supabase ni Vercel.

## Equipo y mantenimiento

- Un desarrollador (el dueño) con agentes de IA. Conoce bien TypeScript, Next.js, React, Supabase/Postgres, pnpm, Vitest y Oxlint (stack de la versión actual).
- El contenido de cada bot lo editan el admin y los usuarios de cada cliente desde el panel.

## Activos existentes

- **Stack del proyecto nuevo:** ninguno (repositorio nuevo).
- **Referencia privada:** la versión actual de BubbleChat (Next.js 16, Supabase, Vercel). Se consulta para conocer los riesgos que ya encontró, no se copia.
- **Infraestructura:** proyecto de Railway con n8n 2.50.7 (Primary y Worker en modo cola, Redis, Postgres 16).
- **Web del proyecto:** página en jorgex.si. No hace falta dominio propio.

## Mapa de datos (para la fase legal)

- **Público y jurisdicción:** visitantes de webs de clientes en la UE (España sobre todo). La instancia de referencia se aloja en Railway.
- **Datos personales:** sí (conversaciones y leads). Datos sensibles: no. Ventas en la app: no.
- **Roles:** el cliente del admin es responsable del tratamiento de sus visitantes y quien despliega es encargado. `[NEED: legal review]`.
- **Región de Railway para la instancia de referencia:** `[NEED: confirmar región UE al desplegar]`.

## Triaje de fases

| Fase | Aplica | Motivo |
|---|---|---|
| 1 Brief | sí | este documento |
| 2 Tipo y arquitectura | sí | panel, widget y API con zonas distintas |
| 3 Lenguaje y framework | sí | |
| 4 Datos | sí | Postgres, vectores, ficheros, retención, copias |
| 5 Identidad y servicios | sí, parcial | identidad del panel, OpenRouter y MCP. Sin pagos ni email |
| 6 Despliegue | sí | imagen Docker publicable más la instancia de referencia en Railway |
| 7 Seguridad, privacidad y coste | sí | widget público, SSRF, secretos y gasto en modelos |
| 8 Registro | sí | siempre |