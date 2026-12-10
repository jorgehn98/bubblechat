---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin)
revisit-if: BubbleChat pasa a tener una marca propia separada de JorgeX, o hace falta web o documentación del producto fuera de GitHub
---
# 0016. Repositorio github.com/jorgehn98/bubblechat; landing en jorgex.si; instancia de referencia en bubblechat.jorgex.si

## Contexto
La URL del `widget.js` queda pegada en las webs de los clientes, así que el dominio de la instancia tiene que ser estable desde el primer cliente. El dueño reparte sus dominios así: **jorgex.pro** es su carta de presentación (servicios y quién es) y **jorgex.si** aloja las landings de productos y los servicios que construye.

## Opciones
* Subdominio de jorgex.pro.
* Dominio propio: el 2026-12-08, RDAP daba libres bubblechat.pro, bubblechat.dev y otros, y ocupados .com, .ai, .chat y .app.
* Subdominio de jorgex.si.

## Decisión
- **Repositorio público:** `github.com/jorgehn98/bubblechat`, en la cuenta personal. Se puede trasladar a una organización más adelante; GitHub redirige.
- **Landing:** `jorgex.si/proyectos/bubblechat`, que ya existe. El "Powered by" por defecto y `/source` enlazan al repositorio de GitHub, donde están el código y la instalación (decisión del dueño del 2026-12-10).
- **Instancia de referencia:** `bubblechat.jorgex.si`, para el panel, la API del widget y `widget.js`.
- **Documentación:** el README y `docs/` del repositorio.
- **No se compra dominio propio.** jorgex.pro se reserva para la carta de presentación del dueño.

### Consecuencias
* Bien: no hay coste añadido, y la marca de servicios del dueño es coherente con la marca blanca.
* Mal: el nombre del producto no queda protegido como dominio.
