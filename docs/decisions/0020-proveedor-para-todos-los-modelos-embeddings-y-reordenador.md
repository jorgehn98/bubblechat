---
status: accepted
date: 2026-12-11
decision-makers: dueño (admin)
revisit-if: OpenRouter publica qué modelos y proveedores respetan `dimensions`, un modelo de embeddings que se quiera usar no admite 1536 dimensiones, `@openrouter/ai-sdk-provider` publica un modelo de reordenación, `/activity` no informa de `/rerank`, o la medición con preguntas reales no muestra mejora del reordenador
---
# 0020. Proveedor para todos los modelos, embeddings por bot y reordenador opcional

## Contexto
Hasta la 1.0.3 solo el chat de un bot podía fijar un proveedor de OpenRouter (MDL-D27, BOT-D13). La analítica, los embeddings y cualquier modelo nuevo los elegía OpenRouter, y un proveedor que se porta mal (en producción, uno devolvió al visitante el marcado crudo de una llamada a herramienta) no se podía evitar fuera del chat. El modelo de embeddings era una constante de la instancia (`qwen/qwen3-embedding-8b`, 1536 dimensiones, KNO-D6): cambiarlo para un cliente obligaba a cambiarlo para todos y a reindexar con un comando. Y la búsqueda del conocimiento no tenía un segundo paso de orden, aunque OpenRouter ya ofrece `POST /api/v1/rerank`.

El informe interno de investigación (2026-12-11, OpenAPI y documentación oficial de OpenRouter, sin clave) encontró que embeddings y reordenación aceptan el mismo objeto `provider` que el chat, que el catálogo de embeddings no dice qué modelo o proveedor respeta `dimensions`, y que la evidencia publicada sobre reordenación muestra mejoras pequeñas o nulas sobre una recuperación híbrida buena en un corpus pequeño.

## Decisión
- **Un proveedor para cada modelo, con la misma forma.** Chat, analítica, embeddings y reordenador aceptan un proveedor opcional, «Preferirlo» (`order`) o «Solo este» (`only`), con un solo esquema (`providerChoiceSchema`), un solo constructor del objeto `provider` junto a la política de datos (`providerPreferences`), un solo campo validado para el panel (`providerSlugField`: recortado, en minúsculas) y un solo par de campos en la interfaz (`ProviderFields`). Sin proveedor, la petición es la de antes (MDL-D27).
- **Analítica.** Ajuste de instancia en Ajustes → Analítica (ANA-D8). Además, toda petición de salida estructurada lleva `provider.require_parameters: true`, para que OpenRouter solo elija proveedores que admiten `response_format` con esquema (MDL-D17).
- **Embeddings por bot, dimensiones fijas.** Modelo y proveedor por bot en `kno_settings`, con `qwen/qwen3-embedding-8b` y sin proveedor por defecto. Las dimensiones siguen siendo 1536 para toda la instancia: la columna y su índice HNSW no cambian. Al guardar se hace una prueba de embedding con los ajustes nuevos, registrada en `mdl_calls`, y se rechaza si falla o si devuelve otro tamaño. Un modelo nuevo reindexa los documentos de ese bot por el camino existente (`requeueOutdatedEmbeddings`), después de enseñar al admin una estimación de tokens y de coste y de que la confirme. Cambiar solo el proveedor no reindexa: el mismo modelo da vectores del mismo espacio (KNO-D6).
- **Las palabras siguen respondiendo durante un reindexado.** La rama de texto de la búsqueda deja de filtrar por modelo de embeddings; la vectorial sigue comparando solo vectores del modelo del bot (KNO-D1, KNO-D12).
- **Instrucción de consulta de Qwen3.** Con un modelo de embeddings Qwen3, la consulta (nunca los documentos) lleva la instrucción con el formato de su ficha, `Instruct: <tarea>\nQuery:<consulta>`. No necesita reindexar.
- **Reordenador opcional por bot, apagado.** Modelo y proveedor por bot; encendido, la búsqueda toma 30 candidatos fusionados y se queda con los 6 mejores del orden del reordenador. Si falla o tarda más de 15 s, se usa el orden de la búsqueda y queda el evento `knowledge.rerank_degraded` (KNO-D14). La llamada pasa por un canal nuevo de `models`, `rerank`, con un `fetch` directo a `/rerank` (el proveedor del SDK instalado no tiene modelo de reordenación) con la clave del cliente, sin redirecciones y con los mismos campos de privacidad; cada llamada es una fila de `mdl_calls` con la finalidad nueva `rerank`, que cuenta en el gasto, en el tope del bot y en el desglose por finalidad (MDL-D28). El catálogo queda fuera por ahora.
- **Release.** La atestación firmada se intenta dos veces en la misma ejecución que construye la imagen. No se atesta una versión ya publicada desde otra ejecución, porque esa atestación describiría una ejecución que no construyó la imagen: la 1.0.3 se queda sin atestación firmada.

## Alternativas descartadas
- **Dimensiones por bot** (columna `halfvec` sin tamaño e índices HNSW parciales por tamaño). Permitía cualquier modelo, pero con una migración delicada (quitar el índice, cambiar el tipo, crear índices por expresión) y un riesgo medio-alto para algo que ningún modelo deseado necesita: los candidatos admiten 1536 o se comprueba al guardar.
- **`require_parameters` también en embeddings** para forzar `dimensions`. El catálogo no anuncia `dimensions` en ningún modelo de embeddings, así que podría dejar el modelo sin proveedores; la prueba al guardar y el control `dimensions_mismatch` cubren el riesgo sin apostar por un comportamiento sin verificar.
- **Reindexar también al cambiar de proveedor.** Coste sin beneficio: el espacio de vectores es el del modelo. Distintas cuantizaciones dan vectores ligeramente distintos del mismo espacio, comparables.
- **Reordenador encendido por defecto.** Añade una llamada, latencia antes del primer token y otro destinatario de la pregunta y los fragmentos, con una mejora que hay que medir antes con preguntas reales.
- **Esperar a que `@openrouter/ai-sdk-provider` publique `rerankingModel`.** No hay fecha; el `fetch` sigue el patrón del cliente de gestión (MDL-D13) y se puede sustituir sin cambiar el canal.
- **Prueba de reordenación al guardar.** Un id equivocado solo degrada la búsqueda al orden normal, con su evento: no hace falta pagar una llamada para comprobarlo antes.

## Consecuencias
- Cada cambio de modelo o proveedor de embeddings cuesta una llamada mínima de prueba, que sale en el gasto del bot.
- Durante un reindexado, los documentos del bot solo responden por palabras clave.
- Volver de la 1.0.4 a la 1.0.3 deja sin respuesta los documentos de un bot con otro modelo de embeddings hasta reindexarlo con el predeterminado (guía de despliegue).
- Queda por verificar con una cuenta real: qué proveedores respetan `dimensions: 1536`, que `/activity` informe de las reordenaciones (el cuadre las trata como cubiertas), si `/generation` acepta el id de una reordenación y qué cuenta OpenRouter como «todos los parámetros» con `require_parameters`.