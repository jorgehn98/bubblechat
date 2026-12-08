---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin), con segunda opinión independiente
revisit-if: la ingesta o la analítica degradan la latencia del chat de forma medida, o hace falta más de una réplica de la web
---
# 0001. Monolito en un solo proceso: panel, API del widget, worker y MCP

## Contexto
El brief fija una imagen Docker, Postgres como único servicio, 1 vCPU y 1 GB para app y base de datos, y una escala pequeña (unos 50 bots, cientos de conversaciones al día). Hay cuatro zonas: el panel tras login, el widget en webs de terceros, la API pública del widget (streaming) y un endpoint MCP para el admin. El trabajo en segundo plano (analítica por inactividad, purga por retención, ingesta) no debe bloquear peticiones.

## Opciones
* Un proceso con el worker de trabajos dentro.
* Dos procesos de la misma imagen (`web` y `worker`), propuesto por la segunda opinión.
* Servicios separados.

## Decisión
Un solo proceso Node que sirve el panel, la API del widget, los ficheros del widget y el endpoint MCP, y arranca el worker de trabajos dentro. En Railway, cada servicio consume memoria y dinero, y a esta escala no hay motivo medido para separarlos. Una variable de entorno permite desactivar el worker en la web y lanzar un proceso solo worker si algún día se mide la necesidad.

Zonas de renderizado: el panel se renderiza en servidor tras login, sin SEO. El widget se renderiza en el cliente dentro de la web anfitriona ([0003](0003-widget-shadow-dom-preact.md)). No hay páginas públicas indexables en la app: la presentación del proyecto vive en la web del dueño.

Estilo: monolito organizado por dominio (clientes, bots, apariencias, conversaciones, herramientas, conocimiento, catálogo, leads, analítica, uso, admin MCP). No hay herramienta que imponga los límites entre módulos en CI, así que es un monolito ordinario y no uno "modular" en sentido estricto.

### Consecuencias
* Bien: un contenedor, un despliegue, una sola cosa que vigilar.
* Mal: un PDF grande procesándose comparte CPU con el chat. Se mitiga con límites de tamaño y concurrencia 1 en la ingesta.
