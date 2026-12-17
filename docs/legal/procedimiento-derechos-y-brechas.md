> **PLANTILLA — NO ES ASESORAMIENTO JURÍDICO.** Este documento es un punto de partida. Debe ser revisado y adaptado por un profesional cualificado antes de usarse. Los textos entre corchetes `[ASÍ]` se rellenan o se borran. Base: ADR 0014 del proyecto.

# Procedimiento de derechos de las personas y de violaciones de seguridad

Para el administrador del OPERADOR, que actúa como encargado y asiste al CLIENTE (responsable), que es quien responde a la persona.

## A. Derechos de las personas (RGPD arts. 12, 15, 17)

### Plazos

- El CLIENTE responde **en un mes** desde la recepción (art. 12.3), ampliable **dos meses más** si es complejo, avisando a la persona en el primer mes.
- El OPERADOR traslada cualquier petición que reciba al CLIENTE en [3] días hábiles y actúa solo siguiendo su instrucción.
- El OPERADOR ejecuta la búsqueda, exportación o borrado en [5] días hábiles desde la instrucción.

### Pasos

1. **Recibir** la petición del CLIENTE, con una forma razonable de comprobar quién es la persona (el CLIENTE verifica la identidad).
2. **Buscar** en la página de privacidad del panel (`/privacy`, solo admin) por **email**, **teléfono** o **identificador de conversación**, en los contactos y en el texto de los mensajes del visitante. En contactos, el teléfono debe escribirse con prefijo internacional (`+` o `00`). La búsqueda muestra como máximo 200 resultados y avisa si está incompleta. **Cruza todos los clientes: marcar solo las filas del CLIENTE que hace la petición** (no usar «seleccionar todo» si aparecen varios) y descartar homónimos.
3. **Acceso o portabilidad:** exportar en **JSON** (incluye los análisis de las conversaciones seleccionadas) y entregar al CLIENTE por un canal seguro.
4. **Supresión:** antes de borrar, exportar y anotar los proveedores que respondieron (ver la tabla siguiente). Ejecutar el borrado: elimina las conversaciones seleccionadas con sus mensajes, llamadas a herramientas y análisis, los contactos seleccionados, y desvincula los registros de coste. La aplicación muestra un **informe de lo que quedó fuera**; entregarlo al CLIENTE. Si el borrado se corta y se repite, el informe puede no listar las llamadas a herramientas externas ya borradas.
5. **Registrar** la gestión (fecha, CLIENTE, tipo, quién, resultado) en [REGISTRO DE SOLICITUDES]. El registro de cambios de la app anota que hubo una supresión y cuándo, **no a quién**.
6. **Informar** al CLIENTE de lo pendiente fuera de la aplicación (siguiente apartado).

### Qué queda FUERA del control de la aplicación

