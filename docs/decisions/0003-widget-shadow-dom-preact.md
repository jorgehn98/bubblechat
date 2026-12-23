---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin), con segunda opinión independiente
revisit-if: aparecen de forma repetida webs anfitrionas que rompen el widget, o hace falta aislar el contenido de la conversación del JavaScript de la página
---
# 0003. Widget en Shadow DOM con Preact y validación de dominio en el servidor

## Contexto
El widget se incrusta en webs de clientes que no controlamos. Debe pesar poco, no heredar estilos de la página y funcionar solo en los dominios de cada apariencia.

## Opciones
* Shadow DOM abierto sobre un host añadido a `document.body`.
* Iframe de otro origen con `frame-ancestors` por apariencia.
* Custom element que envuelve el Shadow DOM.

## Decisión
Shadow DOM con Preact. Es un solo script, sin protocolo `postMessage` para el tamaño, sin los problemas del teclado de iOS dentro de iframes fijos, y es un enfoque que ya funcionó en la versión anterior.

- El host se crea en `document.body`, con `:host { all: initial }` y estilos propios. Las propiedades del host que romperían el `position: fixed` o el apilamiento van con `!important`, y el elemento se registra para que `:not(:defined)` no lo oculte; `display` queda en manos de la página, que así puede esconder el widget. No se guarda nada en el navegador antes de abrir el chat. El token de la conversación va en `sessionStorage`, con un prefijo por apariencia ([0014](0014-seguridad-privacidad-cumplimiento.md)). *(Corregido el 2026-12-08, antes de implementar.)*
- El servidor valida el dominio con `Origin` frente a la lista de la apariencia, en el handshake y en cada petición: host exacto o subdominio, y se rechaza si no hay `Origin`. CORS solo para los orígenes permitidos y para el de la propia instancia (vista previa del panel).
- Reanudación: el servidor entrega un token opaco con caducidad, el widget lo guarda en `sessionStorage` y lo presenta. Nunca se busca una conversación por el identificador del navegador.
- El CSS libre queda fuera de la v1. Solo hay estilo por tokens desde el editor visual.

### Consecuencias
* Bien: es ligero y no necesita un documento aparte.
* Mal: el JavaScript de la página anfitriona puede leer el contenido del widget, y un `transform` en `body` o `html` rompe el `position: fixed`. Se acepta, porque la página es del propio cliente.
