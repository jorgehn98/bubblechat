# BubbleChat · registro de diseño

Fecha: 2026-12-08. Alcance: panel de admin, panel de cliente, login y estilo por defecto del widget.

Este archivo explica la intención y las reglas. **Los valores exactos viven solo en [`src/styles/tokens.css`](src/styles/tokens.css)**; aquí se nombran tokens, nunca se copian. La referencia renderizada es la galería de la app, `/dev/ui` ([`src/app/dev/ui/`](src/app/dev/ui/)), solo en desarrollo (`pnpm dev`; en producción responde 404); admite `?theme=light|dark`, `?lang=es|en` y `?accent=%23RRGGBB`. Los recursos del logo están en [`public/brand/`](public/brand/).

Estados: **Aprobado** (lo decidió el dueño), **Propuesto** (sale de este desarrollo y espera su visto bueno), **Observado** (medido en una fuente que se cita). Si una decisión aprobada aún no tiene verificación técnica, se dice aparte.

## 1. Intención e idea

- **Para quién.** El admin, técnico, que revisa clientes, bots, errores y gasto. Los usuarios de cada cliente, poco técnicos, que quieren saber en segundos qué ha hecho su asistente y cuánto llevan gastado.
- **Sensación.** Fiable y tranquilo, con carácter propio, de la familia JorgeX y no de una plantilla de dashboard.
- **Idea (Aprobado, dirección C «Abrigos»).** En BubbleChat, **las marcas de los clientes** se convierten en **el color del panel**: el cromo es grafito y blanco, y cada bot aparece con el abrigo de su marca en muestras pequeñas, de modo que el color dice de quién es lo que estás mirando. El acento de la instancia queda solo para las acciones.
- **Logo (Aprobado, concepto de la dirección B + instrucción del dueño).** El ojo real de JorgeX dentro de un bocadillo con una esquina recta abajo a la izquierda.
- **Momento característico (Aprobado).** El mismo bot con sus tres abrigos, lado a lado: en la cabecera del bot (muestras) y en la vista del widget (tres widgets reales).

## 2. Qué se conserva de JorgeX y qué se gira

Fuente: guía de marca de JorgeX (privada) y `jorgex.si/DESIGN.md` (Observado).

Se conserva:
- Las tres familias y sus papeles: Outfit para titulares, Inter para cuerpo y controles, JetBrains Mono pequeña para cifras, código y logotipo. Sin serif.
- Los radios 8 / 12 / 16 / píldora con el mismo papel (control, superficie pequeña, panel, píldora).
- El carbón, las superficies, los bordes y los tres textos del modo oscuro; la versión clara de documentos para lo que ve el cliente.
- La curva `cubic-bezier(0.16, 1, 0.3, 1)`, el foco de 2 px con 2 px de separación y la regla «hover y foco suben el contraste».
- El ojo blanco, de frente, sin parpadeo; el logotipo en JetBrains Mono 500 con tracking −0,01 em y una letra en cian.
- Sin glow, sin glassmorphism, sin degradados de cian a morado.

Se gira:
- **El color no es de la marca, es de los clientes.** El cian solo es el acento por defecto de la instancia y se puede sustituir; el morado de JorgeX no se usa.
- **El ojo vive dentro de la burbuja**, recortado en negativo: la marca es de un solo color y el ojo es el fondo.
- **La esquina recta** (abajo a la izquierda) es la voz del asistente: marca, muestra de abrigo, lanzador, avatar y mensajes del bot la comparten.
- **Claro y oscuro pesan lo mismo.** Las webs JorgeX son oscuras; aquí el cliente entra en claro por defecto.

## 3. Roles de color

Todos en `tokens.css`, sección 3, con una versión por tema (`[data-theme="light"]` y `[data-theme="dark"]`).

