---
status: accepted
date: 2026-12-08
decision-makers: dueño (admin)
revisit-if: el tamaño de los datos o de los ficheros pasa de unos pocos GB, o el negocio exige una pérdida de datos menor que 24 h
---
# 0004. Postgres con pgvector y pg_trgm, ficheros en la base, RPO 24 h y RTO 4 h

## Contexto
Varios procesos escriben en producción (visitantes, panel y worker). Hay datos personales (conversaciones y leads), vectores del conocimiento y un catálogo con búsqueda que tolere erratas. Postgres es el único servicio externo permitido.

## Decisión
- **Motor:** PostgreSQL con las extensiones `vector` (pgvector) y `pg_trgm`. **PostgreSQL 19** (19.0, publicada el 19-11-2026, con soporte hasta 2031; https://www.postgresql.org/support/versioning/, leído el 2026-12-08) con **pgvector 1.0.0** (publicado el 2026-12-08), con la imagen fijada `pgvector/pgvector:1.0.0-pg19`, en compose y en Railway como servicio de imagen propia. Empezar en la última versión principal evita una migración de versión mayor más adelante. Como las dos son recién publicadas, antes de activar el cliente de referencia se pasa a la última versión menor disponible. *(Actualizado el 2026-12-08, antes de implementar: antes decía Postgres 18.)*
- **Conocimiento:** embeddings de 1536 dimensiones (Qwen3 Embedding por OpenRouter con `dimensions`), índice HNSW por coseno y modelo de embedding guardado en los metadatos para regenerar si cambia. El índice HNSW sobre `vector` admite hasta 2.000 dimensiones (documentación de pgvector citada por Supabase, leído el 2026-12-08).
- **Catálogo:** columna generada `search_text` con índice GIN de trigramas por bot. Orden de puntuación: referencia exacta, similitud de trigramas, contención.
- **Ficheros:** logos y avatares en `bytea`, servidos por ruta con hash en la URL y caché larga. Las imágenes tienen un máximo de 10 MB al subirlas, y se puede reducir. De los PDF y DOCX se guardan el texto y los trozos, no el original.
- **Separación por cliente:** base compartida con `client_id`. El filtro vive en una capa de consulta, con tests que fallan si una ruta lo omite. No se usa RLS, porque nadie accede a la base salvo la app.
- **Migraciones:** versionadas en el repositorio con drizzle-kit e inmutables una vez aplicadas. Se aplican al arrancar el contenedor, antes de aceptar tráfico, con un bloqueo para que no se ejecuten dos a la vez. Cada espera por una tabla que otra sesión tiene bloqueada (un `pg_dump`, una transacción olvidada) dura como mucho 3 s: el intento se deshace entero y se repite tras una pausa, para que la versión que sigue atendiendo no se quede parada, y a los 90 s el arranque falla con un mensaje que lo explica. Los cambios incompatibles siguen expandir y contraer. Diferencia aceptada respecto al criterio general: se usa el mismo usuario de base de datos que la app, porque la instalación autoalojada solo tiene uno.
- **Recuperación (instancia de referencia):** RPO 24 h y RTO 4 h. Copias de volumen de Railway diarias (se guardan 6 días) y semanales (27 días) (https://docs.railway.com/volumes/backups, leído el 2026-12-08). No hay copia fuera de Railway, por decisión del dueño. Hay que probar una restauración antes del lanzamiento: `[NEED: fecha de la prueba de restauración]`.
- **Retención:** por bot, 12 meses por defecto. La purga borra conversaciones, mensajes, llamadas a herramientas y análisis. Los leads tienen su propio plazo: 24 meses por defecto, configurable por bot, con purga automática. Los registros de uso solo guardan identificadores, sin texto. *(Corregido el 2026-12-08, antes de implementar, para alinearlo con la 0014.)*

## Mapa de datos

| Dato | Sensibilidad | Retención | Lugar |
|---|---|---|---|
| Mensajes y llamadas a herramientas | Personal (texto libre) | Retención del bot | Postgres, región de la instancia |
| Análisis de conversación | Personal (derivado) | Igual que su conversación | Postgres |
| Leads | Personal | 24 meses por defecto, configurable por bot | Postgres. Copia en el webhook del bot si está configurado |
| Usuarios del panel | Personal (email y hash) | Mientras exista la cuenta | Postgres |
| Registro de cambios y eventos | Interno (identificadores, sin texto libre) | 12 meses | Postgres |
| Uso y coste | Interno | Indefinida | Postgres |
| Conocimiento, catálogo e imágenes | Contenido del cliente | Mientras exista el bot | Postgres |
| Secretos de herramientas | Secreto (cifrado) | Mientras exista la herramienta | Postgres |
| Prompts y mensajes enviados al modelo | Personal | Según los términos de OpenRouter y del proveedor del modelo | Fuera del perímetro. `[NEED: legal review]` |

Región de la instancia de referencia: Railway EU West (la misma que los servicios existentes; véase [0008](0008-despliegue-y-operacion.md)).
