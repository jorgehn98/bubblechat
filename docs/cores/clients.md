# Núcleo `clients`: registro de decisiones

## CLI-D1. `getClients` para las listas del panel

`getClients(scope, { ids })` devuelve `{ [id]: Client }` con los clientes nombrados, en una lectura en lugar de un `getClient` por fila (la lista de bots del admin pone el nombre del cliente en cada fila). Cada uno es lo mismo que daría `getClient`: el usuario de cliente solo obtiene el suyo y un id mal formado, inexistente o ajeno no aparece. Hasta 200 ids (más lanza `InvalidInputError`); sin ids o con ids mal formados devuelve `{}` sin consultar. Guardián 5: registrada en `scopedLookups`.