| Rol | Token | Uso |
| --- | --- | --- |
| Marco | `--bc-frame` | Suelo fuera de la hoja; barra lateral |
| Hoja | `--bc-bg` | Hoja del panel, tarjetas, widget |
| Superficie 2 | `--bc-surface-2` | Bloque rebajado dentro de la hoja (hallazgo, privacidad del widget, mensaje del bot) |
| Hover | `--bc-hover` | Fondo de fila de navegación y botón secundario al pasar |
| Bordes | `--bc-border`, `--bc-border-strong`, `--bc-border-control` | Reglas de 1 px; el fuerte para botones secundarios y el marco del ámbito; el de control (3:1) para el borde de campos, selects y la pista apagada del interruptor (Aprobado, 2026-12-10) |
| Texto | `--bc-text-1`, `--bc-text-2`, `--bc-text-3` | Identidad y cifras clave; cuerpo; meta y etiquetas. Los tres pasan 4,5:1 sobre hoja, marco y superficie 2 |
| Estados | `--bc-success`, `--bc-warning`, `--bc-danger` y sus `-soft` | Píldoras, contadores, icono del hallazgo. El `-soft` de aviso en claro sale del ámbar `--bc-amber` (`--bc-warning-wash`, 16 %) y no del marrón del texto, para que no se confunda con el de error; en oscuro sale del propio `--bc-warning` |
| Foto | `--bc-picture`, `--bc-picture-ink` | Fondo de una foto en una respuesta del widget y tinta de su descripción; iguales en los dos temas, porque las fotos de producto vienen sobre blanco |
| Esqueleto | `--bc-skeleton` | Barras de carga |
| Aro de muestra | `--bc-swatch-ring` | Aro de 1 px de las muestras de abrigo |
| Sombra | `--bc-shadow-float` | Solo lo que flota: widget y lanzador |
| Sombreado de borde | `--bc-scroll-shade` | Borde de una caja que se desplaza y tiene más contenido (tablas en móvil y tableta); en oscuro es claro, porque uno oscuro se pierde sobre el carbón |

Reglas (Propuesto):
- El acento ocupa menos del 5 % de una pantalla: el botón primario, el foco y los enlaces de acento. Un botón primario por pantalla.
- Rojo es señal, no textura: una marca roja por objeto.
- Un borde o una sombra, nunca los dos. Las tarjetas en reposo no tienen sombra.

## 4. Acento de la instancia (marca blanca)

**Una sola entrada:** `--bc-accent` (Propuesto). Por defecto, el cian de JorgeX para texto en claro. De ahí salen, por CSS y sin JavaScript (`oklch(from …)`):

| Derivado | Para qué | Garantía |
| --- | --- | --- |
| `--bc-accent-fill` | Fondo del botón primario | Sale de la franja de luz donde ni blanco ni carbón llegan a 4,5:1; en oscuro sube a un suelo de luz para leerse sobre carbón |
| `--bc-accent-ink` | Texto e icono sobre el relleno | Blanco o carbón, el que pasa |
| `--bc-accent-hover` | Hover del primario | Se aleja de la tinta: el contraste sube |
| `--bc-accent-text` | Enlaces de acento, la C del logotipo, anillo de foco | Luz limitada por tema para 4,5:1 sobre la hoja |
| `--bc-accent-tint` | Fila seleccionada | Mezcla pálida con la hoja; el relleno cuenta con una luz mínima (`--bc-k-tint-min`) para que un acento casi negro no dé un gris que el texto 3 lea a menos de 4,5:1 |

- Las constantes `--bc-k-*` fijan el umbral y los límites. Los grises (croma muy baja) se fuerzan a croma 0, porque Chromium da su tono por nulo y un grafito saldría rosado.
- Verificado en Chromium 157 con cian, `#e11d48`, `#22d3ee`, morado, verde, naranja y grises, en claro y en oscuro: todos los pares ≥ 4,5:1 (la tabla «Contraste medido» de la galería `/dev/ui` lo calcula en vivo).
- El corte de luz que elige tinta blanca o carbón es un escalón real, `round(up, clamp(0, (l − split) × 1000, 1), 1)`, en el relleno y la tinta del panel y del widget. Sin `round()` la `clamp` era una rampa de 0,001 de ancho: un acento con luz entre 0,600 y 0,601 caía en la franja muerta con tinta blanca (hasta 3,82:1).
- El relleno claro sube su suelo con la croma (`--bc-k-fill-lift-from` 0,15 y `--bc-k-fill-lift` 0,3: el suelo es `fill-light-min + lift × (c − from)`). Un violeta muy saturado (L 0,60–0,62, C hasta 0,30) tiene poca luminancia para su luz OKLCH y con tinta carbón medía 4,28:1 (el 0,5 % de los abrigos de una malla de 636 000 colores); con la subida el peor de esa malla mide 4,7:1. El acento por defecto (C 0,11) no cambia, así que los valores de respaldo sin color relativo siguen siendo los mismos.
- Necesita navegadores con sintaxis de color relativa completa (los canales como números dentro de `calc()`) y `round()`: Chrome/Edge 125+, Safari 18+ y Firefox 128+. Safari 16.4–17 entiende `oklch(from …)` pero no estas fórmulas: ahí, igual que en cualquier navegador sin una de las dos, el panel cae al acento por defecto con valores precalculados en `tokens.css` (`@supports not`, que prueba la misma sintaxis que usan las fórmulas); el widget no tiene ese respaldo.

