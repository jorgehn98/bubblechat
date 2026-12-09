> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Procedimiento de derechos de las personas y de violaciones de seguridad

Para el administrador del OPERADOR, que actúa como encargado y asiste al CLIENTE (responsable), que es quien responde a la persona.

## A. Derechos de las personas (RGPD arts. 12, 15, 17)

> `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]` Toda esta parte A presupone la página de privacidad del panel (`/privacy`) y la purga automática. Si la versión en uso no las tiene, el OPERADOR no puede prometer estos plazos ni el borrado en cascada.

### Plazos

- El CLIENTE responde **en un mes** desde la recepción (art. 12.3), ampliable **dos meses más** si es complejo, avisando a la persona en el primer mes.
- El OPERADOR traslada cualquier petición que reciba al CLIENTE en [3] días hábiles y actúa solo siguiendo su instrucción.
- El OPERADOR ejecuta la búsqueda, exportación o borrado en [5] días hábiles desde la instrucción `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]`.

### Pasos

1. **Recibir** la petición del CLIENTE, con una forma razonable de comprobar quién es la persona (el CLIENTE verifica la identidad).
2. **Buscar** en la página de privacidad del panel (`/privacy`, solo para el admin) por **email**, **teléfono** (en los contactos y en el texto de los mensajes del visitante) o **identificador de conversación**. Guardar los resultados que correspondan a la persona y descartar homónimos. `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]` Si la instancia aún no la tiene, hacer la búsqueda con las herramientas que haya y documentarlo.
3. **Acceso o portabilidad:** exportar en **JSON** y entregar al CLIENTE por un canal seguro `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]`.
4. **Supresión:** ejecutar el borrado en cascada. Borra mensajes, análisis, llamadas a herramientas y contacto, y libera los punteros de coste. La aplicación entrega un **informe de lo que quedó fuera**; entregarlo al CLIENTE `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]`.
5. **Registrar** la gestión (fecha, CLIENTE, tipo, quién, resultado) en [REGISTRO DE SOLICITUDES]. El registro de cambios de la app anota que hubo una supresión y cuándo, **no a quién**.
6. **Informar** al CLIENTE de lo pendiente fuera de la aplicación (siguiente apartado).

### Qué queda FUERA del control de la aplicación

| Qué | Por qué | Qué hacer |
|---|---|---|
| Datos ya enviados a **webhooks de contactos** y herramientas externas (n8n, servidores MCP `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]` para MCP, CRM) | Son destinos del CLIENTE | El CLIENTE los borra allí |
| Lo que recibieron los **proveedores de modelos** | Por defecto solo los que no recogen datos (`data_collection: "deny"`); retención cero opcional por bot | Indicar el proveedor real consultando el registro; no se puede borrar de nuestra parte |
| **Copias de seguridad de Railway** | Mantienen los datos borrados hasta que caducan: **hasta 27 días** con la copia semanal (las mensuales están desactivadas) y, si el OPERADOR hace volcados adicionales, hasta su rotación (máximo 27 días, cifrados) | Explicar el plazo a la persona; no restaurar sin leer la nota siguiente |
| **Registros de eventos y de cambios, y llamadas a modelos** | Solo llevan identificadores, sin texto; los eventos y el registro de cambios se conservan 12 meses `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]` (purga); los registros de uso y coste de modelos no tienen plazo de borrado definido (ADR 0004) | Informar de que no contienen sus mensajes |
| **sessionStorage del visitante** | Está en su navegador | Desaparece al cerrar la pestaña |

### Después de restaurar una copia

Al restaurar, **los datos borrados o purgados reaparecen**. Hay que:

1. Volver a pasar la **purga por retención**: el trabajo diario se ejecuta solo `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]`; tras restaurar, esperar a su siguiente pasada o pedir a quien administra la instancia que la lance.
2. **Repetir las supresiones de personas** hechas después de la fecha de la copia. El registro de cambios dice cuándo se hicieron, no a quién: por eso el registro del paso 5 debe guardar **lo mínimo para repetirlas** (el identificador buscado) solo hasta que caduquen las copias y volcados que contienen el dato (27 días), y luego borrarlo. [REVISAR con un profesional el equilibrio entre este registro y el derecho de supresión.]
3. Avisar al CLIENTE de la restauración y de lo que se ha repetido.

## B. Violaciones de seguridad (RGPD arts. 33 y 34)

Una violación es cualquier fallo que cause destrucción, pérdida, alteración, acceso o comunicación no autorizados de datos personales (art. 4.12), accidental o ilícito.

1. **Detectar.** Fuentes: eventos de seguridad registrados, aviso de un usuario o de un tercero (canal de seguridad del repositorio), fallo del proveedor. Quien lo vea avisa a [CONTACTO INTERNO] **de inmediato**.
2. **Contener.** Según el caso: pausar el bot afectado; revocar y rotar claves (clave de OpenRouter del cliente `[REQUIERE ETAPA 3 — CONFIRMAR EN LA VERSIÓN EN USO]` si se usa ese modo, token de Railway, claves de webhooks); cerrar sesiones; bloquear al atacante; aislar el servicio.
3. **Evaluar.** ¿Hay datos personales? ¿De qué CLIENTES, cuántas personas y qué categorías (conversaciones, contactos)? ¿Qué riesgo para ellas? Anotar la hora en que el OPERADOR tuvo constancia.
4. **Notificar al CLIENTE sin dilación indebida** (objetivo interno [48 h]; art. 33.2), aunque falte información; completarla por fases. Usar la plantilla siguiente.
5. **El CLIENTE** (responsable) notifica a la **AEPD** en **72 horas** desde que tuvo constancia, salvo que sea improbable que haya riesgo (art. 33.1), y comunica a las **personas** si hay **alto riesgo** (art. 34). El OPERADOR le ayuda.
6. **Registrar** toda violación, también las que no se notifiquen, con hechos, efectos y medidas (art. 33.5): [REGISTRO DE BRECHAS].
7. **Cerrar.** Corregir la causa, probar y actualizar medidas, subencargados o este documento.

### Plantilla de aviso al cliente

> **Asunto:** Violación de seguridad que puede afectar a datos personales de [NOMBRE DEL CLIENTE]
>
> De [OPERADOR] a [CONTACTO DE PRIVACIDAD DEL CLIENTE], [FECHA Y HORA].
>
> 1. **Qué ha pasado** (naturaleza): [DESCRIPCIÓN, HECHOS]. Detectado el [FECHA Y HORA]; ocurrido [FECHA O PERIODO / DESCONOCIDO].
> 2. **Datos y personas afectados:** [CATEGORÍAS, p. ej. mensajes de conversación, contactos] — aproximadamente [NÚMERO] personas y [NÚMERO] registros.
> 3. **Posibles consecuencias:** [RIESGOS].
> 4. **Medidas adoptadas y propuestas:** [MEDIDAS].
> 5. **Contacto:** [NOMBRE, EMAIL, TELÉFONO].
> 6. **Información pendiente y próxima actualización:** [QUÉ FALTA Y CUÁNDO].