| Qué | Por qué | Qué hacer |
|---|---|---|
| Datos ya enviados a **webhooks de contactos** y herramientas externas (n8n, servidores MCP, CRM) | Son destinos del CLIENTE | El CLIENTE los borra allí |
| Lo que recibieron los **proveedores de modelos** | Por defecto solo los que no recogen datos (`data_collection: "deny"`); opción por bot de pedir solo endpoints con retención cero (ZDR), que no excluye la «Safety Retention» (conservación por OpenRouter o el proveedor para prevenir abusos) salvo en una cuenta «ZDR only», ni lo que OpenRouter marque como posible abuso sexual infantil | Si hace falta saber qué proveedor respondió (o analizó la conversación: las filas con `purpose = 'analytics'`), consultarlo en la base de datos (`mdl_calls.provider_name`, por conversación) **antes** de borrar: no hay pantalla y el borrado rompe el vínculo. No se puede borrar desde la aplicación |
| **Preguntas sin respuesta copiadas a la base de conocimiento** | «Añadir al conocimiento» crea un documento que no depende de la conversación: no se borra con ella ni aparece en la búsqueda de `/privacy` | Si pudo copiarse algún dato de la persona, revisar la base de conocimiento de sus bots y borrar o corregir el documento |
| **Copias de seguridad de Railway** | Mantienen los datos borrados hasta que caducan: **hasta 27 días** con la copia semanal (las mensuales están desactivadas) y, si el OPERADOR hace volcados adicionales, hasta su rotación (máximo 27 días, cifrados) | Explicar el plazo a la persona; no restaurar sin leer la nota siguiente |
| **Alertas de las automatizaciones del OPERADOR** | Texto libre que envían los flujos del OPERADOR (n8n) cuando fallan; puede nombrar a alguien (un correo que rebotó), pero no permite encontrar a una persona con fiabilidad, así que la búsqueda de `/privacy` no las incluye. Solo las ve el admin y se borran solas a los **90 días** de su recepción | Si la persona pudo aparecer en una alerta, revisar **Actividad** filtrando por el núcleo *Alertas* en las fechas relevantes y borrar a mano las que la nombren; si no, informar de que se borran a los 90 días |
| **Registros de eventos y de cambios, y llamadas a modelos** | Solo llevan identificadores, sin texto; los eventos y el registro de cambios se conservan 12 meses (purga diaria automática); los registros de uso y coste de modelos no tienen plazo de borrado definido (ADR 0004) | Informar de que no contienen sus mensajes |
| **Registros del servidor** (salida de la aplicación y registros de acceso del alojamiento) | La aplicación escribe identificadores y códigos; el alojamiento puede registrar la IP | Caducan según el proveedor [VERIFICAR PLAZO] |
| **Almacenamiento del visitante** | En su navegador: `sessionStorage` (desaparece al cerrar la pestaña; sesión de 24 horas) o, si la apariencia tiene persistencia y el visitante activa el opt-in, `localStorage` con `{ token, expiresAt, language? }` y sesión ampliada a 30 días desde su inicio; nunca mensajes ni datos de contacto | Al borrar la conversación desde el panel su token deja de valer en el servidor, pero la entrada del dispositivo puede seguir hasta caducar o hasta que el widget la retire al cargar el config (si está caducada o es inválida, o si la apariencia ya no tiene la opción) o al iniciar una conversación nueva. Si el visitante desmarca el control, la entrada de `localStorage` se retira en el acto y la conversación sigue en esa pestaña con su plazo anterior; el servidor acorta la sesión a 24 h si la petición llega (si no, conserva la caducidad ampliada hasta su plazo). Una entrada caducada de `localStorage` permanece físicamente en el navegador hasta la próxima carga del widget si el navegador no la borró antes, aunque su token ya no valga. Se puede indicar al visitante que borre los datos del sitio en su navegador. |

### Después de restaurar una copia

Al restaurar, **los datos borrados o purgados reaparecen**. Hay que:

1. Volver a pasar la **purga por retención**: el trabajo diario se ejecuta solo; tras restaurar, esperar a su siguiente pasada diaria.
2. **Repetir las supresiones de personas** hechas después de la fecha de la copia. El registro de cambios dice cuándo se hicieron, no a quién: por eso el registro del paso 5 debe guardar **lo mínimo para repetirlas** (el identificador buscado) solo hasta que caduquen las copias y volcados que contienen el dato (27 días), y luego borrarlo. [REVISAR con un profesional el equilibrio entre este registro y el derecho de supresión.]
3. Avisar al CLIENTE de la restauración y de lo que se ha repetido.

## B. Violaciones de seguridad (RGPD arts. 33 y 34)

Una violación es cualquier fallo que cause destrucción, pérdida, alteración, acceso o comunicación no autorizados de datos personales (art. 4.12), accidental o ilícito.

1. **Detectar.** Fuentes: eventos y registro de cambios del panel (límites, errores, cambios de usuarios, bloqueos de inicio de sesión), registros del servidor y del proveedor, aviso de un usuario o de un tercero (canal de seguridad del repositorio) y avisos del proveedor. Quien lo vea avisa a [CONTACTO INTERNO] **de inmediato**. La aplicación **no identifica el origen de un bloqueo** de inicio de sesión (el evento no lleva IP ni email): hay que buscarlo en los registros de acceso del alojamiento. Un ataque lento, o repartido entre muchas direcciones sin llegar al límite en ninguna, puede **no dejar ningún aviso**.
2. **Contener.** Según el caso: pausar el bot afectado; revocar la clave de OpenRouter comprometida en OpenRouter y, si es la de un cliente, pegar una nueva en su ficha; rotar el token de Railway y los secretos de webhooks y MCP; desactivar usuarios (cierra sus sesiones); bloquear al atacante; aislar el servicio. La clave de cifrado de la instancia no tiene rotación automática: si se compromete, hay que sustituirla y volver a escribir todos los secretos.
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