## 5. Tipografía

Escala en `tokens.css` (`--bc-text-*`): seis pasos de interfaz, uno de 16 px para campos táctiles y uno de 11 px solo para la firma del widget.

| Papel | Familia y peso | Token de tamaño |
| --- | --- | --- |
| `h1` de pantalla (nombre del objeto, nunca un saludo) | Outfit 400, tracking `--bc-tracking-title` | `--bc-text-2xl` |
| Cifra que responde a la pantalla | Outfit 500, cifras tabulares | `--bc-text-2xl` |
| KPI secundario, total del extracto | Outfit 400–500 | `--bc-text-xl` |
| Título de bloque, frase del hallazgo | Outfit 600 / 500 | `--bc-text-lg` |
| Cuerpo, celdas, controles | Inter 400, etiquetas 550 | `--bc-text-md` |
| Texto secundario de filas | Inter 400 en `--bc-text-2` | `--bc-text-sm` |
| Meta, cabeceras de tabla, píldoras | Inter 400–550 en `--bc-text-3` | `--bc-text-xs` |
| Importes de tabla, dominios, referencias, contadores | JetBrains Mono 400–500, tabulares | `--bc-text-sm` / `--bc-text-xs` |
| Logotipo | JetBrains Mono 500, tracking `--bc-tracking-logo` | según tamaño |

- Sentence case siempre. Nada por debajo de 12 px salvo la firma «Funciona con» (11 px, `--bc-text-3`, 4,5:1).
- La mono nunca en texto largo. Las flechas son iconos SVG, no el carácter.
- Las fuentes se sirven desde la propia instalación (Fontsource), con respaldo de métricas (`Outfit Fallback` e `Inter Fallback` en `src/styles/fonts.css`: Arial escalada al ancho de cada fuente, para que el cambio de fuente no mueva la página); nada de CDN de terceros en producción (Propuesto; la página de sistema usa jsDelivr solo para la maqueta).

## 6. Shell y composición

- **Escritorio (Aprobado de C, refinado):** marco grafito (`--bc-frame`) con una hoja blanca (`--bc-bg`) de radio `--bc-radius-lg` y sin sombra. Barra lateral de `--bc-sidebar-w` sobre el marco, pegajosa arriba, con: logo de la instancia, ámbito (cliente con su muestra, o «Instancia» para el admin), navegación con etiqueta del grupo y, **justo debajo**, la persona y salir. La persona ya no se ancla al pie: así desaparece el hueco entre navegación y pie que tenía C (Propuesto). Con ventanas de 640 px de alto o menos la barra deja de ser pegajosa y se desplaza con la página, para que los últimos destinos se alcancen con zoom o en una tableta apaisada.
- Navegación: filas de `--bc-row-h`, icono de contorno en `--bc-text-3`, activa en píldora de la hoja con aro de 1 px. Nunca barra oscura ni píldora de color.
- **Un solo gutter** (`--bc-gutter`) horizontal y vertical dentro de la hoja; la hoja tiene `--bc-space-6` de relleno.
- **Medidas.** Los anchos que se dan en caracteres o em (columna de texto libre, campo de búsqueda, frase de un vacío, columna de fecha, campo de color, campo numérico corto, prefijo de las herramientas de un servidor MCP, botón con su explicación debajo, descripción de una herramienta remota, columna fija del nombre, hueco del título, texto de una llamada en la transcripción) son `--bc-measure-*` en `tokens.css`, y la altura de una barra de carga `--bc-skeleton-h`: la regla es que ninguna hoja de estilo escriba `ch`, `em` ni `rem` a mano para un ancho. La única excepción es el `0.2em` de `text-underline-offset` en `base.css`, que no es un ancho; lo vigila `tests/unit/stylesheet-units.test.ts`. Los valores se leen en la fuente del propio elemento, así que `ch` sigue siendo el ancho de su cifra.
- Orden de la hoja: cabecera (`h1` + estado + subtítulo con datos; a la derecha, las apariencias o la acción secundaria), **hallazgo** con su acción primaria, franja de KPIs, y la rejilla `1fr + --bc-side-col` con las listas. Las tarjetas de una fila comparten borde inferior; solo un pie de acción se pega abajo.
- La pantalla responde una pregunta. Cliente: «¿qué ha pasado y qué me toca hacer?». Admin · Clientes: «¿qué falla y cuánto cobro?».
- Columnas según el número de cosas: cuatro KPIs, cuatro columnas.

