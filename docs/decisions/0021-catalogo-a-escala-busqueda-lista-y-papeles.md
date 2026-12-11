---
status: accepted
date: 2026-12-12
decision-makers: dueño (admin)
revisit-if: el grupo de sinónimos o jerga del banco de medida (o de conversaciones reales) queda claramente por debajo de los demás en recall@20 y ni la columna «Etiquetas» ni el prompt lo arreglan; un catálogo real escribe los precios de una forma que no se lee bien; la búsqueda pasa de 1 s de p95 en un catálogo real; un bot tiene muchos más de 50.000 productos
---
# 0021. Catálogo a escala: búsqueda por palabras, lista compacta y papeles de columna

## Contexto
Los catálogos que se esperan son de varios miles de productos (unos 7.000) con hasta 60 columnas, y unos traen precio y otros no. La búsqueda del agente (CAT-D9) se había medido solo con 8 columnas. Una segunda opinión independiente (2026-12-11) señaló que el problema principal era la forma de la herramienta: 8 filas que llegaban enteras, con todas sus columnas, sin sitio para un precio máximo ni un orden, y una consulta que exigía todas las palabras.

Se midió primero (`tests/integration/catalogue-search-measure.int.test.ts`, `CATALOGUE_BENCH=1`): un catálogo ficticio de 10.000 filas × 60 columnas junto a otro bot de 50.000 filas en las mismas tablas y 88 consultas etiquetadas en español (referencias exactas y parciales, nombres, necesidades en lenguaje natural, sinónimos de una columna «Etiquetas», precio y erratas). Con la 1.0.5: recall@8 0,72; recall@20 0,56; el 16 % de las búsquedas fallaban por el `statement_timeout` de 3 s; p50 1,7 s; p95 3,0 s; unos 4.200 tokens de media por resultado (caracteres entre 4). `word_similarity` sobre el texto entero de una fila de 60 columnas costaba unos 0,22 ms por fila, y `palabra <% search_text` por el índice GIN unos 2 s.

## Decisión
Orden del dueño del 2026-12-11: las tres primeras etapas de la segunda opinión; embeddings por fila solo si las medidas lo piden; **sin reordenador en el catálogo**; filtros de precio opcionales; y la lista de resultados puede mostrar solo las columnas elegidas, mientras CAT-D6 (sin recortes) sigue valiendo para la ficha.

- **Consulta robusta (CAT-D9).** Las palabras vacías de los dos idiomas salen de la consulta; la lista es una sola, en `src/platform/text`, compartida con `knowledge` (KNO-D10). Entre el nivel de «todas las palabras» y el de parecido hay uno **por palabra** que pesa cada palabra por su rareza en el catálogo del bot (`ln((N+1)/(df+1))`) y toma una palabra que ninguna fila contiene como errata de una parecida al principio de la fila. Las referencias exactas y parciales siguen primero, y una referencia exacta ya no paga los niveles de texto. Los niveles de texto ordenan por el principio del texto de la fila (300 caracteres), donde van la referencia, el nombre y las columnas de la lista. Sin resultados, se dicen las palabras que no aparecen en ninguna fila.
- **Lista compacta y ficha aparte (CAT-D6, CAT-D19).** `search_catalogue` devuelve una página (20 por defecto, 50 como mucho, con `offset`), el total, si hay más páginas y, por cada producto, su referencia y las columnas marcadas «En resultados». `get_catalogue_item` acepta varias referencias y, opcionalmente, qué columnas; sin ellas da la ficha entera sin recortes.
- **Papeles de columna (CAT-D19).** Nombre, precio y categoría, como mucho una columna cada uno, más las columnas de la lista. Se proponen en la primera importación por el nombre de la cabecera y se editan en el diálogo de columnas. El precio se lee como número (`cat_rows.price`) y la categoría plegada (`cat_rows.category_norm`), calculados al escribir como `search_text`; migración `0041_catalogue_row_price_category`. Con ellos la herramienta ofrece `minPrice`, `maxPrice`, `sort` por precio y `category`, y devuelve facetas (categorías y rango de precio de lo que coincide). Sin ellos no ofrece esos parámetros. Solo cuenta una columna visible para el agente (CAT-D13).
- **Catálogos anteriores.** Un trabajo (`catalogue.assign-roles`, encolado al arrancar si hace falta) propone sus papeles y reescribe sus filas; hasta entonces el agente ya ve la lista propuesta, pero no filtra por precio. Su próxima importación también los asigna.

## Alternativas descartadas
- **Reordenador en el catálogo.** Decisión del dueño. Con 20 filas compactas, el propio modelo de chat elige; un reordenador añadía latencia, un punto de fallo y otro tercero que recibe datos.
- **Embeddings por fila.** Con las tres etapas, el grupo de sinónimos llega a recall@20 1,0 en el banco gracias a la columna «Etiquetas». Solo se construirán si una medida con catálogos y conversaciones reales muestra fallos de significado que esto no resuelve, como ajuste del bot apagado por defecto.
- **Recortar los valores en la lista** (un fragmento de la descripción). Sería un recorte, contrario a CAT-D6; en su lugar la lista no trae esa columna y la ficha la da entera.
- ***Stemming*, sinónimos mantenidos en el panel e índices por bot.** Sin una medida que los pida. Los índices parciales por bot exigirían DDL fuera de las migraciones.
- **Leer el precio en SQL al consultar.** Habría duplicado la lectura de precios en dos lenguajes y no podría usar un índice; se calcula una vez al escribir.

## Consecuencias
- Medido con el mismo banco tras las tres etapas: recall@8 0,96; recall@20 0,96; 0 % vacías; 0 % fallos; p50 84 ms; p95 435 ms; unos 900 tokens de media por resultado (tras contar antes las palabras, más abajo: p50 51 ms, p95 232 ms, unos 840 tokens). Sin los filtros (las mismas palabras que con la 1.0.5), recall@8 0,85 y recall@20 0,84: los parámetros de precio son los que resuelven ese grupo.
- La migración 0041 añade dos columnas que admiten nulo y un índice; una imagen anterior las ignora y sigue funcionando.
- Volver de la 1.0.6 a la 1.0.5 deja los papeles guardados en las columnas, que la 1.0.5 ignora.
- Las palabras de la consulta se cuentan antes de buscar (orden del dueño del 2026-12-12): los niveles de texto solo leen las filas que contienen alguna, y una referencia parcial cuyas palabras no aparecen no paga la búsqueda de erratas. Con el mismo banco: p50 51 ms y p95 232 ms en total, y una referencia parcial 24 ms (40 de p95; con la 1.0.5, 71 y 383), con el mismo recall. Una errata en una palabra común sigue costando hasta unos 460 ms, y el coste crece con el número de filas.
- La vista previa de la primera importación enseña los papeles propuestos; se cambian en el diálogo de columnas. El trabajo que asigna los papeles a los catálogos anteriores no sube la versión (confirmado por el dueño el 2026-12-12).
- Un precio como «1.234» se lee como 1.234 (miles) y uno con tres decimales se lee mal; una fila sin precio legible no tiene precio y un filtro de precio la deja fuera.