## 7. Componentes y estados

Se ven en la galería `/dev/ui` («Componentes y estados» y sus plantillas).

- **Botón** primario (relleno de acento, tinta derivada), secundario (hoja + borde fuerte), destructivo (texto y borde de error), enlace en tinta. Estados: normal, hover (sube contraste), foco (anillo `--bc-focus-color`; en tinta sobre el primario), desactivado (superficie 2, texto 3, y una frase que diga por qué), cargando (giro y texto «Guardando…», sin cambiar el ancho). Alto `--bc-control-h`, compacto `--bc-control-h-sm`, táctil `--bc-touch`.
- **Campo**: etiqueta encima, ayuda debajo; normal, hover, foco, con valor, error (borde y ayuda en error, con la solución), desactivado (con el motivo). El placeholder nunca es la etiqueta.
- **Campo de archivo**: botón secundario con el texto del panel y, a su lado, el nombre elegido o «Ningún archivo elegido»; el foco se ve en el botón. Nunca el control nativo, que habla el idioma del navegador y no el del panel. Es un `<input type="file">` real, oculto pero enfocable, dentro del formulario.
- **Barra de guardado del editor de apariencia**: se pega al pie de la pantalla, en superficie 2 con regla fuerte arriba, para que lo que pasa por debajo se lea como tapado por la barra y no como una tarjeta cortada.
- **Filas y tablas**: una línea de `--bc-row-h` o dos líneas; cabeceras en `--bc-text-xs` y texto 3; sin cebra; cifras a la derecha en mono tabular con decimales fijos, todas de la misma clase y color (texto 2) y sin negrita: la identidad y, solo si la pantalla tiene una cifra que la responde, esa cifra en texto 1 (`emphasis`); una cifra dentro de una frase se pone como la frase, con cifras tabulares; dato ausente = guion gris; cero real = «0». Hover en superficie 2; seleccionada en `--bc-accent-tint`. Fila de total con regla en tinta. En vistas de resumen no hay paginación: «Ver las N». El catálogo no tiene tipos de columna: una columna es de cifras cuando todos sus valores de la página lo son (coma o punto decimal, miles, signo menos, moneda o %), y entonces se alinea como cualquier cifra.
- **Fecha con hora**: siempre en UTC y diciéndolo («22 dic 2026, 23:30 UTC»), con `dateTimeFormat` (`src/app/(panel)/_dates.ts`); en Actividad lo dice la cabecera de la columna. Los filtros por día cuentan días UTC y llevan debajo «Los días cuentan en UTC.». No se convierte a la zona de quien mira: la lista y su filtro dejarían de cuadrar.
- **Franja de KPIs**: sin tarjeta, reglas de 1 px; etiqueta encima del valor; la cifra que responde es la mayor; delta del tamaño de la etiqueta, con su base en palabras, gris si no es bueno ni malo. Cargando: misma maqueta con barras de esqueleto a su tamaño. Error: dentro del bloque.
- **Tiempo ahorrado**: una cifra más de la franja del mes («45 min», «12 h 35 min»), siempre con «Estimación…» a la vista debajo; con cero no se pinta. La tabla por herramienta es solo del admin, a todo el ancho bajo el resto del mes, y una herramienta en uso que no informa lo dice con palabras en lugar de la cifra.
- **Hallazgo**: bloque en superficie 2 con icono en un cuadro del tono, etiqueta, una frase en Outfit y la acción que lo resuelve. Tres tonos: atención (`warn`), fallo (`danger`) y todo en orden (`calm`, sin acción). Uno por pantalla.
- **Consumo del mes (cliente)**: barra del día del mes, «Total hasta hoy», meses cerrados y la nota «Estimación de consumo, no es una factura. Impuestos no incluidos.». Lleva además la **previsión a fin de mes** (Aprobado). **Sin desglose** para el cliente ([0013](docs/decisions/0013-gasto-por-cliente-v2.md)); el desglose cuota + infra + IA + margen solo lo ve el admin.
- **Tabla de clientes (admin)**: cliente con muestra y bots, bots, conversaciones, cuota, infra, IA a coste, margen, hasta hoy, previsto y errores. Pie con la fórmula del ADR 0013 (`cuota + (infra + IA × (1 + comisión)) × (1 + margen)`) y la frescura del cuadre (OpenRouter, Railway).
- **Muestra de abrigo**: burbuja (`--bc-radius-bubble`) de `--bc-swatch` en filas y `--bc-swatch-lg` en cabeceras, con aro `--bc-swatch-ring` para que el blanco o un tono muy oscuro sobre carbón se lean. Es el **único** sitio del panel con el color de un cliente: nunca fondo, botón, texto ni gráfica, nunca mayor de 22 px, una por fila. Sin color propio (los clientes, de momento) es una burbuja gris sólida, no un aro vacío. En la cabecera del bot van solo las muestras de sus apariencias (tres y «+N»): los nombres, dominios y cifras están en la tarjeta «Apariencias».
- **Píldora de estado**: fondo `-soft` y texto del mismo tono; una por fila; nunca saturada con texto blanco.
- **Contador de navegación**: solo en colas que piden acción («Sin respuesta», «Errores»), en mono, tono de aviso o error; un recuento neutro va en texto 3 sin fondo.
- **Vacío**: el marco y la cabecera se quedan; una frase que explica cuándo se llenará y la primera acción.
- **Cargando**: maqueta final con barras de `--bc-skeleton` del tamaño real, sin brillo ni saltos. Al refrescar se quedan los valores anteriores y se actualiza la marca de frescura.
- **Error**: dentro del bloque que falla, con qué falló, cuándo fue el último dato bueno y «Reintentar».
- **Guardado sin respuesta** (la red falla, el servidor se reinicia o el panel se ha actualizado mientras se guardaba): la pantalla se queda como estaba, con lo escrito, y un aviso abajo a la derecha, o dentro del diálogo abierto, dice qué se sabe del cambio y qué hacer. Nunca dice «no se ha guardado» si la petición pudo llegar. Lo da `useFormAction` (`ui/templates/use-form-action.ts`), que usan los formularios del panel en lugar de `useActionState`; uno sin estado propio (un reintento, un borrado) va en `ActionForm`. Quedan fuera el inicio y el cierre de sesión y los que envían un fichero a una ruta.

## 8. Widget por defecto

- **Neutro (Aprobado de C):** cabecera blanca con regla, botón y mensajes del visitante en tinta (`--bc-widget-accent` sin definir = `--bc-text-1`). Cada bot lo viste con su abrigo cambiando **solo** `--bc-widget-accent`; la tinta (`--w-ink`) se deriva igual que el acento del panel y siempre pasa 4,5:1. Con abrigo, la cabecera y el lanzador toman el color de la marca (Propuesto).
- **Anatomía:** cabecera (avatar en burbuja con la inicial o el logo del cliente, nombre del asistente, marca del sitio, nueva conversación, cerrar), **línea de IA**, cuerpo (primera capa de privacidad, bienvenida, botones rápidos, conversación), pie (campo, enviar, firma).
- **Nueva conversación:** botón de icono en la cabecera, a la izquierda de cerrar y con el mismo tamaño y estilo (`--bc-row-h`, `--bc-touch` en teléfono), con `aria-label` y `title` «Nueva conversación» / «New conversation». Solo aparece con el chat activo. Descarta la sesión guardada y abre otra (si había una respuesta en curso, la corta en el cliente); no pide confirmación porque no borra nada: la conversación anterior queda en el servidor. El foco pasa al campo.
- **Aviso de IA obligatorio:** la etiqueta «IA» y la frase de aviso viven en la cabecera, siempre visibles, y no se pueden cerrar ni ocultar por tokens (AI Act, art. 50). El texto por defecto es «Estás hablando con un asistente de IA.» (es) y «You are chatting with an AI assistant.» (en). Es editable por apariencia e idioma, pero nunca puede quedar vacío.
- **Privacidad, primera capa:** antes del primer mensaje, arriba del cuerpo: responsable, finalidad y enlace a la política completa. Se queda al principio del historial.
- **Firma «Funciona con»:** marca de 12 px + nombre de la instancia en mono, `--bc-text-micro`, texto 3, centrada al pie. En una instancia con marca blanca muestra el nombre y la marca de esa instancia. Se configura por apariencia: heredada de la instancia, sobrescrita u oculta (§16).
- **Mensajes:** los del asistente en superficie 2 con la esquina inferior izquierda recta (`--bc-radius-tail`); los del visitante en el relleno del abrigo con la esquina inferior derecha recta.
- **Lanzador:** burbuja de `--bc-launcher` con la esquina recta abajo a la izquierda, icono de chat; abierto, cambia a una flecha hacia abajo. Sin globos de saludo automáticos por defecto ni contadores que laten. La **burbuja proactiva** es opcional por apariencia, desactivada por defecto: un mensaje junto al lanzador que aparece una sola vez por página, tras un retraso o tras inactividad (0–300 s), con botón para abrir el chat y botón hermano para cerrarla. Usa los tokens del widget (`--w-bg`, `--w-border`, `--w-text-1`, `--w-text-2`, `--w-surface`, `--bc-shadow-float`), respeta el movimiento reducido y no reaparece tras cerrarla o abrir el chat.
- **Tamaño:** `--bc-widget-w` × hasta `--bc-widget-h`, radio `--bc-radius-lg`, sombra `--bc-shadow-float`, capa `--bc-z-widget`. Vive en Shadow DOM: no hereda nada de la web anfitriona. En pantallas estrechas o bajas ocupa la pantalla (§13).
- El widget sigue el tema que declare el bot (claro por defecto). No aplica el suelo de luz del panel, porque el abrigo es la marca del cliente.

## 9. Marca blanca

Una instalación puede cambiar (Propuesto, dentro de lo aprobado en el brief):
- **El nombre** de la instancia (barra lateral, título de pestaña, firma del widget, login).
- **El logo**: su marca sustituye a la burbuja con el ojo; su logotipo se compone en JetBrains Mono 500 sin letra acentuada, salvo que aporte su propio archivo.
- **El acento**: solo `--bc-accent`.

No puede cambiar: la estructura, los roles neutros, los estados (éxito, aviso, error), la tipografía, los radios, la línea de IA, la primera capa de privacidad, la regla de muestras de abrigo y el contraste mínimo. La C acentuada solo existe en el logotipo de BubbleChat. Si el acento elegido cae cerca del rojo de error (tono a menos de unos 25° y croma alta), los ajustes deben avisar de que primario y error se confundirán (Propuesto).

## 10. Modo oscuro

- `[data-theme="dark"]` en `html` o en cualquier ámbito; los derivados se recalculan en cada ámbito con tema.
- Carbón de la familia, profundidad por escalones de superficie y bordes sólidos, nunca brillo.
- El acento se aclara solo (suelo de luz `--bc-k-floor`) y el texto de acento no baja de `--bc-k-text-min`.
- Las muestras de abrigo oscuras se sostienen con su aro.
- El widget no cambia de tema con el panel: lo decide cada bot.

## 11. Accesibilidad

- 4,5:1 en todo el texto, incluidos placeholders, meta y la firma; 3:1 para cifras grandes. La tabla de contraste de la galería `/dev/ui` lo mide en vivo con el tema y el acento activos.
- 3:1 para lo que identifica un control: el borde de campos y selects y la pista del interruptor usan `--bc-border-control`, que lo cumple sobre hoja, marco, superficie 2 y hover en los dos temas (`contrast.test.ts`).
- Foco visible siempre: `outline` de `--bc-focus-width` con `--bc-focus-offset`, color `--bc-focus-color`; sobre un relleno de acento, en tinta. Nunca se quita.
- Objetivos táctiles de `--bc-touch` en móvil.
- Un campo que el navegador no acepta vacío (`required`) lleva «(obligatorio)» junto a su etiqueta, en texto 3 y peso normal. Lo pone `Field` desde CSS (`:has(:required)`), con la palabra que el `<html>` lleva en `--bc-word-required` según el idioma; el lector de pantalla ya oye el `required` del control, así que el texto generado no se lee. Un campo que solo se valida en el servidor no lleva la marca.
- Un campo que toma el foco no queda tapado por la barra inferior del móvil: el navegador no desplaza un campo que ya está dentro de la ventana aunque la barra lo cubra y `scroll-padding` solo actúa cuando algo desplaza, así que `ShellMobile` lo lleva por encima de la barra al recibir el foco (2.4.12).
- El color nunca es la única señal: las píldoras llevan palabra, los errores frase y el hallazgo icono.
- El widget es un `dialog` con nombre; el lanzador lleva `aria-expanded`; la marca es decorativa (`aria-hidden`) junto a un texto con el nombre.
- Contenido real en el DOM; nada se cuenta solo con una imagen.
- Cada pantalla tiene título propio: «<título> · <instancia>».
- Los avisos de resultado van en una región de estado siempre montada: una que llega a la vez que su texto muchas veces no se anuncia.
- Si una acción quita el control que tenía el foco, el foco va al aviso o al encabezado del bloque. Un cambio que nadie ha pedido (el sondeo de documentos) solo se anuncia: no mueve el foco.
- En el editor de apariencia, más largo que la pantalla y con la barra de guardado siempre a mano, un guardado rechazado se ve desde cualquier punto: el foco va al primer campo con error y, si ninguno lo explica, la página sube hasta el aviso, sin animación y sin mover el foco (`reveal` en `ResultFocus`, también en el formulario de contacto y en el editor de webhooks). Un guardado correcto no mueve la página: su confirmación sale en la barra de guardado, una sola vez, y se va con el primer cambio.
- En el widget el historial es un `log` silencioso y una región aparte anuncia la respuesta completa cuando termina.

## 12. Movimiento

- `micro` (`--bc-dur-micro`) para hover, foco y cambios de estado; `ui` (`--bc-dur-ui`) para abrir el widget, menús y paneles, con un desplazamiento máximo de `--bc-move-ui` y la curva `--bc-ease`. Sin rebote ni elástico.
- Nada en bucle salvo el giro de «Guardando…». Sin entradas escalonadas, sin elevación al pasar sobre tarjetas.
- `prefers-reduced-motion: reduce` deja las duraciones a casi cero y el desplazamiento a 0; el giro se para.

## 13. Móvil y tableta

- Hasta 640 px el panel recompone: barra superior de `--bc-topbar-h` (marca, ámbito y menú) y barra inferior de `--bc-tabbar-h` con cinco destinos (Inicio, Charlas, Contactos, Sin respuesta con su contador, Más). Márgenes `--bc-gutter-phone`.
- Las apariencias pasan a lista; el hallazgo apila frase y acción a todo el ancho; KPIs en dos columnas; lo que acompaña a un título (la píldora de estado de la cabecera, el texto de referencia de un bloque) va debajo de él y no al lado, para que su sitio no dependa del ancho de la fuente que haya cargado; conversaciones en filas de dos líneas sin perder campos (la hora y el abrigo arriba). Una tabla que no cabe se convierte en lista o se desplaza dentro de su caja con la primera columna fija; la página nunca se desplaza de lado.
- Por debajo de 480 px de ancho, o con 480 px de alto o menos, el widget ocupa la pantalla como diálogo modal: el resto de la página no se alcanza con Tab. Por debajo de 480 px de ancho, el texto y el campo van a `--bc-text-base`. Con poca altura el cuerpo guarda al menos `--bc-widget-body-min` y, si no cabe, se desplaza el panel entero. La línea de IA, la privacidad y la firma no se quitan.
- **Banda de tableta (641–1024 px, Aprobado):**
  - **Barra lateral:** plegada a iconos, de `--bc-sidebar-w-rail`. Cada destino conserva su nombre accesible y muestra un tooltip con hover y con foco de teclado, que se puede pasar con el puntero y se descarta con Escape. El ámbito muestra su nombre del mismo modo. Los contadores son una insignia en la esquina del icono, dentro del objetivo táctil.
  - **Composición:** la rejilla pasa a una columna, con la columna lateral debajo. Si la acción de la cabecera no cabe junto al título, baja debajo de él.
  - **KPIs:** en una fila si caben; si no, en dos columnas, nunca en tres.
  - **Tablas:** siguen siendo tablas. Se desplazan dentro de su caja con la primera columna fija y la sombra de «hay más», y las celdas que podrían partirse letra a letra tienen un ancho mínimo de medida.
  - **Listas:** las de conversaciones pasan a dos líneas cuando la lista es estrecha, y los filtros van en varias filas sin cortar sus textos.
  - **Editor de apariencia:** la vista previa se abre bajo demanda, con el lanzador junto al título del bloque.
  - La página nunca se desplaza de lado.
- **Pestañas (en todos los anchos):** una fila que no cabe se desplaza dentro de su caja. El lado que tiene más se difumina bajo un chevron de `--bc-touch` de ancho, en tinta, que desplaza la fila; es solo una ayuda para el puntero, y una pestaña enfocada con el teclado queda a la vista, sin taparla el chevron.

## 14. Logo

Archivos en `public/brand/` (Propuesto, a partir de lo aprobado):

| Archivo | Qué es |
| --- | --- |
| `bubblechat-mark.svg` | Marca completa, un color; cambia a claro con `prefers-color-scheme: dark` |
| `bubblechat-wordmark-light.svg` | Marca + «BubbleChat» para fondos claros |
| `bubblechat-wordmark-dark.svg` | Marca + «BubbleChat» para carbón |
| `favicon-32.svg`, `favicon-16.svg` | Versiones simplificadas, con modo oscuro del navegador. La marca va sobre una placa con su silueta y un borde del color contrario (blanco en claro, carbón en oscuro), así que se lee en pestañas oscuras aunque el sistema esté en claro, y al revés |

- **Geometría.** El ojo es el trazado real de `jorgex.pro/public/images/logo-white.svg` (el mismo que usa `jorgex.si/public/favicon.svg`), solo escalado y trasladado, recortado en una burbuja con tres esquinas de radio amplio y la de abajo a la izquierda casi recta. Es un único trazado con regla par-impar: la burbuja en tinta, el ojo en el color del fondo, el iris y las pupilas otra vez en tinta. Sobre claro se ve como el ojo blanco de JorgeX sobre carbón; sobre oscuro, invertido, como en la dirección B.
- **Tres tamaños de dibujo.** ≥ 48 px: completo. 20–47 px: sin el punto pequeño. ≤ 19 px: solo la silueta con su pico y una pupila agrandada; las cuñas del iris se emborronaban a 16 px.
- **Logotipo.** «BubbleChat» en JetBrains Mono 500, tracking −0,01 em, con la **C en el acento**. Justificación: en «JorgeX» el acento cae en la letra que distingue la marca y no en el dominio; aquí la C es la bisagra entre la burbuja y la conversación, la segunda mayúscula del nombre. En la interfaz la C usa `--bc-logo-accent` (el texto de acento, 4,5:1); en los archivos fijos, el cian de JorgeX (`#0891b2` sobre claro, `#22d3ee` sobre carbón). Los archivos llevan el texto convertido a trazados, así que no dependen de la fuente.
- **Uso.** Marca y nombre separados 10 px y centrados en vertical. En la barra lateral, marca a `--bc-logo-mark`. En la interfaz, la marca va en línea con `currentColor` (`--bc-logo-ink`). Nada de sombras, contornos, degradados ni otros colores en la burbuja; no se rota ni se recorta el ojo.

## 15. Qué no pasa la revisión

- Un hex, un tamaño o una duración escritos en un componente en vez de un token.
- El color de un cliente fuera de su muestra (fondo, botón, texto, gráfica) o una muestra mayor de 22 px.
- Más de un botón primario por pantalla, o el acento en pestañas, iconos de navegación y enlaces de fila.
- Texto por debajo de 4,5:1, incluido en el tema oscuro y con cualquier acento de la tabla de pruebas.
- Un `h1` que saluda; KPIs dentro de tarjetas con iconos en círculos; un «+12 %» verde sin base; deltas «+0» en verde.
- Una barra lateral oscura o de color; un hueco entre la navegación y la persona; tarjetas de una fila con bordes inferiores distintos.
- El widget sin línea de IA, sin primera capa de privacidad, con la firma quitada por espacio o con una burbuja proactiva que se muestre sin activarla, se repita o no se pueda cerrar.
- El ojo redibujado a mano o sustituido por un ojo genérico; la marca con dos colores; la C acentuada en un nombre de marca blanca.
- Desglose de costes visible para un usuario de cliente.
- Animaciones en bucle, rebotes, elevación de tarjetas, glow, cristal o degradados cian–morado.
- Scroll lateral en móvil o objetivos táctiles por debajo de `--bc-touch`.

## 16. Decisiones del dueño (2026-12-08, aprobadas)

- **Previsión de fin de mes visible para el cliente**, junto al total acumulado y sin desglose, rotulada como estimación de consumo, no factura, con la indicación de impuestos.
- **La «C» del logotipo va en el color de acento**, con la misma lógica que la X de JorgeX. En marca blanca toma el acento de la instancia.
- **Tema del widget por apariencia**: claro, oscuro o según el visitante. Por defecto, claro.
- **«Funciona con»:** se configura **por apariencia**, que hereda el valor por defecto de la instancia, lo sobrescribe o lo oculta. El aviso de IA no se puede ocultar nunca.
- **Favicon en pestañas oscuras:** la marca va sobre una placa del color contrario con su silueta y un borde de 2 px (1 px a 16), sin cambiar el dibujo.
- **Banda de tableta (2026-12-10):** entre 641 y 1024 px, la barra lateral va plegada a iconos con tooltip y las cifras en dos columnas cuando no caben en una fila (§13).
